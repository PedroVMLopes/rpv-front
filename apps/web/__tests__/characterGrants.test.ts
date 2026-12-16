import { emptyInventory } from "@rpv/domain";
import {
    deriveCharacterGrants,
    getLanguageBudget,
    getFixedLanguageGrants,
    getFixedRefsForGrantType,
} from "../lib/character/characterGrants";
import { buildSelectionsFromForm } from "../lib/character/characterAdapter";
import { emptyCharacterSelections } from "../lib/character/storedCharacter";

const baseSelections = { ...emptyCharacterSelections() };

describe("deriveCharacterGrants", () => {
    it("includes D&D system combat abilities even without a class", () => {
        const grants = deriveCharacterGrants(baseSelections, "en", 1, "dnd");

        expect(grants).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    kind: "ability",
                    ref: "Dash",
                    name: "Dash",
                    source: { type: "system", id: "dnd-basic-combat" },
                    activation: { cost: "action" },
                }),
                expect.objectContaining({
                    kind: "ability",
                    ref: "Opportunity Attack",
                    source: { type: "system", id: "dnd-basic-combat" },
                    activation: { cost: "reaction" },
                }),
                expect.objectContaining({
                    kind: "ability",
                    ref: "Shove",
                    activation: { cost: "action" },
                }),
            ])
        );
        expect(
            grants.some(
                (grant) =>
                    grant.kind === "ability" && grant.ref === "Unarmed Strike"
            )
        ).toBe(false);
    });

    it("derives fixed racial languages for dwarf", () => {
        const grants = deriveCharacterGrants(
            { ...baseSelections, race: "dwarf" },
            "en", 1, "dnd"
        );

        expect(grants).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    kind: "language",
                    ref: "common",
                    source: { type: "race", id: "dwarf" },
                }),
                expect.objectContaining({
                    kind: "language",
                    ref: "dwarvish",
                    source: { type: "race", id: "dwarf" },
                }),
                expect.objectContaining({
                    kind: "ability",
                    ref: "Dwarven Resilience",
                }),
            ])
        );
    });

    it("resolves language and spell choices from grantPicks", () => {
        const grants = deriveCharacterGrants(
            {
                ...baseSelections,
                race: "elf",
                subrace: "high-elf",
                choices: {
                    grantPicks: {
                        "race:high-elf:base:language:0:0": "draconic",
                        "race:high-elf:base:spell:0:0": "fire-bolt",
                    },
                },
            },
            "en", 1, "dnd"
        );

        expect(grants).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    kind: "language",
                    ref: "draconic",
                }),
                expect.objectContaining({
                    kind: "spell",
                    ref: "fire-bolt",
                }),
            ])
        );
    });

    it("includes background and equipped item grants", () => {
        const grants = deriveCharacterGrants(
            {
                ...baseSelections,
                race: "elf",
                background: "sage",
                inventory: {
                    bag: [],
                    equipped: { amulet: "rpv_amulet-of-vitality" },
                    equippedMulti: {},
                },
            },
            "en", 1, "dnd"
        );

        expect(grants).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    kind: "proficiency",
                    ref: "arcana",
                    source: { type: "background", id: "sage" },
                }),
            ])
        );
        expect(
            grants.some(
                (grant) =>
                    grant.source.type === "item" &&
                    grant.source.id === "rpv_scroll-of-fire-bolt"
            )
        ).toBe(false);
    });

    it("derives fixed class proficiencies from characterClass selection", () => {
        const grants = deriveCharacterGrants(
            {
                ...baseSelections,
                race: "elf",
                characterClass: "fighter",
            },
            "en", 1, "dnd"
        );

        expect(grants).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    kind: "proficiency",
                    ref: "light-armor",
                    source: { type: "class", id: "fighter" },
                }),
                expect.objectContaining({
                    kind: "proficiency",
                    ref: "martial-weapons",
                    source: { type: "class", id: "fighter" },
                }),
                expect.objectContaining({
                    kind: "saving_throw",
                    ref: "strength",
                    source: { type: "class", id: "fighter" },
                }),
                expect.objectContaining({
                    kind: "saving_throw",
                    ref: "constitution",
                    source: { type: "class", id: "fighter" },
                }),
            ])
        );
    });

    it("resolves class skill choices from grantPicks", () => {
        const grants = deriveCharacterGrants(
            {
                ...baseSelections,
                race: "elf",
                characterClass: "fighter",
                choices: {
                    grantPicks: {
                        "class:fighter:base:skill_proficiency:3:0": "athletics",
                        "class:fighter:base:skill_proficiency:3:1": "intimidation",
                    },
                },
            },
            "en", 1, "dnd"
        );

        expect(grants).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    kind: "proficiency",
                    ref: "athletics",
                    source: { type: "class", id: "fighter" },
                }),
                expect.objectContaining({
                    kind: "proficiency",
                    ref: "intimidation",
                    source: { type: "class", id: "fighter" },
                }),
            ])
        );
    });

    it("includes Action Surge for fighter at level 2", () => {
        const level1 = deriveCharacterGrants(
            {
                ...baseSelections,
                characterClass: "fighter",
            },
            "en",
            1, "dnd"
        );
        const level2 = deriveCharacterGrants(
            {
                ...baseSelections,
                characterClass: "fighter",
            },
            "en",
            2, "dnd"
        );

        expect(level1).not.toEqual(
            expect.arrayContaining([
                expect.objectContaining({ ref: "Action Surge" }),
            ])
        );
        expect(level2).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    kind: "ability",
                    ref: "Action Surge",
                    source: { type: "class", id: "fighter" },
                    activation: {
                        cost: "special",
                        resourceRef: "action-surge-uses",
                    },
                }),
                expect.objectContaining({
                    kind: "resource",
                    ref: "action-surge-uses",
                    amount: 1,
                    source: { type: "class", id: "fighter" },
                }),
            ])
        );
    });

    it("includes spell slot resource grants for wizard at level 2", () => {
        const grants = deriveCharacterGrants(
            {
                ...baseSelections,
                characterClass: "wizard",
            },
            "en",
            2, "dnd"
        );

        expect(grants).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    kind: "resource",
                    ref: "spell-slots-1",
                    amount: 2,
                    source: { type: "class", id: "wizard" },
                }),
                expect.objectContaining({
                    kind: "resource",
                    ref: "spell-slots-1",
                    amount: 1,
                }),
                expect.objectContaining({
                    kind: "resource",
                    ref: "spell-slots-2",
                    amount: 1,
                }),
            ])
        );
    });

    it("derives subclass grants with namespaced slug source at level 3", () => {
        const grants = deriveCharacterGrants(
            {
                ...baseSelections,
                characterClass: "wizard",
                subclass: "wizard-evocation",
            },
            "en",
            3, "dnd"
        );

        expect(grants).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    kind: "ability",
                    ref: "Sculpt Spells",
                    source: { type: "subclass", id: "wizard-evocation" },
                }),
            ])
        );
    });

    it("ignores subclass grants below subclass unlock level", () => {
        const grants = deriveCharacterGrants(
            {
                ...baseSelections,
                characterClass: "wizard",
                subclass: "wizard-evocation",
            },
            "en",
            2, "dnd"
        );

        expect(grants).not.toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    source: { type: "subclass", id: "wizard-evocation" },
                }),
            ])
        );
    });

    it("applies subclass grants at subclass unlock level", () => {
        const grants = deriveCharacterGrants(
            {
                ...baseSelections,
                characterClass: "wizard",
                subclass: "wizard-evocation",
            },
            "en",
            3, "dnd"
        );

        expect(grants).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    kind: "ability",
                    ref: "Sculpt Spells",
                    source: { type: "subclass", id: "wizard-evocation" },
                }),
            ])
        );
    });

    it("includes level-gated subclass features", () => {
        const level2 = deriveCharacterGrants(
            {
                ...baseSelections,
                characterClass: "fighter",
                subclass: "fighter-champion",
            },
            "en",
            2, "dnd"
        );
        const level3 = deriveCharacterGrants(
            {
                ...baseSelections,
                characterClass: "fighter",
                subclass: "fighter-champion",
            },
            "en",
            3, "dnd"
        );

        expect(level2).not.toEqual(
            expect.arrayContaining([
                expect.objectContaining({ ref: "Improved Critical" }),
            ])
        );
        expect(level3).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    kind: "ability",
                    ref: "Improved Critical",
                    source: { type: "subclass", id: "fighter-champion" },
                }),
            ])
        );
    });

    it("ignores subclass when classSlug does not match characterClass", () => {
        const grants = deriveCharacterGrants(
            {
                ...baseSelections,
                characterClass: "wizard",
                subclass: "fighter-champion",
            },
            "en",
            3, "dnd"
        );

        expect(grants).not.toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    source: { type: "subclass", id: "fighter-champion" },
                }),
            ])
        );
    });

    it("ignores unknown subclass slugs", () => {
        const grants = deriveCharacterGrants(
            {
                ...baseSelections,
                characterClass: "fighter",
                subclass: "unknown-subclass",
            },
            "en", 1, "dnd"
        );

        expect(grants).not.toEqual(
            expect.arrayContaining([
                expect.objectContaining({ source: { type: "subclass" } }),
            ])
        );
    });
});

