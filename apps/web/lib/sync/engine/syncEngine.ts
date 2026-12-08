/**
 * Offline-first SyncEngine (Push, Pull with Watermarks, and Rebase).
 *
 * Rules (see AGENTS.md):
 * - 100% system-agnostic: zero D&D hardcoding, zero direct Supabase SDK import.
 *   All network I/O goes through `SyncRemoteTransport`.
 * - Single-flight serialization: concurrent sync/push/pull requests never
 *   overlap; mid-flight calls coalesce into one follow-up pass.
 * - Never `await` network I/O inside a Dexie transaction.
 * - Never advance pull watermarks (`lastPulledEventSeq`, `lastPulledRollSeq`)
 *   during push.
 */
import Dexie from "dexie";
import type { Locale } from "@rpv/domain";
import type {
    CharacterNote,
    StoredCharacter,
} from "@/lib/character/storedCharacter";
import {
    GUEST_NAMESPACE,
    MAX_LOCAL_ROLL_LOGS,
    OUTBOX_STATUS_FAILED,
    OUTBOX_STATUS_PENDING,
    SYNC_META_KEY,
    characterStateTables,
    dehydrateStoredCharacter,
    getOrCreateSyncMeta,
    hydrateStoredCharacter,
    deleteLocalCharacterRows,
    loadAllHydratedCharacters,
    replaceCharacterSnapshotInTx,
    type DehydratedCharacterBundle,
    type GameEventOutboxItem,
    type LocalEventRow,
    type LocalNoteRow,
    type LocalRollLogRow,
    type OutboxItem,
    type RpvLocalDb,
} from "@/lib/localDb";
import { deepEqual } from "@/lib/localDb/deepEqual";
import {
    rebasePendingEvents,
    type GameEvent,
    type GameEventOf,
} from "@/lib/sync/events";
import {
    useSyncStatusStore,
    type SyncStatusStoreApi,
} from "@/store/useSyncStatusStore";
import {
    classifySyncError,
    type PullChangesResult,
    type RemoteNoteConflictRow,
    type SyncRemoteTransport,
} from "./syncTransport.types";

/* -------------------------------------------------------------------------- */
/* Constants & pure helpers                                                    */
/* -------------------------------------------------------------------------- */

export const DEFAULT_BASE_BACKOFF_MS = 1_000;
export const DEFAULT_MAX_BACKOFF_MS = 30_000;

/**
 * Exponential backoff delay for retry attempt `attempts` (1-based).
 * Defaults produce: 1000, 2000, 4000, 8000, 16000, 30000, 30000...
 */
export function computeBackoffDelayMs(
    attempts: number,
    baseMs: number = DEFAULT_BASE_BACKOFF_MS,
    maxMs: number = DEFAULT_MAX_BACKOFF_MS
): number {
    const exp = Math.max(0, Math.floor(attempts) - 1);
    const delay = baseMs * Math.pow(2, exp);
    return Math.min(maxMs, delay);
}

/** Deterministic private note id for an optimistic-concurrency conflict copy. */
export function makeConflictCopyNoteId(conflictedEventId: string): string {
    return `conflict-${conflictedEventId}`;
}

/* -------------------------------------------------------------------------- */
/* Types                                                                       */
/* -------------------------------------------------------------------------- */

export type TimerHandle = ReturnType<typeof setTimeout>;

export interface SyncEngineOptions {
    db: RpvLocalDb;
    transport: SyncRemoteTransport | null;
    statusStore?: SyncStatusStoreApi;
    onCharactersChanged?: (characters: StoredCharacter[]) => void;
    /** Signed-in user id. Foreign characters outside the roster are pruned only when this is set. */
    actorId?: string;
    locale?: Locale;
    baseBackoffMs?: number;
    maxBackoffMs?: number;
    now?: () => string;
    nowMs?: () => number;
    createId?: () => string;
    isOnline?: () => boolean;
    scheduleTimer?: (fn: () => void, delayMs: number) => TimerHandle;
    clearTimer?: (handle: TimerHandle) => void;
}

export interface SyncActionOptions {
    ignoreBackoff?: boolean;
}

export interface PushResult {
    pushedEvents: number;
    pushedRolls: number;
    conflicts: number;
    failedPermanent: number;
    stoppedByBackoff: boolean;
    stoppedOffline: boolean;
    stoppedByTransientError: boolean;
    charactersMutated: boolean;
}

export interface PullResult {
    pulledEvents: number;
    pulledRolls: number;
    appliedSnapshots: number;
    rebasedCharacters: number;
    deletedCharacters: number;
    stoppedOffline: boolean;
    stoppedByError: boolean;
    charactersMutated: boolean;
}

export interface SyncCycleResult {
    skippedGuest: boolean;
    push: PushResult | null;
    pull: PullResult | null;
}

/* -------------------------------------------------------------------------- */
/* Internal helpers                                                            */
/* -------------------------------------------------------------------------- */

function getNextPendingOutboxItem(db: RpvLocalDb): Promise<OutboxItem | undefined> {
    return db.outbox
        .where("[status+outboxSeq]")
        .between(
            [OUTBOX_STATUS_PENDING, Dexie.minKey],
            [OUTBOX_STATUS_PENDING, Dexie.maxKey]
        )
        .first();
}

function getAllPendingOutboxItems(db: RpvLocalDb): Promise<OutboxItem[]> {
    return db.outbox
        .where("[status+outboxSeq]")
        .between(
            [OUTBOX_STATUS_PENDING, Dexie.minKey],
            [OUTBOX_STATUS_PENDING, Dexie.maxKey]
        )
        .toArray();
}

