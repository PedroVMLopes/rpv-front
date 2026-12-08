import "fake-indexeddb/auto";
import { buildStoredCharacter } from "../lib/character/buildCharacter";
import type {
    CharacterNote,
    StoredCharacter,
} from "../lib/character/storedCharacter";
import {
    GUEST_NAMESPACE,
    MAX_LOCAL_ROLL_LOGS,
    OUTBOX_STATUS_FAILED,
    commitLocalGameEvent,
    commitLocalRollLog,
    dehydrateStoredCharacter,
    deleteLocalDbForTests,
    getLocalDb,
    getOrCreateSyncMeta,
    getPendingOutboxItems,
    hydrateStoredCharacter,
    listRecentRollLogs,
    loadHydratedCharacter,
    replaceCharacterSnapshot,
    resetLocalDbRegistryForTests,
    type DehydratedCharacterBundle,
    type LocalNoteRow,
    type RpvLocalDb,
} from "../lib/localDb";
import {
    projectGameEvent,
    type GameEvent,
    type GameEventOf,
    type GameEventPayloadMap,
    type GameEventType,
    type RollLogEntry,
} from "../lib/sync/events";
import {
    DEFAULT_BASE_BACKOFF_MS,
    DEFAULT_MAX_BACKOFF_MS,
    SyncTransportError,
    classifySyncError,
    computeBackoffDelayMs,
    createSyncEngine,
    createSyncStatusStore,
    isTransientSyncError,
    makeConflictCopyNoteId,
    type PullChangesParams,
    type PullChangesResult,
    type PushEventResult,
    type PushRollResult,
    type RemotePulledEvent,
    type SyncRemoteTransport,
    type TimerHandle,
} from "../lib/sync/engine";

/* -------------------------------------------------------------------------- */
/* Fixtures & Helpers                                                          */
/* -------------------------------------------------------------------------- */

const CHAR_ID = "char-sync-1";
const CAMPAIGN_ID = "camp-1";
const SESSION_ID = "sess-1";
const PLAYER_ID = "user-player";
const GM_ID = "user-gm";
const T0 = "2026-01-01T00:00:00.000Z";

const ATTRIBUTES = [
    "strength",
    "dexterity",
    "constitution",
    "intelligence",
    "wisdom",
    "charisma",
].map((name) => ({ name, value: name === "constitution" ? 14 : 10 }));

function clone<T>(value: T): T {
    return JSON.parse(JSON.stringify(value)) as T;
}

function makeCharacter(id: string = CHAR_ID): StoredCharacter {
    return buildStoredCharacter({
        id,
        type: "player",
        system: "dnd",
        locale: "en",
        formData: {
            name: "Lyra",
            ac: 14,
            attributes: ATTRIBUTES,
            characterClass: "wizard",
            race: "human",
            level: 3,
            language: "en",
        },
    });
}

let nextEventCounter = 0;
function makeEvent<T extends GameEventType>(
    type: T,
    payload: GameEventPayloadMap[T],
    overrides: Partial<Omit<GameEventOf<T>, "type" | "payload">> = {}
): GameEventOf<T> {
    nextEventCounter += 1;
    return {
        id: `evt-${nextEventCounter}`,
        campaignId: CAMPAIGN_ID,
        sessionId: SESSION_ID,
        characterId: CHAR_ID,
        actorId: PLAYER_ID,
        deviceId: "dev-player",
        baseVersion: 1,
        clientCreatedAt: new Date(
            Date.parse(T0) + nextEventCounter * 1000
        ).toISOString(),
        type,
        payload,
        ...overrides,
    };
}

let nextRollCounter = 0;
function makeRoll(overrides: Partial<RollLogEntry> = {}): RollLogEntry {
    nextRollCounter += 1;
    return {
        id: `roll-${nextRollCounter}`,
        campaignId: CAMPAIGN_ID,
        sessionId: SESSION_ID,
        characterId: CHAR_ID,
        actorId: PLAYER_ID,
        deviceId: "dev-player",
        rollKind: "check",
        label: "Perception",
        payload: {
            notation: "1d20+3",
            dice: [{ sides: 20, result: 14, kept: true }],
            modifiers: [{ label: "perception", value: 3 }],
            total: 17,
        },
        rolledOffline: false,
        visibility: "party",
        clientCreatedAt: new Date(
            Date.parse(T0) + nextRollCounter * 1000
        ).toISOString(),
        ...overrides,
    };
}

/* -------------------------------------------------------------------------- */
/* Fake Clock + Injectable Timers                                              */
/* -------------------------------------------------------------------------- */

interface ScheduledTimer {
    id: number;
    runAtMs: number;
    delayMs: number;
    fn: () => void;
    cancelled: boolean;
}

class FakeClock {
    nowMs: number;
    private nextTimerId = 1;
    readonly scheduled: ScheduledTimer[] = [];

    constructor(startIso: string = T0) {
        this.nowMs = Date.parse(startIso);
    }

    now = (): string => new Date(this.nowMs).toISOString();
    getNowMs = (): number => this.nowMs;

    scheduleTimer = (fn: () => void, delayMs: number): TimerHandle => {
        const id = this.nextTimerId++;
        this.scheduled.push({
            id,
            runAtMs: this.nowMs + delayMs,
            delayMs,
            fn,
            cancelled: false,
        });
        return id as unknown as TimerHandle;
    };

    clearTimer = (handle: TimerHandle): void => {
        const id = handle as unknown as number;
        const entry = this.scheduled.find((t) => t.id === id);
        if (entry) entry.cancelled = true;
    };

    activeTimers(): ScheduledTimer[] {
        return this.scheduled.filter((t) => !t.cancelled);
    }

    advance(ms: number): void {
        this.nowMs += ms;
        const due = this.scheduled
            .filter((t) => !t.cancelled && t.runAtMs <= this.nowMs)
            .sort((a, b) => a.runAtMs - b.runAtMs);
        for (const timer of due) {
            timer.cancelled = true;
            timer.fn();
        }
    }
}

/* -------------------------------------------------------------------------- */
/* Realistic In-Memory MockRemoteServer                                        */
/* -------------------------------------------------------------------------- */

class MockRemoteServer implements SyncRemoteTransport {
    private eventSeq = 0;
    private rollSeq = 0;
    private readonly bundles = new Map<string, DehydratedCharacterBundle>();
    private readonly events: RemotePulledEvent[] = [];
    private readonly appliedEvents = new Map<
        string,
        { seq: number; version: number }
    >();
    private readonly rolls: RollLogEntry[] = [];
    private readonly appliedRolls = new Map<string, number>();
    private readonly deletedAtSeq = new Map<string, number>();

    onBeforePushEvent?: (event: GameEvent) => Promise<void> | void;
    onAfterPushEventApplied?: (
        event: GameEvent,
        res: PushEventResult
    ) => Promise<void> | void;
    onBeforePushRoll?: (entry: RollLogEntry) => Promise<void> | void;
    onAfterPushRollApplied?: (
        entry: RollLogEntry,
        res: PushRollResult
    ) => Promise<void> | void;
    onBeforePull?: (params: PullChangesParams) => Promise<void> | void;

    seedCharacter(
        character: StoredCharacter,
        options: {
            ownerId?: string;
            now?: string;
            noteRowsOverride?: LocalNoteRow[];
        } = {}
    ): DehydratedCharacterBundle {
        const bundle = dehydrateStoredCharacter(character, {
            ownerId: options.ownerId ?? PLAYER_ID,
            actorId: options.ownerId ?? PLAYER_ID,
            now: options.now ?? T0,
            campaignId: CAMPAIGN_ID,
            sessionId: SESSION_ID,
        });
        if (options.noteRowsOverride) {
            bundle.noteRows = clone(options.noteRowsOverride);
        }
        this.bundles.set(character.id, clone(bundle));
        return clone(bundle);
    }

