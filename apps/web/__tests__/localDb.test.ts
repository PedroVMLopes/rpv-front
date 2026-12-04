import Dexie from "dexie";
import type { CharacterInventory, CharacterType } from "@rpv/domain";
import {
    buildStoredCharacter,
    loadStoredCharacter,
} from "../lib/character/buildCharacter";
import { getResourceMax } from "../lib/character/presetStats";
import type {
    CharacterNote,
    StoredCharacter,
} from "../lib/character/storedCharacter";
import {
    GUEST_NAMESPACE,
    LOCAL_DB_PREFIX,
    MAX_LOCAL_ROLL_LOGS,
    OUTBOX_STATUS_PENDING,
    closeLocalDb,
    commitLocalGameEvent,
    commitLocalRollLog,
    dehydrateStoredCharacter,
    deleteLocalDbForTests,
    findNextUndoableLocalEvent,
    getCharacterLocalEvents,
    getLocalDb,
    getLocalDbName,
    getOrCreateSyncMeta,
    getPendingOutboxItems,
    hydrateStoredCharacter,
    listRecentRollLogs,
    loadAllHydratedCharacters,
    loadHydratedCharacter,
    normalizeNamespace,
    readCharacterBundle,
    replaceCharacterSnapshot,
    replaceCharacterSnapshotInTx,
    resetLocalDbRegistryForTests,
    updateSyncMeta,
    type DehydrateCharacterContext,
    type DehydratedCharacterBundle,
    type RpvLocalDb,
} from "../lib/localDb";
import {
    buildUndoEvent,
    projectGameEvent,
    type GameEvent,
    type GameEventBase,
    type GameEventOf,
    type GameEventPayloadMap,
    type GameEventType,
    type InventoryUpdateOp,
    type RollLogEntry,
} from "../lib/sync/events";

/* -------------------------------------------------------------------------- */
/* Fixtures                                                                    */
/* -------------------------------------------------------------------------- */

const CHAR_ID = "char-1";
const AMULET = "rpv_amulet-of-vitality"; // +5 max HP when equipped
const WAND = "rpv_wand-of-magic-missiles"; // charged item
const T0 = "2026-01-01T00:00:00.000Z";

const attributes = [
    "strength",
    "dexterity",
    "constitution",
    "intelligence",
    "wisdom",
    "charisma",
].map((name) => ({ name, value: name === "constitution" ? 14 : 10 }));

type MakeOptions = {
    type?: CharacterType;
    characterClass?: "fighter" | "wizard";
    level?: number;
    language?: "en" | "pt-BR";
    inventory?: Partial<CharacterInventory>;
};

function makeCharacter(options: MakeOptions = {}): StoredCharacter {
    const characterClass = options.characterClass ?? "fighter";
    const language = options.language ?? "en";
    return buildStoredCharacter({
        id: CHAR_ID,
        type: options.type ?? "player",
        system: "dnd",
        locale: language,
        formData: {
            name: "Test Hero",
            ac: 12,
            attributes,
            characterClass,
            race: "human",
            level: options.level ?? 3,
            language,
            choices: {
                grantPicks:
                    characterClass === "fighter"
                        ? {
                              "class:fighter:base:exclusive:starting-wealth":
                                  "equipment",
                          }
                        : {},
            },
            ...(options.inventory
                ? {
                      inventory: {
                          bag: [],
                          equipped: {},
                          equippedMulti: {},
                          ...options.inventory,
                      },
                  }
                : {}),
        },
    });
}

let eventSeq = 0;
function ev<T extends GameEventType>(
    type: T,
    payload: GameEventPayloadMap[T],
    overrides: Partial<GameEventBase> = {}
): GameEventOf<T> {
    eventSeq += 1;
    return {
        id: `evt-${eventSeq}`,
        campaignId: null,
        sessionId: null,
        characterId: CHAR_ID,
        actorId: "user-1",
        deviceId: "device-1",
        baseVersion: 0,
        clientCreatedAt: T0,
        type,
        payload,
        ...overrides,
    } as GameEventOf<T>;
}

function inv(action: InventoryUpdateOp) {
    return ev("INVENTORY_UPDATED", { action });
}

function created(snapshot: StoredCharacter) {
    return ev("CHARACTER_CREATED", {
        characterType: snapshot.type,
        system: snapshot.system,
        locale: snapshot.language,
        formData: {},
        snapshot,
    });
}

function note(overrides: Partial<CharacterNote> = {}): CharacterNote {
    return {
        id: "note-1",
        body: "First note",
        createdAt: "2026-01-01T10:00:00.000Z",
        updatedAt: "2026-01-01T10:00:00.000Z",
        visibility: "private",
        ...overrides,
    };
}

function roll(id: string, overrides: Partial<RollLogEntry> = {}): RollLogEntry {
    return {
        id,
        campaignId: null,
        sessionId: null,
        characterId: CHAR_ID,
        actorId: "user-1",
        deviceId: "device-1",
        rollKind: "check",
        label: "Test roll",
        payload: { dice: [{ sides: 20, result: 7 }], total: 7 },
        rolledOffline: true,
        visibility: "private",
        clientCreatedAt: T0,
        ...overrides,
    };
}

/** Project and assert the event applied; returns the new character. */
function apply(character: StoredCharacter, event: GameEvent): StoredCharacter {
    const result = projectGameEvent(character, event);
    expect(result.status).toBe("applied");
    return result.character as StoredCharacter;
}

const ctx: DehydrateCharacterContext = {
    ownerId: "user-a",
    actorId: "user-a",
    now: T0,
};

/** Namespaces opened by a test; wiped after each one. */
const usedNamespaces = new Set<string>();
function open(namespace: string): RpvLocalDb {
    usedNamespaces.add(namespace);
    return getLocalDb(namespace);
}

afterEach(async () => {
    resetLocalDbRegistryForTests();
    for (const namespace of usedNamespaces) {
        await deleteLocalDbForTests(namespace);
    }
    usedNamespaces.clear();
});

async function persist(
    db: RpvLocalDb,
    character: StoredCharacter,
    existing?: DehydratedCharacterBundle | null
): Promise<DehydratedCharacterBundle> {
    const bundle = dehydrateStoredCharacter(character, { ...ctx, existing });
    await replaceCharacterSnapshot(db, bundle);
    return bundle;
}

async function counts(db: RpvLocalDb) {
    return {
        characters: await db.characters.count(),
        inventories: await db.inventories.count(),
        sessionStates: await db.sessionStates.count(),
        resources: await db.resources.count(),
        conditions: await db.conditions.count(),
        notes: await db.notes.count(),
        localEvents: await db.localEvents.count(),
        rollLogs: await db.rollLogs.count(),
        outbox: await db.outbox.count(),
    };
}

function maxHp(character: StoredCharacter): number {
    return getResourceMax(character, "hp") as number;
}

/* -------------------------------------------------------------------------- */
/* Namespaces                                                                  */
/* -------------------------------------------------------------------------- */

