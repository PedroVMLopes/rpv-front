import { act, waitFor } from "@testing-library/react";
import { emptyInventory } from "@rpv/domain";
import {
    GUEST_NAMESPACE,
    dehydrateStoredCharacter,
    deleteLocalDbForTests,
    getLocalDb,
    resetLocalDbRegistryForTests,
} from "../lib/localDb";
import type {
    PullChangesResult,
    SyncRemoteTransport,
} from "../lib/sync/engine";
import type { StoredCharacter } from "../lib/character/storedCharacter";
import {
    bindSyncRuntime,
    flushPendingCharacterPersistence,
    resetCharacterSyncRuntimeForTests,
    useCharacterStore,
} from "../store/useCharacterStore";
import { useContentLocale } from "../store/useContentLocale";

const BASE_FORM_DATA = {
    name: "Aria",
    ac: 12,
    race: "elf",
    characterClass: "wizard",
    background: "sage",
    level: 2,
    attributes: [
        { name: "strength", value: 8 },
        { name: "dexterity", value: 14 },
        { name: "constitution", value: 14 },
        { name: "intelligence", value: 16 },
        { name: "wisdom", value: 12 },
        { name: "charisma", value: 10 },
    ],
};

function makeSeededFixture(id = "char-seeded-1"): StoredCharacter {
    return {
        id,
        schemaVersion: 1,
        type: "player",
        system: "dnd",
        language: "en",
        name: "Seeded Hero",
        baseStats: {
            strength: 10,
            dexterity: 12,
            constitution: 14,
            intelligence: 10,
            wisdom: 10,
            charisma: 10,
            armorClass: 14,
            hitPoints: 20,
        },
        modifiers: [],
        grants: [],
        selections: {
            race: "elf",
            characterClass: "fighter",
            inventory: emptyInventory(),
            choices: {},
        },
        resources: { hp: 20, "hit-dice": 2 },
        systemData: {
            characterClass: "fighter",
            level: 2,
        },
    };
}

function createMockTransport(
    overrides: Partial<SyncRemoteTransport> = {}
): {
    transport: SyncRemoteTransport;
    pushEvent: jest.Mock;
    pushRoll: jest.Mock;
    pullChangesSince: jest.Mock;
} {
    let seq = 1;
    const pushEvent = jest.fn(async () => ({
        status: "applied" as const,
        seq: seq++,
        version: 2,
    }));
    const pushRoll = jest.fn(async () => ({
        status: "applied" as const,
        seq: seq++,
    }));
    const pullChangesSince = jest.fn(
        async (): Promise<PullChangesResult> => ({
            events: [],
            rolls: [],
            snapshots: [],
            deletedCharacterIds: [],
            maxEventSeq: 0,
            maxRollSeq: 0,
        })
    );

    const transport: SyncRemoteTransport = {
        pushEvent: overrides.pushEvent ?? pushEvent,
        pushRoll: overrides.pushRoll ?? pushRoll,
        pullChangesSince: overrides.pullChangesSince ?? pullChangesSince,
    };

    return { transport, pushEvent, pushRoll, pullChangesSince };
}