    getBundle(characterId: string): DehydratedCharacterBundle | null {
        const b = this.bundles.get(characterId);
        return b ? clone(b) : null;
    }

    getHydrated(characterId: string): StoredCharacter | null {
        const b = this.bundles.get(characterId);
        return b ? hydrateStoredCharacter(clone(b)) : null;
    }

    async pushEvent(event: GameEvent): Promise<PushEventResult> {
        if (this.onBeforePushEvent) {
            await this.onBeforePushEvent(event);
        }

        const dup = this.appliedEvents.get(event.id);
        if (dup) {
            return { status: "duplicate", seq: dup.seq, version: dup.version };
        }

        const existing = this.bundles.get(event.characterId) ?? null;

        // Optimistic concurrency check for shared notes.
        if (
            event.type === "NOTE_UPSERTED" &&
            event.payload.baseVersion !== undefined &&
            existing
        ) {
            const noteRow = existing.noteRows.find(
                (r) => r.id === event.payload.note.id
            );
            if (noteRow && noteRow.version !== event.payload.baseVersion) {
                return {
                    status: "conflict",
                    version: noteRow.version,
                    conflictRow: clone(noteRow),
                };
            }
        }

        const currentHydrated = existing
            ? hydrateStoredCharacter(clone(existing))
            : null;

        // Mirror server RPC: if INVENTORY_UPDATED carries `resultingInventory`,
        // apply that snapshot directly (this ensures tests catch stale hints!).
        const effectiveEvent: GameEvent =
            event.type === "INVENTORY_UPDATED" &&
            event.payload.resultingInventory
                ? {
                      ...event,
                      payload: {
                          ...event.payload,
                          action: {
                              type: "replace",
                              inventory: clone(event.payload.resultingInventory),
                          },
                      },
                  }
                : event;

        const projected = projectGameEvent(currentHydrated, effectiveEvent);
        if (!projected.applied && projected.status === "rejected") {
            throw new SyncTransportError(
                projected.reason ?? "rejected_by_server",
                { code: "22023" }
            );
        }

        this.eventSeq += 1;
        const seq = this.eventSeq;
        const serverNow = new Date(Date.parse(T0) + seq * 1000).toISOString();
        let nextVersion = 1;

        if (event.type === "CHARACTER_DELETED" && existing) {
            const updated: DehydratedCharacterBundle = {
                ...clone(existing),
                characterRow: {
                    ...existing.characterRow,
                    deletedAt: event.payload.deletedAt,
                    version: existing.characterRow.version + 1,
                    updatedAt: serverNow,
                },
            };
            this.bundles.set(event.characterId, updated);
            this.deletedAtSeq.set(event.characterId, seq);
            nextVersion = updated.characterRow.version;
        } else if (projected.character) {
            const dehydrated = dehydrateStoredCharacter(projected.character, {
                ownerId: existing?.characterRow.ownerId ?? event.actorId,
                actorId: event.actorId,
                now: serverNow,
                campaignId: existing ? undefined : event.campaignId,
                sessionId: existing ? undefined : event.sessionId,
                existing: existing ? clone(existing) : null,
            });

            if (existing) {
                if (
                    event.type === "CHARACTER_BUILD_UPDATED" ||
                    event.type === "CHARACTER_CREATED"
                ) {
                    dehydrated.characterRow.version =
                        existing.characterRow.version + 1;
                    nextVersion = dehydrated.characterRow.version;
                } else if (
                    event.type === "INVENTORY_UPDATED" ||
                    event.type === "CURRENCY_SET"
                ) {
                    dehydrated.inventoryRow.version =
                        existing.inventoryRow.version + 1;
                    nextVersion = dehydrated.inventoryRow.version;
                } else if (
                    event.type === "NOTE_UPSERTED" ||
                    event.type === "NOTE_DELETED"
                ) {
                    const noteId =
                        event.type === "NOTE_UPSERTED"
                            ? event.payload.note.id
                            : event.payload.noteId;
                    const prevNote = existing.noteRows.find(
                        (n) => n.id === noteId
                    );
                    dehydrated.noteRows = dehydrated.noteRows.map((row) => {
                        if (row.id !== noteId) return row;
                        const ver = prevNote ? prevNote.version + 1 : 1;
                        nextVersion = ver;
                        return { ...row, version: ver };
                    });
                } else {
                    dehydrated.sessionStateRow.version =
                        existing.sessionStateRow.version + 1;
                    nextVersion = dehydrated.sessionStateRow.version;
                }
            } else {
                nextVersion = 1;
            }

            dehydrated.sessionStateRow.lastSeq = seq;
            this.bundles.set(event.characterId, clone(dehydrated));
        }

        const storedEvent: GameEvent = { ...clone(event), serverSeq: seq };
        this.events.push({
            seq,
            event: storedEvent,
            serverCreatedAt: serverNow,
        });
        this.appliedEvents.set(event.id, { seq, version: nextVersion });

        const result: PushEventResult = {
            status: "applied",
            seq,
            version: nextVersion,
        };
        if (this.onAfterPushEventApplied) {
            await this.onAfterPushEventApplied(event, result);
        }
        return result;
    }

    async pushRoll(entry: RollLogEntry): Promise<PushRollResult> {
        if (this.onBeforePushRoll) {
            await this.onBeforePushRoll(entry);
        }

        const dupSeq = this.appliedRolls.get(entry.id);
        if (dupSeq !== undefined) {
            return { status: "duplicate", seq: dupSeq };
        }

        this.rollSeq += 1;
        const seq = this.rollSeq;
        this.rolls.push({ ...clone(entry), serverSeq: seq });
        this.appliedRolls.set(entry.id, seq);

        const result: PushRollResult = { status: "applied", seq };
        if (this.onAfterPushRollApplied) {
            await this.onAfterPushRollApplied(entry, result);
        }
        return result;
    }

    async pullChangesSince(
        params: PullChangesParams
    ): Promise<PullChangesResult> {
        if (this.onBeforePull) {
            await this.onBeforePull(params);
        }

        const newEvents = this.events.filter(
            (e) => e.seq > params.afterEventSeq
        );
        const newRolls = this.rolls.filter(
            (r) => (r.serverSeq ?? 0) > params.afterRollSeq
        );

        const touchedCharIds = new Set<string>();
        const deletedCharacterIds: string[] = [];

        for (const e of newEvents) {
            const deletedSeq = this.deletedAtSeq.get(e.event.characterId);
            if (deletedSeq !== undefined && deletedSeq > params.afterEventSeq) {
                if (!deletedCharacterIds.includes(e.event.characterId)) {
                    deletedCharacterIds.push(e.event.characterId);
                }
            } else {
                touchedCharIds.add(e.event.characterId);
            }
        }

        const snapshots: DehydratedCharacterBundle[] = [];
        for (const charId of touchedCharIds) {
            const bundle = this.bundles.get(charId);
            if (bundle) snapshots.push(clone(bundle));
        }

        return {
            events: clone(newEvents),
            rolls: clone(newRolls),
            snapshots,
            deletedCharacterIds,
            maxEventSeq: this.eventSeq,
            maxRollSeq: this.rollSeq,
        };
    }
}

/* -------------------------------------------------------------------------- */
/* Test suite                                                                  */
/* -------------------------------------------------------------------------- */

const createdNamespaces: string[] = [];

function openTestDb(name: string): RpvLocalDb {
    const ns = `sync-test-${name}-${Math.random().toString(36).slice(2, 8)}`;
    createdNamespaces.push(ns);
    return getLocalDb(ns);
}