function countPendingOutboxItems(db: RpvLocalDb): Promise<number> {
    return db.outbox
        .where("[status+outboxSeq]")
        .between(
            [OUTBOX_STATUS_PENDING, Dexie.minKey],
            [OUTBOX_STATUS_PENDING, Dexie.maxKey]
        )
        .count();
}

async function deleteOutboxItemInTx(
    db: RpvLocalDb,
    item: OutboxItem
): Promise<void> {
    if (item.outboxSeq !== undefined) {
        await db.outbox.delete(item.outboxSeq);
    } else {
        await db.outbox.where("id").equals(item.id).delete();
    }
}

function isCharacterAggregateEvent(type: GameEvent["type"]): boolean {
    return (
        type === "CHARACTER_CREATED" ||
        type === "CHARACTER_BUILD_UPDATED" ||
        type === "CHARACTER_DELETED"
    );
}

function isInventoryAggregateEvent(type: GameEvent["type"]): boolean {
    return type === "INVENTORY_UPDATED" || type === "CURRENCY_SET";
}

function isNoteAggregateEvent(type: GameEvent["type"]): boolean {
    return type === "NOTE_UPSERTED" || type === "NOTE_DELETED";
}

function noteIdFromEvent(event: GameEvent): string | null {
    if (event.type === "NOTE_UPSERTED") return event.payload.note.id;
    if (event.type === "NOTE_DELETED") return event.payload.noteId;
    if (
        event.type === "UNDO_APPLIED" &&
        event.payload.inversePatch.kind === "note"
    ) {
        return event.payload.inversePatch.noteId;
    }
    return null;
}

function sortBy<T>(rows: readonly T[], key: (row: T) => string): T[] {
    return [...rows].sort((left, right) => key(left).localeCompare(key(right)));
}

/**
 * A pull that rewrites an unchanged snapshot still replaces the in-memory
 * character list. Anything that asks for another pull when that list changes
 * (the campaign sheet used to) then never settles. Compare before writing.
 */
async function localSnapshotMatches(
    db: RpvLocalDb,
    bundle: DehydratedCharacterBundle
): Promise<boolean> {
    const characterId = bundle.characterRow.id;
    const characterRow = await db.characters.get(characterId);
    const inventoryRow = await db.inventories.get(characterId);
    const sessionStateRow = await db.sessionStates.get(characterId);
    if (!characterRow || !inventoryRow || !sessionStateRow) return false;

    const resourceRows = await db.resources
        .where("characterId")
        .equals(characterId)
        .toArray();
    const conditionRows = await db.conditions
        .where("characterId")
        .equals(characterId)
        .toArray();
    const noteRows = await db.notes.where("characterId").equals(characterId).toArray();

    return (
        deepEqual(characterRow, bundle.characterRow) &&
        deepEqual(inventoryRow, bundle.inventoryRow) &&
        deepEqual(sessionStateRow, bundle.sessionStateRow) &&
        deepEqual(
            sortBy(resourceRows, (row) => row.resourceRef),
            sortBy(bundle.resourceRows, (row) => row.resourceRef)
        ) &&
        deepEqual(
            sortBy(conditionRows, (row) => row.conditionSlug),
            sortBy(bundle.conditionRows, (row) => row.conditionSlug)
        ) &&
        deepEqual(
            sortBy(noteRows, (row) => row.id),
            sortBy(bundle.noteRows, (row) => row.id)
        )
    );
}

/* -------------------------------------------------------------------------- */
/* SyncEngine                                                                  */
/* -------------------------------------------------------------------------- */

export class SyncEngine {
    private readonly db: RpvLocalDb;
    private readonly transport: SyncRemoteTransport | null;
    private readonly statusStore: SyncStatusStoreApi;
    private readonly onCharactersChanged?: (characters: StoredCharacter[]) => void;
    private readonly actorId: string | null;
    private readonly locale?: Locale;
    private readonly baseBackoffMs: number;
    private readonly maxBackoffMs: number;
    private readonly now: () => string;
    private readonly nowMs: () => number;
    private readonly createId: () => string;
    private readonly isOnline: () => boolean;
    private readonly scheduleTimer: (
        fn: () => void,
        delayMs: number
    ) => TimerHandle;
    private readonly clearTimer: (handle: TimerHandle) => void;

    private activePromise: Promise<SyncCycleResult> | null = null;
    private queuedPush = false;
    private queuedPull = false;
    private queuedIgnoreBackoff = false;
    private queuedWaiters: Array<(result: SyncCycleResult) => void> = [];

    private retryTimer: TimerHandle | null = null;
    private started = false;
    private disposed = false;

    private readonly handleOnline = (): void => {
        if (this.disposed || this.isGuestMode) return;
        this.cancelRetryTimer();
        void this.syncNow({ ignoreBackoff: true });
    };

    private readonly handleOffline = (): void => {
        if (this.disposed || this.isGuestMode) return;
        this.cancelRetryTimer();
        this.statusStore.getState().setMode("offline");
    };

