/**
 * Atomic local writes: state tables + event log + outbox in ONE Dexie
 * transaction, so a crash can never leave a half-applied mutation behind.
 *
 * IMPORTANT: everything awaited inside `db.transaction(...)` must be a Dexie
 * promise. All domain / projection calls are synchronous; never `await`
 * anything else (fetch, timers, foreign promises) inside a transaction or
 * IndexedDB will auto-commit it early.
 */
import Dexie from "dexie";
import type { Locale } from "@rpv/domain";
import type { StoredCharacter } from "@/lib/character/storedCharacter";
import {
    enrichEventForServer,
    findNextUndoableEvent,
    projectGameEvent,
    type GameEvent,
    type InversePatch,
    type RollLogEntry,
} from "@/lib/sync/events";
import {
    GUEST_NAMESPACE,
    MAX_LOCAL_ROLL_LOGS,
    OUTBOX_STATUS_PENDING,
    type GameEventOutboxItem,
    type LocalEventRow,
    type LocalNoteRow,
    type LocalRollLogRow,
    type OutboxItem,
    type RollLogOutboxItem,
    type RpvLocalDb,
} from "./appDb";
import {
    characterStateTables,
    dehydrateStoredCharacter,
    hydrateStoredCharacter,
    readCharacterBundle,
    type DehydratedCharacterBundle,
} from "./characterHydration";
import { deepEqual } from "./deepEqual";

/* -------------------------------------------------------------------------- */
/* Types                                                                       */
/* -------------------------------------------------------------------------- */

export type CommitLocalGameEventInput = {
    event: GameEvent;
    /** Content locale used when the projection needs to rebuild. */
    locale?: Locale;
    /** ISO-8601 write time. Defaults to `new Date().toISOString()`. */
    now?: string;
    /**
     * Test hook, invoked synchronously right before the transaction exits.
     * Throwing from it must roll back every write.
     */
    __beforeCommitForTests?: () => void;
};

export type CommitLocalGameEventStatus =
    | "applied"
    | "duplicate"
    | "rejected"
    | "noop";

export type CommitLocalGameEventResult = {
    status: CommitLocalGameEventStatus;
    /** `true` only when `status === "applied"`. */
    applied: boolean;
    /** The event as persisted (stamped + enriched) when applied. */
    event: GameEvent;
    /** Resulting character (`null` when deleted / missing). */
    character: StoredCharacter | null;
    inversePatch: InversePatch;
    reason?: string;
    /** Local event-log order of the stored event (applied only). */
    localSeq?: number;
    /** Outbox FIFO order (applied, non-guest namespaces only). */
    outboxSeq?: number;
};

export type CommitLocalRollLogOptions = {
    now?: string;
    /** Test hook, see {@link CommitLocalGameEventInput.__beforeCommitForTests}. */
    __beforeCommitForTests?: () => void;
};

export type CommitLocalRollLogResult = {
    status: "applied" | "duplicate";
    applied: boolean;
    row: LocalRollLogRow | null;
    outboxSeq?: number;
};

const NOOP: InversePatch = { kind: "noop" };

function isGuest(db: RpvLocalDb): boolean {
    return db.namespace === GUEST_NAMESPACE;
}

function stripLocalFields(row: LocalEventRow): GameEvent {
    const event: Partial<LocalEventRow> = { ...row };
    delete event.localSeq;
    delete event.undoneByEventId;
    return event as GameEvent;
}

/* -------------------------------------------------------------------------- */
/* Version bookkeeping (mirrors `apply_game_event`)                            */
/* -------------------------------------------------------------------------- */

function noteContentChanged(a: LocalNoteRow, b: LocalNoteRow): boolean {
    return (
        a.body !== b.body ||
        a.visibility !== b.visibility ||
        a.color !== b.color ||
        a.deletedAt !== b.deletedAt ||
        a.createdAt !== b.createdAt ||
        a.updatedAt !== b.updatedAt
    );
}

function inventoryContentChanged(
    a: DehydratedCharacterBundle["inventoryRow"],
    b: DehydratedCharacterBundle["inventoryRow"]
): boolean {
    return (
        !deepEqual(a.bag, b.bag) ||
        !deepEqual(a.equipped, b.equipped) ||
        !deepEqual(a.equippedMulti, b.equippedMulti) ||
        !deepEqual(a.attuned, b.attuned) ||
        !deepEqual(a.currency, b.currency)
    );
}

