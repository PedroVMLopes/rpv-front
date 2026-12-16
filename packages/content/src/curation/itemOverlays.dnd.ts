import type { Grant } from "../grant/grant.types";
import type { ItemEntry } from "../item/item.types";

/**
 * RPV-only items and SRD overrides merged on top of the Open5e catalog.
 * Extra slugs use the `rpv_` namespace. Overrides keyed by catalog slug.
 */

/**
 * Attunement pilots: grants only apply while the character is attuned.
 * Four items so the per-system attunement limit (D&D: 3) can be exercised.
 */
function attunementPilotItem(
    slug: string,
    name: string,
    categoryKey: "ring" | "wondrous-item",
    hitPoints: number
): ItemEntry {
    return {
        slug,
        system: "dnd",
        name,
        description: `A ward-marked trinket that fortifies the attuned wearer (+${hitPoints} max HP). Requires attunement.`,
        category:
            categoryKey === "ring"
                ? { name: "Ring", key: "ring" }
                : { name: "Wondrous Item", key: "wondrous-item" },
        weapon: null,
        armor: null,
        weight: null,
        weightUnit: null,
        cost: null,
        stackable: false,
        requiresAttunement: true,
        grants: [
            {
                grantType: "stat_modifier",
                choose: 0,
                targetStat: "hitPoints",
                amount: hitPoints,
            },
        ],
    };
}

export const rpvExtraItems: ItemEntry[] = [
    attunementPilotItem(
        "rpv_amulet-of-warding",
        "Amulet of Warding",
        "wondrous-item",
        4
    ),
    attunementPilotItem("rpv_ring-of-warding", "Ring of Warding", "ring", 4),
    attunementPilotItem(
        "rpv_cloak-of-warding",
        "Cloak of Warding",
        "wondrous-item",
        4
    ),
    attunementPilotItem(
        "rpv_boots-of-warding",
        "Boots of Warding",
        "wondrous-item",
        4
    ),
    {
        slug: "rpv_scroll-of-fire-bolt",
        system: "dnd",
        name: "Scroll of Fire Bolt",
        description:
            "A scroll containing the Fire Bolt cantrip. Reading it casts the spell once and consumes the scroll.",
        category: { name: "Scroll", key: "scroll" },
        weapon: null,
        armor: null,
        weight: null,
        weightUnit: null,
        cost: null,
        stackable: true,
        grants: [
            {
                grantType: "ability",
                choose: 0,
                description: "Cast Fire Bolt",
                activation: { cost: "action", consumeQuantity: 1 },
                useEffect: { kind: "cast_spell", spellRef: "fire-bolt" },
            },
        ],
    },
    {
        slug: "rpv_amulet-of-vitality",
        system: "dnd",
        name: "Amulet of Vitality",
        description:
            "A warm amulet that bolsters the wearer's constitution against harm.",
        category: { name: "Wondrous Item", key: "wondrous-item" },
        weapon: null,
        armor: null,
        weight: null,
        weightUnit: null,
        cost: null,
        stackable: false,
        grants: [
            {
                grantType: "stat_modifier",
                choose: 0,
                targetStat: "hitPoints",
                amount: 5,
            },
        ],
    },
    {
        slug: "rpv_ring-of-hardiness",
        system: "dnd",
        name: "Ring of Hardiness",
        description: "A sturdy ring that fortifies the wearer's life force.",
        category: { name: "Ring", key: "ring" },
        weapon: null,
        armor: null,
        weight: null,
        weightUnit: null,
        cost: null,
        stackable: false,
        grants: [
            {
                grantType: "stat_modifier",
                choose: 0,
                targetStat: "hitPoints",
                amount: 10,
            },
        ],
    },
    {
        slug: "rpv_belt-of-constitution",
        system: "dnd",
        name: "Belt of Constitution",
        description:
            "A thick belt that hardens the wearer's body against hardship.",
        category: { name: "Wondrous Item", key: "wondrous-item" },
        weapon: null,
        armor: null,
        weight: "1.000",
        weightUnit: "lb",
        cost: null,
        stackable: false,
        grants: [
            {
                grantType: "ability_score",
                choose: 0,
                targetStat: "constitution",
                amount: 2,
            },
        ],
    },
    {
        slug: "rpv_pilot-test-dagger",
        system: "dnd",
        hidden: true,
        name: "Pilot Test Dagger",
        description: "Fixture item for inventory_item choice tests.",
        category: { name: "Weapon", key: "weapon" },
        weapon: {
            key: "rpv_pilot-test-dagger",
            name: "Pilot Test Dagger",
            damageDice: "1d4",
            damageType: { name: "Piercing", key: "piercing" },
            properties: [],
            isSimple: true,
            isMartial: false,
            isImprovised: false,
            distanceUnit: "feet",
        },
        armor: null,
        weight: null,
        weightUnit: null,
        cost: null,
        stackable: false,
        grants: [],
    },
    {
        slug: "rpv_pilot-test-pack-a",
        system: "dnd",
        hidden: true,
        name: "Pilot Test Pack A",
        description: "Fixture pack item for inventory_item choice tests.",
        category: { name: "Equipment Pack", key: "equipment-pack" },
        weapon: null,
        armor: null,
        weight: null,
        weightUnit: null,
        cost: null,
        stackable: true,
        grants: [],
    },
    {
        slug: "rpv_pilot-test-starter-kit",
        system: "dnd",
        hidden: true,
        name: "Pilot Test Starter Kit",
        description: "Fixture bundle reference for inventory_bundle tests.",
        category: { name: "Equipment Pack", key: "equipment-pack" },
        weapon: null,
        armor: null,
        weight: null,
        weightUnit: null,
        cost: null,
        stackable: true,
        grants: [],
    },
    {
        slug: "rpv_wand-of-magic-missiles",
        system: "dnd",
        name: "Wand of Magic Missiles",
        description:
            "This wand has 7 charges. While holding it, you can use an action to expend 1 or more of its charges to cast Magic Missile from it. The wand regains all expended charges daily at dawn (long rest).",
        category: { name: "Wand", key: "wand" },
        weapon: null,
        armor: null,
        weight: "1.000",
        weightUnit: "lb",
        cost: null,
        stackable: false,
        /** Stay in bag so charge instance state is preserved (pilot). */
        equipPolicy: "carried",
        chargeProfile: { max: 7, recharge: "long_rest" },
        grants: [
            {
                grantType: "ability",
                choose: 0,
                description: "Cast Magic Missile",
                activation: { cost: "action", consumeQuantity: 0 },
                useEffect: {
                    kind: "cast_spell",
                    spellRef: "magic-missile",
                },
            },
        ],
    },
    {
        slug: "rpv_staff-of-healing",
        system: "dnd",
        name: "Staff of Healing",
        description:
            "This staff has 10 charges. While holding it, you can use an action to expend 1 charge to cast Cure Wounds from it. The staff regains all expended charges daily at dawn (long rest).",
        category: { name: "Staff", key: "staff" },
        weapon: null,
        armor: null,
        weight: "4.000",
        weightUnit: "lb",
        cost: null,
        stackable: false,
        equipPolicy: "carried",
        chargeProfile: { max: 10, recharge: "long_rest" },
        grants: [
            {
                grantType: "ability",
                choose: 0,
                description: "Cast Cure Wounds",
                activation: { cost: "action", consumeQuantity: 0 },
                useEffect: {
                    kind: "cast_spell",
                    spellRef: "cure-wounds",
                },
            },
        ],
    },
];