    constructor(options: SyncEngineOptions) {
        this.db = options.db;
        this.transport = options.transport;
        this.statusStore = options.statusStore ?? useSyncStatusStore;
        this.onCharactersChanged = options.onCharactersChanged;
        this.actorId = options.actorId ?? null;
        this.locale = options.locale;
        this.baseBackoffMs = options.baseBackoffMs ?? DEFAULT_BASE_BACKOFF_MS;
        this.maxBackoffMs = options.maxBackoffMs ?? DEFAULT_MAX_BACKOFF_MS;

        if (options.now && options.nowMs) {
            this.now = options.now;
            this.nowMs = options.nowMs;
        } else if (options.nowMs) {
            this.nowMs = options.nowMs;
            this.now = () => new Date(this.nowMs()).toISOString();
        } else if (options.now) {
            this.now = options.now;
            this.nowMs = () => Date.parse(this.now());
        } else {
            this.nowMs = () => Date.now();
            this.now = () => new Date(this.nowMs()).toISOString();
        }

        this.createId =
            options.createId ?? (() => globalThis.crypto.randomUUID());
        this.isOnline =
            options.isOnline ??
            (() =>
                typeof navigator === "undefined"
                    ? true
                    : navigator.onLine !== false);
        this.scheduleTimer =
            options.scheduleTimer ?? ((fn, delayMs) => setTimeout(fn, delayMs));
        this.clearTimer =
            options.clearTimer ?? ((handle) => clearTimeout(handle));
    }

    get isGuestMode(): boolean {
        return this.transport === null || this.db.namespace === GUEST_NAMESPACE;
    }

    /* ---------------------------------------------------------------------- */
    /* Lifecycle                                                               */
    /* ---------------------------------------------------------------------- */

    start(): void {
        if (this.disposed || this.started) return;
        this.started = true;

        if (this.isGuestMode) {
            this.applyGuestStatus();
            return;
        }

        if (typeof window !== "undefined") {
            window.addEventListener("online", this.handleOnline);
            window.addEventListener("offline", this.handleOffline);
        }

        const currentMode = this.statusStore.getState().mode;
        if (currentMode === "guest") {
            this.statusStore
                .getState()
                .setMode(this.isOnline() ? "online" : "offline");
        }
    }

    stop(): void {
        if (this.started && typeof window !== "undefined") {
            window.removeEventListener("online", this.handleOnline);
            window.removeEventListener("offline", this.handleOffline);
        }
        this.started = false;
        this.cancelRetryTimer();
    }

    dispose(): void {
        if (this.disposed) return;
        this.disposed = true;
        this.stop();

        if (!this.activePromise && this.queuedWaiters.length > 0) {
            const waiters = this.queuedWaiters;
            this.queuedWaiters = [];
            this.queuedPush = false;
            this.queuedPull = false;
            this.queuedIgnoreBackoff = false;
            const empty: SyncCycleResult = {
                skippedGuest: this.isGuestMode,
                push: null,
                pull: null,
            };
            for (const resolve of waiters) resolve(empty);
        }
    }

    /* ---------------------------------------------------------------------- */
    /* Public triggers (single-flight serialized)                              */
    /* ---------------------------------------------------------------------- */

    syncNow(options: SyncActionOptions = {}): Promise<SyncCycleResult> {
        return this.enqueueCycle(true, true, options.ignoreBackoff ?? false);
    }

    push(options: SyncActionOptions = {}): Promise<SyncCycleResult> {
        return this.enqueueCycle(true, false, options.ignoreBackoff ?? false);
    }

    pull(): Promise<SyncCycleResult> {
        return this.enqueueCycle(false, true, false);
    }

    requestPush(options: SyncActionOptions = {}): Promise<SyncCycleResult> {
        return this.push(options);
    }

    requestPull(): Promise<SyncCycleResult> {
        return this.pull();
    }

    /* ---------------------------------------------------------------------- */
    /* Single-flight scheduler                                                 */
    /* ---------------------------------------------------------------------- */

    private applyGuestStatus(): SyncCycleResult {
        const store = this.statusStore.getState();
        store.setMode("guest");
        store.setPendingCount(0);
        store.setLastError(null);
        return { skippedGuest: true, push: null, pull: null };
    }

    private cancelRetryTimer(): void {
        if (this.retryTimer !== null) {
            this.clearTimer(this.retryTimer);
            this.retryTimer = null;
        }
    }

    private scheduleRetry(delayMs: number): void {
        this.cancelRetryTimer();
        if (this.disposed || this.isGuestMode || !this.isOnline()) return;
        const clampedDelay = Math.max(0, Math.ceil(delayMs));
        this.retryTimer = this.scheduleTimer(() => {
            this.retryTimer = null;
            if (!this.disposed) {
                void this.push();
            }
        }, clampedDelay);
    }

    private enqueueCycle(
        wantPush: boolean,
        wantPull: boolean,
        ignoreBackoff: boolean
    ): Promise<SyncCycleResult> {
        if (this.disposed) {
            return Promise.resolve({
                skippedGuest: this.isGuestMode,
                push: null,
                pull: null,
            });
        }

        if (this.isGuestMode) {
            return Promise.resolve(this.applyGuestStatus());
        }

        if (this.activePromise !== null) {
            this.queuedPush = this.queuedPush || wantPush;
            this.queuedPull = this.queuedPull || wantPull;
            this.queuedIgnoreBackoff =
                this.queuedIgnoreBackoff || ignoreBackoff;
            return new Promise<SyncCycleResult>((resolve) => {
                this.queuedWaiters.push(resolve);
            });
        }

        const run = this.executeCycle(wantPush, wantPull, ignoreBackoff);
        this.activePromise = run;

        return run.finally(() => {
            this.activePromise = null;

            const waiters = this.queuedWaiters;
            const nextPush = this.queuedPush;
            const nextPull = this.queuedPull;
            const nextIgnoreBackoff = this.queuedIgnoreBackoff;

            this.queuedWaiters = [];
            this.queuedPush = false;
            this.queuedPull = false;
            this.queuedIgnoreBackoff = false;

            if (this.disposed || (!nextPush && !nextPull)) {
                if (waiters.length > 0) {
                    const empty: SyncCycleResult = {
                        skippedGuest: this.isGuestMode,
                        push: null,
                        pull: null,
                    };
                    for (const resolve of waiters) resolve(empty);
                }
                return;
            }

            const followUp = this.enqueueCycle(
                nextPush,
                nextPull,
                nextIgnoreBackoff
            );
            void followUp.then((result) => {
                for (const resolve of waiters) resolve(result);
            });
        });
    }

