import { act } from "@testing-library/react";
import { useCharacterStore } from "../store/useCharacterStore";
import { useContentLocale } from "../store/useContentLocale";

const AMULET = "rpv_amulet-of-warding";
const RING = "rpv_ring-of-warding";
const CLOAK = "rpv_cloak-of-warding";
const BOOTS = "rpv_boots-of-warding";

const baseFormData = {
    name: "Test Hero",
    ac: 12,
    attributes: [
        { name: "strength", value: 10 },
        { name: "dexterity", value: 10 },
        { name: "constitution", value: 14 },
        { name: "intelligence", value: 10 },
        { name: "wisdom", value: 10 },
        { name: "charisma", value: 10 },
    ],
    characterClass: "wizard",
    level: 1,
};

function current(id: string) {
    return useCharacterStore.getState().characters.find((c) => c.id === id)!;
}

function maxHp(id: string) {
    return useCharacterStore.getState().getResolvedStats(id)?.hitPoints;
}

describe("useCharacterStore attunement", () => {
    let id: string;

    beforeEach(() => {
        act(() => {
            useCharacterStore.setState({ characters: [] });
            useContentLocale.setState({ contentLocale: "en" });
            useCharacterStore
                .getState()
                .addCharacter(baseFormData, "player", "dnd");
        });
        id = useCharacterStore.getState().characters[0].id;
    });

    function give(...slugs: string[]) {
        act(() => {
            for (const slug of slugs) {
                useCharacterStore.getState().addToBag(id, slug);
            }
        });
    }

    it("equipped but not attuned gives no HP; attuning does", () => {
        give(AMULET);
        const base = maxHp(id)!;

        act(() => useCharacterStore.getState().equipItem(id, "amulet", AMULET));
        expect(maxHp(id)).toBe(base);

        act(() => useCharacterStore.getState().attuneItem(id, AMULET));
        expect(maxHp(id)).toBe(base + 4);
        expect(current(id).selections.inventory.attuned).toEqual([AMULET]);

        act(() => useCharacterStore.getState().unattuneItem(id, AMULET));
        expect(maxHp(id)).toBe(base);
        expect(current(id).selections.inventory.attuned).toBeUndefined();
    });

    it("unequip keeps attunement; re-equip is immediately active", () => {
        give(AMULET);
        const base = maxHp(id)!;

        act(() => {
            useCharacterStore.getState().attuneItem(id, AMULET);
            useCharacterStore.getState().equipItem(id, "amulet", AMULET);
        });
        expect(maxHp(id)).toBe(base + 4);

        act(() => useCharacterStore.getState().unequipItem(id, "amulet"));
        expect(maxHp(id)).toBe(base);
        expect(current(id).selections.inventory.attuned).toEqual([AMULET]);

        act(() => useCharacterStore.getState().equipItem(id, "amulet", AMULET));
        expect(maxHp(id)).toBe(base + 4);
    });

    it("enforces the limit of three attuned items", () => {
        give(AMULET, RING, CLOAK, BOOTS);

        act(() => {
            const store = useCharacterStore.getState();
            store.attuneItem(id, AMULET);
            store.attuneItem(id, RING);
            store.attuneItem(id, CLOAK);
            store.attuneItem(id, BOOTS);
        });

        expect(current(id).selections.inventory.attuned).toEqual([
            AMULET,
            RING,
            CLOAK,
        ]);
    });

    it("deleting the item drops its attunement", () => {
        give(AMULET);
        act(() => useCharacterStore.getState().attuneItem(id, AMULET));
        expect(current(id).selections.inventory.attuned).toEqual([AMULET]);

        act(() =>
            useCharacterStore
                .getState()
                .deleteInventoryItem(id, { slug: AMULET })
        );

        expect(current(id).selections.inventory.attuned).toBeUndefined();
    });

    it("rebuild preserves attuned and clamps current HP on unattune", () => {
        give(AMULET);
        act(() => {
            useCharacterStore.getState().attuneItem(id, AMULET);
            useCharacterStore.getState().equipItem(id, "amulet", AMULET);
        });
        const boosted = maxHp(id)!;
        expect(current(id).resources.hp).toBeLessThanOrEqual(boosted);

        act(() => {
            useCharacterStore.getState().applyRest(id, "long_rest");
        });
        expect(current(id).resources.hp).toBe(boosted);
        expect(current(id).selections.inventory.attuned).toEqual([AMULET]);

        act(() => useCharacterStore.getState().unattuneItem(id, AMULET));
        expect(current(id).resources.hp).toBe(boosted - 4);
    });
});
