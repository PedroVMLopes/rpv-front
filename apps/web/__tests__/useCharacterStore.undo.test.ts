import { act } from "@testing-library/react";
import {
    GUEST_NAMESPACE,
    deleteLocalDbForTests,
    getLocalDb,
    resetLocalDbRegistryForTests,
} from "../lib/localDb";
import type {
    PullChangesResult,
    SyncRemoteTransport,
} from "../lib/sync/engine";
import {
    bindSyncRuntime,
    flushPendingCharacterPersistence,
    resetCharacterSyncRuntimeForTests,
    useCharacterStore,
} from "../store/useCharacterStore";
import { useContentLocale } from "../store/useContentLocale";

const WIZARD_FORM = {
    name: "Lyra",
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

function createNoopTransport(): SyncRemoteTransport {
    let seq = 1;
    return {
        pushEvent: jest.fn(async () => ({
            status: "applied" as const,
            seq: seq++,
            version: 2,
        })),
        pushRoll: jest.fn(async () => ({
            status: "applied" as const,
            seq: seq++,
        })),
        pullChangesSince: jest.fn(
            async (): Promise<PullChangesResult> => ({
                events: [],
                rolls: [],
                snapshots: [],
                deletedCharacterIds: [],
                maxEventSeq: 0,
                maxRollSeq: 0,
            })
        ),
    };
}

describe("useCharacterStore session Undo", () => {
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

    function createWizard() {
        act(() => {
            useCharacterStore
                .getState()
                .addCharacter(WIZARD_FORM, "player", "dnd");
        });
        return useCharacterStore.getState().characters[0];
    }

    it("forbids undo right after addCharacter and after updateCharacter (lifecycle barrier)", () => {
        const char = createWizard();
        expect(
            useCharacterStore.getState().canUndoSessionEvent(char.id)
        ).toBe(false);
        expect(
            useCharacterStore.getState().undoLastSessionEvent(char.id)
        ).toBeNull();

        act(() => {
            useCharacterStore
                .getState()
                .applyVitalityChange(char.id, { type: "damage", amount: 3 });
        });
        expect(
            useCharacterStore.getState().canUndoSessionEvent(char.id)
        ).toBe(true);

        // CHARACTER_BUILD_UPDATED acts as an undo barrier
        act(() => {
            const store = useCharacterStore.getState();
            store.updateCharacter(char.id, {
                ...store.getFormDefaults(char.id),
                name: "Lyra Upgraded",
            });
        });
        expect(
            useCharacterStore.getState().canUndoSessionEvent(char.id)
        ).toBe(false);
        expect(
            useCharacterStore.getState().undoLastSessionEvent(char.id)
        ).toBeNull();
    });

    it("supports chained undo across vitality (damage, tempHp, deathSave, heal from 0 HP, spendHitDie)", () => {
        const char = createWizard();
        const initialHp = char.resources.hp;
        const initialHitDice = char.resources["hit-dice"];

        act(() => {
            const store = useCharacterStore.getState();
            // 1) Set temp HP
            store.applyVitalityChange(char.id, { type: "setTempHp", value: 5 });
            // 2) Take lethal damage (drops tempHp to 0 and HP to 0)
            store.applyVitalityChange(char.id, {
                type: "damage",
                amount: initialHp + 5,
            });
            // 3) Mark death save failure
            store.applyVitalityChange(char.id, {
                type: "deathSave",
                outcome: "failure",
            });
            // 4) Heal from 0 HP (clears deathSaves)
            store.applyVitalityChange(char.id, { type: "heal", amount: 4 });
            // 5) Spend hit die
            store.applyVitalityChange(char.id, {
                type: "spendHitDie",
                dieRoll: 3,
            });
        });

        let live = useCharacterStore.getState().characters[0];
        expect(live.resources["hit-dice"]).toBe(initialHitDice - 1);
        expect(live.session?.deathSaves).toBeUndefined();

        // Undo 5: spendHitDie -> restores hit-dice & HP=4
        act(() => {
            expect(
                useCharacterStore.getState().undoLastSessionEvent(char.id)?.type
            ).toBe("UNDO_APPLIED");
        });
        live = useCharacterStore.getState().characters[0];
        expect(live.resources["hit-dice"]).toBe(initialHitDice);
        expect(live.resources.hp).toBe(4);

        // Undo 4: heal from 0 HP -> restores HP=0 & deathSaves { successes: 0, failures: 1 }
        act(() => {
            useCharacterStore.getState().undoLastSessionEvent(char.id);
        });
        live = useCharacterStore.getState().characters[0];
        expect(live.resources.hp).toBe(0);
        expect(live.session?.deathSaves).toEqual({ successes: 0, failures: 1 });

        // Undo 3: deathSave -> clears deathSaves
        act(() => {
            useCharacterStore.getState().undoLastSessionEvent(char.id);
        });
        live = useCharacterStore.getState().characters[0];
        expect(live.session?.deathSaves).toBeUndefined();

        // Undo 2: damage -> restores initialHp & tempHp=5
        act(() => {
            useCharacterStore.getState().undoLastSessionEvent(char.id);
        });
        live = useCharacterStore.getState().characters[0];
        expect(live.resources.hp).toBe(initialHp);
        expect(live.session?.tempHp).toBe(5);

        // Undo 1: setTempHp -> clears tempHp
        act(() => {
            useCharacterStore.getState().undoLastSessionEvent(char.id);
        });
        live = useCharacterStore.getState().characters[0];
        expect(live.session?.tempHp).toBeUndefined();
        expect(
            useCharacterStore.getState().canUndoSessionEvent(char.id)
        ).toBe(false);
    });

    it("undoes resources, short/long rest (including item charges), session fields, inventory, currency, and notes", () => {
        const char = createWizard();
        const initialSlots = char.resources["spell-slots-1"];
        const initialGold = char.selections.currency?.gold ?? 0;

        // Add charged wand, spend a charge, spend spell slot, take damage, then long rest
        act(() => {
            const store = useCharacterStore.getState();
            store.addToBag(char.id, "rpv_wand-of-magic-missiles");
        });
        const wandInstanceId = useCharacterStore
            .getState()
            .characters[0].selections.inventory.bag.find(
                (s) => s.slug === "rpv_wand-of-magic-missiles"
            )?.instanceId;
        expect(wandInstanceId).toBeDefined();

        act(() => {
            const store = useCharacterStore.getState();
            store.spendItemCharges(char.id, wandInstanceId!, 3);
            store.updateResource(char.id, "spell-slots-1", -2);
            store.applyVitalityChange(char.id, { type: "damage", amount: 6 });
            store.applyRest(char.id, "long_rest");
        });

        let live = useCharacterStore.getState().characters[0];
        expect(live.resources["spell-slots-1"]).toBe(initialSlots);
        const rechargedWand = live.selections.inventory.bag.find(
            (s) => s.instanceId === wandInstanceId
        );
        expect(rechargedWand?.charges?.current).toBeGreaterThan(4);

        // Undo long rest -> restores spent slots, damaged HP, AND pre-rest wand charges
        act(() => {
            useCharacterStore.getState().undoLastSessionEvent(char.id);
        });
        live = useCharacterStore.getState().characters[0];
        expect(live.resources["spell-slots-1"]).toBe(initialSlots - 2);
        const restoredWand = live.selections.inventory.bag.find(
            (s) => s.instanceId === wandInstanceId
        );
        expect(restoredWand?.charges?.current).toBe(4);

        // Session fields (conditions, exhaustion, concentration, metaPoints)
        act(() => {
            useCharacterStore.getState().setCharacterSession(char.id, {
                activeConditions: ["blinded"],
                exhaustion: 3,
                concentratingOn: { slug: "shield" },
                metaPoints: { inspiration: 1 },
            });
        });
        act(() => {
            const store = useCharacterStore.getState();
            store.undoLastSessionEvent(char.id); // metaPoints
            store.undoLastSessionEvent(char.id); // exhaustion
            store.undoLastSessionEvent(char.id); // condition
            store.undoLastSessionEvent(char.id); // concentration
        });
        live = useCharacterStore.getState().characters[0];
        expect(live.session).toBeUndefined();

        // Currency
        act(() => {
            useCharacterStore.getState().adjustCurrency(char.id, "gold", -5);
        });
        expect(
            useCharacterStore.getState().characters[0].selections.currency?.gold
        ).toBe(initialGold - 5);
        act(() => {
            useCharacterStore.getState().undoLastSessionEvent(char.id);
        });
        expect(
            useCharacterStore.getState().characters[0].selections.currency?.gold
        ).toBe(initialGold);

        // Notes (add -> update -> delete -> undo delete -> undo update -> undo add)
        act(() => {
            useCharacterStore.getState().addNote(char.id, "First draft");
        });
        const noteId = useCharacterStore.getState().characters[0].notes?.[0].id;
        expect(noteId).toBeDefined();

        act(() => {
            useCharacterStore
                .getState()
                .updateNote(char.id, noteId!, "Edited draft", "chart-1");
            useCharacterStore.getState().deleteNote(char.id, noteId!);
        });
        expect(useCharacterStore.getState().characters[0].notes).toHaveLength(0);

        act(() => {
            useCharacterStore.getState().undoLastSessionEvent(char.id); // undo delete
        });
        expect(
            useCharacterStore.getState().characters[0].notes?.[0]?.body
        ).toBe("Edited draft");

        act(() => {
            useCharacterStore.getState().undoLastSessionEvent(char.id); // undo update
        });
        expect(
            useCharacterStore.getState().characters[0].notes?.[0]?.body
        ).toBe("First draft");

        act(() => {
            useCharacterStore.getState().undoLastSessionEvent(char.id); // undo add
        });
        expect(useCharacterStore.getState().characters[0].notes).toHaveLength(0);
    });

    it("persists UNDO_APPLIED across hydrateCharactersFromDb reload in both guest and authenticated namespaces", async () => {
        // 1) Guest namespace
        const guestChar = createWizard();
        const initialHp = guestChar.resources.hp;
        act(() => {
            useCharacterStore
                .getState()
                .applyVitalityChange(guestChar.id, { type: "damage", amount: 4 });
            useCharacterStore
                .getState()
                .applyVitalityChange(guestChar.id, { type: "damage", amount: 2 });
            useCharacterStore.getState().undoLastSessionEvent(guestChar.id);
        });
        await flushPendingCharacterPersistence();

        useCharacterStore.setState({ characters: [] });
        await useCharacterStore.getState().hydrateCharactersFromDb();

        const reloadedGuest = useCharacterStore
            .getState()
            .characters.find((c) => c.id === guestChar.id);
        expect(reloadedGuest?.resources.hp).toBe(initialHp - 4);
        // Only the first VITALITY_DAMAGE remains undoable
        expect(
            useCharacterStore.getState().getNextUndoableEvent(guestChar.id)
                ?.type
        ).toBe("VITALITY_DAMAGE");

        act(() => {
            useCharacterStore.getState().undoLastSessionEvent(guestChar.id);
        });
        expect(
            useCharacterStore
                .getState()
                .characters.find((c) => c.id === guestChar.id)?.resources.hp
        ).toBe(initialHp);
        expect(
            useCharacterStore.getState().canUndoSessionEvent(guestChar.id)
        ).toBe(false);

        // 2) Authenticated namespace
        const authNs = "user-undo-auth";
        namespacesToClean.add(authNs);
        const transport = createNoopTransport();
        await bindSyncRuntime({
            namespace: authNs,
            actorId: authNs,
            transport,
            isOnline: () => false, // keep outbox inspectable
        });

        const authChar = createWizard();
        act(() => {
            useCharacterStore
                .getState()
                .applyVitalityChange(authChar.id, { type: "damage", amount: 5 });
            useCharacterStore.getState().undoLastSessionEvent(authChar.id);
        });
        await flushPendingCharacterPersistence();

        const authDb = getLocalDb(authNs);
        const outboxItems = await authDb.outbox.toArray();
        expect(
            outboxItems.some(
                (item) =>
                    item.kind === "game_event" &&
                    item.event.type === "UNDO_APPLIED"
            )
        ).toBe(true);

        useCharacterStore.setState({ characters: [] });
        await useCharacterStore.getState().hydrateCharactersFromDb(authNs);

        expect(
            useCharacterStore
                .getState()
                .characters.find((c) => c.id === authChar.id)?.resources.hp
        ).toBe(authChar.resources.hp);
        expect(
            useCharacterStore.getState().canUndoSessionEvent(authChar.id)
        ).toBe(false);
    });
});