    private async executeCycle(
        wantPush: boolean,
        wantPull: boolean,
        ignoreBackoff: boolean
    ): Promise<SyncCycleResult> {
        let pushResult: PushResult | null = null;
        let pullResult: PullResult | null = null;

        if (wantPush) {
            pushResult = await this.runPush(ignoreBackoff);
        }

        if (
            wantPull &&
            !this.disposed &&
            !(pushResult?.stoppedOffline || pushResult?.stoppedByTransientError)
        ) {
            pullResult = await this.runPull();
        }

        return {
            skippedGuest: false,
            push: pushResult,
            pull: pullResult,
        };
    }

    private async refreshPendingCount(): Promise<number> {
        const count = await countPendingOutboxItems(this.db);
        this.statusStore.getState().setPendingCount(count);
        return count;
    }

    /* ---------------------------------------------------------------------- */
    /* Push loop                                                               */
    /* ---------------------------------------------------------------------- */

    private async runPush(ignoreBackoff: boolean): Promise<PushResult> {
        const transport = this.transport;
        const result: PushResult = {
            pushedEvents: 0,
            pushedRolls: 0,
            conflicts: 0,
            failedPermanent: 0,
            stoppedByBackoff: false,
            stoppedOffline: false,
            stoppedByTransientError: false,
            charactersMutated: false,
        };

        if (!transport || this.disposed) {
            return result;
        }

        if (!this.isOnline()) {
            this.cancelRetryTimer();
            await this.refreshPendingCount();
            this.statusStore.getState().setMode("offline");
            result.stoppedOffline = true;
            return result;
        }

        this.cancelRetryTimer();
        this.statusStore.getState().setMode("syncing");
        await this.refreshPendingCount();

        while (!this.disposed) {
            if (!this.isOnline()) {
                this.cancelRetryTimer();
                this.statusStore.getState().setMode("offline");
                result.stoppedOffline = true;
                break;
            }

            const item = await getNextPendingOutboxItem(this.db);
            if (!item) {
                break;
            }

            if (!ignoreBackoff && item.nextRetryAt !== null) {
                const retryAtMs = Date.parse(item.nextRetryAt);
                const remainingMs = retryAtMs - this.nowMs();
                if (Number.isFinite(remainingMs) && remainingMs > 0) {
                    result.stoppedByBackoff = true;
                    this.scheduleRetry(remainingMs);
                    break;
                }
            }

            try {
                if (item.kind === "game_event") {
                    const res = await transport.pushEvent(item.event);
                    if (res.status === "conflict") {
                        await this.handleNoteConflict(
                            item,
                            res.version,
                            res.conflictRow
                        );
                        result.conflicts += 1;
                        result.charactersMutated = true;
                    } else {
                        await this.commitPushedGameEvent(
                            item,
                            res.seq,
                            res.version
                        );
                        result.pushedEvents += 1;
                    }
                } else {
                    const res = await transport.pushRoll(item.entry);
                    await this.commitPushedRoll(item, res.seq);
                    result.pushedRolls += 1;
                }

                await this.refreshPendingCount();
            } catch (err) {
                const classified = classifySyncError(err);

                if (!classified.retryable) {
                    await this.markOutboxItemFailed(item, classified.message);
                    result.failedPermanent += 1;
                    await this.refreshPendingCount();
                    continue;
                }

                const nextAttempts = item.attempts + 1;
                const delayMs = computeBackoffDelayMs(
                    nextAttempts,
                    this.baseBackoffMs,
                    this.maxBackoffMs
                );
                const nextRetryAt = new Date(
                    this.nowMs() + delayMs
                ).toISOString();

                await this.recordOutboxTransientFailure(
                    item,
                    nextAttempts,
                    nextRetryAt,
                    classified.message
                );

                result.stoppedByTransientError = true;
                const store = this.statusStore.getState();
                store.setLastError(classified.message);

                if (this.isOnline()) {
                    store.setMode("error");
                    this.scheduleRetry(delayMs);
                } else {
                    store.setMode("offline");
                    this.cancelRetryTimer();
                }
                break;
            }
        }

        await this.refreshPendingCount();

        if (result.charactersMutated && this.onCharactersChanged && !this.disposed) {
            const hydrated = await loadAllHydratedCharacters(this.db);
            this.onCharactersChanged(hydrated);
        }

        if (!result.stoppedOffline && !result.stoppedByTransientError) {
            const store = this.statusStore.getState();
            if (result.stoppedByBackoff) {
                // The attempt has not started. Leaving mode at "online" with
                // a non-zero pending count paints the badge as still syncing
                // for the whole backoff window.
                store.setMode(this.isOnline() ? "error" : "offline");
            } else {
                store.setLastError(null);
                store.setMode(this.isOnline() ? "online" : "offline");
            }
        }

        return result;
    }