describe("namespaces", () => {
    it("uses one database per namespace", () => {
        expect(LOCAL_DB_PREFIX).toBe("rpv-local-v1:");
        expect(getLocalDbName(GUEST_NAMESPACE)).toBe("rpv-local-v1:guest");
        expect(getLocalDbName("  user-a ")).toBe("rpv-local-v1:user-a");

        const guest = open("guest");
        const userA = open("user-a");
        const userB = open("user-b");
        expect(guest.name).toBe("rpv-local-v1:guest");
        expect(userA.name).toBe("rpv-local-v1:user-a");
        expect(userB.name).toBe("rpv-local-v1:user-b");
        expect(getLocalDb("user-a")).toBe(userA);
        expect(getLocalDb(" user-a ")).toBe(userA);
        expect(userA.namespace).toBe("user-a");
    });

    it("isolates data between namespaces", async () => {
        const guest = open("guest");
        const userA = open("user-a");
        const userB = open("user-b");

        await commitLocalGameEvent(userA, { event: created(makeCharacter()) });

        expect((await counts(userA)).characters).toBe(1);
        expect((await counts(guest)).characters).toBe(0);
        expect((await counts(userB)).characters).toBe(0);
        expect(await loadHydratedCharacter(userB, CHAR_ID)).toBeNull();
        expect(await loadHydratedCharacter(userA, CHAR_ID)).not.toBeNull();

        const names = await Dexie.getDatabaseNames();
        expect(names).toEqual(
            expect.arrayContaining([
                "rpv-local-v1:guest",
                "rpv-local-v1:user-a",
                "rpv-local-v1:user-b",
            ])
        );
    });

    it("validates namespaces", () => {
        expect(normalizeNamespace("  abc ")).toBe("abc");
        expect(() => normalizeNamespace("")).toThrow();
        expect(() => normalizeNamespace("   ")).toThrow();
        expect(() => normalizeNamespace("a b")).toThrow();
        expect(() => normalizeNamespace("a\tb")).toThrow();
        expect(() => normalizeNamespace("x".repeat(128))).not.toThrow();
        expect(() => normalizeNamespace("x".repeat(129))).toThrow();
        expect(() => getLocalDb("bad ns")).toThrow();
    });

    it("persists the device id across close / reopen and keeps meta defaults", async () => {
        const first = open("user-a");
        const meta = await getOrCreateSyncMeta(first);
        expect(meta.key).toBe("meta");
        expect(meta.deviceId).toMatch(/^[0-9a-f-]{36}$/);
        expect(meta).toMatchObject({
            lastPulledEventSeq: 0,
            lastPulledRollSeq: 0,
            defaultCampaignId: null,
            defaultSessionId: null,
            legacyMigratedAt: null,
        });

        const updated = await updateSyncMeta(first, {
            lastPulledEventSeq: 42,
            defaultCampaignId: "camp-1",
        });
        expect(updated.deviceId).toBe(meta.deviceId);

        closeLocalDb("user-a");
        const reopened = open("user-a");
        expect(reopened).not.toBe(first);
        const again = await getOrCreateSyncMeta(reopened);
        expect(again).toEqual({
            ...meta,
            lastPulledEventSeq: 42,
            defaultCampaignId: "camp-1",
        });

        const other = await getOrCreateSyncMeta(open("user-b"));
        expect(other.deviceId).not.toBe(meta.deviceId);
    });
});

/* -------------------------------------------------------------------------- */
/* Hydration round trips                                                       */
/* -------------------------------------------------------------------------- */

