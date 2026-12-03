import { emptyInventory, type CharacterInventory } from "@rpv/domain";
import {
    activeItemSlugs,
    addToBag,
    attuneItem,
    canAttuneItem,
    countAttuned,
    equipItem,
    equipItemToMultiSlot,
    getAttunementLimit,
    isAttuned,
    isCharacterInventory,
    itemRequiresAttunement,
    sanitizeInventory,
    unattuneItem,
    unequipItem,
} from "../lib/character/inventory";
import { collectGrantSources } from "../lib/character/characterGrants";
import { emptyCharacterSelections } from "../lib/character/storedCharacter";

const AMULET = "rpv_amulet-of-warding";
const RING = "rpv_ring-of-warding";
const CLOAK = "rpv_cloak-of-warding";
const BOOTS = "rpv_boots-of-warding";
const VITALITY = "rpv_amulet-of-vitality";

function bagWith(...slugs: string[]): CharacterInventory {
    return {
        bag: slugs.map((slug) => ({ slug, quantity: 1 })),
        equipped: {},
        equippedMulti: {},
    };
}

describe("attunement rules", () => {
    it("reads the limit from system rules", () => {
        expect(getAttunementLimit("dnd")).toBe(3);
    });

    it("flags only items that declare requiresAttunement", () => {
        expect(itemRequiresAttunement(AMULET, "dnd")).toBe(true);
        expect(itemRequiresAttunement(VITALITY, "dnd")).toBe(false);
        expect(itemRequiresAttunement("not-a-real-item", "dnd")).toBe(false);
    });
});

describe("canAttuneItem / attuneItem / unattuneItem", () => {
    it("attunes an owned item and keeps order", () => {
        let inventory = bagWith(AMULET, RING);
        inventory = attuneItem(inventory, AMULET, "dnd");
        inventory = attuneItem(inventory, RING, "dnd");

        expect(inventory.attuned).toEqual([AMULET, RING]);
        expect(isAttuned(inventory, AMULET)).toBe(true);
        expect(countAttuned(inventory)).toBe(2);
    });

    it("reports block reasons", () => {
        const inventory = bagWith(AMULET, VITALITY);

        expect(canAttuneItem(inventory, VITALITY, "dnd")).toEqual({
            ok: false,
            reason: "not_attunable",
        });
        expect(canAttuneItem(inventory, RING, "dnd")).toEqual({
            ok: false,
            reason: "not_owned",
        });
        expect(
            canAttuneItem(attuneItem(inventory, AMULET, "dnd"), AMULET, "dnd")
        ).toEqual({ ok: false, reason: "already" });
    });

    it("blocks the fourth attunement (limit 3)", () => {
        let inventory = bagWith(AMULET, RING, CLOAK, BOOTS);
        inventory = attuneItem(inventory, AMULET, "dnd");
        inventory = attuneItem(inventory, RING, "dnd");
        inventory = attuneItem(inventory, CLOAK, "dnd");

        expect(canAttuneItem(inventory, BOOTS, "dnd")).toEqual({
            ok: false,
            reason: "limit_reached",
        });
        expect(attuneItem(inventory, BOOTS, "dnd")).toBe(inventory);
    });

    it("returns the same reference for invalid attune / unattune", () => {
        const inventory = bagWith(AMULET);

        expect(attuneItem(inventory, VITALITY, "dnd")).toBe(inventory);
        expect(unattuneItem(inventory, AMULET)).toBe(inventory);
    });

    it("unattune removes the slug and omits the key when empty", () => {
        const attuned = attuneItem(bagWith(AMULET, RING), AMULET, "dnd");
        const result = unattuneItem(attuned, AMULET);

        expect(result).toEqual(bagWith(AMULET, RING));
        expect("attuned" in result).toBe(false);
    });
});

