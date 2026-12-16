import type { StatKey } from "@rpv/domain";
import type { Grant } from "../grant/grant.types";
import type { LevelFeature } from "../grant/levelFeature.types";
import {
    burglarsPackBundle,
    dungeoneersPackBundle,
    explorersPackBundle,
} from "./equipmentPacks.dnd";

const ALL_ABILITY_STATS: StatKey[] = [
    "strength",
    "dexterity",
    "constitution",
    "intelligence",
    "wisdom",
    "charisma",
];

function abilityScoreImprovementGrant(): Grant {
    return {
        grantType: "ability_score",
        choose: 2,
        amount: 1,
        description: "Ability Score Improvement",
        options: ALL_ABILITY_STATS.map((ref) => ({
            optionType: "stat" as const,
            ref,
        })),
    };
}

/**
 * How a class treats learned vs castable spells.
 * - `known` — spell grants are always castable (e.g. sorcerer).
 * - `prepared-list` — prepare from the full class list (e.g. cleric).
 * - `spellbook` — learn into a book; prepare a subset to cast (e.g. wizard).
 * - `pact` — known spells; slots are a separate pact pool (e.g. warlock).
 * Absent = no preparation rules (non-casters / current default).
 */
export type SpellcastingMode = "known" | "prepared-list" | "spellbook" | "pact";

export type PreparedQuotaKind = "level-plus-mod" | "half-level-plus-mod";

export interface ClassEntry {
    slug: string;
    name: string;
    description: string;
    /** Hit die sides (e.g. 6, 8, 10, 12). */
    hitDie: number;
    /** Minimum character level before subclass grants apply. */
    subclassLevel?: number;
    /** Governing ability for spell attack bonus and save DC. */
    spellcastingAbility?: StatKey;
    /** How this class treats known vs prepared spells. */
    spellcastingMode?: SpellcastingMode;
    /**
     * How many spells the character may prepare.
     * Defaults to `level-plus-mod` when `spellcastingAbility` is set.
     */
    preparedQuota?: PreparedQuotaKind;
    /**
     * Work-in-progress curation: still resolvable by slug (existing characters,
     * tests) but not offered when creating a new character.
     */
    draft?: boolean;
    grants: Grant[];
    featuresByLevel?: LevelFeature[];
}

export interface ClassGrantSourceBlock {
    grants: Grant[];
    featureLevel?: number;
}

/**
 * Hand-curated class grants. Small representative set to prove the
 * class source pipeline; full SRD classes are future work.
 */