describe("StoredCharacter dehydration / hydration", () => {
    function richPlayer(): StoredCharacter {
        let c = makeCharacter({
            characterClass: "wizard",
            level: 3,
            language: "pt-BR",
            inventory: { bag: [{ slug: AMULET, quantity: 1 }] },
        });
        c = apply(c, inv({ type: "equip", slotId: "amulet", slug: AMULET }));
        c = apply(
            c,
            inv({ type: "add_to_bag", slug: WAND, instanceIds: ["wand-1"] })
        );
        c = apply(c, inv({ type: "spend_charges", instanceId: "wand-1" }));
        c = apply(
            c,
            ev("RESOURCE_DELTA", { ref: "spell-slots-1", delta: -2 })
        );
        c = apply(
            c,
            ev("CURRENCY_SET", {
                mode: "replace",
                currency: { gold: 25, silver: 3 },
            })
        );
        c = apply(c, ev("CONDITION_ADDED", { slug: "prone" }));
        c = apply(c, ev("CONDITION_ADDED", { slug: "blinded" }));
        c = apply(c, ev("EXHAUSTION_SET", { level: 2 }));
        c = apply(c, ev("TEMP_HP_SET", { value: 4 }));
        c = apply(
            c,
            ev("CONCENTRATION_SET", {
                concentration: { slug: "bless", slotLevel: 1 },
            })
        );
        c = apply(
            c,
            ev("DEATH_SAVE_SET", {
                mode: "set",
                deathSaves: { successes: 1, failures: 2 },
            })
        );
        c = apply(c, ev("META_POINT_SET", { ref: "inspiration", value: 1 }));
        c = apply(
            c,
            ev("NOTE_UPSERTED", {
                note: note({ id: "n-old", createdAt: "2026-01-01T09:00:00.000Z" }),
            })
        );
        c = apply(
            c,
            ev("NOTE_UPSERTED", {
                note: note({
                    id: "n-new",
                    body: "Second",
                    createdAt: "2026-01-01T11:00:00.000Z",
                    updatedAt: "2026-01-01T11:00:00.000Z",
                    color: "chart-2",
                }),
            })
        );
        return c;
    }

    it("round-trips a rich player losslessly and stores no derived data", async () => {
        const db = open("user-a");
        const character = richPlayer();
        expect(character.language).toBe("pt-BR");
        expect(character.grants.length).toBeGreaterThan(0);
        expect(character.modifiers.length).toBeGreaterThan(0);
        expect(character.resources["spell-slots-1"]).toBeDefined();

        const bundle = await persist(db, character);

        // Nothing derived reaches Dexie.
        const characterRow = await db.characters.get(CHAR_ID);
        expect(characterRow).toBeDefined();
        expect(characterRow).not.toHaveProperty("modifiers");
        expect(characterRow).not.toHaveProperty("grants");
        expect(characterRow?.selections).not.toHaveProperty("inventory");
        expect(characterRow?.selections).not.toHaveProperty("currency");
        expect(characterRow?.language).toBe("pt-BR");
        const serialized = JSON.stringify(await counts(db)) +
            JSON.stringify(await db.characters.toArray());
        expect(serialized).not.toContain('"modifiers"');
        expect(serialized).not.toContain('"grants":');
        const resourceRefs = (await db.resources.toArray()).map((r) => r.resourceRef);
        expect(resourceRefs).not.toContain("hp");
        expect(resourceRefs).toEqual(
            expect.arrayContaining(["spell-slots-1"])
        );

        const inventoryRow = await db.inventories.get(CHAR_ID);
        expect(inventoryRow?.equipped.amulet).toBe(AMULET);
        expect(inventoryRow?.currency).toEqual({ gold: 25, silver: 3 });
        expect(inventoryRow?.bag.find((s) => s.instanceId === "wand-1")).toBeDefined();

        const sessionRow = await db.sessionStates.get(CHAR_ID);
        expect(sessionRow).toMatchObject({
            hp: character.resources.hp,
            tempHp: 4,
            exhaustion: 2,
            concentratingOn: { slug: "bless", slotLevel: 1 },
            deathSaves: { successes: 1, failures: 2 },
            metaPoints: { inspiration: 1 },
        });
        expect((await db.conditions.toArray()).map((c) => c.conditionSlug).sort()).toEqual([
            "blinded",
            "prone",
        ]);
        expect(await db.notes.count()).toBe(2);

        // Round trip through the database.
        const hydrated = (await loadHydratedCharacter(db, CHAR_ID)) as StoredCharacter;
        expect(hydrated).not.toBeNull();
        expect(hydrated.language).toBe("pt-BR");
        expect(hydrated.resources).toEqual(character.resources);
        expect(hydrated.session).toEqual(character.session);
        expect(hydrated.notes).toEqual(character.notes);
        expect(hydrated.selections).toEqual(character.selections);
        expect(hydrated.grants).toEqual(character.grants);
        expect(hydrated.modifiers).toEqual(character.modifiers);
        expect(hydrated).toEqual(character);

        // Bulk path agrees with the single read; in-memory path too.
        expect(await loadAllHydratedCharacters(db)).toEqual([hydrated]);
        expect(hydrateStoredCharacter(bundle)).toEqual(hydrated);
    });

    it("orders notes (createdAt desc), hides soft-deleted ones and keeps tombstones", async () => {
        const db = open("user-a");
        const character = richPlayer();
        const first = await persist(db, character);
        expect(character.notes?.map((n) => n.id)).toEqual(["n-new", "n-old"]);

        const withoutOld: StoredCharacter = {
            ...character,
            notes: character.notes?.filter((n) => n.id !== "n-old"),
        };
        const second = dehydrateStoredCharacter(withoutOld, {
            ...ctx,
            now: "2026-01-02T00:00:00.000Z",
            existing: first,
        });
        const tombstone = second.noteRows.find((n) => n.id === "n-old");
        expect(tombstone?.deletedAt).toBe("2026-01-02T00:00:00.000Z");
        expect(second.noteRows).toHaveLength(2);

        const hydrated = hydrateStoredCharacter(second) as StoredCharacter;
        expect(hydrated.notes?.map((n) => n.id)).toEqual(["n-new"]);
        expect(hydrated.notes?.[0].color).toBe("chart-2");

        const noColor = hydrateStoredCharacter(first) as StoredCharacter;
        expect(
            noColor.notes?.find((n) => n.id === "n-old")
        ).not.toHaveProperty("color");
    });

    it("preserves version / createdAt / lastSeq / condition + note authorship from `existing`", () => {
        const character = apply(
            makeCharacter(),
            ev("CONDITION_ADDED", { slug: "prone" })
        );
        const withNote = apply(character, ev("NOTE_UPSERTED", { note: note() }));
        const first = dehydrateStoredCharacter(withNote, ctx);
        const aged: DehydratedCharacterBundle = {
            ...first,
            characterRow: { ...first.characterRow, version: 7 },
            sessionStateRow: { ...first.sessionStateRow, lastSeq: 99, version: 4 },
            conditionRows: first.conditionRows.map((c) => ({
                ...c,
                appliedBy: "gm-1",
                createdAt: "2025-05-05T00:00:00.000Z",
            })),
            noteRows: first.noteRows.map((n) => ({
                ...n,
                authorId: "author-9",
                version: 5,
            })),
        };

        const next = dehydrateStoredCharacter(withNote, {
            ...ctx,
            actorId: "someone-else",
            now: "2026-02-02T00:00:00.000Z",
            existing: aged,
        });

        expect(next.characterRow.version).toBe(7);
        expect(next.characterRow.createdAt).toBe(first.characterRow.createdAt);
        expect(next.sessionStateRow.lastSeq).toBe(99);
        expect(next.sessionStateRow.version).toBe(4);
        expect(next.conditionRows[0]).toMatchObject({
            appliedBy: "gm-1",
            createdAt: "2025-05-05T00:00:00.000Z",
        });
        expect(next.noteRows[0]).toMatchObject({
            authorId: "author-9",
            version: 5,
        });
        // Untouched rows keep their previous updatedAt.
        expect(next.characterRow.updatedAt).toBe(aged.characterRow.updatedAt);
    });

    it("never resurrects a 0 HP character", async () => {
        const db = open("user-a");
        const base = makeCharacter();
        const down = apply(base, ev("VITALITY_DAMAGE", { amount: 9999 }));
        expect(down.resources.hp).toBe(0);

        await persist(db, down);
        const hydrated = (await loadHydratedCharacter(db, CHAR_ID)) as StoredCharacter;
        expect(hydrated.resources.hp).toBe(0);
        expect(maxHp(hydrated)).toBe(maxHp(base));
    });

    it("does not phantom-heal when hp === baseMaxHp < resolvedMaxHp", async () => {
        const db = open("user-a");
        const base = makeCharacter({
            inventory: { bag: [], equipped: { amulet: AMULET } },
        });
        const resolvedMax = maxHp(base);
        const baseMax = resolvedMax - 5;
        const damaged: StoredCharacter = {
            ...base,
            resources: { ...base.resources, hp: baseMax },
        };

        await persist(db, damaged);
        const hydrated = (await loadHydratedCharacter(db, CHAR_ID)) as StoredCharacter;
        expect(maxHp(hydrated)).toBe(resolvedMax);
        expect(hydrated.resources.hp).toBe(baseMax);
    });

    it("keeps custom (persisted-only) resource refs", async () => {
        const db = open("user-a");
        const character: StoredCharacter = {
            ...makeCharacter(),
            resources: { ...makeCharacter().resources, "custom-pool": 3 },
        };
        await persist(db, character);
        const hydrated = (await loadHydratedCharacter(db, CHAR_ID)) as StoredCharacter;
        expect(hydrated.resources["custom-pool"]).toBe(3);
    });

    it("distinguishes currency undefined (null row) from an empty wallet", async () => {
        const db = open("user-a");
        const base = makeCharacter();

        const unseeded: StoredCharacter = {
            ...base,
            selections: { ...base.selections, currency: undefined },
        };
        const unseededBundle = dehydrateStoredCharacter(unseeded, ctx);
        expect(unseededBundle.inventoryRow.currency).toBeNull();
        await replaceCharacterSnapshot(db, unseededBundle);
        const a = (await loadHydratedCharacter(db, CHAR_ID)) as StoredCharacter;
        expect(a.selections.currency).toBeUndefined();
        expect("currency" in a.selections).toBe(false);

        const empty: StoredCharacter = {
            ...base,
            selections: { ...base.selections, currency: {} },
        };
        const emptyBundle = dehydrateStoredCharacter(empty, ctx);
        expect(emptyBundle.inventoryRow.currency).toEqual({});
        await replaceCharacterSnapshot(db, emptyBundle);
        const b = (await loadHydratedCharacter(db, CHAR_ID)) as StoredCharacter;
        expect(b.selections.currency).toEqual({});
    });

    it("omits attuned when empty and restores it when present", async () => {
        const db = open("user-a");
        const base = makeCharacter({
            inventory: { bag: [{ slug: "rpv_amulet-of-warding", quantity: 1 }] },
        });
        expect(base.selections.inventory.attuned).toBeUndefined();
        const bundle = dehydrateStoredCharacter(base, ctx);
        expect(bundle.inventoryRow.attuned).toEqual([]);
        await replaceCharacterSnapshot(db, bundle);
        const a = (await loadHydratedCharacter(db, CHAR_ID)) as StoredCharacter;
        expect("attuned" in a.selections.inventory).toBe(false);

        const attuned = apply(base, inv({ type: "attune", slug: "rpv_amulet-of-warding" }));
        await persist(db, attuned);
        const b = (await loadHydratedCharacter(db, CHAR_ID)) as StoredCharacter;
        expect(b.selections.inventory.attuned).toEqual(["rpv_amulet-of-warding"]);
    });

    it.each(["enemy", "npc"] as const)("round-trips %s characters", async (type) => {
        const db = open("user-a");
        const character = makeCharacter({ type });
        expect(character.type).toBe(type);
        await persist(db, character);
        const hydrated = (await loadHydratedCharacter(db, CHAR_ID)) as StoredCharacter;
        expect(hydrated.type).toBe(type);
        expect(hydrated).toEqual(loadStoredCharacter(character));
    });

    it("returns null for soft-deleted characters and falls back to the default locale", async () => {
        const db = open("user-a");
        const bundle = await persist(db, makeCharacter());
        expect(await loadHydratedCharacter(db, CHAR_ID)).not.toBeNull();

        await db.characters.update(CHAR_ID, { deletedAt: "2026-01-05T00:00:00.000Z" });
        expect(await loadHydratedCharacter(db, CHAR_ID)).toBeNull();
        expect(await loadAllHydratedCharacters(db)).toEqual([]);
        expect(await loadHydratedCharacter(db, "missing")).toBeNull();
        expect(
            hydrateStoredCharacter({
                ...bundle,
                characterRow: {
                    ...bundle.characterRow,
                    deletedAt: "2026-01-05T00:00:00.000Z",
                },
            })
        ).toBeNull();

        const weird = hydrateStoredCharacter({
            ...bundle,
            characterRow: { ...bundle.characterRow, language: "klingon" },
        }) as StoredCharacter;
        expect(weird.language).toBe("en");
    });

    it("bulk-loads several characters", async () => {
        const db = open("user-a");
        const a = makeCharacter();
        const b = { ...makeCharacter({ characterClass: "wizard" }), id: "char-2" };
        await replaceCharacterSnapshot(
            db,
            dehydrateStoredCharacter(a, { ...ctx, now: "2026-01-01T00:00:00.000Z" })
        );
        await replaceCharacterSnapshot(
            db,
            dehydrateStoredCharacter(b, { ...ctx, now: "2026-01-02T00:00:00.000Z" })
        );
        const all = await loadAllHydratedCharacters(db);
        expect(all.map((c) => c.id)).toEqual([CHAR_ID, "char-2"]);
    });
});