/**
 * Server version semantics:
 * - characters: `+1` on build update / delete.
 * - inventory: `+1` whenever inventory or wallet is written.
 * - session state: `+1` on every non-lifecycle event.
 * - notes: `1` on insert, `+1` on every change (including tombstoning and
 *   resurrection).
 */
function applyVersionBumps(
    existing: DehydratedCharacterBundle,
    next: DehydratedCharacterBundle,
    event: GameEvent,
    now: string
): DehydratedCharacterBundle {
    const isBuild = event.type === "CHARACTER_BUILD_UPDATED";
    const isLifecycle =
        isBuild ||
        event.type === "CHARACTER_CREATED" ||
        event.type === "CHARACTER_DELETED";

    const characterRow = isBuild
        ? {
              ...next.characterRow,
              version: existing.characterRow.version + 1,
              updatedAt: now,
          }
        : next.characterRow;

    let inventoryRow = next.inventoryRow;
    const inventoryBumps = isBuild
        ? 1 + (next.inventoryRow.currency !== null ? 1 : 0)
        : inventoryContentChanged(existing.inventoryRow, next.inventoryRow)
          ? 1
          : 0;
    if (inventoryBumps > 0) {
        inventoryRow = {
            ...inventoryRow,
            version: existing.inventoryRow.version + inventoryBumps,
            updatedAt: now,
        };
    }

    const sessionStateRow = isLifecycle
        ? next.sessionStateRow
        : {
              ...next.sessionStateRow,
              version: existing.sessionStateRow.version + 1,
              updatedAt: now,
          };

    const previousNotes = new Map(existing.noteRows.map((row) => [row.id, row]));
    const noteRows = next.noteRows.map((row) => {
        const previous = previousNotes.get(row.id);
        if (!previous) return { ...row, version: 1 };
        return {
            ...row,
            version: noteContentChanged(previous, row)
                ? previous.version + 1
                : previous.version,
        };
    });

    return { ...next, characterRow, inventoryRow, sessionStateRow, noteRows };
}

/* -------------------------------------------------------------------------- */
/* Persisting a bundle                                                         */
/* -------------------------------------------------------------------------- */

async function persistBundle(
    db: RpvLocalDb,
    existing: DehydratedCharacterBundle | null,
    next: DehydratedCharacterBundle,
    options: { deleteStaleResources: boolean }
): Promise<void> {
    const characterId = next.characterRow.id;

    if (!existing || !deepEqual(existing.characterRow, next.characterRow)) {
        await db.characters.put(next.characterRow);
    }
    if (!existing || !deepEqual(existing.inventoryRow, next.inventoryRow)) {
        await db.inventories.put(next.inventoryRow);
    }
    if (
        !existing ||
        !deepEqual(existing.sessionStateRow, next.sessionStateRow)
    ) {
        await db.sessionStates.put(next.sessionStateRow);
    }

    // Resources: upsert changed pools; drop stale refs only on rebuilds.
    const previousResources = new Map(
        (existing?.resourceRows ?? []).map((row) => [row.resourceRef, row])
    );
    const nextRefs = new Set(next.resourceRows.map((row) => row.resourceRef));
    const resourceUpserts = next.resourceRows.filter((row) => {
        const previous = previousResources.get(row.resourceRef);
        return !previous || !deepEqual(previous, row);
    });
    if (resourceUpserts.length > 0) {
        await db.resources.bulkPut(resourceUpserts);
    }
    if (options.deleteStaleResources) {
        const stale = [...previousResources.keys()]
            .filter((ref) => !nextRefs.has(ref))
            .map((ref) => [characterId, ref] as [string, string]);
        if (stale.length > 0) {
            await db.resources.bulkDelete(stale);
        }
    }

    // Conditions: add new slugs, remove vanished ones.
    const previousConditions = new Map(
        (existing?.conditionRows ?? []).map((row) => [row.conditionSlug, row])
    );
    const nextSlugs = new Set(next.conditionRows.map((row) => row.conditionSlug));
    const conditionUpserts = next.conditionRows.filter((row) => {
        const previous = previousConditions.get(row.conditionSlug);
        return !previous || !deepEqual(previous, row);
    });
    if (conditionUpserts.length > 0) {
        await db.conditions.bulkPut(conditionUpserts);
    }
    const staleConditions = [...previousConditions.keys()]
        .filter((slug) => !nextSlugs.has(slug))
        .map((slug) => [characterId, slug] as [string, string]);
    if (staleConditions.length > 0) {
        await db.conditions.bulkDelete(staleConditions);
    }

    // Notes: never deleted (tombstones must survive so deletes can sync).
    const previousNotes = new Map(
        (existing?.noteRows ?? []).map((row) => [row.id, row])
    );
    const noteUpserts = next.noteRows.filter((row) => {
        const previous = previousNotes.get(row.id);
        return !previous || !deepEqual(previous, row);
    });
    if (noteUpserts.length > 0) {
        await db.notes.bulkPut(noteUpserts);
    }
}

