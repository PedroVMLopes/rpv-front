/**
 * Local transactional store (Dexie / IndexedDB), one database per namespace.
 *
 * Rules (see AGENTS.md):
 * - 100% system-agnostic: every slug / ref / key stored here is opaque.
 * - Only authored build data and live play state are persisted. Derived data
 *   (`modifiers`, `grants`, resource maxima) is NEVER stored; it is recomputed
 *   on hydration by the engine.
 * - The outbox uses a *numeric* `status` (`0` pending, `1` failed) because
 *   IndexedDB cannot index booleans.
 */
import Dexie, { type Table } from "dexie";
import type { BaseStats, CharacterInventory, CharacterType, ItemStack } from "@rpv/domain";
import type { SystemKey } from "@/presets";
import type {
    CharacterConcentration,
    CharacterDeathSaves,
    CharacterSelections,
    NoteColor,
    NoteVisibility,
} from "@/lib/character/storedCharacter";
import type { GameEvent, RollLogEntry } from "@/lib/sync/events";

/* -------------------------------------------------------------------------- */
/* Constants                                                                   */
/* -------------------------------------------------------------------------- */

export const LOCAL_DB_PREFIX = "rpv-local-v1:";
export const GUEST_NAMESPACE = "guest";
export const SYNC_META_KEY = "meta";
export const MAX_LOCAL_ROLL_LOGS = 50;
export const OUTBOX_STATUS_PENDING = 0;
export const OUTBOX_STATUS_FAILED = 1;

const MAX_NAMESPACE_LENGTH = 128;

/* -------------------------------------------------------------------------- */
/* Row types                                                                   */
/* -------------------------------------------------------------------------- */

/** Authored build data. `selections` never carries `inventory` / `currency`. */
export type LocalCharacterSelections = Omit<
    CharacterSelections,
    "inventory" | "currency"
>;

export interface LocalCharacterRow {
    id: string;
    ownerId: string;
    campaignId: string | null;
    schemaVersion: number;
    type: CharacterType;
    system: SystemKey;
    language: string;
    name: string;
    baseStats: BaseStats;
    selections: LocalCharacterSelections;
    systemData: Record<string, unknown>;
    version: number;
    createdAt: string;
    updatedAt: string;
    /** ISO-8601 tombstone; `null` while the character is alive. */
    deletedAt: string | null;
}

export interface LocalInventoryRow {
    characterId: string;
    bag: ItemStack[];
    equipped: CharacterInventory["equipped"];
    equippedMulti: CharacterInventory["equippedMulti"];
    attuned: string[];
    /** `null` = wallet never seeded (client `undefined`); `{}` = empty wallet. */
    currency: Record<string, number> | null;
    version: number;
    updatedAt: string;
}

export interface LocalSessionStateRow {
    characterId: string;
    sessionId: string | null;
    hp: number;
    tempHp: number;
    exhaustion: number;
    concentratingOn: CharacterConcentration | null;
    deathSaves: CharacterDeathSaves | null;
    metaPoints: Record<string, number>;
    version: number;
    lastSeq: number;
    updatedAt: string;
}

/** Current value of one opaque resource pool. Never `resourceRef === "hp"`. */
export interface LocalResourceRow {
    characterId: string;
    resourceRef: string;
    currentValue: number;
    updatedAt: string;
}

export interface LocalConditionRow {
    characterId: string;
    conditionSlug: string;
    appliedBy: string | null;
    createdAt: string;
}

export interface LocalNoteRow {
    characterId: string;
    id: string;
    authorId: string;
    body: string;
    visibility: NoteVisibility | "party" | "gm";
    color: NoteColor | null;
    version: number;
    createdAt: string;
    updatedAt: string;
    /** ISO-8601 tombstone; tombstones are kept so deletes can sync. */
    deletedAt: string | null;
}

/** Event as stored locally (`localSeq` is the auto-increment local order). */
export type LocalEventRow = GameEvent & {
    localSeq?: number;
    undoneByEventId?: string | null;
};

export type LocalRollLogRow = RollLogEntry & {
    /** Server watermark; `null` until synced. */
    seq: number | null;
    /** Monotonic local insertion order. */
    localOrder: number;
};

export type OutboxStatus =
    | typeof OUTBOX_STATUS_PENDING
    | typeof OUTBOX_STATUS_FAILED;

interface OutboxItemBase {
    /** Auto-increment FIFO order. */
    outboxSeq?: number;
    /** Idempotency key (event id / roll log id). */
    id: string;
    characterId: string | null;
    status: OutboxStatus;
    attempts: number;
    nextRetryAt: string | null;
    lastError: string | null;
    createdAt: string;
}

export interface GameEventOutboxItem extends OutboxItemBase {
    kind: "game_event";
    characterId: string;
    event: GameEvent;
}

export interface RollLogOutboxItem extends OutboxItemBase {
    kind: "roll_log";
    entry: RollLogEntry;
}

export type OutboxItem = GameEventOutboxItem | RollLogOutboxItem;

/** A character linked to a non-solo campaign seat. Not a rules concept. */
export interface LocalRosterLink {
    characterId: string;
    campaignId: string;
    sessionId: string;
    userId: string;
}