/* -------------------------------------------------------------------------- */
/* Guest vs authenticated                                                      */
/* -------------------------------------------------------------------------- */

describe("guest vs authenticated namespaces", () => {
    it("guest commits events without touching the outbox", async () => {
        const db = open(GUEST_NAMESPACE);
        const r1 = await commitLocalGameEvent(db, { event: created(makeCharacter()) });
        const r2 = await commitLocalGameEvent(db, {
            event: ev("VITALITY_DAMAGE", { amount: 2 }),
        });
        expect(r1.status).toBe("applied");
        expect(r2.status).toBe("applied");
        expect(r2.outboxSeq).toBeUndefined();
        expect(await db.outbox.count()).toBe(0);
        expect(await db.localEvents.count()).toBe(2);
        expect(await getPendingOutboxItems(db)).toEqual([]);
    });

    it("authenticated namespaces enqueue events in strict FIFO order with numeric status", async () => {
        const db = open("user-a");
        const e1 = created(makeCharacter());
        const e2 = ev("VITALITY_DAMAGE", { amount: 2 });
        const e3 = ev("CONDITION_ADDED", { slug: "prone" });
        for (const event of [e1, e2, e3]) {
            const result = await commitLocalGameEvent(db, { event, now: T0 });
            expect(result.applied).toBe(true);
            expect(typeof result.outboxSeq).toBe("number");
        }

        const pending = await getPendingOutboxItems(db);
        expect(pending.map((item) => item.id)).toEqual([e1.id, e2.id, e3.id]);
        for (const item of pending) {
            expect(item.kind).toBe("game_event");
            expect(item.status).toBe(OUTBOX_STATUS_PENDING);
            expect(item.status).toBe(0);
            expect(typeof item.status).toBe("number");
            expect(item).toMatchObject({
                attempts: 0,
                nextRetryAt: null,
                lastError: null,
                characterId: CHAR_ID,
                createdAt: T0,
            });
        }
        const seqs = pending.map((item) => item.outboxSeq as number);
        expect([...seqs].sort((a, b) => a - b)).toEqual(seqs);

        // Failed items are excluded from the pending FIFO.
        await db.outbox.update(seqs[1], { status: 1 });
        expect((await getPendingOutboxItems(db)).map((i) => i.id)).toEqual([
            e1.id,
            e3.id,
        ]);
    });

    it("stores the enriched event (inverse patch, snapshot) in the log and outbox", async () => {
        const db = open("user-a");
        await commitLocalGameEvent(db, { event: created(makeCharacter()) });
        const damage = ev("VITALITY_DAMAGE", { amount: 3 });
        const result = await commitLocalGameEvent(db, { event: damage });

        expect(result.event.inversePatch).toMatchObject({ kind: "vitality" });
        const [logged] = await db.localEvents.where("id").equals(damage.id).toArray();
        expect(logged.inversePatch).toMatchObject({ kind: "vitality" });
        expect(logged.undoneByEventId).toBeNull();
        expect(typeof logged.localSeq).toBe("number");

        const createdRow = (await getCharacterLocalEvents(db, CHAR_ID))[0];
        expect(createdRow.type).toBe("CHARACTER_CREATED");

        // CHARACTER_CREATED / BUILD_UPDATED without a snapshot get one stamped.
        const db2 = open("user-b");
        const noSnapshot = ev("CHARACTER_CREATED", {
            characterType: "player",
            system: "dnd",
            locale: "en",
            formData: {
                name: "Fresh",
                ac: 12,
                attributes,
                characterClass: "fighter",
                race: "human",
                level: 1,
            },
        });
        const createdResult = await commitLocalGameEvent(db2, { event: noSnapshot });
        expect(createdResult.applied).toBe(true);
        const stored = createdResult.event;
        expect(stored.type).toBe("CHARACTER_CREATED");
        if (stored.type === "CHARACTER_CREATED") {
            expect(stored.payload.snapshot?.id).toBe(CHAR_ID);
            expect(stored.payload.snapshot?.name).toBe("Fresh");
        }

        const rebuild = ev("CHARACTER_BUILD_UPDATED", {
            locale: "en",
            formData: {
                name: "Renamed",
                ac: 12,
                attributes,
                characterClass: "fighter",
                race: "human",
                level: 2,
            },
        });
        const rebuilt = await commitLocalGameEvent(db2, { event: rebuild });
        expect(rebuilt.applied).toBe(true);
        if (rebuilt.event.type === "CHARACTER_BUILD_UPDATED") {
            expect(rebuilt.event.payload.snapshot?.name).toBe("Renamed");
        }
    });

    it("rolls: guest never enqueues, authenticated enqueues pending items", async () => {
        const guest = open(GUEST_NAMESPACE);
        const user = open("user-a");

        const g = await commitLocalRollLog(guest, roll("r-1"));
        expect(g.applied).toBe(true);
        expect(await guest.rollLogs.count()).toBe(1);
        expect(await guest.outbox.count()).toBe(0);

        const a = await commitLocalRollLog(user, roll("r-1"), { now: T0 });
        const b = await commitLocalRollLog(user, roll("r-2"), { now: T0 });
        expect(a.row?.localOrder).toBeLessThan(b.row?.localOrder as number);
        const pending = await getPendingOutboxItems(user);
        expect(pending.map((i) => i.id)).toEqual(["r-1", "r-2"]);
        expect(pending[0]).toMatchObject({
            kind: "roll_log",
            status: 0,
            attempts: 0,
            nextRetryAt: null,
            lastError: null,
            characterId: CHAR_ID,
        });
        expect(typeof pending[0].status).toBe("number");
        const row = await user.rollLogs.get("r-1");
        expect(row).toMatchObject({ seq: null, label: "Test roll" });
    });
});