/* -------------------------------------------------------------------------- */
/* commitLocalGameEvent                                                        */
/* -------------------------------------------------------------------------- */

export function commitLocalGameEvent(
    db: RpvLocalDb,
    input: CommitLocalGameEventInput
): Promise<CommitLocalGameEventResult> {
    const now = input.now ?? new Date().toISOString();
    const inputEvent = stripLocalFields(input.event as LocalEventRow);

    return db.transaction(
        "rw",
        [...characterStateTables(db), db.localEvents, db.outbox],
        async (): Promise<CommitLocalGameEventResult> => {
            const characterId = inputEvent.characterId;

            const loadCurrent = async () => {
                const bundle = await readCharacterBundle(db, characterId);
                return {
                    bundle,
                    character: bundle ? hydrateStoredCharacter(bundle) : null,
                };
            };

            // 1) Idempotency.
            const duplicate = await db.localEvents
                .where("id")
                .equals(inputEvent.id)
                .first();
            if (duplicate) {
                const { character } = await loadCurrent();
                return {
                    status: "duplicate",
                    applied: false,
                    event: stripLocalFields(duplicate),
                    character,
                    inversePatch: NOOP,
                    reason: "duplicate_event",
                };
            }

            // 2) Current state.
            const { bundle: existing, character: currentCharacter } =
                await loadCurrent();

            if (inputEvent.type === "CHARACTER_CREATED" && existing) {
                return {
                    status: "rejected",
                    applied: false,
                    event: inputEvent,
                    character: currentCharacter,
                    inversePatch: NOOP,
                    reason: "character_exists",
                };
            }

            // 3) Auto-stamp optimistic-concurrency version for note upserts.
            let workingEvent: GameEvent = inputEvent;
            if (
                inputEvent.type === "NOTE_UPSERTED" &&
                inputEvent.payload.baseVersion === undefined &&
                existing
            ) {
                const noteId = inputEvent.payload.note.id;
                const existingNote = existing.noteRows.find(
                    (row) => row.id === noteId
                );
                if (existingNote && existingNote.deletedAt === null) {
                    workingEvent = {
                        ...inputEvent,
                        payload: {
                            ...inputEvent.payload,
                            baseVersion: existingNote.version,
                        },
                    };
                }
            }

            // 4) Project (pure, synchronous).
            const projected = projectGameEvent(
                currentCharacter,
                workingEvent,
                undefined,
                { locale: input.locale }
            );
            if (!projected.applied) {
                return {
                    status:
                        projected.status === "duplicate"
                            ? "duplicate"
                            : projected.status,
                    applied: false,
                    event: workingEvent,
                    character: currentCharacter,
                    inversePatch: projected.inversePatch,
                    reason: projected.reason,
                };
            }

            // 5) Enrich for the server (hints + inverse patch + snapshots).
            let storedEvent: GameEvent = enrichEventForServer(
                currentCharacter,
                workingEvent,
                { locale: input.locale }
            );
            if (!storedEvent.inversePatch) {
                storedEvent = {
                    ...storedEvent,
                    inversePatch: projected.inversePatch,
                } as GameEvent;
            }
            if (
                (storedEvent.type === "CHARACTER_CREATED" ||
                    storedEvent.type === "CHARACTER_BUILD_UPDATED") &&
                !storedEvent.payload.snapshot &&
                projected.character
            ) {
                storedEvent = {
                    ...storedEvent,
                    payload: {
                        ...storedEvent.payload,
                        snapshot: projected.character,
                    },
                } as GameEvent;
            }

            // 6) Persist normalized state.
            if (storedEvent.type === "CHARACTER_DELETED") {
                if (!existing) {
                    throw new Error(
                        `commitLocalGameEvent: character ${characterId} vanished mid-transaction`
                    );
                }
                await db.characters.put({
                    ...existing.characterRow,
                    deletedAt: storedEvent.payload.deletedAt,
                    version: existing.characterRow.version + 1,
                    updatedAt: now,
                });
            } else if (projected.character) {
                const dehydrated = dehydrateStoredCharacter(
                    projected.character,
                    {
                        ownerId: storedEvent.actorId,
                        actorId: storedEvent.actorId,
                        now,
                        campaignId: existing ? undefined : storedEvent.campaignId,
                        sessionId: existing ? undefined : storedEvent.sessionId,
                        existing,
                    }
                );
                const next = existing
                    ? applyVersionBumps(existing, dehydrated, storedEvent, now)
                    : dehydrated;
                await persistBundle(db, existing, next, {
                    deleteStaleResources:
                        storedEvent.type === "CHARACTER_BUILD_UPDATED",
                });
            }

            // 7) Append to the event log (+ mark undone target).
            const localSeq = await db.localEvents.add({
                ...storedEvent,
                undoneByEventId: null,
            } as LocalEventRow);
            if (storedEvent.type === "UNDO_APPLIED") {
                await db.localEvents
                    .where("id")
                    .equals(storedEvent.payload.targetEventId)
                    .modify({ undoneByEventId: storedEvent.id });
            }

            // 8) Outbox (authenticated namespaces only).
            let outboxSeq: number | undefined;
            if (!isGuest(db)) {
                const item: GameEventOutboxItem = {
                    id: storedEvent.id,
                    kind: "game_event",
                    characterId: storedEvent.characterId,
                    event: storedEvent,
                    status: OUTBOX_STATUS_PENDING,
                    attempts: 0,
                    nextRetryAt: null,
                    lastError: null,
                    createdAt: now,
                };
                outboxSeq = await db.outbox.add(item);
            }

            input.__beforeCommitForTests?.();

            return {
                status: "applied",
                applied: true,
                event: storedEvent,
                character: projected.character,
                inversePatch: storedEvent.inversePatch ?? projected.inversePatch,
                localSeq,
                outboxSeq,
            };
        }
    );
}

