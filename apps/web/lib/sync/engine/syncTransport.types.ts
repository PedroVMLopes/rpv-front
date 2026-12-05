/**
 * System-agnostic remote transport contract and error classification for the
 * offline-first SyncEngine.
 *
 * Rules (see AGENTS.md):
 * - Zero D&D hardcoding.
 * - Zero direct Supabase SDK dependency; concrete adapters (e.g. Supabase)
 *   implement `SyncRemoteTransport` outside the engine.
 */
import type {
    DehydratedCharacterBundle,
    LocalNoteRow,
    LocalRosterLink,
} from "@/lib/localDb";
import type { GameEvent, RollLogEntry } from "@/lib/sync/events";

/* -------------------------------------------------------------------------- */
/* Transport payloads                                                          */
/* -------------------------------------------------------------------------- */

export type RemoteNoteConflictRow = LocalNoteRow;

export type PushEventResult =
    | { status: "applied" | "duplicate"; seq: number; version: number }
    | {
          status: "conflict";
          version: number;
          conflictRow: RemoteNoteConflictRow;
      };

export interface PushRollResult {
    status: "applied" | "duplicate";
    seq: number;
}

export interface PullChangesParams {
    afterEventSeq: number;
    afterRollSeq: number;
    campaignId?: string | null;
    sessionId?: string | null;
}

export interface RemotePulledEvent {
    seq: number;
    event: GameEvent;
    serverCreatedAt: string;
}

export interface PullChangesResult {
    events: RemotePulledEvent[];
    rolls: RollLogEntry[];
    snapshots: DehydratedCharacterBundle[];
    deletedCharacterIds: string[];
    maxEventSeq: number;
    maxRollSeq: number;
    /**
     * Seats on non-solo campaigns the caller can read. Absent or failed
     * queries must not prune local characters.
     */
    rosterLinks?: LocalRosterLink[];
    rosterQuerySucceeded?: boolean;
}

export interface SyncRemoteTransport {
    pushEvent(event: GameEvent): Promise<PushEventResult>;
    pushRoll(entry: RollLogEntry): Promise<PushRollResult>;
    pullChangesSince(params: PullChangesParams): Promise<PullChangesResult>;
    upsertCharacterBuild?(
        bundle: DehydratedCharacterBundle
    ): Promise<{ version: number }>;
}

/* -------------------------------------------------------------------------- */
/* Error classification                                                        */
/* -------------------------------------------------------------------------- */

/**
 * SQLSTATE / PostgREST error codes that represent permanent validation,
 * authorization, or referential integrity failures and must never be retried.
 */
export const PERMANENT_SYNC_ERROR_CODES: ReadonlySet<string> = new Set([
    "42501", // insufficient_privilege / RLS violation
    "22023", // invalid_parameter_value
    "P0002", // no_data_found
    "23505", // unique_violation
    "23503", // foreign_key_violation
    "23514", // check_violation
    "22P02", // invalid_text_representation
]);

/** HTTP status codes that represent permanent client/domain rejections. */
export const PERMANENT_HTTP_STATUSES: ReadonlySet<number> = new Set([
    400, 403, 404, 422,
]);

function isPermanentCodeOrStatus(code?: string, status?: number): boolean {
    if (code !== undefined && PERMANENT_SYNC_ERROR_CODES.has(code)) {
        return true;
    }
    if (status !== undefined && PERMANENT_HTTP_STATUSES.has(status)) {
        return true;
    }
    return false;
}

export interface SyncTransportErrorOptions {
    code?: string;
    status?: number;
    retryable?: boolean;
    cause?: unknown;
}

export class SyncTransportError extends Error {
    readonly code?: string;
    readonly status?: number;
    readonly retryable: boolean;

    constructor(message: string, options: SyncTransportErrorOptions = {}) {
        super(
            message,
            options.cause !== undefined ? { cause: options.cause } : undefined
        );
        this.name = "SyncTransportError";
        this.code = options.code;
        this.status = options.status;
        this.retryable =
            options.retryable !== undefined
                ? options.retryable
                : !isPermanentCodeOrStatus(options.code, options.status);
    }
}

export interface ClassifiedSyncError {
    retryable: boolean;
    message: string;
    code?: string;
    status?: number;
}

/**
 * Classifies any thrown transport error into retryable (transient) vs
 * permanent. Unknown/network errors and HTTP 401/408/429/5xx default to
 * `retryable: true` so temporary outages never drop user mutations.
 */
export function classifySyncError(error: unknown): ClassifiedSyncError {
    if (error instanceof SyncTransportError) {
        return {
            retryable: error.retryable,
            message: error.message || "Sync transport error",
            ...(error.code !== undefined ? { code: error.code } : {}),
            ...(error.status !== undefined ? { status: error.status } : {}),
        };
    }

    if (error !== null && typeof error === "object") {
        const record = error as Record<string, unknown>;
        const code =
            typeof record.code === "string" && record.code.length > 0
                ? record.code
                : undefined;
        const rawStatus =
            typeof record.status === "number"
                ? record.status
                : typeof record.statusCode === "number"
                  ? record.statusCode
                  : undefined;
        const status =
            rawStatus !== undefined && Number.isFinite(rawStatus)
                ? rawStatus
                : undefined;
        const message =
            typeof record.message === "string" && record.message.length > 0
                ? record.message
                : error instanceof Error && error.message
                  ? error.message
                  : "Sync error";

        const retryable =
            typeof record.retryable === "boolean"
                ? record.retryable
                : !isPermanentCodeOrStatus(code, status);

        return {
            retryable,
            message,
            ...(code !== undefined ? { code } : {}),
            ...(status !== undefined ? { status } : {}),
        };
    }

    if (typeof error === "string" && error.length > 0) {
        return { retryable: true, message: error };
    }

    return { retryable: true, message: "Unknown sync error" };
}

export function isTransientSyncError(error: unknown): boolean {
    return classifySyncError(error).retryable;
}