/* -------------------------------------------------------------------------- */
/* Atomicity                                                                   */
/* -------------------------------------------------------------------------- */

describe("transactional atomicity", () => {
    it("rolls back state tables, the event log and the outbox", async () => {
        const db = open("user-a");
        await commitLocalGameEvent(db, {
            event: created(
                apply(
                    makeCharacter({ characterClass: "wizard" }),
                    ev("NOTE_UPSERTED", { note: note() })
                )
            ),
        });
        const before = await counts(db);
        const sessionBefore = await db.sessionStates.get(CHAR_ID);
        const eventsBefore = await db.localEvents.toArray();

        const failing = [
            ev("VITALITY_DAMAGE", { amount: 5 }),
            ev("RESOURCE_DELTA", { ref: "spell-slots-1", delta: -1 }),
            ev("CONDITION_ADDED", { slug: "prone" }),
            ev("NOTE_UPSERTED", {
                note: note({ id: "note-9", body: "New", createdAt: "2026-01-03T00:00:00.000Z", updatedAt: "2026-01-03T00:00:00.000Z" }),
            }),
            inv({ type: "add_to_bag", slug: WAND, instanceIds: ["w"] }),
        ];
        for (const event of failing) {
            await expect(
                commitLocalGameEvent(db, {
                    event,
                    __beforeCommitForTests: () => {
                        throw new Error("boom");
                    },
                })
            ).rejects.toThrow("boom");
        }

        expect(await counts(db)).toEqual(before);
        expect(await db.sessionStates.get(CHAR_ID)).toEqual(sessionBefore);
        expect(await db.localEvents.toArray()).toEqual(eventsBefore);
        expect(await db.outbox.count()).toBe(before.outbox);

        // The very same events succeed afterwards (nothing was half-written).
        const ok = await commitLocalGameEvent(db, { event: failing[0] });
        expect(ok.status).toBe("applied");
    });

    it("rolls back a failed character creation completely", async () => {
        const db = open("user-a");
        await expect(
            commitLocalGameEvent(db, {
                event: created(makeCharacter()),
                __beforeCommitForTests: () => {
                    throw new Error("boom");
                },
            })
        ).rejects.toThrow("boom");
        expect(await counts(db)).toEqual({
            characters: 0,
            inventories: 0,
            sessionStates: 0,
            resources: 0,
            conditions: 0,
            notes: 0,
            localEvents: 0,
            rollLogs: 0,
            outbox: 0,
        });
    });

    it("rolls back roll logs together with their outbox item", async () => {
        const db = open("user-a");
        await commitLocalRollLog(db, roll("r-ok"));
        await expect(
            commitLocalRollLog(db, roll("r-bad"), {
                __beforeCommitForTests: () => {
                    throw new Error("boom");
                },
            })
        ).rejects.toThrow("boom");

        expect(await db.rollLogs.toArray().then((r) => r.map((x) => x.id))).toEqual(["r-ok"]);
        expect((await db.outbox.toArray()).map((o) => o.id)).toEqual(["r-ok"]);
    });

    it("replaceCharacterSnapshotInTx rolls back when its transaction aborts", async () => {
        const db = open("user-a");
        const original = makeCharacter({ characterClass: "wizard" });
        await persist(db, original);
        const before = await counts(db);

        const replacement = dehydrateStoredCharacter(
            { ...makeCharacter(), name: "Replacement" },
            ctx
        );
        await expect(
            db.transaction(
                "rw",
                [db.characters, db.inventories, db.sessionStates, db.resources, db.conditions, db.notes],
                async () => {
                    await replaceCharacterSnapshotInTx(db, replacement);
                    throw new Error("abort");
                }
            )
        ).rejects.toThrow("abort");

        expect(await counts(db)).toEqual(before);
        expect((await db.characters.get(CHAR_ID))?.name).toBe("Test Hero");
        await expect(replaceCharacterSnapshotInTx(db, replacement)).rejects.toThrow(
            /inside a Dexie transaction/
        );
    });
});

/* -------------------------------------------------------------------------- */
/* Idempotency, notes, lifecycle                                               */
/* -------------------------------------------------------------------------- */

