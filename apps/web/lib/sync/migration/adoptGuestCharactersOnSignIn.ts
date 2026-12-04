/**
 * Guest → account adoption.
 *
 * When a guest signs in, the characters they built offline (namespace
 * `guest`) are re-owned by the account and queued for sync, then removed from
 * the guest namespace so signing out / in never duplicates them.
 *
 * Crash safety (two transactions, user DB FIRST):
 *   1. `userDb` tx: re-create every guest character through
 *      `commitLocalGameEvent(CHARACTER_CREATED)` (state tables + undo barrier
 *      + outbox in one atomic step), then queue the guest roll logs so the
 *      outbox pushes `CHARACTER_CREATED` before any `roll_log` (FIFO).
 *   2. `guestDb` tx: clear exactly the adopted rows. `guestDb.syncMeta` is
 *      kept so `legacyMigratedAt` stays stamped.
 * A crash between the two leaves the data in both places (never lost); the
 * next adoption skips ids that already exist in `userDb`.
 *
 * System-agnostic: every slug / ref is opaque.
 */
import type { Locale } from "@rpv/domain";
import type { StoredCharacter } from "@/lib/character/storedCharacter";
import {
    characterStateTables,
    commitLocalGameEvent,
    commitLocalRollLog,
    getOrCreateSyncMeta,
    hydrateStoredCharacter,
    readCharacterBundle,
    type LocalRollLogRow,
    type RpvLocalDb,
} from "@/lib/localDb";
import type { GameEvent, RollLogEntry } from "@/lib/sync/events";
import {
    migrateLegacyLocalStorage,
    type LegacyStorageLike,
    type MigrateLegacyResult,
} from "./migrateLegacyLocalStorage";

export interface AdoptGuestCharactersOptions {
    guestDb: RpvLocalDb;
    userDb: RpvLocalDb;
    userId: string;
    campaignId: string | null;
    sessionId: string | null;
    /** ISO-8601 write time. Defaults to `new Date().toISOString()`. */
    now?: string;
    /** Forwarded to the legacy migration (defaults to `localStorage`). */
    storage?: LegacyStorageLike | null;
    /** Content locale used by the projection when it must rebuild. */
    locale?: Locale;
    /**
     * Test hook, invoked inside the `userDb` transaction right before it
     * exits. Throwing from it must roll back the whole adoption.
     */
    __beforeUserCommitForTests?: () => void;
}

export interface AdoptGuestCharactersResult {
    /** Outcome of the legacy `character-storage` migration that ran first. */
    legacy: MigrateLegacyResult;
    adoptedIds: string[];
    /** Guest ids that already exist in the user DB (left untouched). */
    skippedIds: string[];
    adoptedRollLogIds: string[];
}

function toRollLogEntry(
    row: LocalRollLogRow,
    userId: string,
    campaignId: string | null,
    sessionId: string | null
): RollLogEntry {
    const entry: Partial<LocalRollLogRow> = { ...row };
    delete entry.seq;
    delete entry.localOrder;
    delete entry.serverSeq;
    return {
        ...(entry as RollLogEntry),
        actorId: userId,
        campaignId,
        sessionId,
    };
}