describe("getLanguageBudget", () => {
    it("sums language choice slots from race and background", () => {
        const budget = getLanguageBudget(
            {
                ...baseSelections,
                race: "elf",
                subrace: "high-elf",
                background: "sage",
            },
            "en"
        );

        expect(budget).toBe(3);
    });
});

describe("getFixedLanguageGrants", () => {
    it("returns auto-known languages without choice slots", () => {
        const fixed = getFixedLanguageGrants(
            { ...baseSelections, race: "elf" },
            "en"
        );

        expect(fixed.map((grant) => grant.ref)).toEqual(
            expect.arrayContaining(["common", "elvish"])
        );
    });
});

describe("buildSelectionsFromForm", () => {
    it("maps grant source fields and inventory into selections", () => {
        expect(
            buildSelectionsFromForm({
                race: "elf",
                characterClass: "fighter",
                subclass: "fighter-champion",
                background: "sage",
                inventory: {
                    bag: [{ slug: "rpv_scroll-of-fire-bolt", quantity: 1 }],
                    equipped: {},
                },
            })
        ).toEqual({
            race: "elf",
            subrace: undefined,
            characterClass: "fighter",
            subclass: "fighter-champion",
            background: "sage",
            inventory: {
                bag: [{ slug: "rpv_scroll-of-fire-bolt", quantity: 1 }],
                equipped: {},
            },
            choices: {},
        });
    });

    it("normalizes catalog slug fields to lowercase", () => {
        expect(
            buildSelectionsFromForm({
                race: "Elf",
                characterClass: "Fighter",
                subclass: "Fighter-Champion",
                background: "Sage",
            })
        ).toEqual({
            race: "elf",
            subrace: undefined,
            characterClass: "fighter",
            subclass: "fighter-champion",
            background: "sage",
            inventory: emptyInventory(),
            choices: {},
        });
    });
});

describe("getFixedRefsForGrantType (ability scores)", () => {
    it("never treats racial ability bonuses as owned, so later ASI picks stay selectable", () => {
        for (const race of ["human", "dwarf", "elf", "half-elf"]) {
            const owned = getFixedRefsForGrantType(
                { ...baseSelections, race, characterClass: "fighter" },
                "en",
                "ability_score",
                5,
                "dnd"
            );

            expect([...owned]).toEqual([]);
        }
    });

    it("still reports owned refs for non-additive grant types", () => {
        const owned = getFixedRefsForGrantType(
            { ...baseSelections, race: "dwarf" },
            "en",
            "language",
            1,
            "dnd"
        );

        expect(owned.has("dwarvish")).toBe(true);
    });
});
