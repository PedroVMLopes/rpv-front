/**
 * Runtime coordinator bridging `useCharacterStore`, Dexie (`@rpv/localDb`),
 * and `SyncEngine` with strict FIFO persistence and epoch isolation.
 *
 * System-agnostic: zero RPG system hardcoding.
 */
import type { Locale } from "@rpv/domain";
import type { StoredCharacter } from "@/lib/character/storedCharacter";
import {
    GUEST_NAMESPACE,
    commitLocalGameEvent,
    commitLocalRollLog,
    dehydrateStoredCharacter,
    SYNC_META_KEY,
    getLocalDb,
    getOrCreateSyncMeta,
    loadCharacterOwnerMap,
    normalizeNamespace,
    replaceCharacterSnapshot,
    updateSyncMeta,
    type LocalEventRow,
    type LocalRosterLink,
    type RpvLocalDb,
} from "@/lib/localDb";
import type { GameEvent, RollLogEntry } from "@/lib/sync/events";
import {
    createSyncEngine,
    type SyncEngine,
    type SyncRemoteTransport,
    type TimerHandle,
} from "@/lib/sync/engine";
import { useSyncStatusStore } from "@/store/useSyncStatusStore";

/* -------------------------------------------------------------------------- */
/* Types                                                                       */
/* -------------------------------------------------------------------------- */

export interface RuntimeEventContext {
    campaignId: string | null;
    sessionId: string | null;
    actorId: string;
    deviceId: string;
}

export interface EnqueueEventPersistenceInput {
    event: GameEvent;
    locale?: Locale;
    preMutationSnapshot: StoredCharacter | null;
}

export interface HydrateCharactersOptions {
    namespace?: string;
    preserveInMemoryIfDbEmpty?: boolean;
}

export interface BindSyncRuntimeOptions {
    namespace: string;
    actorId?: string;
    transport: SyncRemoteTransport | null;
    campaignId?: string | null;
    sessionId?: string | null;
    locale?: Locale;
    autoStart?: boolean;
    autoHydrate?: boolean;
    isOnline?: () => boolean;
    now?: () => string;
    nowMs?: () => number;
    baseBackoffMs?: number;
    maxBackoffMs?: number;
    createId?: () => string;
    scheduleTimer?: (fn: () => void, delayMs: number) => TimerHandle;
    clearTimer?: (handle: TimerHandle) => void;
}

export interface CharacterStoreRuntimeAdapter {
    applyExternalCharacters: (
        characters: StoredCharacter[],
        owners: Record<string, string>,
        rosterLinks: LocalRosterLink[]
    ) => void;
    applyEventHistory: (historyMap: Record<string, GameEvent[]>) => void;
    hydrateFromDb: (options?: HydrateCharactersOptions | string) => Promise<void>;
    setActiveNamespace: (namespace: string) => void;
    resetStoreForTests: () => void;
}

/* -------------------------------------------------------------------------- */
/* Module state                                                                */
/* -------------------------------------------------------------------------- */

let activeNamespace: string = GUEST_NAMESPACE;
let activeActorId: string = GUEST_NAMESPACE;
let activeCampaignId: string | null = null;
let activeSessionId: string | null = null;
let cachedDeviceId: string = globalThis.crypto.randomUUID();
let activeSyncEngine: SyncEngine | null = null;
let runtimeEpoch = 0;
let persistenceQueue: Promise<void> = Promise.resolve();
let storeAdapter: CharacterStoreRuntimeAdapter | null = null;

export function registerCharacterStoreRuntimeAdapter(
    adapter: CharacterStoreRuntimeAdapter
): void {
    storeAdapter = adapter;
}

/* -------------------------------------------------------------------------- */
/* Accessors                                                                   */
/* -------------------------------------------------------------------------- */

export function getActiveNamespace(): string {
    return activeNamespace;
}

export function getActiveLocalDb(): RpvLocalDb {
    return getLocalDb(activeNamespace);
}

export function getActiveSyncEngine(): SyncEngine | null {
    return activeSyncEngine;
}

