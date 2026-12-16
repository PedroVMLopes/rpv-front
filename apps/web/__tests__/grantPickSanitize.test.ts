import { sanitizeGrantPicks, sanitizeSelections, sanitizeSelectionsWithStartingMaterialization } from "../lib/character/grantPickSanitize";
import { emptyCharacterSelections } from "../lib/character/storedCharacter";

const baseSelections = { ...emptyCharacterSelections() };

describe("sanitizeGrantPicks", () => {
    it("keeps picks that match pending choices for the current selection", () => {
        const selections = sanitizeGrantPicks(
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
            "en",
            "dnd"
        );

        expect(selections.choices.grantPicks).toEqual({
            "race:high-elf:base:language:0:0": "draconic",
            "race:high-elf:base:spell:0:0": "fire-bolt",
        });
    });

    it("drops picks from a previous race when race changes", () => {
        const selections = sanitizeGrantPicks(
            {
                ...baseSelections,
                race: "dwarf",
                subrace: undefined,
                choices: {
                    grantPicks: {
                        "race:high-elf:base:language:0:0": "draconic",
                        "race:high-elf:base:spell:0:0": "fire-bolt",
                        "race:dwarf:base:tool_proficiency:0:0": "smiths-tools",
                    },
                },
            },
            "en",
            "dnd"
        );

        expect(selections.choices.grantPicks).toEqual({
            "race:dwarf:base:tool_proficiency:0:0": "smiths-tools",
        });
    });

    it("drops class picks when class changes", () => {
        const selections = sanitizeGrantPicks(
            {
                ...baseSelections,
                race: "elf",
                characterClass: "wizard",
                choices: {
                    grantPicks: {
                        "class:fighter:base:skill_proficiency:3:0": "athletics",
                    },
                },
            },
            "en",
            "dnd"
        );

        expect(selections.choices.grantPicks).toEqual({});
    });

    it("keeps class picks for the active class", () => {
        const selections = sanitizeGrantPicks(
            {
                ...baseSelections,
                race: "elf",
                characterClass: "fighter",
                choices: {
                    grantPicks: {
                        "class:fighter:base:skill_proficiency:3:0": "athletics",
                    },
                },
            },
            "en",
            "dnd"
        );

        expect(selections.choices.grantPicks).toEqual({
            "class:fighter:base:skill_proficiency:3:0": "athletics",
        });
    });

    it("keeps fighter starting-equipment picks for the selected equipment branch", () => {
        const grantPicks = {
            "class:fighter:base:exclusive:starting-wealth": "equipment",
            "class:fighter:base:inventory_item:5:0": "0",
            "class:fighter:base:inventory_item:6:0": "0",
            "class:fighter:base:inventory_item:7:0": "0",
            "class:fighter:base:inventory_item:8:0": "0",
            "class:fighter:base:skill_proficiency:3:0": "athletics",
        };

        const selections = sanitizeGrantPicks(
            {
                ...baseSelections,
                characterClass: "fighter",
                choices: { grantPicks },
            },
            "en",
            "dnd"
        );

        expect(selections.choices.grantPicks).toEqual(grantPicks);
    });

    it("drops level 3 class picks when character level falls below 3", () => {
        const selections = sanitizeGrantPicks(
            {
                ...baseSelections,
                characterClass: "fighter",
                choices: {
                    grantPicks: {
                        "class:fighter:base:skill_proficiency:3:0": "athletics",
                        "class:fighter:base:skill_proficiency:3:1": "intimidation",
                        "class:fighter:3:skill_proficiency:0:0": "history",
                    },
                },
            },
            "en",
            "dnd",
            2
        );

        expect(selections.choices.grantPicks).toEqual({
            "class:fighter:base:skill_proficiency:3:0": "athletics",
            "class:fighter:base:skill_proficiency:3:1": "intimidation",
        });
    });

    it("drops class skill picks that conflict with a newly selected sage background", () => {
        const selections = sanitizeGrantPicks(
            {
                ...baseSelections,
                race: "elf",
                background: "sage",
                characterClass: "wizard",
                choices: {
                    grantPicks: {
                        "class:wizard:base:skill_proficiency:2:0": "arcana",
                        "class:wizard:base:skill_proficiency:2:1": "history",
                    },
                },
            },
            "en",
            "dnd"
        );

        expect(selections.choices.grantPicks).toEqual({});
    });

    it("drops duplicate class spell pick when racial cantrip already uses the same ref", () => {
        const selections = sanitizeGrantPicks(
            {
                ...baseSelections,
                race: "elf",
                subrace: "high-elf",
                characterClass: "wizard",
                choices: {
                    grantPicks: {
                        "race:high-elf:base:spell:0:0": "acid-splash",
                        "class:wizard:1:spell:1:0": "acid-splash",
                    },
                },
            },
            "en",
            "dnd"
        );

        expect(selections.choices.grantPicks).toEqual({
            "race:high-elf:base:spell:0:0": "acid-splash",
        });
    });
});