    private commitPushedGameEvent(
        item: GameEventOutboxItem,
        seq: number,
        version: number
    ): Promise<void> {
        const event = item.event;
        const characterId = event.characterId;

        return this.db.transaction(
            "rw",
            [
                this.db.characters,
                this.db.inventories,
                this.db.sessionStates,
                this.db.notes,
                this.db.localEvents,
                this.db.outbox,
            ],
            async () => {
                await deleteOutboxItemInTx(this.db, item);

                // Stamp serverSeq on matching local event row (never touch syncMeta).
                const localEvent = await this.db.localEvents
                    .where("id")
                    .equals(event.id)
                    .first();
                if (localEvent && localEvent.localSeq !== undefined) {
                    await this.db.localEvents.update(localEvent.localSeq, {
                        serverSeq: seq,
                    });
                }

                // Update sessionState lastSeq (and version for session-state events).
                const sessionRow = await this.db.sessionStates.get(characterId);
                if (sessionRow) {
                    const nextLastSeq = Math.max(sessionRow.lastSeq, seq);
                    const isSessionAggregate =
                        !isCharacterAggregateEvent(event.type) &&
                        !isInventoryAggregateEvent(event.type) &&
                        !isNoteAggregateEvent(event.type);
                    await this.db.sessionStates.put({
                        ...sessionRow,
                        lastSeq: nextLastSeq,
                        version: isSessionAggregate
                            ? Math.max(sessionRow.version, version)
                            : sessionRow.version,
                    });
                }

                // Update aggregate version on the owning table.
                if (isCharacterAggregateEvent(event.type)) {
                    const charRow = await this.db.characters.get(characterId);
                    if (charRow) {
                        await this.db.characters.put({
                            ...charRow,
                            version: Math.max(charRow.version, version),
                        });
                    }
                } else if (isInventoryAggregateEvent(event.type)) {
                    const invRow = await this.db.inventories.get(characterId);
                    if (invRow) {
                        await this.db.inventories.put({
                            ...invRow,
                            version: Math.max(invRow.version, version),
                        });
                    }
                } else if (isNoteAggregateEvent(event.type)) {
                    const noteId = noteIdFromEvent(event);
                    if (noteId) {
                        const noteRow = await this.db.notes.get([
                            characterId,
                            noteId,
                        ]);
                        if (noteRow) {
                            await this.db.notes.put({
                                ...noteRow,
                                version: Math.max(noteRow.version, version),
                            });
                        }
                    }
                }
            }
        );
    }

    private async handleNoteConflict(
        item: GameEventOutboxItem,
        serverVersion: number,
        conflictRow: RemoteNoteConflictRow
    ): Promise<void> {
        const event = item.event;
        const characterId = event.characterId;
        const noteId =
            event.type === "NOTE_UPSERTED"
                ? event.payload.note.id
                : conflictRow.id;
        const conflictCopyNoteId = makeConflictCopyNoteId(event.id);
        const nowIso = this.now();
        const copyEventId = this.createId();

        let localBody =
            event.type === "NOTE_UPSERTED" ? event.payload.note.body : "";

        await this.db.transaction(
            "rw",
            [this.db.notes, this.db.outbox],
            async () => {
                // 1) Delete conflicted outbox item.
                await deleteOutboxItemInTx(this.db, item);

                // 2) Preserve local note body & color before adopting server row.
                const existingLocalNote = await this.db.notes.get([
                    characterId,
                    noteId,
                ]);
                if (event.type !== "NOTE_UPSERTED" && existingLocalNote) {
                    localBody = existingLocalNote.body;
                }
                const copyColor =
                    event.type === "NOTE_UPSERTED"
                        ? (event.payload.note.color ??
                          existingLocalNote?.color ??
                          null)
                        : (existingLocalNote?.color ?? null);

                // 3) Adopt authoritative server row & version.
                await this.db.notes.put(conflictRow);

                // 4) Persist private conflict copy locally.
                const copyRow: LocalNoteRow = {
                    characterId,
                    id: conflictCopyNoteId,
                    authorId: event.actorId,
                    body: localBody,
                    visibility: "private",
                    color: copyColor,
                    version: 1,
                    createdAt: nowIso,
                    updatedAt: nowIso,
                    deletedAt: null,
                };
                await this.db.notes.put(copyRow);

                // 5) Enqueue copyEvent into outbox ONLY (not localEvents, so Undo stays clean).
                const copyNote: CharacterNote = {
                    id: conflictCopyNoteId,
                    body: localBody,
                    createdAt: nowIso,
                    updatedAt: nowIso,
                    visibility: "private",
                    ...(copyColor !== null ? { color: copyColor } : {}),
                };
                const copyEvent: GameEventOf<"NOTE_UPSERTED"> = {
                    id: copyEventId,
                    campaignId: event.campaignId,
                    sessionId: event.sessionId,
                    characterId,
                    actorId: event.actorId,
                    deviceId: event.deviceId,
                    baseVersion: 0,
                    clientCreatedAt: nowIso,
                    type: "NOTE_UPSERTED",
                    payload: {
                        note: copyNote,
                    },
                };
                const copyOutboxItem: GameEventOutboxItem = {
                    id: copyEvent.id,
                    kind: "game_event",
                    characterId,
                    event: copyEvent,
                    status: OUTBOX_STATUS_PENDING,
                    attempts: 0,
                    nextRetryAt: null,
                    lastError: null,
                    createdAt: nowIso,
                };
                await this.db.outbox.add(copyOutboxItem);

                // 6) Stamp baseVersion: 0 on any remaining pending NOTE_UPSERTED
                //    items targeting the same (characterId, noteId) so chained
                //    stale edits cannot accidentally overwrite the server's newer version.
                const remaining = await getAllPendingOutboxItems(this.db);
                for (const pending of remaining) {
                    if (
                        pending.kind === "game_event" &&
                        pending.characterId === characterId &&
                        pending.event.type === "NOTE_UPSERTED" &&
                        pending.event.payload.note.id === noteId &&
                        pending.outboxSeq !== undefined
                    ) {
                        const stamped: GameEventOf<"NOTE_UPSERTED"> = {
                            ...pending.event,
                            payload: {
                                ...pending.event.payload,
                                baseVersion: 0,
                            },
                        };
                        await this.db.outbox.put({
                            ...pending,
                            event: stamped,
                        });
                    }
                }
            }
        );

        this.statusStore.getState().addConflict({
            id: event.id,
            kind: "note_conflict",
            characterId,
            noteId,
            conflictCopyNoteId,
            localBody,
            serverBody: conflictRow.body,
            serverVersion,
            detectedAt: nowIso,
        });
    }