export interface LocalSyncMetaRow {
    key: typeof SYNC_META_KEY;
    deviceId: string;
    lastPulledEventSeq: number;
    lastPulledRollSeq: number;
    defaultCampaignId: string | null;
    defaultSessionId: string | null;
    legacyMigratedAt: string | null;
    /** Last successful roster pull. Omitted until the first one. */
    rosterLinks?: LocalRosterLink[];
}

/* -------------------------------------------------------------------------- */
/* Database                                                                    */
/* -------------------------------------------------------------------------- */

export class RpvLocalDb extends Dexie {
    readonly namespace: string;

    characters!: Table<LocalCharacterRow, string>;
    inventories!: Table<LocalInventoryRow, string>;
    sessionStates!: Table<LocalSessionStateRow, string>;
    resources!: Table<LocalResourceRow, [string, string]>;
    conditions!: Table<LocalConditionRow, [string, string]>;
    notes!: Table<LocalNoteRow, [string, string]>;
    localEvents!: Table<LocalEventRow, number>;
    rollLogs!: Table<LocalRollLogRow, string>;
    outbox!: Table<OutboxItem, number>;
    syncMeta!: Table<LocalSyncMetaRow, string>;

    constructor(namespace: string) {
        super(getLocalDbName(namespace));
        this.namespace = normalizeNamespace(namespace);

        this.version(1).stores({
            characters: "id, ownerId, campaignId, updatedAt, deletedAt",
            inventories: "characterId, updatedAt",
            sessionStates: "characterId, sessionId, updatedAt",
            resources: "[characterId+resourceRef], characterId",
            conditions: "[characterId+conditionSlug], characterId",
            notes: "[characterId+id], characterId, [characterId+updatedAt]",
            localEvents:
                "++localSeq, &id, [characterId+localSeq], characterId, clientCreatedAt",
            rollLogs: "id, seq, characterId, clientCreatedAt",
            outbox:
                "++outboxSeq, &id, [status+outboxSeq], [status+createdAt], kind, characterId",
            syncMeta: "key",
        });
    }
}

/* -------------------------------------------------------------------------- */
/* Namespace + registry                                                        */
/* -------------------------------------------------------------------------- */

export function normalizeNamespace(namespace: string): string {
    if (typeof namespace !== "string") {
        throw new Error("Local DB namespace must be a string");
    }
    const normalized = namespace.trim();
    if (normalized.length === 0) {
        throw new Error("Local DB namespace must not be empty");
    }
    if (normalized.length > MAX_NAMESPACE_LENGTH) {
        throw new Error(
            `Local DB namespace must be at most ${MAX_NAMESPACE_LENGTH} characters`
        );
    }
    if (/\s/.test(normalized)) {
        throw new Error("Local DB namespace must not contain whitespace");
    }
    return normalized;
}

export function getLocalDbName(namespace: string): string {
    return `${LOCAL_DB_PREFIX}${normalizeNamespace(namespace)}`;
}

const registry = new Map<string, RpvLocalDb>();

export function getLocalDb(namespace: string): RpvLocalDb {
    const normalized = normalizeNamespace(namespace);
    let db = registry.get(normalized);
    if (!db) {
        db = new RpvLocalDb(normalized);
        registry.set(normalized, db);
    }
    return db;
}

export function closeLocalDb(namespace: string): void {
    const normalized = normalizeNamespace(namespace);
    const db = registry.get(normalized);
    if (db) {
        db.close();
        registry.delete(normalized);
    }
}

export function resetLocalDbRegistryForTests(): void {
    for (const db of registry.values()) {
        db.close();
    }
    registry.clear();
}

export async function deleteLocalDbForTests(namespace: string): Promise<void> {
    closeLocalDb(namespace);
    await Dexie.delete(getLocalDbName(namespace));
}

/* -------------------------------------------------------------------------- */
/* Sync meta                                                                   */
/* -------------------------------------------------------------------------- */

function newDeviceId(): string {
    return globalThis.crypto.randomUUID();
}

/** Must run inside a transaction that includes `db.syncMeta`. */
async function readOrInitSyncMeta(db: RpvLocalDb): Promise<LocalSyncMetaRow> {
    const existing = await db.syncMeta.get(SYNC_META_KEY);
    if (existing) {
        return existing;
    }
    const created: LocalSyncMetaRow = {
        key: SYNC_META_KEY,
        deviceId: newDeviceId(),
        lastPulledEventSeq: 0,
        lastPulledRollSeq: 0,
        defaultCampaignId: null,
        defaultSessionId: null,
        legacyMigratedAt: null,
    };
    await db.syncMeta.put(created);
    return created;
}

/** Returns the sync meta row, persisting a device UUID the first time. */
export function getOrCreateSyncMeta(db: RpvLocalDb): Promise<LocalSyncMetaRow> {
    return db.transaction("rw", db.syncMeta, () => readOrInitSyncMeta(db));
}

export function updateSyncMeta(
    db: RpvLocalDb,
    patch: Partial<Omit<LocalSyncMetaRow, "key" | "deviceId">>
): Promise<LocalSyncMetaRow> {
    return db.transaction("rw", db.syncMeta, async () => {
        const current = await readOrInitSyncMeta(db);
        const next: LocalSyncMetaRow = {
            ...current,
            ...patch,
            key: SYNC_META_KEY,
            deviceId: current.deviceId,
        };
        await db.syncMeta.put(next);
        return next;
    });
}