describe("sanitizeSelections", () => {
    it("clears subclass when it does not belong to the selected class", () => {
        const selections = sanitizeSelections(
            {
                ...baseSelections,
                characterClass: "wizard",
                subclass: "fighter-champion",
                choices: {
                    grantPicks: {
                        "subclass:fighter-champion:ability:0:0": "unused",
                    },
                },
            },
            "en",
            "dnd",
            3
        );

        expect(selections.subclass).toBeUndefined();
        expect(selections.choices.grantPicks).toEqual({});
    });

    it("keeps subclass and picks when class and slug match at unlock level", () => {
        const selections = sanitizeSelections(
            {
                ...baseSelections,
                characterClass: "wizard",
                subclass: "wizard-evocation",
            },
            "en",
            "dnd",
            3
        );

        expect(selections.subclass).toBe("wizard-evocation");
    });

    it("clears subclass when character level is below subclass unlock", () => {
        const selections = sanitizeSelections(
            {
                ...baseSelections,
                characterClass: "wizard",
                subclass: "wizard-evocation",
            },
            "en",
            "dnd",
            2
        );

        expect(selections.subclass).toBeUndefined();
    });

    it("preserves subclass at level 5 when unlocked", () => {
        const selections = sanitizeSelections(
            {
                ...baseSelections,
                characterClass: "wizard",
                subclass: "wizard-evocation",
            },
            "en",
            "dnd",
            5
        );

        expect(selections.subclass).toBe("wizard-evocation");
    });

    it("clears subclass and stale picks when level drops below unlock", () => {
        const selections = sanitizeSelections(
            {
                ...baseSelections,
                characterClass: "fighter",
                subclass: "fighter-champion",
                choices: {
                    grantPicks: {
                        "class:fighter:base:skill_proficiency:3:0": "athletics",
                        "class:fighter:base:skill_proficiency:3:1": "intimidation",
                        "class:fighter:3:skill_proficiency:0:0": "history",
                        "subclass:fighter-champion:base:ability:0:0": "unused",
                    },
                },
            },
            "en",
            "dnd",
            2
        );

        expect(selections.subclass).toBeUndefined();
        expect(selections.choices.grantPicks).toEqual({
            "class:fighter:base:skill_proficiency:3:0": "athletics",
            "class:fighter:base:skill_proficiency:3:1": "intimidation",
        });
    });

    it("drops equipment-branch picks when exclusive branch switches to gold", () => {
        const selections = sanitizeSelectionsWithStartingMaterialization(
            {
                ...baseSelections,
                characterClass: "fighter",
                choices: {
                    grantPicks: {
                        "class:fighter:base:exclusive:starting-wealth": "gold",
                        "class:fighter:base:inventory_item:8:0": "0",
                        "class:fighter:base:skill_proficiency:3:0": "athletics",
                    },
                },
            },
            "en",
            "dnd"
        );

        expect(selections.choices.grantPicks).toEqual({
            "class:fighter:base:exclusive:starting-wealth": "gold",
            "class:fighter:base:skill_proficiency:3:0": "athletics",
        });
        expect(selections.grantedCurrency).toEqual({ gold: 125 });
    });

    it("drops expertise picks whose skill is no longer proficient", () => {
        const selections = sanitizeGrantPicks(
            {
                ...baseSelections,
                characterClass: "rogue",
                choices: {
                    grantPicks: {
                        "class:rogue:base:skill_proficiency:4:0": "stealth",
                        "class:rogue:base:skill_proficiency:4:1": "perception",
                        "class:rogue:base:skill_proficiency:4:2": "acrobatics",
                        "class:rogue:base:skill_proficiency:4:3": "investigation",
                        "class:rogue:1:skill_expertise:0:0": "stealth",
                        "class:rogue:1:skill_expertise:0:1": "history",
                    },
                },
            },
            "en",
            "dnd"
        );

        expect(selections.choices.grantPicks).toEqual({
            "class:rogue:base:skill_proficiency:4:0": "stealth",
            "class:rogue:base:skill_proficiency:4:1": "perception",
            "class:rogue:base:skill_proficiency:4:2": "acrobatics",
            "class:rogue:base:skill_proficiency:4:3": "investigation",
            "class:rogue:1:skill_expertise:0:0": "stealth",
        });
    });
});