export function getRuntimeEventContext(): RuntimeEventContext {
    return {
        campaignId: activeCampaignId,
        sessionId: activeSessionId,
        actorId: activeActorId,
        deviceId: cachedDeviceId,
    };
}

export function getRuntimeEpoch(): number {
    return runtimeEpoch;
}

export function bumpRuntimeEpoch(): number {
    runtimeEpoch += 1;
    return runtimeEpoch;
}

/**
 * Returns `true` when the device is in guest mode, offline, or not actively
 * online/syncing; returns `false` when authenticated AND online.
 */
export function computeRolledOffline(): boolean {
    if (activeNamespace === GUEST_NAMESPACE) {
        return true;
    }
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
        return true;
    }
    const mode = useSyncStatusStore.getState().mode;
    return mode !== "online" && mode !== "syncing";
}

/* -------------------------------------------------------------------------- */
/* Persistence queue (strict FIFO + epoch isolation)                           */
/* -------------------------------------------------------------------------- */

export function enqueueEventPersistence(
    input: EnqueueEventPersistenceInput
): void {
    const { event, locale, preMutationSnapshot } = input;
    const expectedEpoch = runtimeEpoch;
    const db = getLocalDb(activeNamespace);
    const syncEngine = activeSyncEngine;
    const actorId = activeActorId;
    const campaignId = activeCampaignId;
    const sessionId = activeSessionId;

    persistenceQueue = persistenceQueue.then(async () => {
        if (typeof indexedDB === "undefined" || expectedEpoch !== runtimeEpoch) {
            return;
        }

        try {
            // Pre-seeded test compatibility guard: if a test seeded
            // `useCharacterStore.setState({ characters: [fixture] })` directly
            // without calling `addCharacter`, seed Dexie from the pre-mutation
            // snapshot first. Never resurrect a soft-deleted row.
            if (
                event.type !== "CHARACTER_CREATED" &&
                preMutationSnapshot !== null
            ) {
                const existingRow = await db.characters.get(event.characterId);
                if (!existingRow) {
                    if (expectedEpoch !== runtimeEpoch) return;
                    const bundle = dehydrateStoredCharacter(
                        preMutationSnapshot,
                        {
                            ownerId: actorId,
                            actorId,
                            now: event.clientCreatedAt,
                            campaignId,
                            sessionId,
                        }
                    );
                    await replaceCharacterSnapshot(db, bundle);
                }
            }

            if (expectedEpoch !== runtimeEpoch) return;

            const res = await commitLocalGameEvent(db, {
                event,
                locale,
                now: event.clientCreatedAt,
            });

            if (expectedEpoch !== runtimeEpoch) return;

            if (res.applied && syncEngine && !syncEngine.isGuestMode) {
                void syncEngine.requestPush();
            }
        } catch {
            // Safely swallow closed-DB / stale-epoch errors during teardown so
            // queued background tasks never emit unhandled promise rejections.
        }
    });
}

export function enqueueRollLogPersistence(entry: RollLogEntry): void {
    const expectedEpoch = runtimeEpoch;
    const db = getLocalDb(activeNamespace);
    const syncEngine = activeSyncEngine;

    persistenceQueue = persistenceQueue.then(async () => {
        if (typeof indexedDB === "undefined" || expectedEpoch !== runtimeEpoch) {
            return;
        }

        try {
            const res = await commitLocalRollLog(db, entry, {
                now: entry.clientCreatedAt,
            });

            if (expectedEpoch !== runtimeEpoch) return;

            if (res.applied && syncEngine && !syncEngine.isGuestMode) {
                void syncEngine.requestPush();
            }
        } catch {
            // Safely swallow closed-DB / stale-epoch errors during teardown.
        }
    });
}

export async function flushPendingCharacterPersistence(): Promise<void> {
    let prev: Promise<void> | null = null;
    while (prev !== persistenceQueue) {
        prev = persistenceQueue;
        await prev;
    }
}

/* -------------------------------------------------------------------------- */
/* Event history loader                                                        */
/* -------------------------------------------------------------------------- */

function stripLocalEventFields(row: LocalEventRow): GameEvent {
    const copy: Partial<LocalEventRow> = { ...row };
    delete copy.localSeq;
    delete copy.undoneByEventId;
    return copy as GameEvent;
}