describe("commitLocalGameEvent semantics", () => {
    it("is idempotent on event id", async () => {
        const db = open("user-a");
        await commitLocalGameEvent(db, { event: created(makeCharacter()) });
        const damage = ev("VITALITY_DAMAGE", { amount: 4 });

        const first = await commitLocalGameEvent(db, { event: damage });
        expect(first.status).toBe("applied");
        const snapshot = await counts(db);
        const sessionRow = await db.sessionStates.get(CHAR_ID);

        const second = await commitLocalGameEvent(db, { event: damage });
        expect(second).toMatchObject({ status: "duplicate", applied: false });
        expect(second.character?.resources.hp).toBe(
            (await loadHydratedCharacter(db, CHAR_ID))?.resources.hp
        );
        expect(await counts(db)).toEqual(snapshot);
        expect(await db.sessionStates.get(CHAR_ID)).toEqual(sessionRow);
    });

    it("is idempotent on roll id (even after the local row was trimmed)", async () => {
        const db = open("user-a");
        const first = await commitLocalRollLog(db, roll("dup"));
        const second = await commitLocalRollLog(db, roll("dup"));
        expect(first.status).toBe("applied");
        expect(second).toMatchObject({ status: "duplicate", applied: false });
        expect(await db.rollLogs.count()).toBe(1);
        expect(await db.outbox.count()).toBe(1);

        await db.rollLogs.clear();
        const third = await commitLocalRollLog(db, roll("dup"));
        expect(third.status).toBe("duplicate");
        expect(await db.outbox.count()).toBe(1);
    });

    it("does not write rejected or no-op events", async () => {
        const db = open("user-a");
        await commitLocalGameEvent(db, { event: created(makeCharacter()) });
        const before = await counts(db);

        const noop = await commitLocalGameEvent(db, {
            event: ev("CONDITION_REMOVED", { slug: "never-added" }),
        });
        expect(noop).toMatchObject({ status: "noop", applied: false });

        const missing = await commitLocalGameEvent(db, {
            event: ev("VITALITY_DAMAGE", { amount: 1 }, { characterId: "ghost" }),
        });
        expect(missing).toMatchObject({ status: "rejected", applied: false });

        const exists = await commitLocalGameEvent(db, {
            event: created(makeCharacter()),
        });
        expect(exists).toMatchObject({
            status: "rejected",
            reason: "character_exists",
        });

        expect(await counts(db)).toEqual(before);
    });

    it("auto-stamps NOTE_UPSERTED.baseVersion and bumps note versions 1 -> 2 -> 3", async () => {
        const db = open("user-a");
        await commitLocalGameEvent(db, { event: created(makeCharacter()) });

        const upserts = [
            ev("NOTE_UPSERTED", { note: note() }),
            ev("NOTE_UPSERTED", {
                note: note({ body: "Edited", updatedAt: "2026-01-01T12:00:00.000Z" }),
            }),
            ev("NOTE_UPSERTED", {
                note: note({ body: "Edited again", updatedAt: "2026-01-01T13:00:00.000Z" }),
            }),
        ];
        const versions: number[] = [];
        for (const event of upserts) {
            const result = await commitLocalGameEvent(db, { event });
            expect(result.applied).toBe(true);
            versions.push(
                (await db.notes.get([CHAR_ID, "note-1"]))?.version as number
            );
        }
        expect(versions).toEqual([1, 2, 3]);

        const stamped = await Promise.all(
            upserts.map((e) => db.localEvents.where("id").equals(e.id).first())
        );
        const baseVersions = stamped.map((row) =>
            row?.type === "NOTE_UPSERTED" ? row.payload.baseVersion : "wrong"
        );
        expect(baseVersions).toEqual([undefined, 1, 2]);

        // An explicit baseVersion is never overwritten.
        const explicit = await commitLocalGameEvent(db, {
            event: ev("NOTE_UPSERTED", {
                note: note({ body: "Explicit", updatedAt: "2026-01-01T14:00:00.000Z" }),
                baseVersion: 3,
            }),
        });
        expect(
            explicit.event.type === "NOTE_UPSERTED" &&
                explicit.event.payload.baseVersion
        ).toBe(3);
        expect((await db.notes.get([CHAR_ID, "note-1"]))?.version).toBe(4);
    });

    it("NOTE_DELETED keeps a tombstone and a later upsert resurrects it", async () => {
        const db = open("user-a");
        await commitLocalGameEvent(db, { event: created(makeCharacter()) });
        await commitLocalGameEvent(db, { event: ev("NOTE_UPSERTED", { note: note() }) });

        const deleted = await commitLocalGameEvent(db, {
            event: ev("NOTE_DELETED", {
                noteId: "note-1",
                deletedAt: "2026-01-02T00:00:00.000Z",
            }),
            now: "2026-01-02T00:00:00.000Z",
        });
        expect(deleted.applied).toBe(true);

        const tombstone = await db.notes.get([CHAR_ID, "note-1"]);
        expect(tombstone).toMatchObject({
            deletedAt: "2026-01-02T00:00:00.000Z",
            version: 2,
            body: "First note",
        });
        expect((await loadHydratedCharacter(db, CHAR_ID))?.notes).toEqual([]);

        // Deleting again is a no-op; tombstone stays.
        const again = await commitLocalGameEvent(db, {
            event: ev("NOTE_DELETED", {
                noteId: "note-1",
                deletedAt: "2026-01-03T00:00:00.000Z",
            }),
        });
        expect(again.applied).toBe(false);
        expect((await db.notes.get([CHAR_ID, "note-1"]))?.deletedAt).toBe(
            "2026-01-02T00:00:00.000Z"
        );

        const revived = await commitLocalGameEvent(db, {
            event: ev("NOTE_UPSERTED", {
                note: note({ body: "Back", updatedAt: "2026-01-04T00:00:00.000Z" }),
            }),
        });
        expect(revived.applied).toBe(true);
        if (revived.event.type === "NOTE_UPSERTED") {
            expect(revived.event.payload.baseVersion).toBeUndefined();
        }
        expect(await db.notes.get([CHAR_ID, "note-1"])).toMatchObject({
            deletedAt: null,
            version: 3,
            body: "Back",
        });
        expect(
            (await loadHydratedCharacter(db, CHAR_ID))?.notes?.map((n) => n.body)
        ).toEqual(["Back"]);
    });

    it("bumps session / inventory versions like apply_game_event", async () => {
        const db = open("user-a");
        await commitLocalGameEvent(db, { event: created(makeCharacter()) });
        expect((await db.sessionStates.get(CHAR_ID))?.version).toBe(1);
        expect((await db.inventories.get(CHAR_ID))?.version).toBe(1);
        expect((await db.characters.get(CHAR_ID))?.version).toBe(1);

        await commitLocalGameEvent(db, { event: ev("VITALITY_DAMAGE", { amount: 1 }) });
        expect((await db.sessionStates.get(CHAR_ID))?.version).toBe(2);
        expect((await db.inventories.get(CHAR_ID))?.version).toBe(1);

        await commitLocalGameEvent(db, {
            event: ev("CURRENCY_SET", { mode: "adjust", ref: "gold", delta: 5 }),
        });
        expect((await db.sessionStates.get(CHAR_ID))?.version).toBe(3);
        expect((await db.inventories.get(CHAR_ID))?.version).toBe(2);
        expect((await db.characters.get(CHAR_ID))?.version).toBe(1);
    });

    it("CHARACTER_BUILD_UPDATED bumps the character version and drops stale resource rows", async () => {
        const db = open("user-a");
        const wizard = makeCharacter({ characterClass: "wizard", level: 3 });
        await commitLocalGameEvent(db, { event: created(wizard) });

        const refsBefore = (await db.resources.toArray()).map((r) => r.resourceRef);
        expect(refsBefore).toContain("spell-slots-2");
        const sessionVersion = (await db.sessionStates.get(CHAR_ID))?.version;

        const result = await commitLocalGameEvent(db, {
            event: ev("CHARACTER_BUILD_UPDATED", {
                locale: "en",
                formData: {
                    name: "Novice",
                    ac: 12,
                    attributes,
                    characterClass: "wizard",
                    race: "human",
                    level: 1,
                    choices: {},
                },
            }),
        });
        expect(result.applied).toBe(true);

        const refsAfter = (await db.resources.toArray()).map((r) => r.resourceRef);
        expect(refsAfter).not.toContain("spell-slots-2");
        expect(refsAfter).toContain("spell-slots-1");
        expect(refsAfter).not.toContain("hp");

        const row = await db.characters.get(CHAR_ID);
        expect(row?.name).toBe("Novice");
        expect(row?.version).toBe(2);
        // Lifecycle events do not bump the session-state version.
        expect((await db.sessionStates.get(CHAR_ID))?.version).toBe(sessionVersion);

        const hydrated = (await loadHydratedCharacter(db, CHAR_ID)) as StoredCharacter;
        expect(hydrated.resources["spell-slots-2"]).toBeUndefined();
        expect(hydrated.name).toBe("Novice");
    });

    it("CHARACTER_DELETED soft-deletes and later events are rejected", async () => {
        const db = open("user-a");
        await commitLocalGameEvent(db, { event: created(makeCharacter()) });

        const deleted = await commitLocalGameEvent(db, {
            event: ev("CHARACTER_DELETED", { deletedAt: "2026-01-09T00:00:00.000Z" }),
        });
        expect(deleted.applied).toBe(true);
        expect(deleted.character).toBeNull();

        const row = await db.characters.get(CHAR_ID);
        expect(row).toMatchObject({
            deletedAt: "2026-01-09T00:00:00.000Z",
            version: 2,
        });
        // Rows are kept so the delete can sync.
        expect(await db.sessionStates.count()).toBe(1);
        expect(await db.inventories.count()).toBe(1);
        expect(await loadHydratedCharacter(db, CHAR_ID)).toBeNull();
        expect(await loadAllHydratedCharacters(db)).toEqual([]);
        expect(await db.outbox.count()).toBe(2);

        const after = await commitLocalGameEvent(db, {
            event: ev("VITALITY_DAMAGE", { amount: 1 }),
        });
        expect(after).toMatchObject({ status: "rejected", applied: false });
        const recreate = await commitLocalGameEvent(db, {
            event: created(makeCharacter()),
        });
        expect(recreate).toMatchObject({ status: "rejected", reason: "character_exists" });
    });

    it("projects state events onto the normalized tables", async () => {
        const db = open("user-a");
        await commitLocalGameEvent(db, {
            event: created(makeCharacter({ characterClass: "wizard" })),
        });
        const bundleBefore = (await readCharacterBundle(db, CHAR_ID)) as DehydratedCharacterBundle;
        const hp = bundleBefore.sessionStateRow.hp;

        await commitLocalGameEvent(db, { event: ev("VITALITY_DAMAGE", { amount: 3 }) });
        await commitLocalGameEvent(db, { event: ev("TEMP_HP_SET", { value: 2 }) });
        await commitLocalGameEvent(db, { event: ev("CONDITION_ADDED", { slug: "prone" }) });
        await commitLocalGameEvent(db, { event: ev("CONDITION_ADDED", { slug: "blinded" }) });
        await commitLocalGameEvent(db, { event: ev("CONDITION_REMOVED", { slug: "prone" }) });
        await commitLocalGameEvent(db, { event: ev("RESOURCE_DELTA", { ref: "spell-slots-1", delta: -1 }) });
        await commitLocalGameEvent(db, { event: ev("META_POINT_SET", { ref: "inspiration", value: 1 }) });
        await commitLocalGameEvent(db, { event: ev("EXHAUSTION_SET", { level: 1 }) });

        const session = await db.sessionStates.get(CHAR_ID);
        // 3 damage is absorbed by 0 temp HP at that point (temp HP set afterwards).
        expect(session).toMatchObject({
            hp: hp - 3,
            tempHp: 2,
            exhaustion: 1,
            metaPoints: { inspiration: 1 },
        });
        expect((await db.conditions.toArray()).map((c) => c.conditionSlug)).toEqual(["blinded"]);
        expect(
            (await db.conditions.get([CHAR_ID, "blinded"]))?.appliedBy
        ).toBe("user-1");
        const slots = bundleBefore.resourceRows.find((r) => r.resourceRef === "spell-slots-1");
        expect((await db.resources.get([CHAR_ID, "spell-slots-1"]))?.currentValue).toBe(
            (slots?.currentValue as number) - 1
        );
    });

    it("equipping an item rewrites the inventory row without losing the HP rules", async () => {
        const db = open("user-a");
        const base = makeCharacter({ inventory: { bag: [{ slug: AMULET, quantity: 1 }] } });
        await commitLocalGameEvent(db, { event: created(base) });

        const result = await commitLocalGameEvent(db, {
            event: inv({ type: "equip", slotId: "amulet", slug: AMULET }),
        });
        expect(result.applied).toBe(true);
        expect((await db.inventories.get(CHAR_ID))?.equipped.amulet).toBe(AMULET);
        const hydrated = (await loadHydratedCharacter(db, CHAR_ID)) as StoredCharacter;
        expect(maxHp(hydrated)).toBe(maxHp(base) + 5);
        expect(hydrated.resources.hp).toBe(maxHp(base) + 5);
        expect(await db.inventories.get(CHAR_ID)).not.toHaveProperty("modifiers");
    });
});

