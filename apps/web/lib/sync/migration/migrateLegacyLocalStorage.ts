/**
 * One-shot import of the pre-Dexie `character-storage` (`localStorage`,
 * Zustand `persist`) payload into the guest Dexie namespace.
 *
 * Rules (see AGENTS.md):
 * - System-agnostic: systems are validated against the preset registry, never
 *   against a named system.
 * - Rollback safety: the legacy `character-storage` key is NEVER deleted or
 *   overwritten. Only a separate marker key is written.
 * - Idempotent: guarded by `syncMeta.legacyMigratedAt`, by a secondary
 *   `localStorage` marker and, as a last line of defense, by skipping ids that
 *   already exist in `db.characters` (even tombstoned ones).
 * - Atomic: every row, the lifecycle barrier events and the `legacyMigratedAt`
 *   stamp are written in ONE Dexie transaction.
 * - Never throws for bad data: corrupt JSON / invalid entries are reported via
 *   the result and the markers are still stamped so a broken payload is not
 *   re-parsed on every boot.
 */
import { presets } from "@/presets";
import { loadStoredCharacter } from "@/lib/character/buildCharacter";
import { normalizeStoredCharacter } from "@/lib/character/characterAdapter";
import type { StoredCharacter } from "@/lib/character/storedCharacter";
import {
    GUEST_NAMESPACE,
    SYNC_META_KEY,
    characterStateTables,
    dehydrateStoredCharacter,
    getOrCreateSyncMeta,
    replaceCharacterSnapshotInTx,
    requestPersistentBrowserStorage,
    type LocalEventRow,
    type RpvLocalDb,
} from "@/lib/localDb";

export const LEGACY_LOCAL_STORAGE_KEY = "character-storage";
export const LEGACY_MIGRATION_MARKER_KEY = "rpv-character-storage-migrated-v1";

/** The slice of the Web Storage API this module needs (eases testing). */
export type LegacyStorageLike = Pick<Storage, "getItem" | "setItem">;

export interface MigrateLegacyOptions {
    /** Re-import even when already stamped (existing ids are still skipped). */
    force?: boolean;
    /** ISO-8601 write time. Defaults to `new Date().toISOString()`. */
    now?: string;
    /** Defaults to `globalThis.localStorage` (when accessible). */
    storage?: LegacyStorageLike | null;
}

export type MigrateLegacyStatus =
    | "migrated"
    | "already_migrated"
    | "empty"
    | "corrupt";

export interface MigrateLegacyResult {
    status: MigrateLegacyStatus;
    migratedCount: number;
    skippedCount: number;
    migratedIds: string[];
}

function result(
    status: MigrateLegacyStatus,
    partial: Partial<Omit<MigrateLegacyResult, "status">> = {}
): MigrateLegacyResult {
    return {
        status,
        migratedCount: 0,
        skippedCount: 0,
        migratedIds: [],
        ...partial,
    };
}

function resolveStorage(
    explicit: LegacyStorageLike | null | undefined
): LegacyStorageLike | null {
    if (explicit !== undefined) return explicit;
    try {
        return typeof localStorage === "undefined" ? null : localStorage;
    } catch {
        // Access can throw (privacy mode / sandboxed iframes).
        return null;
    }
}

function safeGetItem(
    storage: LegacyStorageLike | null,
    key: string
): string | null {
    if (!storage) return null;
    try {
        return storage.getItem(key);
    } catch {
        return null;
    }
}

function stampMarker(storage: LegacyStorageLike | null, now: string): void {
    if (!storage) return;
    try {
        storage.setItem(LEGACY_MIGRATION_MARKER_KEY, now);
    } catch {
        // Quota / privacy mode: the Dexie stamp is the primary guard.
    }
}

/** Extracts the character list from the supported legacy shapes. */
function extractLegacyEntries(parsed: unknown): unknown[] | "invalid" {
    if (Array.isArray(parsed)) return parsed;
    if (parsed === null || typeof parsed !== "object") return "invalid";

    const record = parsed as Record<string, unknown>;
    const state = record.state;
    if (state !== null && typeof state === "object") {
        const characters = (state as Record<string, unknown>).characters;
        if (Array.isArray(characters)) return characters;
        if (characters === undefined) return [];
        return "invalid";
    }
    if (Array.isArray(record.characters)) return record.characters;
    if ("state" in record || "characters" in record) return "invalid";
    return [];
}

/**
 * Normalizes one raw entry. Returns `null` for invalid / unknown-system
 * entries so valid siblings are never aborted.
 */