    private commitPushedRoll(
        item: Extract<OutboxItem, { kind: "roll_log" }>,
        seq: number
    ): Promise<void> {
        return this.db.transaction(
            "rw",
            [this.db.rollLogs, this.db.outbox],
            async () => {
                await deleteOutboxItemInTx(this.db, item);

                const existing = await this.db.rollLogs.get(item.entry.id);
                if (existing) {
                    await this.db.rollLogs.put({
                        ...existing,
                        seq,
                        serverSeq: seq,
                    });
                }
            }
        );
    }

    private markOutboxItemFailed(
        item: OutboxItem,
        errorMessage: string
    ): Promise<void> {
        return this.db.transaction("rw", this.db.outbox, async () => {
            if (item.outboxSeq !== undefined) {
                await this.db.outbox.update(item.outboxSeq, {
                    status: OUTBOX_STATUS_FAILED,
                    lastError: errorMessage,
                    nextRetryAt: null,
                });
            }
        });
    }

    private recordOutboxTransientFailure(
        item: OutboxItem,
        attempts: number,
        nextRetryAt: string,
        errorMessage: string
    ): Promise<void> {
        return this.db.transaction("rw", this.db.outbox, async () => {
            if (item.outboxSeq !== undefined) {
                await this.db.outbox.update(item.outboxSeq, {
                    attempts,
                    nextRetryAt,
                    lastError: errorMessage,
                });
            }
        });
    }

    /* ---------------------------------------------------------------------- */
    /* Pull + Rebase loop                                                      */
    /* ---------------------------------------------------------------------- */