/* -------------------------------------------------------------------------- */
/* Undo across close / reopen                                                  */
/* -------------------------------------------------------------------------- */

describe("undo across database close / reopen", () => {
    it.each([GUEST_NAMESPACE, "user-a"])("undoes the latest event in %s", async (namespace) => {
        let db = open(namespace);
        await commitLocalGameEvent(db, { event: created(makeCharacter()) });
        const startHp = (await db.sessionStates.get(CHAR_ID))?.hp as number;
        const damage = ev("VITALITY_DAMAGE", { amount: 3 });
        await commitLocalGameEvent(db, { event: damage });
        const condition = ev("CONDITION_ADDED", { slug: "prone" });
        await commitLocalGameEvent(db, { event: condition });

        closeLocalDb(namespace);
        db = open(namespace);

        const target = await findNextUndoableLocalEvent(db, CHAR_ID);
        expect(target?.id).toBe(condition.id);
        const undo1 = buildUndoEvent(target as GameEvent, {
            eventId: "undo-1",
            nowIso: T0,
        });
        const r1 = await commitLocalGameEvent(db, { event: undo1 });
        expect(r1.applied).toBe(true);
        expect(await db.conditions.count()).toBe(0);
        expect((await db.localEvents.where("id").equals(condition.id).first())?.undoneByEventId).toBe(
            "undo-1"
        );
        expect(await db.localEvents.count()).toBe(4);

        closeLocalDb(namespace);
        db = open(namespace);
        const target2 = await findNextUndoableLocalEvent(db, CHAR_ID);
        expect(target2?.id).toBe(damage.id);
        const r2 = await commitLocalGameEvent(db, {
            event: buildUndoEvent(target2 as GameEvent, { eventId: "undo-2", nowIso: T0 }),
        });
        expect(r2.applied).toBe(true);
        expect((await db.sessionStates.get(CHAR_ID))?.hp).toBe(startHp);
        expect((await loadHydratedCharacter(db, CHAR_ID))?.resources.hp).toBe(startHp);

        // CHARACTER_CREATED is an undo barrier.
        expect(await findNextUndoableLocalEvent(db, CHAR_ID)).toBeNull();

        expect(await db.outbox.count()).toBe(namespace === GUEST_NAMESPACE ? 0 : 5);
    });

    it("undoes note upserts (tombstone) and note deletes (resurrection)", async () => {
        const db = open("user-a");
        await commitLocalGameEvent(db, { event: created(makeCharacter()) });
        await commitLocalGameEvent(db, { event: ev("NOTE_UPSERTED", { note: note() }) });

        const target = (await findNextUndoableLocalEvent(db, CHAR_ID)) as GameEvent;
        await commitLocalGameEvent(db, {
            event: buildUndoEvent(target, { eventId: "u-note", nowIso: T0 }),
        });
        expect((await db.notes.get([CHAR_ID, "note-1"]))?.deletedAt).not.toBeNull();
        expect((await loadHydratedCharacter(db, CHAR_ID))?.notes).toEqual([]);

        // Re-create, delete, then undo the delete.
        await commitLocalGameEvent(db, {
            event: ev("NOTE_UPSERTED", { note: note({ id: "note-2", body: "Two" }) }),
        });
        await commitLocalGameEvent(db, {
            event: ev("NOTE_DELETED", { noteId: "note-2", deletedAt: T0 }),
        });
        const deleteTarget = (await findNextUndoableLocalEvent(db, CHAR_ID)) as GameEvent;
        expect(deleteTarget.type).toBe("NOTE_DELETED");
        await commitLocalGameEvent(db, {
            event: buildUndoEvent(deleteTarget, { eventId: "u-note-2", nowIso: T0 }),
        });
        expect((await db.notes.get([CHAR_ID, "note-2"]))?.deletedAt).toBeNull();
        expect(
            (await loadHydratedCharacter(db, CHAR_ID))?.notes?.map((n) => n.id)
        ).toEqual(["note-2"]);
    });
});