function normalizeLegacyEntry(entry: unknown): StoredCharacter | null {
    if (entry === null || typeof entry !== "object" || Array.isArray(entry)) {
        return null;
    }
    const rawId = (entry as { id?: unknown }).id;
    if (typeof rawId !== "string" || rawId.trim() === "") return null;

    try {
        const normalized = normalizeStoredCharacter(entry);
        if (!Object.prototype.hasOwnProperty.call(presets, normalized.system)) {
            return null;
        }
        const loaded = loadStoredCharacter(normalized);

        // Rebuilds reset a few live values; re-inject what the user had.
        const legacyHp = normalized.resources?.hp;
        return {
            ...loaded,
            language: normalized.language ?? loaded.language,
            resources: {
                ...loaded.resources,
                ...(typeof legacyHp === "number" && Number.isFinite(legacyHp)
                    ? { hp: Math.max(0, Math.floor(legacyHp)) }
                    : {}),
            },
            notes: loaded.notes ?? normalized.notes,
            session: loaded.session ?? normalized.session,
        };
    } catch {
        return null;
    }
}

export async function migrateLegacyLocalStorage(
    db: RpvLocalDb,
    options: MigrateLegacyOptions = {}
): Promise<MigrateLegacyResult> {
    const now = options.now ?? new Date().toISOString();
    const storage = resolveStorage(options.storage);

    if (!options.force) {
        const meta = await db.syncMeta.get(SYNC_META_KEY);
        if (meta?.legacyMigratedAt || safeGetItem(storage, LEGACY_MIGRATION_MARKER_KEY)) {
            return result("already_migrated");
        }
    }

    const stampOnly = async (
        status: "empty" | "corrupt"
    ): Promise<MigrateLegacyResult> => {
        await db.transaction("rw", db.syncMeta, async () => {
            const meta = await getOrCreateSyncMeta(db);
            await db.syncMeta.put({ ...meta, legacyMigratedAt: now });
        });
        stampMarker(storage, now);
        return result(status);
    };

    const raw = safeGetItem(storage, LEGACY_LOCAL_STORAGE_KEY);
    if (raw === null || raw.trim() === "") {
        return stampOnly("empty");
    }

    let entries: unknown[] | "invalid";
    try {
        entries = extractLegacyEntries(JSON.parse(raw));
    } catch {
        entries = "invalid";
    }
    if (entries === "invalid") {
        return stampOnly("corrupt");
    }
    if (entries.length === 0) {
        return stampOnly("empty");
    }

    const candidates: StoredCharacter[] = [];
    const seen = new Set<string>();
    let skippedCount = 0;
    for (const entry of entries) {
        const normalized = normalizeLegacyEntry(entry);
        if (!normalized || seen.has(normalized.id)) {
            skippedCount += 1;
            continue;
        }
        seen.add(normalized.id);
        candidates.push(normalized);
    }

    const migratedIds: string[] = [];
    await db.transaction(
        "rw",
        [...characterStateTables(db), db.localEvents, db.syncMeta],
        async () => {
            const meta = await getOrCreateSyncMeta(db);

            for (const character of candidates) {
                // Includes tombstones: a deleted character is never revived.
                const existing = await db.characters.get(character.id);
                if (existing) {
                    skippedCount += 1;
                    continue;
                }

                const bundle = dehydrateStoredCharacter(character, {
                    ownerId: GUEST_NAMESPACE,
                    actorId: GUEST_NAMESPACE,
                    now,
                    campaignId: null,
                    sessionId: null,
                });
                await replaceCharacterSnapshotInTx(db, bundle);

                // Lifecycle barrier: nothing before the import can be undone.
                const barrier: LocalEventRow = {
                    id: globalThis.crypto.randomUUID(),
                    campaignId: null,
                    sessionId: null,
                    characterId: character.id,
                    actorId: GUEST_NAMESPACE,
                    deviceId: meta.deviceId,
                    baseVersion: 0,
                    clientCreatedAt: now,
                    type: "CHARACTER_CREATED",
                    payload: {
                        characterType: character.type,
                        system: character.system,
                        locale: character.language,
                        formData: {},
                    },
                    undoneByEventId: null,
                };
                await db.localEvents.add(barrier);
                migratedIds.push(character.id);
            }

            await db.syncMeta.put({ ...meta, legacyMigratedAt: now });
        }
    );

    stampMarker(storage, now);
    if (migratedIds.length > 0) {
        void requestPersistentBrowserStorage();
    }

    return result("migrated", {
        migratedCount: migratedIds.length,
        skippedCount,
        migratedIds,
    });
}