    private async runPull(): Promise<PullResult> {
        const transport = this.transport;
        const result: PullResult = {
            pulledEvents: 0,
            pulledRolls: 0,
            appliedSnapshots: 0,
            rebasedCharacters: 0,
            deletedCharacters: 0,
            stoppedOffline: false,
            stoppedByError: false,
            charactersMutated: false,
        };

        if (!transport || this.disposed) {
            return result;
        }

        if (!this.isOnline()) {
            this.statusStore.getState().setMode("offline");
            result.stoppedOffline = true;
            return result;
        }

        this.statusStore.getState().setMode("syncing");

        // Read watermarks and perform network fetch OUTSIDE any Dexie transaction.
        const syncMeta = await getOrCreateSyncMeta(this.db);
        let pulled: PullChangesResult;
        try {
            pulled = await transport.pullChangesSince({
                afterEventSeq: syncMeta.lastPulledEventSeq,
                afterRollSeq: syncMeta.lastPulledRollSeq,
                campaignId: syncMeta.defaultCampaignId,
                sessionId: syncMeta.defaultSessionId,
            });
        } catch (err) {
            const classified = classifySyncError(err);
            result.stoppedByError = true;
            const store = this.statusStore.getState();
            store.setLastError(classified.message);
            store.setMode(this.isOnline() ? "error" : "offline");
            return result;
        }

        if (this.disposed) {
            return result;
        }

        const nowIso = this.now();

        // Single atomic Dexie transaction: live outbox read + event log + snapshot rebase + rolls + watermarks.
        // A throw here used to leave the badge on "syncing" because mode was
        // already set and the online update below never ran.
        try {
            await this.db.transaction(
            "rw",
            [
                ...characterStateTables(this.db),
                this.db.localEvents,
                this.db.rollLogs,
                this.db.outbox,
                this.db.syncMeta,
            ],
            async () => {
                // 1) Live outbox read inside tx captures mutations committed while pullChangesSince was in flight.
                const pendingOutbox = await getAllPendingOutboxItems(this.db);

                // 2) Process pulled remote events.
                const committedEventIds = new Set<string>();
                for (const remote of pulled.events) {
                    committedEventIds.add(remote.event.id);
                    result.pulledEvents += 1;

                    const existingLocal = await this.db.localEvents
                        .where("id")
                        .equals(remote.event.id)
                        .first();
                    if (existingLocal && existingLocal.localSeq !== undefined) {
                        if (existingLocal.serverSeq !== remote.seq) {
                            await this.db.localEvents.update(
                                existingLocal.localSeq,
                                { serverSeq: remote.seq }
                            );
                        }
                    } else if (
                        remote.event.type === "CHARACTER_BUILD_UPDATED" ||
                        remote.event.type === "CHARACTER_DELETED"
                    ) {
                        // Record remote lifecycle events as Undo barriers.
                        await this.db.localEvents.add({
                            ...remote.event,
                            serverSeq: remote.seq,
                            undoneByEventId: null,
                        } as LocalEventRow);
                    }

                    if (remote.event.type === "UNDO_APPLIED") {
                        await this.db.localEvents
                            .where("id")
                            .equals(remote.event.payload.targetEventId)
                            .modify({ undoneByEventId: remote.event.id });
                    }
                }

                // Group pending game_event outbox items by characterId.
                const pendingGameEventsByChar = new Map<
                    string,
                    GameEventOutboxItem[]
                >();
                for (const item of pendingOutbox) {
                    if (item.kind !== "game_event") continue;
                    const list = pendingGameEventsByChar.get(item.characterId);
                    if (list) {
                        list.push(item);
                    } else {
                        pendingGameEventsByChar.set(item.characterId, [item]);
                    }
                }

                const snapshotCharIds = new Set(
                    pulled.snapshots.map((b) => b.characterRow.id)
                );

                // Delete already-committed pending game_event outbox items whose character wasn't in snapshots.
                for (const [charId, items] of pendingGameEventsByChar.entries()) {
                    if (snapshotCharIds.has(charId)) continue;
                    for (const item of items) {
                        if (committedEventIds.has(item.event.id)) {
                            await deleteOutboxItemInTx(this.db, item);
                        }
                    }
                }

                // 3) Apply snapshots (with rebase when pending outbox events exist).
                for (const serverBundle of pulled.snapshots) {
                    const charId = serverBundle.characterRow.id;
                    const pendingForChar =
                        pendingGameEventsByChar.get(charId) ?? [];

                    if (pendingForChar.length === 0) {
                        if (!(await localSnapshotMatches(this.db, serverBundle))) {
                            await replaceCharacterSnapshotInTx(
                                this.db,
                                serverBundle
                            );
                            result.appliedSnapshots += 1;
                            result.charactersMutated = true;
                        }
                        continue;
                    }

                    const serverHydrated = hydrateStoredCharacter(serverBundle);
                    const pendingEvents = pendingForChar.map((item) => item.event);
                    const rebased = rebasePendingEvents(
                        serverHydrated,
                        pendingEvents,
                        {
                            committedEventIds,
                            locale: this.locale,
                        }
                    );

                    const touchedNoteIds = new Set<string>();
                    let lastAppliedEvent: GameEvent | null = null;
                    let deletedAtFromPending: string | null = null;

                    for (let i = 0; i < rebased.outcomes.length; i++) {
                        const outboxItem = pendingForChar[i];
                        const outcome = rebased.outcomes[i];
                        const status = outcome.result.status;

                        if (status === "duplicate" || status === "noop") {
                            await deleteOutboxItemInTx(this.db, outboxItem);
                            continue;
                        }

                        if (status === "rejected") {
                            if (outboxItem.outboxSeq !== undefined) {
                                await this.db.outbox.update(
                                    outboxItem.outboxSeq,
                                    {
                                        status: OUTBOX_STATUS_FAILED,
                                        lastError:
                                            outcome.result.reason ??
                                            "rejected_on_rebase",
                                        nextRetryAt: null,
                                    }
                                );
                            }
                            continue;
                        }

                        // status === "applied"
                        let nextEvent: GameEvent =
                            outcome.event.type === "UNDO_APPLIED"
                                ? outcome.event
                                : ({
                                      ...outcome.event,
                                      inversePatch: outcome.result.inversePatch,
                                  } as GameEvent);

                        if (
                            nextEvent.type === "INVENTORY_UPDATED" &&
                            outcome.result.character
                        ) {
                            nextEvent = {
                                ...nextEvent,
                                payload: {
                                    ...nextEvent.payload,
                                    resultingInventory:
                                        outcome.result.character.selections
                                            .inventory,
                                },
                            };
                        }

                        if (nextEvent.type === "CHARACTER_DELETED") {
                            deletedAtFromPending = nextEvent.payload.deletedAt;
                        }

                        const touchedNoteId = noteIdFromEvent(nextEvent);
                        if (touchedNoteId) {
                            touchedNoteIds.add(touchedNoteId);
                        }
                        lastAppliedEvent = nextEvent;

                        if (outboxItem.outboxSeq !== undefined) {
                            await this.db.outbox.put({
                                ...outboxItem,
                                event: nextEvent,
                            });
                        }

                        const localEventRow = await this.db.localEvents
                            .where("id")
                            .equals(nextEvent.id)
                            .first();
                        if (
                            localEventRow &&
                            localEventRow.localSeq !== undefined
                        ) {
                            await this.db.localEvents.update(
                                localEventRow.localSeq,
                                {
                                    inversePatch: nextEvent.inversePatch,
                                    payload: nextEvent.payload,
                                } as Partial<LocalEventRow>
                            );
                        }
                    }

                    if (rebased.character === null) {
                        if (serverBundle.characterRow.deletedAt !== null) {
                            await replaceCharacterSnapshotInTx(
                                this.db,
                                serverBundle
                            );
                        } else if (deletedAtFromPending !== null) {
                            await replaceCharacterSnapshotInTx(this.db, {
                                ...serverBundle,
                                characterRow: {
                                    ...serverBundle.characterRow,
                                    deletedAt: deletedAtFromPending,
                                    updatedAt: nowIso,
                                },
                            });
                        } else {
                            await replaceCharacterSnapshotInTx(
                                this.db,
                                serverBundle
                            );
                        }
                    } else {
                        const dehydrated = dehydrateStoredCharacter(
                            rebased.character,
                            {
                                ownerId: serverBundle.characterRow.ownerId,
                                actorId:
                                    lastAppliedEvent?.actorId ??
                                    serverBundle.characterRow.ownerId,
                                now: nowIso,
                                existing: serverBundle,
                            }
                        );

                        // Preserve untouched server noteRows verbatim (visibility "party" | "gm",
                        // authorId, version, and tombstones).
                        const serverNotesById = new Map(
                            serverBundle.noteRows.map((row) => [row.id, row])
                        );
                        const mergedNotes = new Map<string, LocalNoteRow>();

                        for (const row of dehydrated.noteRows) {
                            const serverRow = serverNotesById.get(row.id);
                            if (serverRow && !touchedNoteIds.has(row.id)) {
                                mergedNotes.set(row.id, serverRow);
                            } else {
                                mergedNotes.set(row.id, row);
                            }
                        }
                        for (const serverRow of serverBundle.noteRows) {
                            if (
                                !touchedNoteIds.has(serverRow.id) &&
                                !mergedNotes.has(serverRow.id)
                            ) {
                                mergedNotes.set(serverRow.id, serverRow);
                            }
                        }

                        const finalBundle: DehydratedCharacterBundle = {
                            ...dehydrated,
                            noteRows: [...mergedNotes.values()],
                        };
                        await replaceCharacterSnapshotInTx(
                            this.db,
                            finalBundle
                        );
                    }

                    result.rebasedCharacters += 1;
                    result.appliedSnapshots += 1;
                    result.charactersMutated = true;
                }

                // 4) Soft-delete characters deleted remotely.
                for (const deletedId of pulled.deletedCharacterIds) {
                    const existingChar = await this.db.characters.get(deletedId);
                    if (existingChar && existingChar.deletedAt === null) {
                        await this.db.characters.put({
                            ...existingChar,
                            deletedAt: nowIso,
                            updatedAt: nowIso,
                        });
                        result.deletedCharacters += 1;
                        result.charactersMutated = true;
                    }
                }

                // 5) Merge pulled rolls idempotently, remove matching outbox rows, and enforce 50-roll cap.
                if (pulled.rolls.length > 0) {
                    const existingRolls = await this.db.rollLogs.toArray();
                    const existingById = new Map(
                        existingRolls.map((row) => [row.id, row])
                    );
                    let maxLocalOrder = existingRolls.reduce(
                        (max, row) => Math.max(max, row.localOrder),
                        0
                    );

                    const orderedRolls = [...pulled.rolls].sort(
                        (a, b) =>
                            (a.serverSeq ?? Number.MAX_SAFE_INTEGER) -
                                (b.serverSeq ?? Number.MAX_SAFE_INTEGER) ||
                            a.clientCreatedAt.localeCompare(
                                b.clientCreatedAt
                            ) ||
                            a.id.localeCompare(b.id)
                    );

                    for (const roll of orderedRolls) {
                        result.pulledRolls += 1;
                        await this.db.outbox
                            .where("id")
                            .equals(roll.id)
                            .delete();

                        const existing = existingById.get(roll.id);
                        if (existing) {
                            const updated: LocalRollLogRow = {
                                ...existing,
                                ...roll,
                                seq: roll.serverSeq ?? existing.seq,
                                serverSeq: roll.serverSeq ?? existing.serverSeq,
                                localOrder: existing.localOrder,
                            };
                            await this.db.rollLogs.put(updated);
                            existingById.set(roll.id, updated);
                        } else {
                            maxLocalOrder += 1;
                            const created: LocalRollLogRow = {
                                ...roll,
                                seq: roll.serverSeq ?? null,
                                localOrder: maxLocalOrder,
                            };
                            await this.db.rollLogs.put(created);
                            existingById.set(roll.id, created);
                        }
                    }

                    const overflow = [...existingById.values()]
                        .sort((a, b) => b.localOrder - a.localOrder)
                        .slice(MAX_LOCAL_ROLL_LOGS);
                    if (overflow.length > 0) {
                        await this.db.rollLogs.bulkDelete(
                            overflow.map((row) => row.id)
                        );
                    }
                }

                // 6) Drop foreign characters that left every roster we can read.
                // A failed roster query must not delete anything.
                if (pulled.rosterQuerySucceeded && this.actorId) {
                    const keep = new Set(
                        (pulled.rosterLinks ?? []).map((link) => link.characterId)
                    );
                    const localRows = await this.db.characters.toArray();
                    for (const row of localRows) {
                        if (row.ownerId === this.actorId || keep.has(row.id)) {
                            continue;
                        }
                        await deleteLocalCharacterRows(this.db, row.id);
                        result.charactersMutated = true;
                        result.deletedCharacters += 1;
                    }
                }

                // 7) Advance pull watermarks atomically.
                const currentMeta =
                    (await this.db.syncMeta.get(SYNC_META_KEY)) ?? syncMeta;
                await this.db.syncMeta.put({
                    ...currentMeta,
                    lastPulledEventSeq: Math.max(
                        currentMeta.lastPulledEventSeq,
                        pulled.maxEventSeq
                    ),
                    lastPulledRollSeq: Math.max(
                        currentMeta.lastPulledRollSeq,
                        pulled.maxRollSeq
                    ),
                    ...(pulled.rosterQuerySucceeded
                        ? { rosterLinks: pulled.rosterLinks ?? [] }
                        : {}),
                });
            }
            );
        } catch (err) {
            const classified = classifySyncError(err);
            result.stoppedByError = true;
            const store = this.statusStore.getState();
            store.setLastError(classified.message);
            store.setMode(this.isOnline() ? "error" : "offline");
            return result;
        }

        await this.refreshPendingCount();

        if (result.charactersMutated && this.onCharactersChanged && !this.disposed) {
            const hydrated = await loadAllHydratedCharacters(this.db);
            this.onCharactersChanged(hydrated);
        }

        const store = this.statusStore.getState();
        store.setLastSyncedAt(this.now());
        store.setLastError(null);
        store.setMode(this.isOnline() ? "online" : "offline");

        return result;
    }
}

export function createSyncEngine(options: SyncEngineOptions): SyncEngine {
    return new SyncEngine(options);
}