/* -------------------------------------------------------------------------- */
/* Roll log retention                                                          */
/* -------------------------------------------------------------------------- */

describe("roll log retention", () => {
    it("keeps the newest 50 locally and every roll in the outbox (authenticated)", async () => {
        const db = open("user-a");
        for (let i = 1; i <= 60; i += 1) {
            await commitLocalRollLog(db, roll(`roll-${i}`));
        }

        expect(MAX_LOCAL_ROLL_LOGS).toBe(50);
        const rows = await db.rollLogs.toArray();
        expect(rows).toHaveLength(50);
        const ids = new Set(rows.map((r) => r.id));
        expect(ids.has("roll-10")).toBe(false);
        expect(ids.has("roll-11")).toBe(true);
        expect(ids.has("roll-60")).toBe(true);

        expect(await db.outbox.count()).toBe(60);
        const pending = await getPendingOutboxItems(db);
        expect(pending.map((i) => i.id)).toEqual(
            Array.from({ length: 60 }, (_, i) => `roll-${i + 1}`)
        );

        const recent = await listRecentRollLogs(db);
        expect(recent).toHaveLength(50);
        expect(recent[0].id).toBe("roll-60");
        expect(recent[49].id).toBe("roll-11");
        expect((await listRecentRollLogs(db, 3)).map((r) => r.id)).toEqual([
            "roll-60",
            "roll-59",
            "roll-58",
        ]);
    });

    it("trims guest history too without an outbox", async () => {
        const db = open(GUEST_NAMESPACE);
        for (let i = 1; i <= 55; i += 1) {
            await commitLocalRollLog(db, roll(`g-${i}`));
        }
        expect(await db.rollLogs.count()).toBe(50);
        expect(await db.outbox.count()).toBe(0);
        expect((await listRecentRollLogs(db, 1))[0].id).toBe("g-55");
    });

    it("keeps localOrder monotonic after trimming and reopening", async () => {
        const db = open("user-a");
        for (let i = 1; i <= 52; i += 1) {
            await commitLocalRollLog(db, roll(`m-${i}`));
        }
        closeLocalDb("user-a");
        const reopened = open("user-a");
        const last = await commitLocalRollLog(reopened, roll("m-53"));
        expect(last.row?.localOrder).toBe(53);
        expect(await reopened.rollLogs.count()).toBe(50);
    });
});

/* -------------------------------------------------------------------------- */
/* replaceCharacterSnapshot                                                    */
/* -------------------------------------------------------------------------- */

describe("replaceCharacterSnapshot", () => {
    it("atomically replaces every row of a character", async () => {
        const db = open("user-a");
        let rich = makeCharacter({ characterClass: "wizard", level: 3 });
        rich = apply(rich, ev("CONDITION_ADDED", { slug: "prone" }));
        rich = apply(rich, ev("NOTE_UPSERTED", { note: note() }));
        await persist(db, rich);
        const other = { ...makeCharacter(), id: "char-2" };
        await replaceCharacterSnapshot(db, dehydrateStoredCharacter(other, ctx));

        expect(await db.conditions.where("characterId").equals(CHAR_ID).count()).toBe(1);
        expect(await db.notes.where("characterId").equals(CHAR_ID).count()).toBe(1);

        const simple = { ...makeCharacter(), name: "Simple" };
        const bundle = dehydrateStoredCharacter(simple, ctx);
        await replaceCharacterSnapshot(db, bundle);

        expect(await db.conditions.where("characterId").equals(CHAR_ID).count()).toBe(0);
        expect(await db.notes.where("characterId").equals(CHAR_ID).count()).toBe(0);
        expect(
            (await db.resources.where("characterId").equals(CHAR_ID).toArray())
                .map((r) => r.resourceRef)
                .sort()
        ).toEqual(bundle.resourceRows.map((r) => r.resourceRef).sort());
        expect((await db.characters.get(CHAR_ID))?.name).toBe("Simple");
        expect((await loadHydratedCharacter(db, CHAR_ID))?.name).toBe("Simple");

        // Other characters are untouched.
        expect((await db.characters.get("char-2"))?.name).toBe("Test Hero");
        expect(await db.inventories.get("char-2")).toBeDefined();
    });
});
