/**
 * Client side of the race-free solo workspace bootstrap
 * (`public.bootstrap_solo_workspace`).
 *
 * Rules (see AGENTS.md):
 * - System-agnostic: the system key is an opaque string; it only seeds the
 *   campaign created on first bootstrap.
 * - Offline-first: the default campaign / session ids are cached in the
 *   per-user Dexie `syncMeta` row, so a returning user can boot offline.
 */
import type { User } from "@supabase/supabase-js";
import { presets } from "@/presets";
import {
    getLocalDb,
    getOrCreateSyncMeta,
    updateSyncMeta,
    type RpvLocalDb,
} from "@/lib/localDb";
import { classifySyncError } from "@/lib/sync/engine/syncTransport.types";
import { getSupabaseBrowserClient, type SupabaseBrowserClient } from "./client";

/**
 * Last-resort key when no preset is registered and the caller gave none.
 * Opaque to the database; never interpreted by the engine.
 */
export const FALLBACK_SYSTEM_KEY = "dnd";

export interface SoloWorkspace {
    profileId: string;
    displayName: string;
    campaignId: string;
    sessionId: string;
    /** `true` when this call created the campaign or session. */
    created: boolean;
    /** `true` when the ids came from the local cache instead of Supabase. */
    fromCache: boolean;
}

export interface BootstrapSoloWorkspaceOptions {
    user: Pick<User, "id" | "email" | "user_metadata">;
    /** Explicit display name (e.g. typed on sign-up); wins over metadata. */
    displayName?: string;
    defaultSystemKey?: string;
    campaignName?: string;
    sessionName?: string;
    client?: SupabaseBrowserClient;
    /** Defaults to `getLocalDb(user.id)`. */
    db?: RpvLocalDb;
    isOnline?: () => boolean;
}

export class SoloWorkspaceUnavailableError extends Error {
    readonly retryable: boolean;
    readonly code?: string;

    constructor(
        message: string,
        options: { retryable: boolean; code?: string; cause?: unknown }
    ) {
        super(
            message,
            options.cause !== undefined ? { cause: options.cause } : undefined
        );
        this.name = "SoloWorkspaceUnavailableError";
        this.retryable = options.retryable;
        this.code = options.code;
    }
}

function nonBlank(value: unknown): string | null {
    if (typeof value !== "string") return null;
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
}

/**
 * Override > `user_metadata.display_name|full_name|name` > email local part
 * > empty string (the database never overwrites a non-blank stored name).
 */
export function deriveDisplayNameFromUser(
    user: Pick<User, "email" | "user_metadata"> | null | undefined,
    override?: string
): string {
    const explicit = nonBlank(override);
    if (explicit) return explicit;

    const metadata = (user?.user_metadata ?? {}) as Record<string, unknown>;
    const fromMetadata =
        nonBlank(metadata.display_name) ??
        nonBlank(metadata.full_name) ??
        nonBlank(metadata.name);
    if (fromMetadata) return fromMetadata;

    const email = nonBlank(user?.email);
    if (email) {
        const local = email.split("@")[0]?.trim();
        if (local) return local;
    }
    return "";
}

export function resolveDefaultSystemKey(explicit?: string): string {
    return (
        explicit?.trim() || Object.keys(presets)[0] || FALLBACK_SYSTEM_KEY
    );
}

function defaultIsOnline(): boolean {
    return typeof navigator === "undefined" ? true : navigator.onLine !== false;
}

async function readCachedWorkspace(
    db: RpvLocalDb,
    user: BootstrapSoloWorkspaceOptions["user"],
    displayName: string
): Promise<SoloWorkspace | null> {
    if (typeof indexedDB === "undefined") return null;
    try {
        const meta = await getOrCreateSyncMeta(db);
        if (!meta.defaultCampaignId || !meta.defaultSessionId) return null;
        return {
            profileId: user.id,
            displayName,
            campaignId: meta.defaultCampaignId,
            sessionId: meta.defaultSessionId,
            created: false,
            fromCache: true,
        };
    } catch {
        return null;
    }
}

function parseWorkspace(
    data: unknown,
    fallbackName: string
): Omit<SoloWorkspace, "fromCache"> {
    const record =
        data !== null && typeof data === "object"
            ? (data as Record<string, unknown>)
            : {};
    const profileId = nonBlank(record.profile_id);
    const campaignId = nonBlank(record.campaign_id);
    const sessionId = nonBlank(record.session_id);
    if (!profileId || !campaignId || !sessionId) {
        throw new SoloWorkspaceUnavailableError(
            "bootstrap_solo_workspace returned an unexpected payload",
            { retryable: false }
        );
    }
    return {
        profileId,
        displayName: nonBlank(record.display_name) ?? fallbackName,
        campaignId,
        sessionId,
        created: record.created === true,
    };
}

/**
 * Ensures the signed-in user has a profile, a solo campaign, an active
 * session and a `gm` membership, and caches the ids for offline boots.
 *
 * - Offline, or a transient RPC failure: returns the cached ids
 *   (`fromCache: true`); throws `SoloWorkspaceUnavailableError` (retryable)
 *   when nothing is cached.
 * - Permanent failures (authorization, validation) are rethrown.
 */
export async function bootstrapSoloWorkspace(
    options: BootstrapSoloWorkspaceOptions
): Promise<SoloWorkspace> {
    const { user } = options;
    const db = options.db ?? getLocalDb(user.id);
    const isOnline = options.isOnline ?? defaultIsOnline;
    const derivedName = deriveDisplayNameFromUser(user, options.displayName);
    const systemKey = resolveDefaultSystemKey(options.defaultSystemKey);

    if (!isOnline()) {
        const cached = await readCachedWorkspace(db, user, derivedName);
        if (cached) return cached;
        throw new SoloWorkspaceUnavailableError(
            "Offline and no cached solo workspace",
            { retryable: true }
        );
    }

    let response;
    try {
        const client = options.client ?? getSupabaseBrowserClient();
        response = await client.rpc("bootstrap_solo_workspace", {
            p_system_key: systemKey,
            p_display_name: derivedName,
            ...(options.campaignName
                ? { p_campaign_name: options.campaignName }
                : {}),
            ...(options.sessionName
                ? { p_session_name: options.sessionName }
                : {}),
        });
    } catch (error) {
        // Network-level rejection (fetch threw): treat as transient.
        const cached = await readCachedWorkspace(db, user, derivedName);
        if (cached) return cached;
        throw new SoloWorkspaceUnavailableError(
            classifySyncError(error).message,
            { retryable: true, cause: error }
        );
    }

    if (response.error) {
        const classified = classifySyncError({
            code: response.error.code,
            message: response.error.message,
            status: response.status >= 100 ? response.status : undefined,
        });
        if (classified.retryable) {
            const cached = await readCachedWorkspace(db, user, derivedName);
            if (cached) return cached;
        }
        throw new SoloWorkspaceUnavailableError(classified.message, {
            retryable: classified.retryable,
            code: classified.code,
            cause: response.error,
        });
    }

    const workspace = parseWorkspace(response.data, derivedName);

    if (typeof indexedDB !== "undefined") {
        try {
            await updateSyncMeta(db, {
                defaultCampaignId: workspace.campaignId,
                defaultSessionId: workspace.sessionId,
            });
        } catch {
            // Cache is best-effort; the remote result is authoritative.
        }
    }

    return { ...workspace, fromCache: false };
}