/* -------------------------------------------------------------------------- */
/* commitLocalRollLog                                                          */
/* -------------------------------------------------------------------------- */

export function commitLocalRollLog(
    db: RpvLocalDb,
    entry: RollLogEntry,
    options: CommitLocalRollLogOptions = {}
): Promise<CommitLocalRollLogResult> {
    const now = options.now ?? new Date().toISOString();

    return db.transaction(
        "rw",
        [db.rollLogs, db.outbox],
        async (): Promise<CommitLocalRollLogResult> => {
            // Idempotent on id. The outbox is checked as well because trimming
            // may already have evicted the local row of a queued roll.
            const [existingRow, queued] = await Promise.all([
                db.rollLogs.get(entry.id),
                db.outbox.where("id").equals(entry.id).first(),
            ]);
            if (existingRow || queued) {
                return {
                    status: "duplicate",
                    applied: false,
                    row: existingRow ?? null,
                };
            }

            // At most MAX_LOCAL_ROLL_LOGS (+1) rows live here, so a scan is cheap.
            const rows = await db.rollLogs.toArray();
            const localOrder =
                rows.reduce((max, row) => Math.max(max, row.localOrder), 0) + 1;

            const row: LocalRollLogRow = {
                ...entry,
                seq: entry.serverSeq ?? null,
                localOrder,
            };
            await db.rollLogs.add(row);

            // Trim local history. The outbox is never touched: unsynced rolls
            // survive eviction from the local cache.
            const overflow = [...rows, row]
                .sort((a, b) => b.localOrder - a.localOrder)
                .slice(MAX_LOCAL_ROLL_LOGS);
            if (overflow.length > 0) {
                await db.rollLogs.bulkDelete(overflow.map((r) => r.id));
            }

            let outboxSeq: number | undefined;
            if (!isGuest(db)) {
                const item: RollLogOutboxItem = {
                    id: entry.id,
                    kind: "roll_log",
                    characterId: entry.characterId,
                    entry,
                    status: OUTBOX_STATUS_PENDING,
                    attempts: 0,
                    nextRetryAt: null,
                    lastError: null,
                    createdAt: now,
                };
                outboxSeq = await db.outbox.add(item);
            }

            options.__beforeCommitForTests?.();

            return { status: "applied", applied: true, row, outboxSeq };
        }
    );
}