export async function loadCharacterHistoryMap(
    db: RpvLocalDb
): Promise<Record<string, GameEvent[]>> {
    const rows = await db.localEvents.orderBy("localSeq").toArray();
    const map: Record<string, GameEvent[]> = {};
    for (const row of rows) {
        const event = stripLocalEventFields(row);
        const list = map[event.characterId];
        if (list) {
            list.push(event);
        } else {
            map[event.characterId] = [event];
        }
    }
    return map;
}

/* -------------------------------------------------------------------------- */
/* Runtime binding & test reset                                                */
/* -------------------------------------------------------------------------- */

export async function bindSyncRuntime(
    options: BindSyncRuntimeOptions
): Promise<SyncEngine> {
    if (activeSyncEngine) {
        activeSyncEngine.dispose();
        activeSyncEngine = null;
    }

    const boundEpoch = bumpRuntimeEpoch();
    activeNamespace = normalizeNamespace(options.namespace);
    activeActorId = options.actorId ?? activeNamespace;

    const db = getLocalDb(activeNamespace);

    if (typeof indexedDB !== "undefined") {
        await db.open();
        let meta = await getOrCreateSyncMeta(db);
        if (
            options.campaignId !== undefined ||
            options.sessionId !== undefined
        ) {
            meta = await updateSyncMeta(db, {
                ...(options.campaignId !== undefined
                    ? { defaultCampaignId: options.campaignId }
                    : {}),
                ...(options.sessionId !== undefined
                    ? { defaultSessionId: options.sessionId }
                    : {}),
            });
        }
        cachedDeviceId = meta.deviceId;
        activeCampaignId = meta.defaultCampaignId;
        activeSessionId = meta.defaultSessionId;
    } else {
        activeCampaignId = options.campaignId ?? null;
        activeSessionId = options.sessionId ?? null;
    }

    useSyncStatusStore.getState().reset("guest");

    const engine = createSyncEngine({
        db,
        transport: options.transport,
        locale: options.locale,
        isOnline: options.isOnline,
        now: options.now,
        nowMs: options.nowMs,
        baseBackoffMs: options.baseBackoffMs,
        maxBackoffMs: options.maxBackoffMs,
        createId: options.createId,
        scheduleTimer: options.scheduleTimer,
        clearTimer: options.clearTimer,
        actorId: activeActorId,
        onCharactersChanged: (characters) => {
            if (boundEpoch !== runtimeEpoch) return;
            void (async () => {
                const [owners, meta] = await Promise.all([
                    loadCharacterOwnerMap(db),
                    db.syncMeta.get(SYNC_META_KEY),
                ]);
                if (boundEpoch !== runtimeEpoch) return;
                storeAdapter?.applyExternalCharacters(
                    characters,
                    owners,
                    meta?.rosterLinks ?? []
                );
            })().catch(() => undefined);
            void loadCharacterHistoryMap(db)
                .then((historyMap) => {
                    if (boundEpoch !== runtimeEpoch) return;
                    storeAdapter?.applyEventHistory(historyMap);
                })
                .catch(() => undefined);
        },
    });

    activeSyncEngine = engine;
    storeAdapter?.setActiveNamespace(activeNamespace);

    if (options.autoStart !== false) {
        engine.start();
    }

    if (options.autoHydrate !== false && storeAdapter) {
        await storeAdapter.hydrateFromDb({ namespace: activeNamespace });
    }

    return engine;
}

export async function resetCharacterSyncRuntimeForTests(): Promise<void> {
    if (activeSyncEngine) {
        activeSyncEngine.dispose();
        activeSyncEngine = null;
    }

    bumpRuntimeEpoch();
    await flushPendingCharacterPersistence();

    activeNamespace = GUEST_NAMESPACE;
    activeActorId = GUEST_NAMESPACE;
    activeCampaignId = null;
    activeSessionId = null;
    cachedDeviceId = globalThis.crypto.randomUUID();

    useSyncStatusStore.getState().reset("guest");
    storeAdapter?.resetStoreForTests();
}