async function seedBothClientsAndServer(
    server: MockRemoteServer,
    playerDb: RpvLocalDb,
    gmDb: RpvLocalDb,
    character: StoredCharacter = makeCharacter(),
    noteRowsOverride?: LocalNoteRow[]
): Promise<DehydratedCharacterBundle> {
    const bundle = server.seedCharacter(character, {
        ownerId: PLAYER_ID,
        noteRowsOverride,
    });
    await replaceCharacterSnapshot(playerDb, clone(bundle));
    await replaceCharacterSnapshot(gmDb, clone(bundle));
    return bundle;
}

afterEach(async () => {
    resetLocalDbRegistryForTests();
    while (createdNamespaces.length > 0) {
        const ns = createdNamespaces.pop()!;
        await deleteLocalDbForTests(ns);
    }
});

describe("SyncEngine — Etapa 3", () => {
    /* ---------------------------------------------------------------------- */
    /* 1. Multiplayer Offline/Online Convergence (Push->Pull AND Pull->Push)  */
    /* ---------------------------------------------------------------------- */
    describe("1. Multiplayer offline/online convergence", () => {
        it.each(["push_then_pull", "pull_then_push"] as const)(
            "converges hp, resources, and activeConditions across Player, GM, and server (%s)",
            async (order) => {
                const server = new MockRemoteServer();
                const playerDb = openTestDb(`player-${order}`);
                const gmDb = openTestDb(`gm-${order}`);

                const baseChar = makeCharacter();
                // Start slightly wounded so GM heal has visible headroom.
                const initialChar: StoredCharacter = {
                    ...baseChar,
                    resources: {
                        ...baseChar.resources,
                        hp: 15,
                        "spell-slots-1": 4,
                    },
                };
                await seedBothClientsAndServer(
                    server,
                    playerDb,
                    gmDb,
                    initialChar
                );

                let playerOnline = false;
                const playerStore = createSyncStatusStore("offline");
                const gmStore = createSyncStatusStore("online");
                const playerCallbacks: StoredCharacter[][] = [];

                const playerEngine = createSyncEngine({
                    db: playerDb,
                    transport: server,
                    statusStore: playerStore,
                    isOnline: () => playerOnline,
                    onCharactersChanged: (chars) => playerCallbacks.push(chars),
                });
                const gmEngine = createSyncEngine({
                    db: gmDb,
                    transport: server,
                    statusStore: gmStore,
                    isOnline: () => true,
                });

                // Player offline: takes 6 damage (15 -> 9) and spends 1 first-level slot (4 -> 3).
                await commitLocalGameEvent(playerDb, {
                    event: makeEvent("VITALITY_DAMAGE", { amount: 6 }),
                });
                await commitLocalGameEvent(playerDb, {
                    event: makeEvent("RESOURCE_DELTA", {
                        ref: "spell-slots-1",
                        delta: -1,
                    }),
                });

                // GM online: heals 4 (15 -> 19) and adds "poisoned" condition, then pushes.
                await commitLocalGameEvent(gmDb, {
                    event: makeEvent(
                        "VITALITY_HEAL",
                        { amount: 4 },
                        { actorId: GM_ID, deviceId: "dev-gm" }
                    ),
                });
                await commitLocalGameEvent(gmDb, {
                    event: makeEvent(
                        "CONDITION_ADDED",
                        { slug: "poisoned" },
                        { actorId: GM_ID, deviceId: "dev-gm" }
                    ),
                });
                await gmEngine.syncNow();

                // Player comes online and syncs in the tested order.
                playerOnline = true;
                if (order === "push_then_pull") {
                    await playerEngine.push();
                    await playerEngine.pull();
                } else {
                    await playerEngine.pull();
                    await playerEngine.push();
                    await playerEngine.pull();
                }

                // GM pulls player's mutations.
                await gmEngine.pull();

                const playerFinal = await loadHydratedCharacter(
                    playerDb,
                    CHAR_ID
                );
                const gmFinal = await loadHydratedCharacter(gmDb, CHAR_ID);
                const serverFinal = server.getHydrated(CHAR_ID);

                expect(playerFinal).not.toBeNull();
                expect(gmFinal).not.toBeNull();
                expect(serverFinal).not.toBeNull();

                // Expected: 15 + 4 - 6 = 13 HP, 3 spell slots, ["poisoned"].
                for (const replica of [playerFinal!, gmFinal!, serverFinal!]) {
                    expect(replica.resources.hp).toBe(13);
                    expect(replica.resources["spell-slots-1"]).toBe(3);
                    expect(replica.session?.activeConditions).toEqual([
                        "poisoned",
                    ]);
                }

                // onCharactersChanged received the converged character.
                expect(playerCallbacks.length).toBeGreaterThan(0);
                const lastNotified =
                    playerCallbacks[playerCallbacks.length - 1]!.find(
                        (c) => c.id === CHAR_ID
                    );
                expect(lastNotified?.resources.hp).toBe(13);
                expect(lastNotified?.resources["spell-slots-1"]).toBe(3);
                expect(lastNotified?.session?.activeConditions).toEqual([
                    "poisoned",
                ]);

                expect(await getPendingOutboxItems(playerDb)).toHaveLength(0);
                expect(await getPendingOutboxItems(gmDb)).toHaveLength(0);
            }
        );

        it("preserves concurrent inventory additions (potion + torch) in Pull-then-Push", async () => {
            const server = new MockRemoteServer();
            const playerDb = openTestDb("inv-player");
            const gmDb = openTestDb("inv-gm");

            await seedBothClientsAndServer(server, playerDb, gmDb);

            const playerEngine = createSyncEngine({
                db: playerDb,
                transport: server,
                statusStore: createSyncStatusStore("online"),
                isOnline: () => true,
            });
            const gmEngine = createSyncEngine({
                db: gmDb,
                transport: server,
                statusStore: createSyncStatusStore("online"),
                isOnline: () => true,
            });

            // Player offline adds "srd_potion-of-healing" to bag.
            await commitLocalGameEvent(playerDb, {
                event: makeEvent("INVENTORY_UPDATED", {
                    action: {
                        type: "add_to_bag",
                        slug: "srd_potion-of-healing",
                        quantity: 1,
                    },
                }),
            });

            // GM online adds "srd_torch" to bag and pushes to server.
            await commitLocalGameEvent(gmDb, {
                event: makeEvent(
                    "INVENTORY_UPDATED",
                    {
                        action: {
                            type: "add_to_bag",
                            slug: "srd_torch",
                            quantity: 2,
                        },
                    },
                    { actorId: GM_ID, deviceId: "dev-gm" }
                ),
            });
            await gmEngine.push();

            // Player does Pull FIRST (rebasing add_to_bag onto server's ["srd_torch"]
            // and refreshing payload.resultingInventory), then Push!
            await playerEngine.pull();
            await playerEngine.push();
            await gmEngine.pull();

            const playerFinal = await loadHydratedCharacter(playerDb, CHAR_ID);
            const gmFinal = await loadHydratedCharacter(gmDb, CHAR_ID);
            const serverFinal = server.getHydrated(CHAR_ID);

            for (const replica of [playerFinal!, gmFinal!, serverFinal!]) {
                const slugs = replica.selections.inventory.bag.map(
                    (s) => s.slug
                );
                expect(slugs).toEqual(
                    expect.arrayContaining([
                        "srd_potion-of-healing",
                        "srd_torch",
                    ])
                );
            }
        });
    });

    /* ---------------------------------------------------------------------- */
    /* 2. Duplicate Outbox Resend / Ack Lost Mid-Flight                       */
    /* ---------------------------------------------------------------------- */
    describe("2. Duplicate outbox resend / lost ack", () => {
        it("recovers from lost ack with zero double-damage, empty outbox, updated lastSeq, and untouched pull watermarks", async () => {
            const server = new MockRemoteServer();
            const db = openTestDb("dup-ack");
            const clock = new FakeClock();
            const statusStore = createSyncStatusStore("online");

            const baseChar = makeCharacter();
            const initialChar: StoredCharacter = {
                ...baseChar,
                resources: { ...baseChar.resources, hp: 20 },
            };
            const bundle = server.seedCharacter(initialChar);
            await replaceCharacterSnapshot(db, bundle);

            await commitLocalGameEvent(db, {
                event: makeEvent("VITALITY_DAMAGE", { amount: 5 }),
            });
            await commitLocalRollLog(db, makeRoll());

            // Drop ack on attempt #1 for both event and roll AFTER server applied them.
            let droppedEventAck = false;
            server.onAfterPushEventApplied = () => {
                if (!droppedEventAck) {
                    droppedEventAck = true;
                    throw new Error("Connection reset before ack");
                }
            };
            let droppedRollAck = false;
            server.onAfterPushRollApplied = () => {
                if (!droppedRollAck) {
                    droppedRollAck = true;
                    throw new Error("Connection reset before roll ack");
                }
            };

            const engine = createSyncEngine({
                db,
                transport: server,
                statusStore,
                now: clock.now,
                nowMs: clock.getNowMs,
                scheduleTimer: clock.scheduleTimer,
                clearTimer: clock.clearTimer,
                isOnline: () => true,
            });

            // Attempt #1: event applied on server, ack lost -> transient error.
            const first = await engine.push();
            expect(first.push?.stoppedByTransientError).toBe(true);
            expect(statusStore.getState().mode).toBe("error");
            expect(await getPendingOutboxItems(db)).toHaveLength(2);

            // Advance past 1s backoff (without firing timer so we inspect engine.push() directly):
            // retry #2 gets "duplicate" for event, then fails ack for roll.
            clock.nowMs += 1_000;
            const second = await engine.push();
            expect(second.push?.pushedEvents).toBe(1);
            expect(second.push?.stoppedByTransientError).toBe(true);
            expect(await getPendingOutboxItems(db)).toHaveLength(1);

            // Advance past 1s backoff -> retry #2 for roll gets "duplicate".
            clock.nowMs += 1_000;
            const third = await engine.push();
            expect(third.push?.pushedRolls).toBe(1);
            expect(third.push?.stoppedByTransientError).toBe(false);

            // Zero double-damage on server and locally.
            expect(server.getHydrated(CHAR_ID)?.resources.hp).toBe(15);
            expect((await loadHydratedCharacter(db, CHAR_ID))?.resources.hp).toBe(
                15
            );
            expect(await getPendingOutboxItems(db)).toHaveLength(0);

            // sessionStates.lastSeq updated to 1, roll seq updated to 1.
            const sessionRow = await db.sessionStates.get(CHAR_ID);
            expect(sessionRow?.lastSeq).toBe(1);
            const rolls = await listRecentRollLogs(db);
            expect(rolls[0]?.seq).toBe(1);

            // Watermarks MUST NOT advance during push!
            const meta = await getOrCreateSyncMeta(db);
            expect(meta.lastPulledEventSeq).toBe(0);
            expect(meta.lastPulledRollSeq).toBe(0);
        });
    });

    /* ---------------------------------------------------------------------- */
    /* 3. Shared Note Optimistic Conflict (Push-first, Pull-first, Chained)   */
    /* ---------------------------------------------------------------------- */
    describe("3. Shared note optimistic conflict", () => {
        const sharedNoteV1: LocalNoteRow = {
            characterId: CHAR_ID,
            id: "n1",
            authorId: PLAYER_ID,
            body: "Initial shared note",
            visibility: "party",
            color: null,
            version: 1,
            createdAt: T0,
            updatedAt: T0,
            deletedAt: null,
        };
        const PARTY_VISIBILITY = "party" as CharacterNote["visibility"];

        it.each(["push_first", "pull_first"] as const)(
            "preserves both GM v2 and Player private conflict copy and drains subsequent events unblocked (%s)",
            async (order) => {
                const server = new MockRemoteServer();
                const playerDb = openTestDb(`conflict-player-${order}`);
                const gmDb = openTestDb(`conflict-gm-${order}`);
                const playerStore = createSyncStatusStore("offline");

                const baseChar = makeCharacter();
                const initialChar: StoredCharacter = {
                    ...baseChar,
                    resources: { ...baseChar.resources, hp: 20 },
                };
                await seedBothClientsAndServer(
                    server,
                    playerDb,
                    gmDb,
                    initialChar,
                    [sharedNoteV1]
                );

                // Player offline edits n1 -> "Player draft" (auto-stamps baseVersion: 1) + queues VITALITY_DAMAGE(3).
                const noteEvent = makeEvent("NOTE_UPSERTED", {
                    note: {
                        id: "n1",
                        body: "Player draft",
                        visibility: PARTY_VISIBILITY,
                        createdAt: T0,
                        updatedAt: "2026-01-01T00:05:00.000Z",
                    },
                });
                const committedNote = await commitLocalGameEvent(playerDb, {
                    event: noteEvent,
                });
                expect(
                    committedNote.event.type === "NOTE_UPSERTED" &&
                        committedNote.event.payload.baseVersion
                ).toBe(1);

                await commitLocalGameEvent(playerDb, {
                    event: makeEvent("VITALITY_DAMAGE", { amount: 3 }),
                });

                // GM online updates n1 -> "GM update" (server bumps n1 to version 2).
                await commitLocalGameEvent(gmDb, {
                    event: makeEvent(
                        "NOTE_UPSERTED",
                        {
                            note: {
                                id: "n1",
                                body: "GM update",
                                visibility: PARTY_VISIBILITY,
                                createdAt: T0,
                                updatedAt: "2026-01-01T00:04:00.000Z",
                            },
                            baseVersion: 1,
                        },
                        { actorId: GM_ID, deviceId: "dev-gm" }
                    ),
                });
                const gmEngine = createSyncEngine({
                    db: gmDb,
                    transport: server,
                    statusStore: createSyncStatusStore("online"),
                    isOnline: () => true,
                });
                await gmEngine.push();

                const playerEngine = createSyncEngine({
                    db: playerDb,
                    transport: server,
                    statusStore: playerStore,
                    isOnline: () => true,
                });

                if (order === "push_first") {
                    await playerEngine.push();
                    await playerEngine.pull();
                } else {
                    await playerEngine.pull();
                    await playerEngine.push();
                    await playerEngine.pull();
                }

                // Conflict recorded in statusStore.
                const conflicts = playerStore.getState().conflicts;
                expect(conflicts).toHaveLength(1);
                const copyId = makeConflictCopyNoteId(noteEvent.id);
                expect(conflicts[0]).toMatchObject({
                    id: noteEvent.id,
                    kind: "note_conflict",
                    characterId: CHAR_ID,
                    noteId: "n1",
                    conflictCopyNoteId: copyId,
                    localBody: "Player draft",
                    serverBody: "GM update",
                    serverVersion: 2,
                });

                // db.notes keeps GM's n1 (v2) AND player's private conflict copy, surviving pull()!
                const gmNoteRow = await playerDb.notes.get([CHAR_ID, "n1"]);
                expect(gmNoteRow?.body).toBe("GM update");
                expect(gmNoteRow?.version).toBe(2);

                const copyRow = await playerDb.notes.get([CHAR_ID, copyId]);
                expect(copyRow?.body).toBe("Player draft");
                expect(copyRow?.visibility).toBe("private");

                // VITALITY_DAMAGE(3) drained unblocked!
                expect(server.getHydrated(CHAR_ID)?.resources.hp).toBe(17);
                expect(
                    (await loadHydratedCharacter(playerDb, CHAR_ID))?.resources
                        .hp
                ).toBe(17);

                // Conflict copy was NOT added to localEvents (Undo stack stays clean).
                const localEvents = await playerDb.localEvents.toArray();
                expect(
                    localEvents.some(
                        (e) =>
                            e.type === "NOTE_UPSERTED" &&
                            e.payload.note.id === copyId
                    )
                ).toBe(false);

                // Subsequent pull still preserves both notes.
                await playerEngine.pull();
                expect((await playerDb.notes.get([CHAR_ID, "n1"]))?.body).toBe(
                    "GM update"
                );
                expect(
                    (await playerDb.notes.get([CHAR_ID, copyId]))?.body
                ).toBe("Player draft");
            }
        );

        it("prevents chained offline edits on a conflicted note from overwriting GM v2", async () => {
            const server = new MockRemoteServer();
            const playerDb = openTestDb("conflict-chain-player");
            const gmDb = openTestDb("conflict-chain-gm");
            const playerStore = createSyncStatusStore("online");

            await seedBothClientsAndServer(
                server,
                playerDb,
                gmDb,
                makeCharacter(),
                [sharedNoteV1]
            );

            // Player offline makes TWO edits to n1:
            // Edit #1 gets baseVersion: 1 (local version -> 2).
            // Edit #2 gets baseVersion: 2 (which would match GM's v2 if not stamped to 0!).
            const edit1 = makeEvent("NOTE_UPSERTED", {
                note: {
                    id: "n1",
                    body: "Player draft 1",
                    visibility: PARTY_VISIBILITY,
                    createdAt: T0,
                    updatedAt: "2026-01-01T00:05:00.000Z",
                },
            });
            const edit2 = makeEvent("NOTE_UPSERTED", {
                note: {
                    id: "n1",
                    body: "Player draft 2",
                    visibility: PARTY_VISIBILITY,
                    createdAt: T0,
                    updatedAt: "2026-01-01T00:06:00.000Z",
                },
            });
            await commitLocalGameEvent(playerDb, { event: edit1 });
            await commitLocalGameEvent(playerDb, { event: edit2 });

            // GM updates n1 on server -> version 2 ("GM authoritative").
            await commitLocalGameEvent(gmDb, {
                event: makeEvent(
                    "NOTE_UPSERTED",
                    {
                        note: {
                            id: "n1",
                            body: "GM authoritative",
                            visibility: PARTY_VISIBILITY,
                            createdAt: T0,
                            updatedAt: "2026-01-01T00:04:00.000Z",
                        },
                        baseVersion: 1,
                    },
                    { actorId: GM_ID, deviceId: "dev-gm" }
                ),
            });
            await createSyncEngine({
                db: gmDb,
                transport: server,
                statusStore: createSyncStatusStore("online"),
                isOnline: () => true,
            }).push();

            const playerEngine = createSyncEngine({
                db: playerDb,
                transport: server,
                statusStore: playerStore,
                isOnline: () => true,
            });
            await playerEngine.push();

            // Server n1 MUST still be GM's v2, NOT overwritten by edit2!
            const serverNote = server
                .getBundle(CHAR_ID)
                ?.noteRows.find((r) => r.id === "n1");
            expect(serverNote?.body).toBe("GM authoritative");
            expect(serverNote?.version).toBe(2);

            // Both drafts preserved as private conflict copies.
            const copy1 = await playerDb.notes.get([
                CHAR_ID,
                makeConflictCopyNoteId(edit1.id),
            ]);
            const copy2 = await playerDb.notes.get([
                CHAR_ID,
                makeConflictCopyNoteId(edit2.id),
            ]);
            expect(copy1?.body).toBe("Player draft 1");
            expect(copy2?.body).toBe("Player draft 2");
            expect(playerStore.getState().conflicts).toHaveLength(2);
        });
    });

    /* ---------------------------------------------------------------------- */
    /* 4. Exponential Backoff & online/offline pause/resume                   */
    /* ---------------------------------------------------------------------- */
    describe("4. Exponential backoff and online/offline pause/resume", () => {
        it("computes 1000, 2000, 4000, 8000, 16000, 30000, 30000 ms backoff", () => {
            expect(DEFAULT_BASE_BACKOFF_MS).toBe(1_000);
            expect(DEFAULT_MAX_BACKOFF_MS).toBe(30_000);
            const schedule = [1, 2, 3, 4, 5, 6, 7].map((a) =>
                computeBackoffDelayMs(a)
            );
            expect(schedule).toEqual([
                1_000, 2_000, 4_000, 8_000, 16_000, 30_000, 30_000,
            ]);
        });

        it("enforces backoff schedule, pauses when offline, and resumes immediately when online", async () => {
            const server = new MockRemoteServer();
            const db = openTestDb("backoff");
            const clock = new FakeClock();
            const statusStore = createSyncStatusStore("online");
            let online = true;

            const bundle = server.seedCharacter(makeCharacter());
            await replaceCharacterSnapshot(db, bundle);

            await commitLocalGameEvent(db, {
                event: makeEvent("VITALITY_DAMAGE", { amount: 2 }),
            });

            let failTransport = true;
            server.onBeforePushEvent = () => {
                if (failTransport) {
                    throw new SyncTransportError("Service Unavailable", {
                        status: 503,
                    });
                }
            };

            const engine = createSyncEngine({
                db,
                transport: server,
                statusStore,
                now: clock.now,
                nowMs: clock.getNowMs,
                isOnline: () => online,
                scheduleTimer: clock.scheduleTimer,
                clearTimer: clock.clearTimer,
            });
            engine.start();

            const expectedDelays = [1_000, 2_000, 4_000, 8_000, 16_000, 30_000, 30_000];
            for (const expectedDelay of expectedDelays) {
                const res = await engine.push();
                expect(res.push?.stoppedByTransientError).toBe(true);
                expect(statusStore.getState().mode).toBe("error");

                const active = clock.activeTimers();
                expect(active).toHaveLength(1);
                expect(active[0]!.delayMs).toBe(expectedDelay);

                // Calling push() before backoff expires stops by backoff without hitting server.
                clock.nowMs += expectedDelay - 1;
                const early = await engine.push();
                expect(early.push?.stoppedByBackoff).toBe(true);
                // Waiting out the backoff must not look like an active sync.
                expect(statusStore.getState().mode).toBe("error");

                // Advance final 1ms (without triggering timer callback) so next iteration hits server.
                clock.clearTimer(active[0]!.id as unknown as TimerHandle);
                clock.nowMs += 1;
            }

            // Go offline: pauses immediately and cancels retry timer.
            online = false;
            window.dispatchEvent(new Event("offline"));
            expect(statusStore.getState().mode).toBe("offline");
            expect(clock.activeTimers()).toHaveLength(0);

            const offlinePush = await engine.push();
            expect(offlinePush.push?.stoppedOffline).toBe(true);

            // Come back online with server healthy -> resumes immediately (ignoreBackoff: true)!
            failTransport = false;
            online = true;
            window.dispatchEvent(new Event("online"));

            // Wait microtasks for the triggered syncNow to settle.
            await engine.push();
            expect(await getPendingOutboxItems(db)).toHaveLength(0);
            expect(statusStore.getState().mode).toBe("online");
            expect(statusStore.getState().lastError).toBeNull();

            engine.dispose();
        });
    });

    /* ---------------------------------------------------------------------- */
    /* 5. Permanent Rejection (42501 / 22023 / P0002)                         */
    /* ---------------------------------------------------------------------- */
    describe("5. Permanent rejection", () => {
        it("classifies permanent vs transient errors accurately", () => {
            for (const code of ["42501", "22023", "P0002", "23505", "23503", "23514", "22P02"]) {
                expect(isTransientSyncError({ code, message: "err" })).toBe(
                    false
                );
            }
            for (const status of [400, 403, 404, 422]) {
                expect(isTransientSyncError({ status, message: "err" })).toBe(
                    false
                );
            }
            for (const status of [401, 408, 429, 500, 502, 503]) {
                expect(isTransientSyncError({ status, message: "err" })).toBe(
                    true
                );
            }
            expect(classifySyncError(new TypeError("Failed to fetch")).retryable).toBe(
                true
            );
        });

        it("marks permanently rejected items as OUTBOX_STATUS_FAILED and continues draining subsequent items", async () => {
            const server = new MockRemoteServer();
            const db = openTestDb("perm-reject");
            const statusStore = createSyncStatusStore("online");

            const bundle = server.seedCharacter(makeCharacter());
            await replaceCharacterSnapshot(db, bundle);

            const bad1 = makeEvent("VITALITY_DAMAGE", { amount: 1 });
            const bad2 = makeEvent("VITALITY_DAMAGE", { amount: 2 });
            const bad3 = makeEvent("VITALITY_DAMAGE", { amount: 3 });
            const good = makeEvent("TEMP_HP_SET", { value: 9 });

            await commitLocalGameEvent(db, { event: bad1 });
            await commitLocalGameEvent(db, { event: bad2 });
            await commitLocalGameEvent(db, { event: bad3 });
            await commitLocalGameEvent(db, { event: good });

            server.onBeforePushEvent = (event) => {
                if (event.id === bad1.id) {
                    throw new SyncTransportError("RLS denied", { code: "42501" });
                }
                if (event.id === bad2.id) {
                    throw new SyncTransportError("Invalid param", {
                        code: "22023",
                    });
                }
                if (event.id === bad3.id) {
                    throw new SyncTransportError("Not found", { code: "P0002" });
                }
            };

            const engine = createSyncEngine({
                db,
                transport: server,
                statusStore,
                isOnline: () => true,
            });

            const res = await engine.push();
            expect(res.push?.failedPermanent).toBe(3);
            expect(res.push?.pushedEvents).toBe(1);
            expect(statusStore.getState().pendingCount).toBe(0);
            expect(statusStore.getState().mode).toBe("online");

            // The 3 bad items are marked status = 1 (OUTBOX_STATUS_FAILED).
            const allOutbox = await db.outbox.toArray();
            expect(allOutbox).toHaveLength(3);
            for (const row of allOutbox) {
                expect(row.status).toBe(OUTBOX_STATUS_FAILED);
                expect(row.lastError).toBeTruthy();
            }

            // The subsequent good item synced cleanly!
            expect(server.getHydrated(CHAR_ID)?.session?.tempHp).toBe(9);
        });
    });

    /* ---------------------------------------------------------------------- */
    /* 6. Guest Mode                                                          */
    /* ---------------------------------------------------------------------- */
    describe("6. Guest mode", () => {
        it("short-circuits when db.namespace === 'guest' or transport === null", async () => {
            const server = new MockRemoteServer();
            const guestDb = getLocalDb(GUEST_NAMESPACE);
            createdNamespaces.push(GUEST_NAMESPACE);

            const storeA = createSyncStatusStore("online");
            const guestNsEngine = createSyncEngine({
                db: guestDb,
                transport: server,
                statusStore: storeA,
            });

            expect(guestNsEngine.isGuestMode).toBe(true);
            const resA = await guestNsEngine.syncNow();
            expect(resA).toEqual({
                skippedGuest: true,
                push: null,
                pull: null,
            });
            expect(storeA.getState()).toMatchObject({
                mode: "guest",
                pendingCount: 0,
                lastError: null,
            });

            const authDb = openTestDb("null-transport");
            const storeB = createSyncStatusStore("online");
            const nullTransportEngine = createSyncEngine({
                db: authDb,
                transport: null,
                statusStore: storeB,
            });

            expect(nullTransportEngine.isGuestMode).toBe(true);
            const resB = await nullTransportEngine.pull();
            expect(resB).toEqual({
                skippedGuest: true,
                push: null,
                pull: null,
            });
            expect(storeB.getState().mode).toBe("guest");
        });
    });

    /* ---------------------------------------------------------------------- */
    /* 7. Mid-Pull Local Mutation Race                                        */
    /* ---------------------------------------------------------------------- */
    describe("7. Mid-pull local mutation race", () => {
        it("preserves TEMP_HP_SET(7) committed while pullChangesSince is suspended in flight", async () => {
            const server = new MockRemoteServer();
            const playerDb = openTestDb("race-player");
            const gmDb = openTestDb("race-gm");

            const baseChar = makeCharacter();
            await seedBothClientsAndServer(server, playerDb, gmDb, {
                ...baseChar,
                resources: { ...baseChar.resources, hp: 20 },
            });

            // GM deals 4 damage on server (20 -> 16).
            await commitLocalGameEvent(gmDb, {
                event: makeEvent(
                    "VITALITY_DAMAGE",
                    { amount: 4 },
                    { actorId: GM_ID, deviceId: "dev-gm" }
                ),
            });
            await createSyncEngine({
                db: gmDb,
                transport: server,
                statusStore: createSyncStatusStore("online"),
                isOnline: () => true,
            }).push();

            // Suspend player's pullChangesSince mid-flight.
            let releasePull!: () => void;
            let pullStarted!: () => void;
            const pullStartedPromise = new Promise<void>((r) => {
                pullStarted = r;
            });
            server.onBeforePull = async () => {
                pullStarted();
                await new Promise<void>((r) => {
                    releasePull = r;
                });
            };

            const playerEngine = createSyncEngine({
                db: playerDb,
                transport: server,
                statusStore: createSyncStatusStore("online"),
                isOnline: () => true,
            });

            const pullPromise = playerEngine.pull();
            await pullStartedPromise;

            // Commit TEMP_HP_SET(7) locally while pull is suspended in flight!
            await commitLocalGameEvent(playerDb, {
                event: makeEvent("TEMP_HP_SET", { value: 7 }),
            });

            releasePull();
            const pullResult = await pullPromise;
            expect(pullResult.pull?.rebasedCharacters).toBe(1);

            // Both GM's damage (hp = 16) AND player's mid-pull tempHp (7) are preserved!
            const hydrated = await loadHydratedCharacter(playerDb, CHAR_ID);
            expect(hydrated?.resources.hp).toBe(16);
            expect(hydrated?.session?.tempHp).toBe(7);

            // Outbox still contains TEMP_HP_SET(7) ready to push.
            const pending = await getPendingOutboxItems(playerDb);
            expect(pending).toHaveLength(1);
            expect(
                pending[0]?.kind === "game_event" && pending[0].event.type
            ).toBe("TEMP_HP_SET");
        });
    });

    /* ---------------------------------------------------------------------- */
    /* 8. Single-flight, 50-roll cap, remote soft-delete, and dispose()       */
    /* ---------------------------------------------------------------------- */
    describe("8. Single-flight serialization, 50-roll cap, remote soft-delete, and dispose()", () => {
        it("serializes concurrent calls and coalesces mid-flight requests into one follow-up pass", async () => {
            const server = new MockRemoteServer();
            const db = openTestDb("single-flight");

            const bundle = server.seedCharacter(makeCharacter());
            await replaceCharacterSnapshot(db, bundle);

            let inFlightPulls = 0;
            let maxConcurrentPulls = 0;
            let totalPulls = 0;
            let releaseFirstPull!: () => void;
            let firstPullStarted!: () => void;
            const firstPullStartedPromise = new Promise<void>((r) => {
                firstPullStarted = r;
            });

            server.onBeforePull = async () => {
                totalPulls += 1;
                inFlightPulls += 1;
                maxConcurrentPulls = Math.max(
                    maxConcurrentPulls,
                    inFlightPulls
                );
                if (totalPulls === 1) {
                    firstPullStarted();
                    await new Promise<void>((r) => {
                        releaseFirstPull = r;
                    });
                }
                inFlightPulls -= 1;
            };

            const engine = createSyncEngine({
                db,
                transport: server,
                statusStore: createSyncStatusStore("online"),
                isOnline: () => true,
            });

            const p1 = engine.pull();
            await firstPullStartedPromise;

            // Fire 4 concurrent requests while p1 is in flight -> must coalesce into ONE follow-up pass.
            const p2 = engine.requestPull();
            const p3 = engine.pull();
            const p4 = engine.requestPull();
            const p5 = engine.pull();

            releaseFirstPull();
            await Promise.all([p1, p2, p3, p4, p5]);

            expect(maxConcurrentPulls).toBe(1);
            expect(totalPulls).toBe(2);
        });

        it("stops when a snapshot refresh asks for another pull of the same rows", async () => {
            const server = new MockRemoteServer();
            const db = openTestDb("stable-snapshot");
            const bundle = server.seedCharacter(makeCharacter());
            const statusStore = createSyncStatusStore("online");
            let pulls = 0;
            const notified: StoredCharacter[][] = [];
            let extraPull: Promise<unknown> = Promise.resolve();

            let engine: ReturnType<typeof createSyncEngine> | null = null;
            const transport: SyncRemoteTransport = {
                pushEvent: (event) => server.pushEvent(event),
                pushRoll: (entry) => server.pushRoll(entry),
                pullChangesSince: async () => {
                    pulls += 1;
                    if (pulls > 6) {
                        throw new Error("pull loop");
                    }
                    const snapshot = server.getBundle(CHAR_ID) ?? bundle;
                    return {
                        events: [],
                        rolls: [],
                        snapshots: [clone(snapshot)],
                        deletedCharacterIds: [],
                        maxEventSeq: 0,
                        maxRollSeq: 0,
                    };
                },
            };

            engine = createSyncEngine({
                db,
                transport,
                statusStore,
                isOnline: () => true,
                onCharactersChanged: () => {
                    notified.push([]);
                    // The campaign sheet used to do this whenever characters
                    // were replaced, including by the pull that just finished.
                    extraPull = engine?.requestPull() ?? extraPull;
                },
            });

            await engine.pull();
            await extraPull;
            expect(pulls).toBe(2);
            expect(notified).toHaveLength(1);
            expect(statusStore.getState().mode).toBe("online");

            const renamed = clone(server.getBundle(CHAR_ID) ?? bundle);
            renamed.characterRow = { ...renamed.characterRow, name: "Renamed" };
            transport.pullChangesSince = async () => {
                pulls += 1;
                if (pulls > 6) {
                    throw new Error("pull loop");
                }
                return {
                    events: [],
                    rolls: [],
                    snapshots: [clone(renamed)],
                    deletedCharacterIds: [],
                    maxEventSeq: 0,
                    maxRollSeq: 0,
                };
            };
            const changed = await engine.pull();
            await extraPull;
            expect(changed.pull?.charactersMutated).toBe(true);
            expect(changed.pull?.appliedSnapshots).toBe(1);
            const local = await db.characters.get(CHAR_ID);
            expect(local?.name).toBe("Renamed");
            expect(pulls).toBe(4);
            expect(notified).toHaveLength(2);
            expect(statusStore.getState().mode).toBe("online");
        });

        it("applies snapshots that only change child rows and ignores child row order", async () => {
            const db = openTestDb("child-row-snapshot");
            const base = clone(
                new MockRemoteServer().seedCharacter(makeCharacter())
            );
            base.resourceRows = [
                { characterId: CHAR_ID, resourceRef: "slots-1", currentValue: 4, updatedAt: T0 },
                { characterId: CHAR_ID, resourceRef: "slots-2", currentValue: 2, updatedAt: T0 },
            ];
            base.conditionRows = [
                { characterId: CHAR_ID, conditionSlug: "blinded", appliedBy: GM_ID, createdAt: T0 },
                { characterId: CHAR_ID, conditionSlug: "prone", appliedBy: GM_ID, createdAt: T0 },
            ];
            base.noteRows = [
                {
                    characterId: CHAR_ID,
                    id: "note-a",
                    authorId: GM_ID,
                    body: "Owes the guild",
                    visibility: "party",
                    color: null,
                    version: 1,
                    createdAt: T0,
                    updatedAt: T0,
                    deletedAt: null,
                },
            ];
            await replaceCharacterSnapshot(db, clone(base));

            let served = clone(base);
            const transport: SyncRemoteTransport = {
                pushEvent: async () => {
                    throw new Error("unused");
                },
                pushRoll: async () => {
                    throw new Error("unused");
                },
                pullChangesSince: async () => ({
                    events: [],
                    rolls: [],
                    snapshots: [clone(served)],
                    deletedCharacterIds: [],
                    maxEventSeq: 0,
                    maxRollSeq: 0,
                }),
            };
            let notifications = 0;
            const engine = createSyncEngine({
                db,
                transport,
                statusStore: createSyncStatusStore("online"),
                isOnline: () => true,
                onCharactersChanged: () => {
                    notifications += 1;
                },
            });

            served = clone(base);
            served.resourceRows.reverse();
            served.conditionRows.reverse();
            const reordered = await engine.pull();
            expect(reordered.pull?.appliedSnapshots).toBe(0);
            expect(reordered.pull?.charactersMutated).toBe(false);
            expect(notifications).toBe(0);

            served = clone(base);
            served.conditionRows.push({
                characterId: CHAR_ID,
                conditionSlug: "poisoned",
                appliedBy: GM_ID,
                createdAt: T0,
            });
            const conditionAdded = await engine.pull();
            expect(conditionAdded.pull?.appliedSnapshots).toBe(1);
            const conditions = await db.conditions
                .where("characterId")
                .equals(CHAR_ID)
                .toArray();
            expect(conditions.map((row) => row.conditionSlug).sort()).toEqual([
                "blinded",
                "poisoned",
                "prone",
            ]);

            served = clone(served);
            served.resourceRows[1] = { ...served.resourceRows[1]!, currentValue: 1 };
            const resourceSpent = await engine.pull();
            expect(resourceSpent.pull?.appliedSnapshots).toBe(1);
            const slot = await db.resources
                .where("characterId")
                .equals(CHAR_ID)
                .filter((row) => row.resourceRef === "slots-2")
                .first();
            expect(slot?.currentValue).toBe(1);

            served = clone(served);
            served.noteRows[0] = {
                ...served.noteRows[0]!,
                body: "Paid the guild",
                version: 2,
            };
            const noteEdited = await engine.pull();
            expect(noteEdited.pull?.appliedSnapshots).toBe(1);
            expect((await db.notes.get([CHAR_ID, "note-a"]))?.body).toBe(
                "Paid the guild"
            );

            expect(notifications).toBe(3);
            engine.dispose();
        });

        it("reports an error and rolls back when the pull transaction throws", async () => {
            const server = new MockRemoteServer();
            const db = openTestDb("pull-tx-throw");
            const bundle = server.seedCharacter(makeCharacter());
            await replaceCharacterSnapshot(db, clone(bundle));
            const renamed = clone(bundle);
            renamed.characterRow = { ...renamed.characterRow, name: "Renamed" };
            const roll = { ...makeRoll(), serverSeq: 1 };

            const transport: SyncRemoteTransport = {
                pushEvent: (event) => server.pushEvent(event),
                pushRoll: (entry) => server.pushRoll(entry),
                pullChangesSince: async () => ({
                    events: [],
                    rolls: [clone(roll)],
                    snapshots: [clone(renamed)],
                    deletedCharacterIds: [],
                    maxEventSeq: 0,
                    maxRollSeq: 1,
                }),
            };
            const statusStore = createSyncStatusStore("online");
            let notifications = 0;
            const engine = createSyncEngine({
                db,
                transport,
                statusStore,
                isOnline: () => true,
                onCharactersChanged: () => {
                    notifications += 1;
                },
            });

            const getSpy = jest
                .spyOn(db.characters, "get")
                .mockRejectedValueOnce(new Error("disk is full"));

            const failed = await engine.pull();
            expect(failed.pull?.stoppedByError).toBe(true);
            expect(statusStore.getState().mode).toBe("error");
            expect(statusStore.getState().lastError).toContain("disk is full");
            expect(notifications).toBe(0);
            expect((await db.characters.get(CHAR_ID))?.name).toBe(bundle.characterRow.name);
            expect(await listRecentRollLogs(db)).toHaveLength(0);
            expect((await getOrCreateSyncMeta(db)).lastPulledRollSeq).toBe(0);

            getSpy.mockRestore();
            const recovered = await engine.pull();
            expect(recovered.pull?.stoppedByError).toBe(false);
            expect(recovered.pull?.appliedSnapshots).toBe(1);
            expect(statusStore.getState().mode).toBe("online");
            expect(statusStore.getState().lastError).toBeNull();
            expect((await db.characters.get(CHAR_ID))?.name).toBe("Renamed");
            expect(await listRecentRollLogs(db)).toHaveLength(1);
            expect((await getOrCreateSyncMeta(db)).lastPulledRollSeq).toBe(1);
            expect(notifications).toBe(1);
            engine.dispose();
        });

        it("enforces the 50-roll local cap on pull", async () => {
            const server = new MockRemoteServer();
            const db = openTestDb("roll-cap");

            for (let i = 1; i <= 65; i++) {
                await server.pushRoll(
                    makeRoll({
                        id: `remote-roll-${i}`,
                        label: `Roll ${i}`,
                        clientCreatedAt: new Date(
                            Date.parse(T0) + i * 1000
                        ).toISOString(),
                    })
                );
            }

            const engine = createSyncEngine({
                db,
                transport: server,
                statusStore: createSyncStatusStore("online"),
                isOnline: () => true,
            });

            const res = await engine.pull();
            expect(res.pull?.pulledRolls).toBe(65);

            const stored = await listRecentRollLogs(db, 100);
            expect(stored).toHaveLength(MAX_LOCAL_ROLL_LOGS);
            // Keeps the 50 most recent rolls (seq 65 down to 16).
            expect(stored[0]?.id).toBe("remote-roll-65");
            expect(stored[stored.length - 1]?.id).toBe("remote-roll-16");

            const meta = await getOrCreateSyncMeta(db);
            expect(meta.lastPulledRollSeq).toBe(65);
        });

        it("applies remote soft-delete on pull and records Undo barrier", async () => {
            const server = new MockRemoteServer();
            const playerDb = openTestDb("delete-player");
            const gmDb = openTestDb("delete-gm");

            await seedBothClientsAndServer(server, playerDb, gmDb);

            const deletedAt = "2026-01-01T01:00:00.000Z";
            await commitLocalGameEvent(gmDb, {
                event: makeEvent(
                    "CHARACTER_DELETED",
                    { deletedAt, reason: "user_delete" },
                    { actorId: GM_ID, deviceId: "dev-gm" }
                ),
            });
            await createSyncEngine({
                db: gmDb,
                transport: server,
                statusStore: createSyncStatusStore("online"),
                isOnline: () => true,
            }).push();

            const notified: StoredCharacter[][] = [];
            const playerEngine = createSyncEngine({
                db: playerDb,
                transport: server,
                statusStore: createSyncStatusStore("online"),
                isOnline: () => true,
                onCharactersChanged: (chars) => notified.push(chars),
            });

            const res = await playerEngine.pull();
            expect(res.pull?.deletedCharacters).toBe(1);

            const charRow = await playerDb.characters.get(CHAR_ID);
            expect(charRow?.deletedAt).not.toBeNull();
            expect(await loadHydratedCharacter(playerDb, CHAR_ID)).toBeNull();
            expect(notified[notified.length - 1]).toEqual([]);

            // Remote CHARACTER_DELETED recorded as Undo barrier in localEvents.
            const events = await playerDb.localEvents.toArray();
            expect(events.some((e) => e.type === "CHARACTER_DELETED")).toBe(
                true
            );
        });

        it("cleans up timers and window listeners on dispose()", async () => {
            const server = new MockRemoteServer();
            const db = openTestDb("dispose");
            const clock = new FakeClock();
            const statusStore = createSyncStatusStore("online");

            const bundle = server.seedCharacter(makeCharacter());
            await replaceCharacterSnapshot(db, bundle);

            await commitLocalGameEvent(db, {
                event: makeEvent("VITALITY_DAMAGE", { amount: 1 }),
            });

            let pushCalls = 0;
            server.onBeforePushEvent = () => {
                pushCalls += 1;
                throw new Error("Temporary failure");
            };

            const engine = createSyncEngine({
                db,
                transport: server,
                statusStore,
                now: clock.now,
                nowMs: clock.getNowMs,
                scheduleTimer: clock.scheduleTimer,
                clearTimer: clock.clearTimer,
                isOnline: () => true,
            });
            engine.start();

            await engine.push();
            expect(pushCalls).toBe(1);
            expect(clock.activeTimers()).toHaveLength(1);

            engine.dispose();
            expect(clock.activeTimers()).toHaveLength(0);

            // Firing window online/offline events or advancing timers after dispose is a clean no-op.
            window.dispatchEvent(new Event("offline"));
            window.dispatchEvent(new Event("online"));
            clock.advance(60_000);
            const afterDispose = await engine.syncNow();

            expect(pushCalls).toBe(1);
            expect(afterDispose).toEqual({
                skippedGuest: false,
                push: null,
                pull: null,
            });
        });

        it("statusStore addConflict is idempotent and supports dismissConflict / clearConflicts / reset", () => {
            const store = createSyncStatusStore("online");
            const item = {
                id: "c1",
                kind: "note_conflict" as const,
                characterId: CHAR_ID,
                noteId: "n1",
                conflictCopyNoteId: makeConflictCopyNoteId("c1"),
                localBody: "local",
                serverBody: "server",
                serverVersion: 2,
                detectedAt: T0,
            };
            store.getState().addConflict(item);
            store.getState().addConflict(item);
            expect(store.getState().conflicts).toHaveLength(1);

            store.getState().dismissConflict("c1");
            expect(store.getState().conflicts).toHaveLength(0);

            store.getState().addConflict(item);
            store.getState().clearConflicts();
            expect(store.getState().conflicts).toHaveLength(0);

            store.getState().setPendingCount(5);
            store.getState().setLastError("boom");
            store.getState().reset();
            expect(store.getState()).toMatchObject({
                mode: "guest",
                pendingCount: 0,
                lastSyncedAt: null,
                lastError: null,
                conflicts: [],
            });
        });
    });
});