/**
 * SRD 2014 shield item has category shield but null nested armor in Open5e.
 * Overlay supplies the +2 AC profile so resolution stays data-driven.
 *
 * Consumable grants (potions, antitoxin, thrown flasks) are authored here —
 * Open5e identity fields stay on the catalog entry; only activation/useEffect
 * come from overrides.
 */
function potionHealGrant(
    description: string,
    dice: string,
    flat: number
): Grant {
    return {
        grantType: "ability",
        choose: 0,
        description,
        activation: { cost: "action", consumeQuantity: 1 },
        useEffect: { kind: "heal", dice, flat, healingKind: "hp" },
    };
}

export const itemEntryOverrides: Record<string, Partial<ItemEntry>> = {
    srd_shield: {
        stackable: false,
        armor: {
            key: "srd_shield",
            name: "Shield",
            category: "shield",
            acBase: 2,
            acDisplay: "+2",
            acAddDexmod: false,
            acCapDexmod: null,
            grantsStealthDisadvantage: false,
            strengthScoreRequired: null,
        },
    },
    "srd_potion-of-healing": {
        grants: [potionHealGrant("Drink", "2d4", 2)],
    },
    "srd_potion-of-greater-healing": {
        grants: [potionHealGrant("Drink", "4d4", 4)],
    },
    "srd_potion-of-superior-healing": {
        grants: [potionHealGrant("Drink", "8d4", 8)],
    },
    "srd_potion-of-supreme-healing": {
        grants: [potionHealGrant("Drink", "10d4", 20)],
    },
    "srd_antitoxin-vial": {
        grants: [
            {
                grantType: "ability",
                choose: 0,
                description: "Drink Antitoxin",
                activation: { cost: "action", consumeQuantity: 1 },
                useEffect: {
                    kind: "apply_condition",
                    conditionRef: "antitoxin",
                },
            },
        ],
    },
    "srd_holy-water-flask": {
        grants: [
            {
                grantType: "ability",
                choose: 0,
                description: "Splash or Throw",
                activation: { cost: "action", consumeQuantity: 1 },
                useEffect: {
                    kind: "deal_damage",
                    dice: "2d6",
                    damageType: "radiant",
                    attack: "ranged_improvised",
                },
            },
        ],
    },
    "srd_alchemists-fire-flask": {
        grants: [
            {
                grantType: "ability",
                choose: 0,
                description: "Throw",
                activation: { cost: "action", consumeQuantity: 1 },
                useEffect: {
                    kind: "deal_damage",
                    dice: "1d4",
                    damageType: "fire",
                    attack: "ranged_improvised",
                },
            },
        ],
    },
};

export function mergeItemCatalog(catalogItems: ItemEntry[]): ItemEntry[] {
    const bySlug = new Map<string, ItemEntry>();

    for (const entry of catalogItems) {
        const override = itemEntryOverrides[entry.slug];
        bySlug.set(
            entry.slug,
            override ? { ...entry, ...override, grants: override.grants ?? entry.grants } : entry
        );
    }

    for (const extra of rpvExtraItems) {
        bySlug.set(extra.slug, extra);
    }

    return Array.from(bySlug.values()).sort((a, b) => a.slug.localeCompare(b.slug));
}

export function getItemGrantsFromEntry(entry: ItemEntry | undefined): Grant[] {
    return entry?.grants ?? [];
}
