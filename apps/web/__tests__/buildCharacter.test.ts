import {
    buildNewStoredCharacter,
    buildStoredCharacter,
    loadStoredCharacter,
    rebuildCharacterWithInventory,
    rebuildStoredCharacter,
} from "../lib/character/buildCharacter";
import { formDataToStoredCharacter } from "../lib/character/characterAdapter";
import { collectPendingChoiceGrants } from "../lib/character/grantChoices";
import { emptyCharacterSelections } from "../lib/character/storedCharacter";
import type { StoredCharacter } from "../lib/character/storedCharacter";

const baseAttributes = [
    { name: "strength", value: 10 },
    { name: "dexterity", value: 10 },
    { name: "constitution", value: 14 },
    { name: "intelligence", value: 10 },
    { name: "wisdom", value: 10 },
    { name: "charisma", value: 10 },
];

const fighterStartingWealthPick = {
    "class:fighter:base:exclusive:starting-wealth": "equipment",
};

const baseFormData = {
    name: "Test Hero",
    ac: 12,
    attributes: baseAttributes,
    characterClass: "fighter",
    level: 1,
    choices: {
        grantPicks: fighterStartingWealthPick,
    },
};

describe("buildStoredCharacter", () => {
    it("creates a player with race, class, background, and equipped item grants", () => {
        const character = buildNewStoredCharacter(
            {
                ...baseFormData,
                race: "elf",
                background: "sage",
                inventory: {
                    bag: [],
                    equipped: { amulet: "rpv_amulet-of-vitality" },
                },
            },
            "player",
            "dnd",
            "en"
        );

        expect(character.selections).toMatchObject({
            race: "elf",
            characterClass: "fighter",
            background: "sage",
            inventory: {
                bag: expect.arrayContaining([
                    {
                        slug: "srd_longsword",
                        quantity: 1,
                        provenance: "grant:class:fighter:4",
                    },
                    {
                        slug: "rpv_scroll-of-fire-bolt",
                        quantity: 1,
                        provenance: "grant:background:sage:2",
                    },
                ]),
                equipped: { amulet: "rpv_amulet-of-vitality" },
            },
        });
        expect(character.grants).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    kind: "proficiency",
                    ref: "arcana",
                    source: { type: "background", id: "sage" },
                }),
            ])
        );
        expect(
            character.grants.some(
                (grant) =>
                    grant.source.type === "item" &&
                    grant.source.id === "rpv_scroll-of-fire-bolt"
            )
        ).toBe(false);
        expect(
            character.modifiers.some(
                (modifier) =>
                    modifier.source.type === "item" &&
                    modifier.source.id === "rpv_amulet-of-vitality"
            )
        ).toBe(true);
    });

    it("includes Action Surge when fighter is built at level 2", () => {
        const character = buildNewStoredCharacter(
            {
                ...baseFormData,
                level: 2,
            },
            "player",
            "dnd",
            "en"
        );

        expect(character.grants).toEqual(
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
                }),
            ])
        );
    });

    it("puts inventory bag items without applying grants when not equipped", () => {
        const character = buildNewStoredCharacter(
            {
                ...baseFormData,
                inventory: {
                    bag: [{ slug: "rpv_scroll-of-fire-bolt", quantity: 1 }],
                    equipped: {},
                    equippedMulti: {},
                },
            },
            "player",
            "dnd",
            "en"
        );

        expect(character.selections.inventory).toEqual({
            bag: [
                { slug: "rpv_scroll-of-fire-bolt", quantity: 1 },
                {
                    slug: "srd_longsword",
                    quantity: 1,
                    provenance: "grant:class:fighter:4",
                },
            ],
            equipped: {},
            equippedMulti: {},
        });
        expect(
            character.grants.some(
                (grant) =>
                    grant.source.type === "item" &&
                    grant.source.id === "rpv_scroll-of-fire-bolt"
            )
        ).toBe(false);
    });

    it("materializes sage background loot in the bag without item grants", () => {
        const character = buildNewStoredCharacter(
            {
                ...baseFormData,
                background: "sage",
            },
            "player",
            "dnd",
            "en"
        );

        expect(character.selections.inventory?.bag).toEqual([
            {
                slug: "rpv_scroll-of-fire-bolt",
                quantity: 1,
                provenance: "grant:background:sage:2",
            },
            {
                slug: "srd_longsword",
                quantity: 1,
                provenance: "grant:class:fighter:4",
            },
        ]);
        expect(character.selections.grantedCurrency).toEqual({ gold: 15 });
        expect(character.selections.currency).toEqual({ gold: 15 });
        expect(
            character.grants.some(
                (grant) =>
                    grant.source.type === "item" &&
                    grant.source.id === "rpv_scroll-of-fire-bolt"
            )
        ).toBe(false);
    });

    it("creates new character with starting loot in bag, empty equipped, and no item grants", () => {
        const character = buildNewStoredCharacter(
            {
                ...baseFormData,
                background: "sage",
                choices: {
                    grantPicks: {
                        ...fighterStartingWealthPick,
                        "class:fighter:base:inventory_item:8:0": "0",
                    },
                },
            },
            "player",
            "dnd",
            "en"
        );

        expect(character.selections.inventory?.equipped).toEqual({});
        expect(character.selections.inventory?.bag).toEqual(
            expect.arrayContaining([
                expect.objectContaining({ slug: "srd_longsword" }),
                expect.objectContaining({ slug: "srd_crossbow-light" }),
                expect.objectContaining({ slug: "rpv_scroll-of-fire-bolt" }),
            ])
        );
        expect(
            character.grants.filter((grant) => grant.source.type === "item")
        ).toHaveLength(0);
    });

    it("preserves manual bag stacks alongside re-materialized background loot", () => {
        const created = buildNewStoredCharacter(
            {
                ...baseFormData,
                background: "sage",
                inventory: {
                    bag: [{ slug: "rpv_amulet-of-vitality", quantity: 1 }],
                    equipped: {},
                    equippedMulti: {},
                },
            },
            "player",
            "dnd",
            "en"
        );

        const rebuilt = rebuildStoredCharacter(
            created,
            {
                ...baseFormData,
                background: "sage",
                inventory: created.selections.inventory,
            },
            "en"
        );

        expect(rebuilt.selections.inventory?.bag).toEqual([
            { slug: "rpv_amulet-of-vitality", quantity: 1 },
            {
                slug: "rpv_scroll-of-fire-bolt",
                quantity: 1,
                provenance: "grant:background:sage:2",
            },
            {
                slug: "srd_longsword",
                quantity: 1,
                provenance: "grant:class:fighter:4",
            },
        ]);
    });

    it("does not duplicate granted bag stacks when form inventory lost provenance on edit save", () => {
        const created = buildNewStoredCharacter(
            {
                ...baseFormData,
                background: "sage",
            },
            "player",
            "dnd",
            "en"
        );

        const strippedInventory = {
            bag: created.selections.inventory!.bag.map(({ slug, quantity }) => ({
                slug,
                quantity,
            })),
            equipped: {},
            equippedMulti: {},
        };

        const rebuilt = rebuildStoredCharacter(
            created,
            {
                ...baseFormData,
                background: "sage",
                inventory: strippedInventory,
            },
            "en"
        );

        expect(rebuilt.selections.inventory?.bag).toEqual(
            created.selections.inventory?.bag
        );
    });

    it("drops granted background loot when background is cleared but keeps manual bag items", () => {
        const created = buildNewStoredCharacter(
            {
                ...baseFormData,
                background: "sage",
                inventory: {
                    bag: [{ slug: "rpv_amulet-of-vitality", quantity: 1 }],
                    equipped: {},
                    equippedMulti: {},
                },
            },
            "player",
            "dnd",
            "en"
        );

        const rebuilt = rebuildStoredCharacter(
            created,
            {
                ...baseFormData,
                background: "",
                inventory: created.selections.inventory,
            },
            "en"
        );

        expect(rebuilt.selections.inventory?.bag).toEqual([
            { slug: "rpv_amulet-of-vitality", quantity: 1 },
            {
                slug: "srd_longsword",
                quantity: 1,
                provenance: "grant:class:fighter:4",
            },
        ]);
        expect(rebuilt.selections.grantedCurrency).toEqual({});
        expect(rebuilt.selections.currency).toEqual({ gold: 15 });
        expect(rebuilt.selections.background).toBeUndefined();
    });

    it("materializes fighter starting gold when gold branch is selected", () => {
        const character = buildNewStoredCharacter(
            {
                ...baseFormData,
                choices: {
                    grantPicks: {
                        "class:fighter:base:exclusive:starting-wealth": "gold",
                    },
                },
            },
            "player",
            "dnd",
            "en"
        );

        expect(character.selections.inventory?.bag).toEqual([]);
        expect(character.selections.grantedCurrency).toEqual({ gold: 125 });
        expect(character.selections.currency).toEqual({ gold: 125 });
    });

    it("does not materialize fighter equipment when gold branch is selected", () => {
        const character = buildNewStoredCharacter(
            {
                ...baseFormData,
                background: "sage",
                choices: {
                    grantPicks: {
                        "class:fighter:base:exclusive:starting-wealth": "gold",
                    },
                },
            },
            "player",
            "dnd",
            "en"
        );

        expect(
            character.selections.inventory?.bag.some(
                (stack) => stack.slug === "srd_longsword"
            )
        ).toBe(false);
        expect(character.selections.grantedCurrency).toEqual({
            gold: 125 + 15,
        });
        expect(character.selections.currency).toEqual({ gold: 140 });
    });

    it("materializes fighter sidearm from grant picks on build", () => {
        const character = buildNewStoredCharacter(
            {
                ...baseFormData,
                choices: {
                    grantPicks: {
                        ...fighterStartingWealthPick,
                        "class:fighter:base:inventory_item:8:0": "0",
                    },
                },
            },
            "player",
            "dnd",
            "en"
        );

        expect(character.selections.inventory?.bag).toEqual(
            expect.arrayContaining([
                {
                    slug: "srd_longsword",
                    quantity: 1,
                    provenance: "grant:class:fighter:4",
                },
                {
                    slug: "srd_crossbow-light",
                    quantity: 1,
                    provenance: "grant:class:fighter:8",
                },
            ])
        );
    });

    it("seeds extras into the wallet once and keeps it when grants change", () => {
        const created = buildNewStoredCharacter(
            {
                ...baseFormData,
                background: "sage",
                gold: 8,
            },
            "player",
            "dnd",
            "en"
        );

        expect(created.systemData.gold).toBeUndefined();
        expect(created.selections.grantedCurrency).toEqual({ gold: 15 });
        expect(created.selections.currency).toEqual({ gold: 23 });

        const rebuilt = rebuildStoredCharacter(
            created,
            {
                ...baseFormData,
                background: "",
                gold: 8,
                inventory: created.selections.inventory,
                currency: created.selections.currency,
            },
            "en"
        );

        expect(rebuilt.systemData.gold).toBeUndefined();
        expect(rebuilt.selections.grantedCurrency).toEqual({});
        expect(rebuilt.selections.currency).toEqual({ gold: 23 });
    });

    it("removes invalid bag slugs during build sanitize", () => {
        const character = buildNewStoredCharacter(
            {
                ...baseFormData,
                inventory: {
                    bag: [
                        { slug: "not-a-real-item", quantity: 2 },
                        { slug: "rpv_amulet-of-vitality", quantity: 1 },
                    ],
                    equipped: {},
                    equippedMulti: {},
                },
            },
            "player",
            "dnd",
            "en"
        );

        expect(character.selections.inventory.bag).toEqual([
            { slug: "rpv_amulet-of-vitality", quantity: 1 },
            {
                slug: "srd_longsword",
                quantity: 1,
                provenance: "grant:class:fighter:4",
            },
        ]);
    });

    it("derives item HP bonus when equipped and syncs current HP on create", () => {
        const character = buildNewStoredCharacter(
            {
                ...baseFormData,
                inventory: {
                    bag: [{ slug: "rpv_amulet-of-vitality", quantity: 1 }],
                    equipped: { amulet: "rpv_amulet-of-vitality" },
                },
            },
            "player",
            "dnd",
            "en"
        );

        expect(character.baseStats.hitPoints).toBe(12);
        expect(character.resources.hp).toBe(17);
        expect(
            character.modifiers.some(
                (modifier) =>
                    modifier.source.type === "item" &&
                    modifier.stat === "hitPoints"
            )
        ).toBe(true);
    });

    it("removes item modifier on update but preserves manual class modifiers", () => {
        const created = buildNewStoredCharacter(
            {
                ...baseFormData,
                inventory: {
                    bag: [{ slug: "rpv_amulet-of-vitality", quantity: 1 }],
                    equipped: { amulet: "rpv_amulet-of-vitality" },
                },
            },
            "player",
            "dnd",
            "en"
        );

        const withManualModifier: StoredCharacter = {
            ...created,
            modifiers: [
                ...created.modifiers,
                {
                    id: "class-fighter-hp",
                    stat: "hitPoints",
                    operation: "add",
                    value: 2,
                    source: { type: "class", id: "fighter" },
                    duration: { type: "permanent" },
                    stacking: "stack",
                    priority: 0,
                },
            ],
        };

        const updated = rebuildStoredCharacter(
            withManualModifier,
            {
                ...baseFormData,
                inventory: { bag: [], equipped: {} },
            },
            "en"
        );

        expect(
            updated.modifiers.some((modifier) => modifier.source.type === "item")
        ).toBe(false);
        expect(updated.modifiers).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    id: "class-fighter-hp",
                    source: { type: "class", id: "fighter" },
                }),
            ])
        );
    });

    it("sanitizes stale class grant picks when class changes", () => {
        const created = buildNewStoredCharacter(
            {
                ...baseFormData,
                race: "elf",
                choices: {
                    grantPicks: {
                        "class:fighter:base:skill_proficiency:3:0": "athletics",
                    },
                },
            },
            "player",
            "dnd",
            "en"
        );

        const updated = rebuildStoredCharacter(
            created,
            {
                ...baseFormData,
                race: "elf",
                characterClass: "wizard",
                choices: created.selections.choices,
            },
            "en"
        );

        expect(updated.selections.choices.grantPicks).toEqual({});
    });

    it("contributes grants from multiple equipped items", () => {
        const character = buildStoredCharacter({
            id: "multi-item",
            type: "player",
            system: "dnd",
            locale: "en",
            formData: {
                ...baseFormData,
                inventory: {
                    bag: [
                        { slug: "rpv_scroll-of-fire-bolt", quantity: 1 },
                        { slug: "rpv_amulet-of-vitality", quantity: 1 },
                        { slug: "rpv_ring-of-hardiness", quantity: 1 },
                    ],
                    equipped: {
                        amulet: "rpv_amulet-of-vitality",
                        ring: "rpv_ring-of-hardiness",
                    },
                },
            },
        });

        expect(character.selections.inventory.equipped).toEqual({
            amulet: "rpv_amulet-of-vitality",
            ring: "rpv_ring-of-hardiness",
        });
        expect(
            character.grants.some(
                (grant) =>
                    grant.kind === "spell" &&
                    grant.ref === "fire-bolt" &&
                    grant.source.id === "rpv_scroll-of-fire-bolt"
            )
        ).toBe(false);
        expect(
            character.modifiers.some(
                (modifier) =>
                    modifier.source.id === "rpv_amulet-of-vitality" &&
                    modifier.stat === "hitPoints"
            )
        ).toBe(true);
        expect(
            character.modifiers.some(
                (modifier) =>
                    modifier.source.id === "rpv_ring-of-hardiness" &&
                    modifier.stat === "hitPoints"
            )
        ).toBe(true);
    });

    it("migrates grant sources from legacy systemData-only shape via form build", () => {
        const legacyForm = {
            name: "Legacy Hero",
            hp: 5,
            maxHp: 10,
            ac: 11,
            characterClass: "Wizard",
            background: "sage",
            inventory: {
                bag: [{ slug: "rpv_scroll-of-fire-bolt", quantity: 1 }],
                equipped: {},
                equippedMulti: {},
            },
            attributes: baseAttributes,
        };

        const stored = formDataToStoredCharacter(
            legacyForm,
            "legacy-1",
            "player",
            "dnd",
            []
        );

        expect(stored.selections).toMatchObject({
            characterClass: "wizard",
            background: "sage",
            inventory: {
                bag: [{ slug: "rpv_scroll-of-fire-bolt", quantity: 1 }],
                equipped: {},
                equippedMulti: {},
            },
        });
        expect(stored.systemData).not.toHaveProperty("characterClass");
    });

    it("derives subclass grants through the build pipeline at level 3", () => {
        const character = buildNewStoredCharacter(
            {
                ...baseFormData,
                characterClass: "wizard",
                subclass: "wizard-evocation",
                level: 3,
            },
            "player",
            "dnd",
            "en"
        );

        expect(character.selections.subclass).toBe("wizard-evocation");
        expect(character.grants).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    kind: "ability",
                    ref: "Sculpt Spells",
                    source: { type: "subclass", id: "wizard-evocation" },
                }),
            ])
        );
    });

    it("clears invalid subclass during build when class does not match", () => {
        const character = buildNewStoredCharacter(
            {
                ...baseFormData,
                characterClass: "wizard",
                subclass: "fighter-champion",
            },
            "player",
            "dnd",
            "en"
        );

        expect(character.selections.subclass).toBeUndefined();
        expect(character.grants).not.toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    source: { type: "subclass", id: "fighter-champion" },
                }),
            ])
        );
    });

    it("derives wizard spell slot resources at level 1", () => {
        const character = buildNewStoredCharacter(
            {
                ...baseFormData,
                characterClass: "wizard",
                level: 1,
            },
            "player",
            "dnd",
            "en"
        );

        expect(character.resources["spell-slots-1"]).toBe(2);
        expect(character.resources["spell-slots-2"]).toBeUndefined();
        expect(character.grants).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    kind: "resource",
                    ref: "spell-slots-1",
                    amount: 2,
                    source: { type: "class", id: "wizard" },
                }),
            ])
        );
    });

    it("derives wizard spell slot totals at level 3", () => {
        const character = buildNewStoredCharacter(
            {
                ...baseFormData,
                characterClass: "wizard",
                level: 3,
            },
            "player",
            "dnd",
            "en"
        );

        expect(character.resources).toMatchObject({
            "spell-slots-1": 4,
            "spell-slots-2": 2,
            "spell-slots-3": 1,
        });
    });

    it("preserves form-driven hp when merging derived resources", () => {
        const character = buildNewStoredCharacter(
            {
                ...baseFormData,
                characterClass: "wizard",
                level: 1,
                hp: 8,
            },
            "player",
            "dnd",
            "en"
        );

        expect(character.resources.hp).toBe(8);
        expect(character.resources["spell-slots-1"]).toBe(2);
    });

    it("derives barbarian resources and abilities at level 5", () => {
        const character = buildNewStoredCharacter(
            {
                ...baseFormData,
                characterClass: "barbarian",
                subclass: "barbarian-berserker",
                level: 5,
                choices: {
                    grantPicks: {
                        "class:barbarian:base:skill_proficiency:3:0": "athletics",
                        "class:barbarian:base:skill_proficiency:3:1": "intimidation",
                    },
                },
            },
            "player",
            "dnd",
            "en"
        );

        expect(character.resources["rage-uses"]).toBe(3);
        expect(character.grants).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    kind: "ability",
                    ref: "Extra Attack",
                    source: { type: "class", id: "barbarian" },
                }),
                expect.objectContaining({
                    kind: "ability",
                    ref: "Frenzy",
                    source: { type: "subclass", id: "barbarian-berserker" },
                    activation: { cost: "passive" },
                }),
            ])
        );
    });

    it("derives monk ki and abilities at level 5", () => {
        const character = buildNewStoredCharacter(
            {
                ...baseFormData,
                characterClass: "monk",
                subclass: "monk-open-hand",
                level: 5,
                choices: {
                    grantPicks: {
                        "class:monk:base:tool_proficiency:2:0": "lute",
                        "class:monk:base:skill_proficiency:3:0": "acrobatics",
                        "class:monk:base:skill_proficiency:3:1": "stealth",
                    },
                },
            },
            "player",
            "dnd",
            "en"
        );

        expect(character.resources["ki-points"]).toBe(5);
        expect(character.grants).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    kind: "ability",
                    ref: "Flurry of Blows",
                    source: { type: "class", id: "monk" },
                    activation: {
                        cost: "bonus",
                        resourceRef: "ki-points",
                    },
                }),
                expect.objectContaining({
                    kind: "ability",
                    ref: "Stunning Strike",
                    source: { type: "class", id: "monk" },
                }),
                expect.objectContaining({
                    kind: "ability",
                    ref: "Open Hand Technique",
                    source: { type: "subclass", id: "monk-open-hand" },
                    activation: { cost: "passive" },
                }),
            ])
        );
    });

    it("builds wizard level 1 with cantrip and leveled spell picks in grants", () => {
        const selections = {
            ...emptyCharacterSelections(),
            characterClass: "wizard",
        };
        const pending = collectPendingChoiceGrants(selections, "en", 1);
        const grantPicks: Record<string, string> = {};

        for (const choice of pending) {
            if (choice.grant.grantType !== "spell") {
                continue;
            }

            if (choice.grant.selectionFilter?.levelInt === 0) {
                grantPicks[choice.key] = "fire-bolt";
                continue;
            }

            if (choice.key === "class:wizard:1:spell:2:0") {
                grantPicks[choice.key] = "magic-missile";
                continue;
            }

            if (choice.key === "class:wizard:1:spell:2:1") {
                grantPicks[choice.key] = "srd_shield";
            }
        }

        const character = buildNewStoredCharacter(
            {
                ...baseFormData,
                characterClass: "wizard",
                level: 1,
                choices: { grantPicks },
            },
            "player",
            "dnd",
            "en"
        );

        expect(character.grants).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    kind: "spell",
                    ref: "fire-bolt",
                    source: { type: "class", id: "wizard" },
                }),
                expect.objectContaining({
                    kind: "spell",
                    ref: "magic-missile",
                    source: { type: "class", id: "wizard" },
                }),
                expect.objectContaining({
                    kind: "spell",
                    ref: "srd_shield",
                    source: { type: "class", id: "wizard" },
                }),
            ])
        );
    });

    it("builds wizard level 5 with evocation and all accumulated picks", () => {
        const selections = {
            ...emptyCharacterSelections(),
            characterClass: "wizard",
            subclass: "wizard-evocation",
        };
        const pending = collectPendingChoiceGrants(selections, "en", 5);
        const grantPicks: Record<string, string> = {};

        for (const choice of pending) {
            if (choice.grant.grantType === "spell" && choice.label.includes("cantrip")) {
                grantPicks[choice.key] = "fire-bolt";
                continue;
            }

            const firstOption = choice.options[0]?.value;
            if (firstOption) {
                grantPicks[choice.key] = firstOption;
            }
        }

        expect(Object.keys(grantPicks).length).toBeGreaterThan(0);

        const character = buildNewStoredCharacter(
            {
                ...baseFormData,
                characterClass: "wizard",
                subclass: "wizard-evocation",
                level: 5,
                choices: { grantPicks },
            },
            "player",
            "dnd",
            "en"
        );

        expect(character.resources).toMatchObject({
            "spell-slots-1": 4,
            "spell-slots-2": 3,
            "spell-slots-3": 2,
            "spell-slots-4": 1,
        });
        expect(character.selections.subclass).toBe("wizard-evocation");
        expect(character.grants).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    kind: "spell",
                    ref: "fire-bolt",
                    source: { type: "class", id: "wizard" },
                }),
                expect.objectContaining({
                    kind: "ability",
                    ref: "Sculpt Spells",
                    source: { type: "subclass", id: "wizard-evocation" },
                }),
            ])
        );
    });

    it("preserves session notes when rebuilding a character", () => {
        const created = buildNewStoredCharacter(baseFormData, "player", "dnd", "en");
        const notes = [
            {
                id: "note-1",
                body: "Garen the barkeep",
                createdAt: "2026-08-24T12:00:00.000Z",
                updatedAt: "2026-08-24T12:00:00.000Z",
                visibility: "private" as const,
            },
        ];

        const rebuilt = rebuildStoredCharacter(
            { ...created, notes },
            {
                ...baseFormData,
                inventory: created.selections.inventory,
            },
            "en"
        );

        expect(rebuilt.notes).toEqual(notes);
    });

    it("preserves session concentration when rebuilding a character", () => {
        const created = buildNewStoredCharacter(baseFormData, "player", "dnd", "en");
        const session = {
            concentratingOn: { slug: "detect-magic", slotLevel: 2 },
        };

        const rebuilt = rebuildStoredCharacter(
            { ...created, session },
            {
                ...baseFormData,
                inventory: created.selections.inventory,
            },
            "en"
        );

        expect(rebuilt.session).toEqual(session);
    });

    it("preserves session conditions when rebuilding a character", () => {
        const created = buildNewStoredCharacter(baseFormData, "player", "dnd", "en");
        const session = {
            activeConditions: ["blessed", "poisoned"],
        };

        const rebuilt = rebuildStoredCharacter(
            { ...created, session },
            {
                ...baseFormData,
                inventory: created.selections.inventory,
            },
            "en"
        );

        expect(rebuilt.session).toEqual(session);
    });

    it("preserves spent class resources when rebuilding", () => {
        const created = buildNewStoredCharacter(
            {
                ...baseFormData,
                characterClass: "wizard",
                level: 1,
            },
            "player",
            "dnd",
            "en"
        );

        const rebuilt = rebuildStoredCharacter(
            {
                ...created,
                resources: {
                    ...created.resources,
                    "spell-slots-1": 1,
                },
            },
            {
                ...baseFormData,
                characterClass: "wizard",
                level: 1,
                hp: created.resources.hp,
                inventory: created.selections.inventory,
            },
            "en"
        );

        expect(rebuilt.resources["spell-slots-1"]).toBe(1);
        expect(rebuilt.resources.hp).toBe(created.resources.hp);
    });

    it("starts hit dice at max and preserves spent dice on rebuild", () => {
        const created = buildNewStoredCharacter(
            {
                ...baseFormData,
                characterClass: "fighter",
                level: 3,
            },
            "player",
            "dnd",
            "en"
        );

        expect(created.resources["hit-dice"]).toBe(3);

        const rebuilt = rebuildStoredCharacter(
            {
                ...created,
                resources: {
                    ...created.resources,
                    "hit-dice": 1,
                },
            },
            {
                ...baseFormData,
                characterClass: "fighter",
                level: 3,
                hp: created.resources.hp,
                inventory: created.selections.inventory,
            },
            "en"
        );

        expect(rebuilt.resources["hit-dice"]).toBe(1);
    });

    it("credits a new unused hit die on level-up", () => {
        const created = buildNewStoredCharacter(
            {
                ...baseFormData,
                characterClass: "fighter",
                level: 3,
            },
            "player",
            "dnd",
            "en"
        );

        const rebuilt = rebuildStoredCharacter(
            {
                ...created,
                resources: {
                    ...created.resources,
                    "hit-dice": 1,
                },
            },
            {
                ...baseFormData,
                characterClass: "fighter",
                level: 4,
                hp: created.resources.hp,
                inventory: created.selections.inventory,
            },
            "en"
        );

        expect(rebuilt.resources["hit-dice"]).toBe(2);
    });

    it("clamps spent resources when the derived maximum decreases", () => {
        const created = buildNewStoredCharacter(
            {
                ...baseFormData,
                characterClass: "wizard",
                level: 3,
            },
            "player",
            "dnd",
            "en"
        );

        const rebuilt = rebuildStoredCharacter(
            {
                ...created,
                resources: {
                    ...created.resources,
                    "spell-slots-2": 2,
                },
            },
            {
                ...baseFormData,
                characterClass: "wizard",
                level: 1,
                hp: created.resources.hp,
                inventory: created.selections.inventory,
            },
            "en"
        );

        expect(rebuilt.resources["spell-slots-1"]).toBe(2);
        expect(rebuilt.resources["spell-slots-2"]).toBeUndefined();
    });

    it("preserves spent slots when inventory changes", () => {
        const created = buildNewStoredCharacter(
            {
                ...baseFormData,
                characterClass: "wizard",
                level: 1,
            },
            "player",
            "dnd",
            "en"
        );

        const withSpent = {
            ...created,
            resources: {
                ...created.resources,
                "spell-slots-1": 0,
            },
        };

        const rebuilt = rebuildCharacterWithInventory(
            withSpent,
            {
                ...created.selections.inventory,
                bag: [
                    ...(created.selections.inventory.bag ?? []),
                    { slug: "rpv_amulet-of-vitality", quantity: 1 },
                ],
            },
            "en"
        );

        expect(rebuilt.resources["spell-slots-1"]).toBe(0);
    });

    it("rebuilds grants from selections when loading persisted JSON", () => {
        const created = buildNewStoredCharacter(
            {
                ...baseFormData,
                characterClass: "fighter",
                level: 2,
                choices: {
                    grantPicks: fighterStartingWealthPick,
                },
            },
            "player",
            "dnd",
            "en"
        );

        const loaded = loadStoredCharacter({
            ...created,
            grants: [],
            modifiers: [],
            resources: {
                ...created.resources,
                hp: 4,
            },
        });

        expect(loaded.grants).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    kind: "ability",
                    ref: "Action Surge",
                    source: { type: "class", id: "fighter" },
                }),
            ])
        );
        expect(loaded.resources.hp).toBe(4);
    });
});