describe("useCharacterStore event-sourced persistence & SyncEngine integration", () => {
    const namespacesToClean = new Set<string>([GUEST_NAMESPACE]);

    beforeEach(async () => {
        await resetCharacterSyncRuntimeForTests();
        resetLocalDbRegistryForTests();
        for (const ns of namespacesToClean) {
            await deleteLocalDbForTests(ns);
        }
        namespacesToClean.clear();
        namespacesToClean.add(GUEST_NAMESPACE);
        useContentLocale.setState({ contentLocale: "en" });
    });

    afterAll(async () => {
        await resetCharacterSyncRuntimeForTests();
        resetLocalDbRegistryForTests();
        for (const ns of namespacesToClean) {
            await deleteLocalDbForTests(ns);
        }
    });

    it("persists every mutation in guest mode to localEvents & state tables while keeping outbox empty", async () => {
        act(() => {
            useCharacterStore
                .getState()
                .addCharacter(BASE_FORM_DATA, "player", "dnd");
        });

        const char = useCharacterStore.getState().characters[0];
        expect(char).toBeDefined();

        act(() => {
            const store = useCharacterStore.getState();
            store.updateCharacter(char.id, {
                ...store.getFormDefaults(char.id),
                name: "Aria Storm",
            });
            store.applyVitalityChange(char.id, { type: "damage", amount: 5 });
            store.applyVitalityChange(char.id, { type: "setTempHp", value: 4 });
            store.updateResource(char.id, "spell-slots-1", -1);
            store.setCharacterSession(char.id, {
                activeConditions: ["poisoned"],
                exhaustion: 2,
                concentratingOn: { slug: "bless", slotLevel: 1 },
                metaPoints: { inspiration: 1 },
            });
            store.addToBag(char.id, "rpv_amulet-of-vitality");
            store.equipItem(char.id, "amulet", "rpv_amulet-of-vitality");
            store.adjustCurrency(char.id, "gold", -5);
            store.addNote(char.id, "Met the innkeeper");
            store.applyRest(char.id, "long_rest");
        });

        await flushPendingCharacterPersistence();

        const db = getLocalDb(GUEST_NAMESPACE);
        const [
            events,
            outbox,
            charRow,
            invRow,
            sessionRow,
            conditionRows,
            noteRows,
        ] = await Promise.all([
            db.localEvents.orderBy("localSeq").toArray(),
            db.outbox.toArray(),
            db.characters.get(char.id),
            db.inventories.get(char.id),
            db.sessionStates.get(char.id),
            db.conditions.where("characterId").equals(char.id).toArray(),
            db.notes.where("characterId").equals(char.id).toArray(),
        ]);

        expect(outbox).toHaveLength(0);
        const types = events.map((e) => e.type);
        expect(types).toEqual([
            "CHARACTER_CREATED",
            "CHARACTER_BUILD_UPDATED",
            "VITALITY_DAMAGE",
            "TEMP_HP_SET",
            "RESOURCE_DELTA",
            "CONCENTRATION_SET",
            "CONDITION_ADDED",
            "EXHAUSTION_SET",
            "META_POINT_SET",
            "INVENTORY_UPDATED",
            "INVENTORY_UPDATED",
            "CURRENCY_SET",
            "NOTE_UPSERTED",
            "REST_APPLIED",
        ]);
        expect(charRow?.name).toBe("Aria Storm");
        expect(invRow?.equipped.amulet).toBe("rpv_amulet-of-vitality");
        expect(invRow?.currency?.gold).toBe(10);
        expect(sessionRow?.tempHp).toBe(0);
        expect(sessionRow?.exhaustion).toBe(2);
        expect(sessionRow?.concentratingOn).toEqual({
            slug: "bless",
            slotLevel: 1,
        });
        expect(sessionRow?.metaPoints).toEqual({ inspiration: 1 });
        expect(conditionRows.map((c) => c.conditionSlug)).toEqual(["poisoned"]);
        expect(noteRows).toHaveLength(1);
        expect(noteRows[0]?.body).toBe("Met the innkeeper");

        // Delete & clear
        act(() => {
            useCharacterStore.getState().removeCharacter(char.id);
        });
        await flushPendingCharacterPersistence();

        const deletedRow = await db.characters.get(char.id);
        expect(deletedRow?.deletedAt).not.toBeNull();
        expect(useCharacterStore.getState().characters).toHaveLength(0);

        // Add two characters and test clearCharacters
        act(() => {
            useCharacterStore
                .getState()
                .addCharacter(BASE_FORM_DATA, "player", "dnd");
            useCharacterStore
                .getState()
                .addCharacter(
                    { ...BASE_FORM_DATA, name: "Bram" },
                    "player",
                    "dnd"
                );
        });
        const ids = useCharacterStore.getState().characters.map((c) => c.id);
        expect(ids).toHaveLength(2);

        act(() => {
            useCharacterStore.getState().clearCharacters();
        });
        await flushPendingCharacterPersistence();

        expect(useCharacterStore.getState().characters).toHaveLength(0);
        for (const id of ids) {
            const row = await db.characters.get(id);
            expect(row?.deletedAt).not.toBeNull();
        }
    });

    it("populates outbox, pushes via SyncEngine, and updates store on remote pull in authenticated mode", async () => {
        const ns = "user-auth-1";
        namespacesToClean.add(ns);

        const { transport, pushEvent, pullChangesSince } = createMockTransport();
        const engine = await bindSyncRuntime({
            namespace: ns,
            actorId: ns,
            campaignId: "camp-1",
            sessionId: "sess-1",
            transport,
            isOnline: () => true,
        });

        act(() => {
            useCharacterStore
                .getState()
                .addCharacter(BASE_FORM_DATA, "player", "dnd");
        });
        const char = useCharacterStore.getState().characters[0];

        act(() => {
            useCharacterStore
                .getState()
                .applyVitalityChange(char.id, { type: "damage", amount: 4 });
        });

        await flushPendingCharacterPersistence();
        // Wait for any triggered push cycle to settle
        await engine.push();

        expect(pushEvent).toHaveBeenCalledTimes(2);
        expect(pushEvent.mock.calls[0][0].type).toBe("CHARACTER_CREATED");
        expect(pushEvent.mock.calls[1][0].type).toBe("VITALITY_DAMAGE");

        const db = getLocalDb(ns);
        expect(await db.outbox.count()).toBe(0);

        // Simulate a remote snapshot pull updating HP and name
        const remoteChar: StoredCharacter = {
            ...useCharacterStore.getState().characters[0],
            name: "Aria Remote",
            resources: {
                ...useCharacterStore.getState().characters[0].resources,
                hp: 3,
            },
        };
        const remoteBundle = dehydrateStoredCharacter(remoteChar, {
            ownerId: ns,
            actorId: "gm-1",
            now: new Date().toISOString(),
            campaignId: "camp-1",
            sessionId: "sess-1",
        });

        pullChangesSince.mockResolvedValueOnce({
            events: [],
            rolls: [],
            snapshots: [remoteBundle],
            deletedCharacterIds: [],
            maxEventSeq: 10,
            maxRollSeq: 0,
        });

        await engine.pull();

        // The store update waits on owner and roster reads after the pull.
        await waitFor(() => {
            const updated = useCharacterStore
                .getState()
                .characters.find((c) => c.id === char.id);
            expect(updated?.name).toBe("Aria Remote");
            expect(updated?.resources.hp).toBe(3);
        });
    });

    it("supports pre-seeded setState fixtures and cancels stale writes when setState resets characters", async () => {
        const fixture = makeSeededFixture("char-preseed-1");

        useCharacterStore.setState({ characters: [fixture] });
        act(() => {
            useCharacterStore
                .getState()
                .applyVitalityChange(fixture.id, { type: "damage", amount: 6 });
        });
        await flushPendingCharacterPersistence();

        const db = getLocalDb(GUEST_NAMESPACE);
        const sessionRow = await db.sessionStates.get(fixture.id);
        expect(sessionRow?.hp).toBe(14);

        // Now queue a mutation and immediately reset characters via external setState
        act(() => {
            useCharacterStore
                .getState()
                .applyVitalityChange(fixture.id, { type: "damage", amount: 5 });
        });
        useCharacterStore.setState({ characters: [] });
        await flushPendingCharacterPersistence();

        // Stale write was cancelled by epoch bump, so DB still has hp: 14
        const afterReset = await db.sessionStates.get(fixture.id);
        expect(afterReset?.hp).toBe(14);
        expect(useCharacterStore.getState().characterEventHistory).toEqual({});
    });

    it("round-trips derived stats, modifiers, grants, and undo history through hydrateCharactersFromDb", async () => {
        act(() => {
            useCharacterStore
                .getState()
                .addCharacter(BASE_FORM_DATA, "player", "dnd");
        });
        const char = useCharacterStore.getState().characters[0];

        act(() => {
            const store = useCharacterStore.getState();
            store.addToBag(char.id, "rpv_amulet-of-vitality");
            store.equipItem(char.id, "amulet", "rpv_amulet-of-vitality");
            store.applyVitalityChange(char.id, { type: "damage", amount: 3 });
        });
        await flushPendingCharacterPersistence();

        const hpBefore = useCharacterStore
            .getState()
            .getResolvedStats(char.id)?.hitPoints;
        const currentHpBefore =
            useCharacterStore.getState().characters[0].resources.hp;
        const grantCountBefore =
            useCharacterStore.getState().characters[0].grants.length;

        // Wipe in-memory state and re-hydrate from Dexie
        useCharacterStore.setState({ characters: [] });
        expect(useCharacterStore.getState().characters).toHaveLength(0);

        await useCharacterStore.getState().hydrateCharactersFromDb();

        const hydrated = useCharacterStore
            .getState()
            .characters.find((c) => c.id === char.id);
        expect(hydrated).toBeDefined();
        expect(hydrated?.resources.hp).toBe(currentHpBefore);
        expect(hydrated?.grants.length).toBe(grantCountBefore);
        expect(
            useCharacterStore.getState().getResolvedStats(char.id)?.hitPoints
        ).toBe(hpBefore);
        expect(
            useCharacterStore.getState().canUndoSessionEvent(char.id)
        ).toBe(true);
        expect(
            useCharacterStore.getState().getNextUndoableEvent(char.id)?.type
        ).toBe("VITALITY_DAMAGE");
    });
});