export const dndClasses: ClassEntry[] = [
    {
        slug: "fighter",
        name: "Fighter",
        description:
            "A master of martial combat, skilled with a variety of weapons and armor.",
        hitDie: 10,
        subclassLevel: 3,
        grants: [
            {
                grantType: "saving_throw_proficiency",
                choose: 0,
                options: [
                    { optionType: "proficiency", ref: "strength" },
                    { optionType: "proficiency", ref: "constitution" },
                ],
            },
            {
                grantType: "armor_proficiency",
                choose: 0,
                options: [
                    { optionType: "proficiency", ref: "light-armor" },
                    { optionType: "proficiency", ref: "medium-armor" },
                    { optionType: "proficiency", ref: "heavy-armor" },
                    { optionType: "proficiency", ref: "shields" },
                ],
            },
            {
                grantType: "weapon_proficiency",
                choose: 0,
                options: [
                    { optionType: "proficiency", ref: "simple-weapons" },
                    { optionType: "proficiency", ref: "martial-weapons" },
                ],
            },
            {
                grantType: "skill_proficiency",
                choose: 2,
                description: "Choose two skills.",
                options: [
                    { optionType: "skill", ref: "acrobatics" },
                    { optionType: "skill", ref: "animal-handling" },
                    { optionType: "skill", ref: "athletics" },
                    { optionType: "skill", ref: "history" },
                    { optionType: "skill", ref: "insight" },
                    { optionType: "skill", ref: "intimidation" },
                    { optionType: "skill", ref: "perception" },
                    { optionType: "skill", ref: "survival" },
                ],
            },
            {
                grantType: "inventory_item",
                choose: 0,
                ref: "srd_longsword",
                amount: 1,
                description: "Starting martial weapon",
                exclusiveGroup: "starting-wealth",
                exclusiveBranch: "equipment",
            },
            {
                grantType: "inventory_item",
                choose: 1,
                description: "Starting armor",
                exclusiveGroup: "starting-wealth",
                exclusiveBranch: "equipment",
                options: [
                    { optionType: "item", ref: "srd_chain-mail" },
                    {
                        optionType: "inventory_bundle",
                        label: "Leather armor, longbow, and 20 arrows",
                        items: [
                            { ref: "srd_leather-armor", amount: 1 },
                            { ref: "srd_longbow", amount: 1 },
                            { ref: "srd_arrow-bow", amount: 20 },
                        ],
                    },
                ],
            },
            {
                grantType: "inventory_item",
                choose: 1,
                description: "Starting weapon loadout",
                exclusiveGroup: "starting-wealth",
                exclusiveBranch: "equipment",
                options: [
                    { optionType: "item", ref: "srd_shield" },
                    {
                        optionType: "inventory_bundle",
                        label: "Two martial weapons",
                        items: [
                            { ref: "srd_longsword", amount: 1 },
                            { ref: "srd_handaxe", amount: 1 },
                        ],
                    },
                ],
            },
            {
                grantType: "inventory_item",
                choose: 1,
                description: "Adventuring pack",
                exclusiveGroup: "starting-wealth",
                exclusiveBranch: "equipment",
                options: [dungeoneersPackBundle, explorersPackBundle],
            },
            {
                grantType: "inventory_item",
                choose: 1,
                description: "Starting sidearm",
                exclusiveGroup: "starting-wealth",
                exclusiveBranch: "equipment",
                options: [
                    { optionType: "item", ref: "srd_crossbow-light" },
                    { optionType: "item", ref: "srd_handaxe" },
                ],
            },
            {
                grantType: "currency",
                choose: 0,
                ref: "gold",
                amount: 50,
                description: "Starting gold (pilot: 5d4×10 avg)",
                exclusiveGroup: "starting-wealth",
                exclusiveBranch: "gold",
            },
        ],
        featuresByLevel: [
            {
                level: 2,
                grants: [
                    {
                        grantType: "resource",
                        choose: 0,
                        ref: "action-surge-uses",
                        amount: 1,
                    },
                    {
                        grantType: "ability",
                        choose: 0,
                        description: "Action Surge",
                        activation: {
                            cost: "special",
                            resourceRef: "action-surge-uses",
                        },
                    },
                ],
            },
            {
                level: 3,
                grants: [
                    {
                        grantType: "skill_proficiency",
                        choose: 1,
                        description: "Additional skill",
                        options: [
                            { optionType: "skill", ref: "acrobatics" },
                            { optionType: "skill", ref: "animal-handling" },
                            { optionType: "skill", ref: "athletics" },
                            { optionType: "skill", ref: "history" },
                            { optionType: "skill", ref: "insight" },
                            { optionType: "skill", ref: "intimidation" },
                            { optionType: "skill", ref: "perception" },
                            { optionType: "skill", ref: "survival" },
                        ],
                    },
                ],
            },
            { level: 4, grants: [abilityScoreImprovementGrant()] },
            {
                level: 5,
                grants: [
                    {
                        grantType: "ability",
                        choose: 0,
                        description: "Extra Attack",
                        activation: { cost: "passive" },
                    },
                ],
            },
            { level: 8, grants: [abilityScoreImprovementGrant()] },
            { level: 12, grants: [abilityScoreImprovementGrant()] },
            { level: 16, grants: [abilityScoreImprovementGrant()] },
            { level: 19, grants: [abilityScoreImprovementGrant()] },
        ],
    },
    {
        slug: "wizard",
        name: "Wizard",
        description:
            "A scholarly magic-user capable of manipulating the structures of reality.",
        hitDie: 6,
        subclassLevel: 3,
        spellcastingAbility: "intelligence",
        spellcastingMode: "spellbook",
        grants: [
            {
                grantType: "saving_throw_proficiency",
                choose: 0,
                options: [
                    { optionType: "proficiency", ref: "intelligence" },
                    { optionType: "proficiency", ref: "wisdom" },
                ],
            },
            {
                grantType: "weapon_proficiency",
                choose: 0,
                options: [
                    { optionType: "proficiency", ref: "daggers" },
                    { optionType: "proficiency", ref: "darts" },
                    { optionType: "proficiency", ref: "slings" },
                    { optionType: "proficiency", ref: "quarterstaffs" },
                    { optionType: "proficiency", ref: "light-crossbows" },
                ],
            },
            {
                grantType: "skill_proficiency",
                choose: 2,
                description: "Choose two skills.",
                options: [
                    { optionType: "skill", ref: "arcana" },
                    { optionType: "skill", ref: "history" },
                    { optionType: "skill", ref: "insight" },
                    { optionType: "skill", ref: "investigation" },
                    { optionType: "skill", ref: "medicine" },
                    { optionType: "skill", ref: "religion" },
                ],
            },
        ],
        // Spell slot deltas per level (summed by ref at resolution time).
        featuresByLevel: [
            {
                level: 1,
                grants: [
                    {
                        grantType: "resource",
                        choose: 0,
                        ref: "spell-slots-1",
                        amount: 2,
                    },
                    {
                        grantType: "spell",
                        choose: 3,
                        description: "Choose cantrips",
                        selectionFilter: {
                            spellLists: ["wizard"],
                            levelInt: 0,
                        },
                    },
                    {
                        grantType: "spell",
                        choose: 2,
                        description: "Choose spells",
                        selectionFilter: {
                            spellLists: ["wizard"],
                            levelIntMax: 1,
                        },
                    },
                ],
            },
            {
                level: 2,
                grants: [
                    {
                        grantType: "resource",
                        choose: 0,
                        ref: "spell-slots-1",
                        amount: 1,
                    },
                    {
                        grantType: "resource",
                        choose: 0,
                        ref: "spell-slots-2",
                        amount: 1,
                    },
                    {
                        grantType: "spell",
                        choose: 1,
                        description: "Learn a spell",
                        selectionFilter: {
                            spellLists: ["wizard"],
                            levelIntMax: 1,
                        },
                    },
                ],
            },
            {
                level: 3,
                grants: [
                    {
                        grantType: "resource",
                        choose: 0,
                        ref: "spell-slots-1",
                        amount: 1,
                    },
                    {
                        grantType: "resource",
                        choose: 0,
                        ref: "spell-slots-2",
                        amount: 1,
                    },
                    {
                        grantType: "resource",
                        choose: 0,
                        ref: "spell-slots-3",
                        amount: 1,
                    },
                    {
                        grantType: "spell",
                        choose: 1,
                        description: "Learn a spell",
                        selectionFilter: {
                            spellLists: ["wizard"],
                            levelIntMax: 2,
                        },
                    },
                ],
            },
            {
                level: 4,
                grants: [
                    {
                        grantType: "resource",
                        choose: 0,
                        ref: "spell-slots-2",
                        amount: 1,
                    },
                    {
                        grantType: "resource",
                        choose: 0,
                        ref: "spell-slots-3",
                        amount: 1,
                    },
                    abilityScoreImprovementGrant(),
                    {
                        grantType: "spell",
                        choose: 1,
                        description: "Learn a spell",
                        selectionFilter: {
                            spellLists: ["wizard"],
                            levelIntMax: 2,
                        },
                    },
                ],
            },
            {
                level: 5,
                grants: [
                    {
                        grantType: "resource",
                        choose: 0,
                        ref: "spell-slots-4",
                        amount: 1,
                    },
                    {
                        grantType: "spell",
                        choose: 1,
                        description: "Learn a spell",
                        selectionFilter: {
                            spellLists: ["wizard"],
                            levelIntMax: 3,
                        },
                    },
                ],
            },
        ],
    },
    {
        slug: "barbarian",
        name: "Barbarian",
        description:
            "A fierce warrior who can enter a battle rage and shrug off damage.",
        hitDie: 12,
        subclassLevel: 3,
        grants: [
            {
                grantType: "saving_throw_proficiency",
                choose: 0,
                options: [
                    { optionType: "proficiency", ref: "strength" },
                    { optionType: "proficiency", ref: "constitution" },
                ],
            },
            {
                grantType: "armor_proficiency",
                choose: 0,
                options: [
                    { optionType: "proficiency", ref: "light-armor" },
                    { optionType: "proficiency", ref: "medium-armor" },
                    { optionType: "proficiency", ref: "shields" },
                ],
            },
            {
                grantType: "weapon_proficiency",
                choose: 0,
                options: [
                    { optionType: "proficiency", ref: "simple-weapons" },
                    { optionType: "proficiency", ref: "martial-weapons" },
                ],
            },
            {
                grantType: "skill_proficiency",
                choose: 2,
                description: "Choose two skills.",
                options: [
                    { optionType: "skill", ref: "animal-handling" },
                    { optionType: "skill", ref: "athletics" },
                    { optionType: "skill", ref: "intimidation" },
                    { optionType: "skill", ref: "nature" },
                    { optionType: "skill", ref: "perception" },
                    { optionType: "skill", ref: "survival" },
                ],
            },
        ],
        featuresByLevel: [
            {
                level: 1,
                grants: [
                    {
                        grantType: "resource",
                        choose: 0,
                        ref: "rage-uses",
                        recoverOn: "long_rest",
                        amount: 2,
                    },
                    {
                        grantType: "ability",
                        choose: 0,
                        description: "Rage",
                        activation: { cost: "bonus", resourceRef: "rage-uses" },
                    },
                    {
                        grantType: "ability",
                        choose: 0,
                        description: "Unarmored Defense",
                        activation: { cost: "passive" },
                    },
                    {
                        grantType: "armor_class_formula",
                        choose: 0,
                        amount: 10,
                        options: [
                            { optionType: "stat", ref: "dexterity" },
                            { optionType: "stat", ref: "constitution" },
                        ],
                    },
                ],
            },
            {
                level: 2,
                grants: [
                    {
                        grantType: "ability",
                        choose: 0,
                        description: "Reckless Attack",
                        activation: { cost: "special" },
                    },
                    {
                        grantType: "ability",
                        choose: 0,
                        description: "Danger Sense",
                        activation: { cost: "passive" },
                    },
                ],
            },
            {
                level: 3,
                grants: [
                    {
                        grantType: "resource",
                        choose: 0,
                        ref: "rage-uses",
                        recoverOn: "long_rest",
                        amount: 1,
                    },
                ],
            },
            {
                level: 5,
                grants: [
                    {
                        grantType: "ability",
                        choose: 0,
                        description: "Extra Attack",
                        activation: { cost: "passive" },
                    },
                    {
                        grantType: "ability",
                        choose: 0,
                        description: "Fast Movement",
                        activation: { cost: "passive" },
                    },
                ],
            },
        ],
    },
    {
        slug: "monk",
        name: "Monk",
        description:
            "A master of martial arts, harnessing the power of the body in pursuit of perfection.",
        hitDie: 8,
        subclassLevel: 3,
        grants: [
            {
                grantType: "saving_throw_proficiency",
                choose: 0,
                options: [
                    { optionType: "proficiency", ref: "strength" },
                    { optionType: "proficiency", ref: "dexterity" },
                ],
            },
            {
                grantType: "weapon_proficiency",
                choose: 0,
                options: [
                    { optionType: "proficiency", ref: "simple-weapons" },
                    { optionType: "proficiency", ref: "shortswords" },
                ],
            },
            {
                grantType: "tool_proficiency",
                choose: 1,
                description: "Choose a tool.",
                options: [
                    { optionType: "proficiency", ref: "alchemists-supplies" },
                    { optionType: "proficiency", ref: "brewers-supplies" },
                    { optionType: "proficiency", ref: "calligraphers-supplies" },
                    { optionType: "proficiency", ref: "lute" },
                    { optionType: "proficiency", ref: "flute" },
                    { optionType: "proficiency", ref: "drum" },
                ],
            },
            {
                grantType: "skill_proficiency",
                choose: 2,
                description: "Choose two skills.",
                options: [
                    { optionType: "skill", ref: "acrobatics" },
                    { optionType: "skill", ref: "athletics" },
                    { optionType: "skill", ref: "history" },
                    { optionType: "skill", ref: "insight" },
                    { optionType: "skill", ref: "religion" },
                    { optionType: "skill", ref: "stealth" },
                ],
            },
        ],
        featuresByLevel: [
            {
                level: 1,
                grants: [
                    {
                        grantType: "ability",
                        choose: 0,
                        description: "Unarmored Defense",
                        activation: { cost: "passive" },
                    },
                    {
                        grantType: "armor_class_formula",
                        choose: 0,
                        amount: 10,
                        options: [
                            { optionType: "stat", ref: "dexterity" },
                            { optionType: "stat", ref: "wisdom" },
                        ],
                    },
                    {
                        grantType: "ability",
                        choose: 0,
                        description: "Martial Arts",
                        activation: { cost: "passive" },
                    },
                ],
            },
            {
                level: 2,
                grants: [
                    {
                        grantType: "resource",
                        choose: 0,
                        ref: "ki-points",
                        recoverOn: "short_rest",
                        amount: 2,
                    },
                    {
                        grantType: "ability",
                        choose: 0,
                        description: "Ki",
                    },
                    {
                        grantType: "ability",
                        choose: 0,
                        description: "Flurry of Blows",
                        activation: {
                            cost: "bonus",
                            resourceRef: "ki-points",
                        },
                    },
                    {
                        grantType: "ability",
                        choose: 0,
                        description: "Unarmored Movement",
                        activation: { cost: "passive" },
                    },
                ],
            },
            {
                level: 3,
                grants: [
                    {
                        grantType: "ability",
                        choose: 0,
                        description: "Deflect Missiles",
                        activation: { cost: "reaction" },
                    },
                    {
                        grantType: "resource",
                        choose: 0,
                        ref: "ki-points",
                        recoverOn: "short_rest",
                        amount: 1,
                    },
                ],
            },
            {
                level: 4,
                grants: [
                    {
                        grantType: "resource",
                        choose: 0,
                        ref: "ki-points",
                        recoverOn: "short_rest",
                        amount: 1,
                    },
                    abilityScoreImprovementGrant(),
                    {
                        grantType: "ability",
                        choose: 0,
                        description: "Slow Fall",
                        activation: { cost: "reaction" },
                    },
                ],
            },
            {
                level: 5,
                grants: [
                    {
                        grantType: "resource",
                        choose: 0,
                        ref: "ki-points",
                        recoverOn: "short_rest",
                        amount: 1,
                    },
                    {
                        grantType: "ability",
                        choose: 0,
                        description: "Extra Attack",
                        activation: { cost: "passive" },
                    },
                    {
                        grantType: "ability",
                        choose: 0,
                        description: "Stunning Strike",
                        activation: { cost: "special", resourceRef: "ki-points" },
                    },
                ],
            },
        ],
    },
    {
        slug: "rogue",
        name: "Rogue",
        description:
            "A scoundrel who uses stealth and trickery to overcome obstacles and enemies.",
        hitDie: 8,
        subclassLevel: 3,
        grants: [
            {
                grantType: "saving_throw_proficiency",
                choose: 0,
                options: [
                    { optionType: "proficiency", ref: "dexterity" },
                    { optionType: "proficiency", ref: "intelligence" },
                ],
            },
            {
                grantType: "armor_proficiency",
                choose: 0,
                options: [{ optionType: "proficiency", ref: "light-armor" }],
            },
            {
                grantType: "weapon_proficiency",
                choose: 0,
                options: [
                    { optionType: "proficiency", ref: "simple-weapons" },
                    { optionType: "proficiency", ref: "hand-crossbows" },
                    { optionType: "proficiency", ref: "longswords" },
                    { optionType: "proficiency", ref: "rapiers" },
                    { optionType: "proficiency", ref: "shortswords" },
                ],
            },
            {
                grantType: "tool_proficiency",
                choose: 0,
                options: [
                    { optionType: "proficiency", ref: "thieves-tools" },
                ],
            },
            {
                grantType: "skill_proficiency",
                choose: 4,
                description: "Choose four skills.",
                options: [
                    { optionType: "skill", ref: "acrobatics" },
                    { optionType: "skill", ref: "athletics" },
                    { optionType: "skill", ref: "deception" },
                    { optionType: "skill", ref: "insight" },
                    { optionType: "skill", ref: "intimidation" },
                    { optionType: "skill", ref: "investigation" },
                    { optionType: "skill", ref: "perception" },
                    { optionType: "skill", ref: "performance" },
                    { optionType: "skill", ref: "persuasion" },
                    { optionType: "skill", ref: "sleight-of-hand" },
                    { optionType: "skill", ref: "stealth" },
                ],
            },
            {
                grantType: "inventory_item",
                choose: 0,
                ref: "srd_rapier",
                amount: 1,
                exclusiveGroup: "starting-wealth",
                exclusiveBranch: "equipment",
            },
            {
                grantType: "inventory_item",
                choose: 0,
                ref: "srd_shortbow",
                amount: 1,
                exclusiveGroup: "starting-wealth",
                exclusiveBranch: "equipment",
            },
            {
                grantType: "inventory_item",
                choose: 0,
                ref: "srd_quiver",
                amount: 1,
                exclusiveGroup: "starting-wealth",
                exclusiveBranch: "equipment",
            },
            {
                grantType: "inventory_item",
                choose: 1,
                description: "Adventuring pack",
                exclusiveGroup: "starting-wealth",
                exclusiveBranch: "equipment",
                options: [burglarsPackBundle, dungeoneersPackBundle, explorersPackBundle],
            },
            {
                grantType: "inventory_item",
                choose: 0,
                ref: "srd_leather-armor",
                amount: 1,
                exclusiveGroup: "starting-wealth",
                exclusiveBranch: "equipment",
            },
            {
                grantType: "inventory_item",
                choose: 0,
                ref: "srd_dagger",
                amount: 2,
                exclusiveGroup: "starting-wealth",
                exclusiveBranch: "equipment",
            },
            {
                grantType: "inventory_item",
                choose: 0,
                ref: "srd_thieves-tools",
                amount: 1,
                exclusiveGroup: "starting-wealth",
                exclusiveBranch: "equipment",
            },
            {
                grantType: "currency",
                choose: 0,
                ref: "gold",
                amount: 100,
                description: "Starting gold (pilot: 4d4×10 avg)",
                exclusiveGroup: "starting-wealth",
                exclusiveBranch: "gold",
            },
        ],
        featuresByLevel: [
            {
                level: 1,
                grants: [
                    {
                        grantType: "skill_expertise",
                        choose: 2,
                        description: "Expertise",
                        selectionFilter: { fromProficientSkills: true },
                    },
                    {
                        grantType: "ability",
                        choose: 0,
                        description: "Sneak Attack",
                        activation: { cost: "passive" },
                    },
                    {
                        grantType: "ability",
                        choose: 0,
                        description: "Thieves Cant",
                        activation: { cost: "passive" },
                    },
                ],
            },
            {
                level: 2,
                grants: [
                    {
                        grantType: "ability",
                        choose: 0,
                        description: "Cunning Action",
                        activation: { cost: "bonus" },
                    },
                ],
            },
            {
                level: 3,
                grants: [],
            },
            {
                level: 4,
                grants: [abilityScoreImprovementGrant()],
            },
            {
                level: 5,
                grants: [
                    {
                        grantType: "ability",
                        choose: 0,
                        description: "Uncanny Dodge",
                        activation: { cost: "reaction" },
                    },
                ],
            },
            {
                level: 6,
                grants: [
                    {
                        grantType: "skill_expertise",
                        choose: 2,
                        description: "Expertise",
                        selectionFilter: { fromProficientSkills: true },
                    },
                ],
            },
        ],
    },
    {
        slug: "cleric",
        name: "Cleric",
        description:
            "A priestly champion who wields divine magic in service of a higher power.",
        hitDie: 8,
        subclassLevel: 1,
        spellcastingAbility: "wisdom",
        spellcastingMode: "prepared-list",
        grants: [
            {
                grantType: "saving_throw_proficiency",
                choose: 0,
                options: [
                    { optionType: "proficiency", ref: "wisdom" },
                    { optionType: "proficiency", ref: "charisma" },
                ],
            },
            {
                grantType: "armor_proficiency",
                choose: 0,
                options: [
                    { optionType: "proficiency", ref: "light-armor" },
                    { optionType: "proficiency", ref: "medium-armor" },
                    { optionType: "proficiency", ref: "shields" },
                ],
            },
            {
                grantType: "weapon_proficiency",
                choose: 0,
                options: [{ optionType: "proficiency", ref: "simple-weapons" }],
            },
            {
                grantType: "skill_proficiency",
                choose: 2,
                description: "Choose two skills.",
                options: [
                    { optionType: "skill", ref: "history" },
                    { optionType: "skill", ref: "insight" },
                    { optionType: "skill", ref: "medicine" },
                    { optionType: "skill", ref: "persuasion" },
                    { optionType: "skill", ref: "religion" },
                ],
            },
        ],
        featuresByLevel: [
            {
                level: 1,
                grants: [
                    {
                        grantType: "resource",
                        choose: 0,
                        ref: "spell-slots-1",
                        amount: 2,
                    },
                    {
                        grantType: "spell",
                        choose: 3,
                        description: "Choose cantrips",
                        selectionFilter: {
                            spellLists: ["cleric"],
                            levelInt: 0,
                        },
                    },
                ],
            },
            {
                level: 2,
                grants: [
                    {
                        grantType: "resource",
                        choose: 0,
                        ref: "spell-slots-1",
                        amount: 1,
                    },
                    {
                        grantType: "resource",
                        choose: 0,
                        ref: "channel-divinity",
                        recoverOn: "short_rest",
                        amount: 1,
                    },
                    {
                        grantType: "ability",
                        choose: 0,
                        description: "Channel Divinity",
                        activation: {
                            cost: "action",
                            resourceRef: "channel-divinity",
                        },
                    },
                    {
                        grantType: "ability",
                        choose: 0,
                        description: "Turn Undead",
                        activation: {
                            cost: "action",
                            resourceRef: "channel-divinity",
                        },
                    },
                ],
            },
            {
                level: 3,
                grants: [
                    {
                        grantType: "resource",
                        choose: 0,
                        ref: "spell-slots-1",
                        amount: 1,
                    },
                    {
                        grantType: "resource",
                        choose: 0,
                        ref: "spell-slots-2",
                        amount: 2,
                    },
                ],
            },
            {
                level: 4,
                grants: [
                    {
                        grantType: "resource",
                        choose: 0,
                        ref: "spell-slots-2",
                        amount: 1,
                    },
                    abilityScoreImprovementGrant(),
                ],
            },
            {
                level: 5,
                grants: [
                    {
                        grantType: "resource",
                        choose: 0,
                        ref: "spell-slots-3",
                        amount: 2,
                    },
                    {
                        grantType: "ability",
                        choose: 0,
                        description: "Destroy Undead",
                        activation: { cost: "passive" },
                    },
                ],
            },
        ],
    },
    {
        slug: "paladin",
        name: "Paladin",
        description:
            "A holy warrior bound to a sacred oath, blending martial prowess with divine magic.",
        hitDie: 10,
        subclassLevel: 3,
        spellcastingAbility: "charisma",
        spellcastingMode: "prepared-list",
        preparedQuota: "half-level-plus-mod",
        grants: [
            {
                grantType: "saving_throw_proficiency",
                choose: 0,
                options: [
                    { optionType: "proficiency", ref: "wisdom" },
                    { optionType: "proficiency", ref: "charisma" },
                ],
            },
            {
                grantType: "armor_proficiency",
                choose: 0,
                options: [
                    { optionType: "proficiency", ref: "light-armor" },
                    { optionType: "proficiency", ref: "medium-armor" },
                    { optionType: "proficiency", ref: "heavy-armor" },
                    { optionType: "proficiency", ref: "shields" },
                ],
            },
            {
                grantType: "weapon_proficiency",
                choose: 0,
                options: [
                    { optionType: "proficiency", ref: "simple-weapons" },
                    { optionType: "proficiency", ref: "martial-weapons" },
                ],
            },
            {
                grantType: "skill_proficiency",
                choose: 2,
                description: "Choose two skills.",
                options: [
                    { optionType: "skill", ref: "athletics" },
                    { optionType: "skill", ref: "insight" },
                    { optionType: "skill", ref: "intimidation" },
                    { optionType: "skill", ref: "medicine" },
                    { optionType: "skill", ref: "persuasion" },
                    { optionType: "skill", ref: "religion" },
                ],
            },
            {
                grantType: "inventory_item",
                choose: 0,
                ref: "srd_longsword",
                amount: 1,
                exclusiveGroup: "starting-wealth",
                exclusiveBranch: "equipment",
            },
            {
                grantType: "inventory_item",
                choose: 0,
                ref: "srd_shield",
                amount: 1,
                exclusiveGroup: "starting-wealth",
                exclusiveBranch: "equipment",
            },
            {
                grantType: "inventory_item",
                choose: 0,
                ref: "srd_chain-mail",
                amount: 1,
                exclusiveGroup: "starting-wealth",
                exclusiveBranch: "equipment",
            },
            {
                grantType: "inventory_item",
                choose: 1,
                description: "Adventuring pack",
                exclusiveGroup: "starting-wealth",
                exclusiveBranch: "equipment",
                options: [explorersPackBundle, dungeoneersPackBundle],
            },
            {
                grantType: "inventory_item",
                choose: 1,
                description: "Holy symbol",
                exclusiveGroup: "starting-wealth",
                exclusiveBranch: "equipment",
                options: [
                    { optionType: "item", ref: "srd_amulet" },
                    { optionType: "item", ref: "srd_emblem" },
                    { optionType: "item", ref: "srd_reliquary" },
                ],
            },
            {
                grantType: "currency",
                choose: 0,
                ref: "gold",
                amount: 125,
                description: "Starting gold (pilot: 5d4×10 avg)",
                exclusiveGroup: "starting-wealth",
                exclusiveBranch: "gold",
            },
        ],
        featuresByLevel: [
            {
                level: 1,
                grants: [
                    {
                        grantType: "ability",
                        choose: 0,
                        description: "Divine Sense",
                        activation: { cost: "action" },
                    },
                    {
                        grantType: "resource",
                        choose: 0,
                        ref: "lay-on-hands",
                        recoverOn: "long_rest",
                        amount: 5,
                    },
                    {
                        grantType: "ability",
                        choose: 0,
                        description: "Lay on Hands",
                        activation: {
                            cost: "action",
                            resourceRef: "lay-on-hands",
                        },
                    },
                ],
            },
            {
                level: 2,
                grants: [
                    {
                        grantType: "resource",
                        choose: 0,
                        ref: "spell-slots-1",
                        amount: 2,
                    },
                    {
                        grantType: "resource",
                        choose: 0,
                        ref: "lay-on-hands",
                        recoverOn: "long_rest",
                        amount: 5,
                    },
                    {
                        grantType: "ability",
                        choose: 1,
                        description: "Fighting Style",
                        options: [
                            {
                                optionType: "proficiency",
                                ref: "fighting-style-defense",
                            },
                            {
                                optionType: "proficiency",
                                ref: "fighting-style-dueling",
                            },
                            {
                                optionType: "proficiency",
                                ref: "fighting-style-great-weapon",
                            },
                            {
                                optionType: "proficiency",
                                ref: "fighting-style-protection",
                            },
                        ],
                    },
                    {
                        grantType: "ability",
                        choose: 0,
                        description: "Divine Smite",
                        activation: { cost: "special" },
                    },
                ],
            },
            {
                level: 3,
                grants: [
                    {
                        grantType: "resource",
                        choose: 0,
                        ref: "spell-slots-1",
                        amount: 1,
                    },
                    {
                        grantType: "resource",
                        choose: 0,
                        ref: "lay-on-hands",
                        recoverOn: "long_rest",
                        amount: 5,
                    },
                    {
                        grantType: "resource",
                        choose: 0,
                        ref: "channel-divinity",
                        recoverOn: "short_rest",
                        amount: 1,
                    },
                    {
                        grantType: "ability",
                        choose: 0,
                        description: "Divine Health",
                        activation: { cost: "passive" },
                    },
                ],
            },
            {
                level: 4,
                grants: [
                    {
                        grantType: "resource",
                        choose: 0,
                        ref: "lay-on-hands",
                        recoverOn: "long_rest",
                        amount: 5,
                    },
                    abilityScoreImprovementGrant(),
                ],
            },
            {
                level: 5,
                grants: [
                    {
                        grantType: "resource",
                        choose: 0,
                        ref: "spell-slots-1",
                        amount: 1,
                    },
                    {
                        grantType: "resource",
                        choose: 0,
                        ref: "spell-slots-2",
                        amount: 2,
                    },
                    {
                        grantType: "resource",
                        choose: 0,
                        ref: "lay-on-hands",
                        recoverOn: "long_rest",
                        amount: 5,
                    },
                    {
                        grantType: "ability",
                        choose: 0,
                        description: "Extra Attack",
                        activation: { cost: "passive" },
                    },
                ],
            },
        ],
    },
    {
        slug: "druid",
        name: "Druid",
        description:
            "A priest of the Old Faith, wielding the powers of nature and adopting animal forms.",
        hitDie: 8,
        subclassLevel: 2,
        spellcastingAbility: "wisdom",
        spellcastingMode: "prepared-list",
        grants: [
            {
                grantType: "saving_throw_proficiency",
                choose: 0,
                options: [
                    { optionType: "proficiency", ref: "intelligence" },
                    { optionType: "proficiency", ref: "wisdom" },
                ],
            },
            {
                grantType: "armor_proficiency",
                choose: 0,
                options: [
                    { optionType: "proficiency", ref: "light-armor" },
                    { optionType: "proficiency", ref: "medium-armor" },
                    { optionType: "proficiency", ref: "shields" },
                ],
            },
            {
                grantType: "weapon_proficiency",
                choose: 0,
                options: [
                    { optionType: "proficiency", ref: "clubs" },
                    { optionType: "proficiency", ref: "daggers" },
                    { optionType: "proficiency", ref: "darts" },
                    { optionType: "proficiency", ref: "javelins" },
                    { optionType: "proficiency", ref: "maces" },
                    { optionType: "proficiency", ref: "quarterstaffs" },
                    { optionType: "proficiency", ref: "scimitars" },
                    { optionType: "proficiency", ref: "sickles" },
                    { optionType: "proficiency", ref: "slings" },
                    { optionType: "proficiency", ref: "spears" },
                ],
            },
            {
                grantType: "tool_proficiency",
                choose: 0,
                options: [
                    { optionType: "proficiency", ref: "herbalism-kit" },
                ],
            },
            {
                grantType: "skill_proficiency",
                choose: 2,
                description: "Choose two skills.",
                options: [
                    { optionType: "skill", ref: "arcana" },
                    { optionType: "skill", ref: "animal-handling" },
                    { optionType: "skill", ref: "insight" },
                    { optionType: "skill", ref: "medicine" },
                    { optionType: "skill", ref: "nature" },
                    { optionType: "skill", ref: "perception" },
                    { optionType: "skill", ref: "religion" },
                    { optionType: "skill", ref: "survival" },
                ],
            },
            {
                grantType: "inventory_item",
                choose: 0,
                ref: "srd_leather-armor",
                amount: 1,
                exclusiveGroup: "starting-wealth",
                exclusiveBranch: "equipment",
            },
            {
                grantType: "inventory_item",
                choose: 1,
                description: "Starting weapon",
                exclusiveGroup: "starting-wealth",
                exclusiveBranch: "equipment",
                options: [
                    { optionType: "item", ref: "srd_scimitar" },
                    { optionType: "item", ref: "srd_club" },
                ],
            },
            {
                grantType: "inventory_item",
                choose: 1,
                description: "Adventuring pack",
                exclusiveGroup: "starting-wealth",
                exclusiveBranch: "equipment",
                options: [explorersPackBundle],
            },
            {
                grantType: "inventory_item",
                choose: 1,
                description: "Druidic focus",
                exclusiveGroup: "starting-wealth",
                exclusiveBranch: "equipment",
                options: [
                    { optionType: "item", ref: "srd_sprig-of-mistletoe" },
                    { optionType: "item", ref: "srd_totem" },
                    { optionType: "item", ref: "srd_yew-wand" },
                ],
            },
            {
                grantType: "currency",
                choose: 0,
                ref: "gold",
                amount: 50,
                description: "Starting gold (pilot: 2d4×10 avg)",
                exclusiveGroup: "starting-wealth",
                exclusiveBranch: "gold",
            },
        ],
        featuresByLevel: [
            {
                level: 1,
                grants: [
                    {
                        grantType: "resource",
                        choose: 0,
                        ref: "spell-slots-1",
                        amount: 2,
                    },
                    {
                        grantType: "spell",
                        choose: 2,
                        description: "Choose cantrips",
                        selectionFilter: {
                            spellLists: ["druid"],
                            levelInt: 0,
                        },
                    },
                    {
                        grantType: "ability",
                        choose: 0,
                        description: "Druidic",
                        activation: { cost: "passive" },
                    },
                ],
            },
            {
                level: 2,
                grants: [
                    {
                        grantType: "resource",
                        choose: 0,
                        ref: "spell-slots-1",
                        amount: 1,
                    },
                    {
                        grantType: "resource",
                        choose: 0,
                        ref: "wild-shape",
                        recoverOn: "short_rest",
                        amount: 2,
                    },
                    {
                        grantType: "ability",
                        choose: 0,
                        description: "Wild Shape",
                        activation: {
                            cost: "action",
                            resourceRef: "wild-shape",
                        },
                    },
                ],
            },
            {
                level: 3,
                grants: [
                    {
                        grantType: "resource",
                        choose: 0,
                        ref: "spell-slots-1",
                        amount: 1,
                    },
                    {
                        grantType: "resource",
                        choose: 0,
                        ref: "spell-slots-2",
                        amount: 2,
                    },
                ],
            },
            {
                level: 4,
                grants: [
                    {
                        grantType: "resource",
                        choose: 0,
                        ref: "spell-slots-2",
                        amount: 1,
                    },
                    {
                        grantType: "spell",
                        choose: 1,
                        description: "Choose a cantrip",
                        selectionFilter: {
                            spellLists: ["druid"],
                            levelInt: 0,
                        },
                    },
                    abilityScoreImprovementGrant(),
                ],
            },
            {
                level: 5,
                grants: [
                    {
                        grantType: "resource",
                        choose: 0,
                        ref: "spell-slots-3",
                        amount: 2,
                    },
                ],
            },
        ],
    },
    {
        slug: "warlock",
        name: "Warlock",
        draft: true,
        description:
            "A wielder of magic derived from a bargain with an otherworldly being.",
        hitDie: 8,
        subclassLevel: 3,
        spellcastingAbility: "charisma",
        spellcastingMode: "pact",
        grants: [
            {
                grantType: "saving_throw_proficiency",
                choose: 0,
                options: [
                    { optionType: "proficiency", ref: "wisdom" },
                    { optionType: "proficiency", ref: "charisma" },
                ],
            },
            {
                grantType: "armor_proficiency",
                choose: 0,
                options: [{ optionType: "proficiency", ref: "light" }],
            },
            {
                grantType: "spell",
                choose: 1,
                description: "Warlock cantrips",
                selectionFilter: { spellLists: ["warlock"], levelInt: 0 },
            },
            {
                grantType: "spell",
                choose: 2,
                description: "Warlock spells",
                options: [
                    { optionType: "spell", ref: "burning-hands" },
                    { optionType: "spell", ref: "magic-missile" },
                    { optionType: "spell", ref: "mage-hand" },
                ],
            },
            {
                grantType: "resource",
                choose: 0,
                ref: "pact-slots",
                amount: 1,
                display: "slots",
                slotLevel: 1,
                recoverOn: "short_rest",
            },
        ],
        featuresByLevel: [
            {
                level: 2,
                grants: [
                    {
                        grantType: "resource",
                        choose: 0,
                        ref: "pact-slots",
                        amount: 1,
                        display: "slots",
                        slotLevel: 1,
                        recoverOn: "short_rest",
                    },
                ],
            },
            {
                level: 3,
                grants: [
                    {
                        grantType: "resource",
                        choose: 0,
                        ref: "pact-slots",
                        amount: 0,
                        display: "slots",
                        slotLevel: 2,
                        recoverOn: "short_rest",
                    },
                ],
            },
        ],
    },
];