/* -------------------------------------------------------------------------- */
/* Read helpers (undo, SyncEngine)                                             */
/* -------------------------------------------------------------------------- */

/** Local event history of one character, oldest → newest. */
export function getCharacterLocalEvents(
    db: RpvLocalDb,
    characterId: string
): Promise<LocalEventRow[]> {
    return db.localEvents
        .where("[characterId+localSeq]")
        .between([characterId, Dexie.minKey], [characterId, Dexie.maxKey])
        .toArray();
}

/** Next event `buildUndoEvent` can revert (see `findNextUndoableEvent`). */
export async function findNextUndoableLocalEvent(
    db: RpvLocalDb,
    characterId: string
): Promise<GameEvent | null> {
    const history = await getCharacterLocalEvents(db, characterId);
    const target = findNextUndoableEvent(history.map(stripLocalFields));
    return target;
}

/** Pending outbox items in strict FIFO order (`status = 0`). */
export function getPendingOutboxItems(db: RpvLocalDb): Promise<OutboxItem[]> {
    return db.outbox
        .where("[status+outboxSeq]")
        .between(
            [OUTBOX_STATUS_PENDING, Dexie.minKey],
            [OUTBOX_STATUS_PENDING, Dexie.maxKey]
        )
        .toArray();
}

/** Newest-first local roll history. */
export async function listRecentRollLogs(
    db: RpvLocalDb,
    limit: number = MAX_LOCAL_ROLL_LOGS
): Promise<LocalRollLogRow[]> {
    const rows = await db.rollLogs.toArray();
    return rows.sort((a, b) => b.localOrder - a.localOrder).slice(0, limit);
}

/* -------------------------------------------------------------------------- */
/* Snapshot replacement                                                        */
/* -------------------------------------------------------------------------- */

/**
 * Replaces every row of one character with `bundle` (used when pulling a
 * fresher server snapshot). Must run inside a transaction that includes the
 * six character-state tables.
 */
export async function replaceCharacterSnapshotInTx(
    db: RpvLocalDb,
    bundle: DehydratedCharacterBundle
): Promise<void> {
    if (!Dexie.currentTransaction) {
        throw new Error(
            "replaceCharacterSnapshotInTx must run inside a Dexie transaction"
        );
    }
    const characterId = bundle.characterRow.id;

    await db.characters.put(bundle.characterRow);
    await db.inventories.put(bundle.inventoryRow);
    await db.sessionStates.put(bundle.sessionStateRow);

    await db.resources.where("characterId").equals(characterId).delete();
    await db.conditions.where("characterId").equals(characterId).delete();
    await db.notes.where("characterId").equals(characterId).delete();

    if (bundle.resourceRows.length > 0) {
        await db.resources.bulkPut(bundle.resourceRows);
    }
    if (bundle.conditionRows.length > 0) {
        await db.conditions.bulkPut(bundle.conditionRows);
    }
    if (bundle.noteRows.length > 0) {
        await db.notes.bulkPut(bundle.noteRows);
    }
}

export function replaceCharacterSnapshot(
    db: RpvLocalDb,
    bundle: DehydratedCharacterBundle
): Promise<void> {
    return db.transaction("rw", characterStateTables(db), () =>
        replaceCharacterSnapshotInTx(db, bundle)
    );
}