describe("sanitizeInventory attuned", () => {
    it("drops unknown, non-attunable, unowned and duplicate slugs", () => {
        const result = sanitizeInventory(
            {
                ...bagWith(AMULET, VITALITY),
                attuned: ["not-a-real-item", VITALITY, RING, AMULET, AMULET],
            },
            "dnd"
        );

        expect(result.attuned).toEqual([AMULET]);
    });

    it("keeps the first N when over the limit", () => {
        const result = sanitizeInventory(
            {
                ...bagWith(AMULET, RING, CLOAK, BOOTS),
                attuned: [AMULET, RING, CLOAK, BOOTS],
            },
            "dnd"
        );

        expect(result.attuned).toEqual([AMULET, RING, CLOAK]);
    });

    it("omits attuned when empty so legacy shapes are unchanged", () => {
        const result = sanitizeInventory(
            { ...bagWith(AMULET), attuned: [] },
            "dnd"
        );

        expect("attuned" in result).toBe(false);
        expect(sanitizeInventory(emptyInventory(), "dnd")).toEqual(
            emptyInventory()
        );
    });

    it("keeps attunement for equipped items and after unequip", () => {
        let inventory = attuneItem(bagWith(AMULET), AMULET, "dnd");
        inventory = equipItem(inventory, "amulet", AMULET, "dnd");

        expect(inventory.attuned).toEqual([AMULET]);
        expect(sanitizeInventory(inventory, "dnd").attuned).toEqual([AMULET]);

        inventory = unequipItem(inventory, "amulet", "dnd");
        expect(inventory.attuned).toEqual([AMULET]);
        expect(sanitizeInventory(inventory, "dnd").attuned).toEqual([AMULET]);
    });

    it("drops attunement when the item is no longer owned", () => {
        const result = sanitizeInventory(
            { ...emptyInventory(), attuned: [AMULET] },
            "dnd"
        );

        expect("attuned" in result).toBe(false);
    });

    it("equipItem / equipItemToMultiSlot preserve attuned", () => {
        const withRing = attuneItem(bagWith(RING, AMULET), RING, "dnd");

        expect(equipItem(withRing, "ring", RING, "dnd").attuned).toEqual([
            RING,
        ]);
        expect(
            equipItemToMultiSlot(
                { ...withRing, bag: [{ slug: "srd_clothes-travelers", quantity: 1 }] },
                "cosmetic",
                "srd_clothes-travelers",
                "dnd"
            ).attuned
        ).toEqual([RING]);
    });

    it("addToBag keeps attuned via spread", () => {
        const attuned = attuneItem(bagWith(AMULET), AMULET, "dnd");

        expect(addToBag(attuned, "srd_waterskin", 1).attuned).toEqual([AMULET]);
    });
});

describe("isCharacterInventory attuned", () => {
    it("accepts string arrays and rejects other shapes", () => {
        expect(
            isCharacterInventory({ ...bagWith(AMULET), attuned: [AMULET] })
        ).toBe(true);
        expect(isCharacterInventory(bagWith(AMULET))).toBe(true);
        expect(
            isCharacterInventory({ ...bagWith(AMULET), attuned: "x" })
        ).toBe(false);
        expect(
            isCharacterInventory({ ...bagWith(AMULET), attuned: [1] })
        ).toBe(false);
    });
});

describe("activeItemSlugs gate", () => {
    function equippedInventory(attuned?: string[]): CharacterInventory {
        return {
            bag: [],
            equipped: { amulet: AMULET, ring: VITALITY },
            equippedMulti: {},
            ...(attuned ? { attuned } : {}),
        };
    }

    it("excludes equipped attunable items that are not attuned", () => {
        expect(activeItemSlugs(equippedInventory(), "dnd")).toEqual([VITALITY]);
    });

    it("includes them once attuned", () => {
        expect(activeItemSlugs(equippedInventory([AMULET]), "dnd")).toEqual([
            AMULET,
            VITALITY,
        ]);
    });

    it("returns [] for an undefined inventory", () => {
        expect(activeItemSlugs(undefined, "dnd")).toEqual([]);
    });

    it("feeds item grant sources only while attuned", () => {
        const itemSourceIds = (attuned?: string[]) =>
            collectGrantSources(
                {
                    ...emptyCharacterSelections(),
                    inventory: equippedInventory(attuned),
                },
                "en",
                1,
                "dnd"
            )
                .filter((entry) => entry.source.type === "item")
                .map((entry) => entry.source.id);

        expect(itemSourceIds()).toEqual([VITALITY]);
        expect(itemSourceIds([AMULET])).toEqual([AMULET, VITALITY]);
    });
});