export async function adoptGuestCharactersOnSignIn(
    options: AdoptGuestCharactersOptions
): Promise<AdoptGuestCharactersResult> {
    const { guestDb, userDb, userId, campaignId, sessionId } = options;
    const now = options.now ?? new Date().toISOString();

    const result: AdoptGuestCharactersResult = {
        legacy: await migrateLegacyLocalStorage(guestDb, {
            now,
            storage: options.storage,
        }),
        adoptedIds: [],
        skippedIds: [],
        adoptedRollLogIds: [],
    };

    if (guestDb.name === userDb.name) return result;

    /* Read the guest namespace ---------------------------------------- */
    const { guestChars, guestRolls } = await guestDb.transaction(
        "r",
        [...characterStateTables(guestDb), guestDb.rollLogs],
        async () => {
            const rows = await guestDb.characters
                .filter((row) => row.deletedAt === null)
                .toArray();
            rows.sort(
                (a, b) =>
                    a.createdAt.localeCompare(b.createdAt) ||
                    a.id.localeCompare(b.id)
            );
            const chars: StoredCharacter[] = [];
            for (const row of rows) {
                const bundle = await readCharacterBundle(guestDb, row.id);
                const stored = bundle ? hydrateStoredCharacter(bundle) : null;
                if (stored) chars.push(stored);
            }
            const rolls = await guestDb.rollLogs.toArray();
            rolls.sort((a, b) => a.localOrder - b.localOrder);
            return { guestChars: chars, guestRolls: rolls };
        }
    );

    if (guestChars.length === 0) return result;

    const userMeta = await getOrCreateSyncMeta(userDb);

    /* Transaction 1: user DB first ------------------------------------ */
    const adoptedIds: string[] = [];
    const skippedIds: string[] = [];
    const adoptedRollLogIds: string[] = [];

    await userDb.transaction(
        "rw",
        [
            ...characterStateTables(userDb),
            userDb.localEvents,
            userDb.outbox,
            userDb.rollLogs,
        ],
        async () => {
            for (const stored of guestChars) {
                // Includes tombstones: never resurrect a deleted character.
                if (await userDb.characters.get(stored.id)) {
                    skippedIds.push(stored.id);
                    continue;
                }

                const event: GameEvent = {
                    id: globalThis.crypto.randomUUID(),
                    campaignId,
                    sessionId,
                    characterId: stored.id,
                    actorId: userId,
                    deviceId: userMeta.deviceId,
                    baseVersion: 0,
                    clientCreatedAt: now,
                    type: "CHARACTER_CREATED",
                    payload: {
                        characterType: stored.type,
                        system: stored.system,
                        locale: stored.language,
                        formData: {},
                        snapshot: stored,
                    },
                };
                const committed = await commitLocalGameEvent(userDb, {
                    event,
                    now,
                    locale: options.locale ?? stored.language,
                });
                if (!committed.applied) {
                    throw new Error(
                        `adoptGuestCharactersOnSignIn: could not adopt ${stored.id} (${committed.reason ?? committed.status})`
                    );
                }
                adoptedIds.push(stored.id);
            }

            // Roll logs go AFTER the characters so the outbox (FIFO) pushes
            // `CHARACTER_CREATED` before any `roll_log` that references it.
            const adopted = new Set(adoptedIds);
            for (const row of guestRolls) {
                if (row.characterId !== null && !adopted.has(row.characterId)) {
                    continue;
                }
                const committed = await commitLocalRollLog(
                    userDb,
                    toRollLogEntry(row, userId, campaignId, sessionId),
                    { now }
                );
                if (committed.applied) adoptedRollLogIds.push(row.id);
            }

            options.__beforeUserCommitForTests?.();
        }
    );

    result.adoptedIds = adoptedIds;
    result.skippedIds = skippedIds;
    result.adoptedRollLogIds = adoptedRollLogIds;

    /* Transaction 2: guest DB only after the user DB committed -------- */
    if (adoptedIds.length > 0) {
        await guestDb.transaction(
            "rw",
            [
                ...characterStateTables(guestDb),
                guestDb.localEvents,
                guestDb.outbox,
                guestDb.rollLogs,
            ],
            async () => {
                await guestDb.characters.bulkDelete(adoptedIds);
                await guestDb.inventories.bulkDelete(adoptedIds);
                await guestDb.sessionStates.bulkDelete(adoptedIds);
                await guestDb.resources
                    .where("characterId")
                    .anyOf(adoptedIds)
                    .delete();
                await guestDb.conditions
                    .where("characterId")
                    .anyOf(adoptedIds)
                    .delete();
                await guestDb.notes
                    .where("characterId")
                    .anyOf(adoptedIds)
                    .delete();
                await guestDb.localEvents
                    .where("characterId")
                    .anyOf(adoptedIds)
                    .delete();
                await guestDb.outbox
                    .where("characterId")
                    .anyOf(adoptedIds)
                    .delete();
                if (adoptedRollLogIds.length > 0) {
                    await guestDb.rollLogs.bulkDelete(adoptedRollLogIds);
                }
                // `guestDb.syncMeta` is intentionally kept (legacyMigratedAt).
            }
        );
    }

    return result;
}
