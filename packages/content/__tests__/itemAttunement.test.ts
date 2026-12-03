import { getItem, mapOpen5eItem } from "../src";
import type { Open5eV2MagicItem } from "../src/open5e/open5e.types";

function rawMagicItem(
    overrides: Partial<Open5eV2MagicItem> = {}
): Open5eV2MagicItem {
    return {
        key: "srd_test-ring",
        name: "Test Ring",
        desc: "A ring.",
        category: { key: "ring", name: "Ring" },
        weapon: null,
        armor: null,
        weight: null,
        weight_unit: null,
        cost: null,
        document: {
            key: "srd-2014",
            name: "SRD",
        } as Open5eV2MagicItem["document"],
        ...overrides,
    };
}

describe("mapOpen5eItem attunement", () => {
    it("maps requires_attunement and detail onto the entry", () => {
        const entry = mapOpen5eItem(
            rawMagicItem({
                requires_attunement: true,
                attunement_detail: "by a spellcaster",
            })
        );

        expect(entry.requiresAttunement).toBe(true);
        expect(entry.attunementDetail).toBe("by a spellcaster");
    });

    it("omits the fields when attunement is not required", () => {
        const entry = mapOpen5eItem(
            rawMagicItem({ requires_attunement: false, attunement_detail: null })
        );

        expect("requiresAttunement" in entry).toBe(false);
        expect("attunementDetail" in entry).toBe(false);
    });
});

describe("attunement pilot items", () => {
    it.each([
        "rpv_amulet-of-warding",
        "rpv_ring-of-warding",
        "rpv_cloak-of-warding",
        "rpv_boots-of-warding",
    ])("%s requires attunement and grants max HP", (slug) => {
        const item = getItem(slug, "dnd");

        expect(item?.requiresAttunement).toBe(true);
        expect(item?.grants).toEqual([
            expect.objectContaining({
                grantType: "stat_modifier",
                targetStat: "hitPoints",
            }),
        ]);
    });

    it("leaves pre-existing magic items without attunement", () => {
        expect(getItem("rpv_amulet-of-vitality", "dnd")?.requiresAttunement).toBe(
            undefined
        );
    });
});
