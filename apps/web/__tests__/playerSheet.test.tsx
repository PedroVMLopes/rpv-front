/**
 * @jest-environment jsdom
 */
import type { ReactElement } from "react";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { PlayerSheet } from "../components/characters/PlayerSheet/PlayerSheet";
import CharacterCardInfoBlocks from "../components/characters/CharacterCard/CharacterCardInfoBlocks";
import PlayerSheetPage from "../app/characters/player/[id]/page";
import { useCharacterStore } from "../store/useCharacterStore";
import type { StoredCharacter } from "../lib/character/storedCharacter";
import enMessages from "../messages/en.json";

jest.mock("../components/ui/characterCarousel", () => ({
    CarouselItem: ({ children }: { children: React.ReactNode }) => (
        <div data-testid="carousel-item">{children}</div>
    ),
}));

jest.mock("next/navigation", () => ({
    useParams: jest.fn(),
}));

import { useParams } from "next/navigation";

const storedCharacter: StoredCharacter = {
    id: "char-sheet-1",
    schemaVersion: 1,
    type: "player",
    system: "dnd",
    language: "en",
    name: "Sheet Hero",
    baseStats: {
        strength: 16,
        dexterity: 14,
        constitution: 12,
        intelligence: 10,
        wisdom: 10,
        charisma: 8,
        armorClass: 16,
        hitPoints: 12,
    },
    modifiers: [],
    grants: [
        {
            id: "class-fighter-skill_proficiency-athletics-0",
            kind: "proficiency",
            ref: "athletics",
            source: { type: "class", id: "fighter" },
        },
        {
            id: "class-fighter-saving_throw-strength",
            kind: "saving_throw",
            ref: "strength",
            source: { type: "class", id: "fighter" },
        },
        {
            id: "class-fighter-weapon_proficiency-martial-weapons-0",
            kind: "proficiency",
            ref: "martial-weapons",
            source: { type: "class", id: "fighter" },
        },
        {
            id: "class-fighter-armor_proficiency-light-armor-0",
            kind: "proficiency",
            ref: "light-armor",
            source: { type: "class", id: "fighter" },
        },
        {
            id: "race-dwarf-tool_proficiency-smiths-tools-0",
            kind: "proficiency",
            ref: "smiths-tools",
            source: { type: "race", id: "dwarf" },
            name: "Smith's Tools",
        },
        {
            id: "race-elf-language-elvish",
            kind: "language",
            ref: "elvish",
            source: { type: "race", id: "elf" },
            name: "Elvish",
        },
    ],
    selections: {
        race: "human",
        characterClass: "fighter",
        choices: {},
        inventory: {
            bag: [
                { slug: "srd_longsword", quantity: 1 },
                { slug: "srd_leather-armor", quantity: 1 },
            ],
            equipped: {
                "melee-main": "srd_longsword",
                armor: "srd_leather-armor",
            },
            equippedMulti: {},
        },
    },
    resources: { hp: 10 },
    systemData: {
        characterClass: "fighter",
        level: 1,
        background: "Soldier",
        age: "Adult",
        goals: "Protect the realm",
        personalityTraits: "I face danger head-on.",
        ideals: "Honor",
        bonds: "My squad",
        flaws: "I never back down.",
    },
};

const wizardCombatCharacter: StoredCharacter = {
    id: "char-wizard-combat",
    schemaVersion: 1,
    type: "player",
    system: "dnd",
    language: "en",
    name: "Wizard Hero",
    baseStats: {
        strength: 8,
        dexterity: 14,
        constitution: 12,
        intelligence: 16,
        wisdom: 10,
        charisma: 10,
        armorClass: 12,
        hitPoints: 8,
    },
    modifiers: [],
    grants: [
        {
            id: "class-wizard-spell-fire-bolt",
            kind: "spell",
            ref: "fire-bolt",
            source: { type: "class", id: "wizard" },
            name: "Fire Bolt",
        },
        {
            id: "class-wizard-spell-burning-hands",
            kind: "spell",
            ref: "burning-hands",
            source: { type: "class", id: "wizard" },
            name: "Burning Hands",
        },
    ],
    selections: {
        race: "human",
        characterClass: "wizard",
        choices: {},
        inventory: { bag: [], equipped: {}, equippedMulti: {} },
    },
    resources: { hp: 8 },
    systemData: {
        characterClass: "wizard",
        level: 1,
    },
};

function renderWithCharacters(
    ui: ReactElement,
    characters: StoredCharacter[]
) {
    useCharacterStore.setState({ characters });

    return render(
        <NextIntlClientProvider locale="en" messages={enMessages}>
            {ui}
        </NextIntlClientProvider>
    );
}

function renderWithProviders(ui: ReactElement) {
    return renderWithCharacters(ui, [storedCharacter]);
}

describe("PlayerSheet", () => {
    beforeEach(() => {
        useCharacterStore.setState({ characters: [storedCharacter] });
        (useParams as jest.Mock).mockReturnValue({ id: storedCharacter.id });
    });

    it("renders header name, level line, and combat stat blocks", () => {
        renderWithProviders(<PlayerSheet stored={storedCharacter} />);

        expect(
            screen.getByRole("heading", { name: /Sheet Hero/i })
        ).toBeInTheDocument();
        expect(screen.getByText(/Level 1 ·/i)).toBeInTheDocument();
        expect(screen.getAllByLabelText(/AC 13/i).length).toBeGreaterThan(0);
        expect(
            screen.getAllByLabelText(/Hit Points 10 \/ 12/i).length
        ).toBeGreaterThan(0);
        expect(screen.getByRole("tab", { name: "Overview" })).toHaveAttribute(
            "aria-selected",
            "true"
        );
        expect(
            screen.getByRole("toolbar", { name: "Session actions" })
        ).toBeInTheDocument();
    });

    it("jumps to proficiencies from the sheet finder and highlights the card", async () => {
        const user = userEvent.setup();
        renderWithProviders(<PlayerSheet stored={storedCharacter} />);

        await user.click(screen.getByRole("tab", { name: "Actions" }));
        expect(screen.getByRole("tab", { name: "Actions" })).toHaveAttribute(
            "aria-selected",
            "true"
        );

        await user.click(screen.getByRole("button", { name: "Find on sheet" }));
        await user.type(
            screen.getByRole("textbox", { name: "Find on sheet" }),
            "Proficienc"
        );
        await user.click(
            screen.getByRole("button", { name: /Proficiencies/i })
        );

        expect(screen.getByRole("tab", { name: "Overview" })).toHaveAttribute(
            "aria-selected",
            "true"
        );
        expect(document.getElementById("sheet-find-proficiencies")).toHaveAttribute(
            "data-sheet-find-hit",
            "true"
        );
    });

    it("opens combat-mode extra panels when the result is inside them", async () => {
        const user = userEvent.setup();
        renderWithProviders(<PlayerSheet stored={storedCharacter} />);

        await user.click(
            screen.getByRole("button", { name: "More sheet actions" })
        );
        await user.click(
            screen.getByRole("menuitem", { name: "Enable combat mode" })
        );

        await user.click(screen.getByRole("button", { name: "Find on sheet" }));
        const results = screen.getByRole("list", { name: "Sheet places" });
        await user.click(
            within(results).getByRole("button", { name: "Rest Actions" })
        );

        expect(screen.getByText("More").closest("details")).toHaveAttribute(
            "open"
        );
        expect(document.getElementById("sheet-find-rest")).toHaveAttribute(
            "data-sheet-find-hit",
            "true"
        );
    });

    it("shows only proficient skills in the skills card", () => {
        renderWithProviders(<PlayerSheet stored={storedCharacter} />);

        expect(screen.getByText("Skills")).toBeInTheDocument();
        expect(
            screen.getByRole("radiogroup", { name: "Skills list display" })
        ).toBeInTheDocument();
        expect(screen.getByRole("radio", { name: "Proficient" })).toHaveAttribute(
            "aria-checked",
            "true"
        );
        expect(screen.getByRole("radio", { name: "All" })).toHaveAttribute(
            "aria-checked",
            "false"
        );
        expect(screen.getByText("Athletics")).toBeInTheDocument();
        expect(screen.queryByText("Stealth")).not.toBeInTheDocument();
        expect(screen.queryByText("Arcana")).not.toBeInTheDocument();
        expect(screen.queryByText("Saving throws")).not.toBeInTheDocument();
        expect(screen.queryByText("Dexterity")).not.toBeInTheDocument();
    });

    it("shows all skills when the skills toggle is enabled", async () => {
        const user = userEvent.setup();
        renderWithProviders(<PlayerSheet stored={storedCharacter} />);

        await user.click(screen.getByRole("radio", { name: "All" }));

        expect(screen.getByRole("radio", { name: "All" })).toHaveAttribute(
            "aria-checked",
            "true"
        );
        expect(screen.getByRole("radio", { name: "Proficient" })).toHaveAttribute(
            "aria-checked",
            "false"
        );
        expect(screen.getByText("Stealth")).toBeInTheDocument();
        expect(screen.getByText("Arcana")).toBeInTheDocument();
        expect(screen.queryByText("Saving throws")).not.toBeInTheDocument();
        expect(screen.queryByText("Dexterity")).not.toBeInTheDocument();

        const athleticsLabel = screen.getByText("Athletics");
        const acrobaticsLabel = screen.getByText("Acrobatics");
        expect(
            athleticsLabel.compareDocumentPosition(acrobaticsLabel) &
                Node.DOCUMENT_POSITION_FOLLOWING
        ).toBeTruthy();
    });

    it("shows ability filters only in all-skills mode and toggles them", async () => {
        const user = userEvent.setup();
        renderWithProviders(<PlayerSheet stored={storedCharacter} />);

        expect(
            screen.queryByRole("tablist", { name: "Filter skills by ability" })
        ).not.toBeInTheDocument();

        await user.click(screen.getByRole("radio", { name: "All" }));

        const filter = screen.getByRole("tablist", {
            name: "Filter skills by ability",
        });
        expect(filter).toBeInTheDocument();
        expect(screen.getByRole("tab", { name: "STR" })).toHaveAttribute(
            "aria-selected",
            "false"
        );

        await user.click(screen.getByRole("tab", { name: "DEX" }));
        expect(screen.getByRole("tab", { name: "DEX" })).toHaveAttribute(
            "aria-selected",
            "true"
        );
        expect(screen.getByText("Stealth")).toBeInTheDocument();
        expect(screen.getByText("Acrobatics")).toBeInTheDocument();
        expect(screen.queryByText("Athletics")).not.toBeInTheDocument();
        expect(screen.queryByText("Arcana")).not.toBeInTheDocument();

        await user.click(screen.getByRole("tab", { name: "DEX" }));
        expect(screen.getByRole("tab", { name: "DEX" })).toHaveAttribute(
            "aria-selected",
            "false"
        );
        expect(screen.getByText("Athletics")).toBeInTheDocument();
        expect(screen.getByText("Arcana")).toBeInTheDocument();
    });

    it("clears ability filter when returning to proficient-only mode", async () => {
        const user = userEvent.setup();
        renderWithProviders(<PlayerSheet stored={storedCharacter} />);

        await user.click(screen.getByRole("radio", { name: "All" }));
        await user.click(screen.getByRole("tab", { name: "DEX" }));
        expect(screen.queryByText("Athletics")).not.toBeInTheDocument();

        await user.click(screen.getByRole("radio", { name: "Proficient" }));

        expect(
            screen.queryByRole("tablist", { name: "Filter skills by ability" })
        ).not.toBeInTheDocument();
        expect(screen.getByText("Athletics")).toBeInTheDocument();
        expect(screen.queryByText("Stealth")).not.toBeInTheDocument();
    });

    it("returns to proficient-only skills when the toggle is disabled", async () => {
        const user = userEvent.setup();
        renderWithProviders(<PlayerSheet stored={storedCharacter} />);

        await user.click(screen.getByRole("radio", { name: "All" }));
        expect(screen.getByText("Stealth")).toBeInTheDocument();

        await user.click(screen.getByRole("radio", { name: "Proficient" }));

        expect(screen.getByRole("radio", { name: "Proficient" })).toHaveAttribute(
            "aria-checked",
            "true"
        );
        expect(screen.getByRole("radio", { name: "All" })).toHaveAttribute(
            "aria-checked",
            "false"
        );
        expect(screen.queryByText("Stealth")).not.toBeInTheDocument();
        expect(screen.queryByText("Arcana")).not.toBeInTheDocument();
        expect(screen.queryByText("Dexterity")).not.toBeInTheDocument();
    });

    it("shows weapon, armor, tool, and language proficiencies", () => {
        renderWithProviders(<PlayerSheet stored={storedCharacter} />);

        expect(screen.getByText("Proficiencies")).toBeInTheDocument();
        expect(screen.getByText("Smith's Tools")).toBeInTheDocument();
        expect(screen.getByText("Elvish")).toBeInTheDocument();
        expect(screen.getByText("Martial Weapons")).toBeInTheDocument();
        expect(screen.getByText("Light Armor")).toBeInTheDocument();
    });

    it("shows mechanical origin facts and passives without personality text", () => {
        renderWithProviders(<PlayerSheet stored={storedCharacter} />);

        expect(screen.getByText("Soldier")).toBeInTheDocument();
        expect(screen.getByText("Hit die")).toBeInTheDocument();
        expect(screen.getAllByText("d10").length).toBeGreaterThan(0);
        expect(screen.queryByText("Adult")).not.toBeInTheDocument();
        expect(screen.queryByText("Protect the realm")).not.toBeInTheDocument();
        expect(screen.queryByText("I face danger head-on.")).not.toBeInTheDocument();
        expect(screen.queryByText("Honor")).not.toBeInTheDocument();
        expect(screen.queryByText("My squad")).not.toBeInTheDocument();
        expect(screen.queryByText("I never back down.")).not.toBeInTheDocument();
        expect(screen.getByText("Passive Perception")).toBeInTheDocument();
        expect(screen.getByText("Passive Insight")).toBeInTheDocument();
        expect(screen.getByText("Passive Investigation")).toBeInTheDocument();
    });

    it("resolves catalog background name without description from selections", () => {
        renderWithProviders(
            <PlayerSheet
                stored={{
                    ...storedCharacter,
                    id: "char-sheet-sage",
                    selections: {
                        ...storedCharacter.selections,
                        background: "sage",
                    },
                    systemData: {
                        ...storedCharacter.systemData,
                        background: "Soldier",
                    },
                }}
            />
        );

        expect(screen.getByText("Sage")).toBeInTheDocument();
        expect(
            screen.queryByText(/lore of the multiverse/i)
        ).not.toBeInTheDocument();
        expect(screen.queryByText("Soldier")).not.toBeInTheDocument();
    });

    it("shows spell save DC and attack on combat for a caster", async () => {
        const user = userEvent.setup();
        renderWithCharacters(
            <PlayerSheet stored={wizardCombatCharacter} />,
            [wizardCombatCharacter]
        );

        expect(screen.queryByText("Spell save DC")).not.toBeInTheDocument();

        await user.click(screen.getByRole("tab", { name: "Actions" }));

        expect(screen.getByText("Spellcasting")).toBeInTheDocument();
        expect(screen.getByText("Spell save DC")).toBeInTheDocument();
        expect(
            screen.getByText("Spell save DC").closest("div")?.querySelector("dd")
        ).toHaveTextContent("13");
        expect(screen.getByText("Spell attack")).toBeInTheDocument();
        expect(screen.getByText("+5")).toBeInTheDocument();
        expect(screen.getByText("Casting ability")).toBeInTheDocument();
        expect(
            screen.getByText("Casting ability").closest("div")?.querySelector("dd")
        ).toHaveTextContent("Intelligence");
    });

    it("shows class resources on combat when the character has uses", async () => {
        const user = userEvent.setup();
        const barbarian: StoredCharacter = {
            ...storedCharacter,
            id: "char-sheet-rage",
            selections: {
                ...storedCharacter.selections,
                characterClass: "barbarian",
            },
            grants: [
                ...storedCharacter.grants,
                {
                    id: "class-barbarian-resource-rage-uses",
                    kind: "resource",
                    ref: "rage-uses",
                    amount: 2,
                    source: { type: "class", id: "barbarian" },
                },
            ],
            resources: { hp: 10, "rage-uses": 2 },
            systemData: {
                ...storedCharacter.systemData,
                characterClass: "barbarian",
            },
        };

        renderWithCharacters(<PlayerSheet stored={barbarian} />, [barbarian]);

        expect(screen.queryByText("Class Resources")).not.toBeInTheDocument();
        expect(screen.queryByText("Rage Uses")).not.toBeInTheDocument();

        await user.click(screen.getByRole("tab", { name: "Actions" }));

        expect(screen.getByText("Class Resources")).toBeInTheDocument();
        expect(screen.getByText("Rage Uses")).toBeInTheDocument();
        expect(screen.getByText("2 / 2")).toBeInTheDocument();
    });

    it("lists class features as reminders without a use action", () => {
        renderWithProviders(
            <PlayerSheet
                stored={{
                    ...storedCharacter,
                    id: "char-sheet-traits",
                    selections: {
                        ...storedCharacter.selections,
                        race: "elf",
                    },
                    grants: [
                        ...storedCharacter.grants,
                        {
                            id: "race-elf-base-ability-Fey Ancestry",
                            kind: "ability",
                            ref: "Fey Ancestry",
                            name: "Fey Ancestry",
                            source: { type: "race", id: "elf" },
                        },
                        {
                            id: "class-fighter-2-ability-Action Surge",
                            kind: "ability",
                            ref: "Action Surge",
                            name: "Action Surge",
                            source: { type: "class", id: "fighter" },
                        },
                    ],
                }}
            />
        );

        expect(screen.getByText("Features & Traits")).toBeInTheDocument();
        expect(screen.getByText("Fey Ancestry")).toBeInTheDocument();
        expect(screen.getByText("Action Surge")).toBeInTheDocument();
        expect(
            screen.queryByRole("button", { name: /Use: Action Surge/i })
        ).not.toBeInTheDocument();
    });

    it("lists background features grouped by origin", () => {
        renderWithProviders(
            <PlayerSheet
                stored={{
                    ...storedCharacter,
                    id: "char-sheet-background-trait",
                    selections: {
                        ...storedCharacter.selections,
                        background: "sage",
                    },
                    grants: [
                        ...storedCharacter.grants,
                        {
                            id: "background-sage-base-ability-Researcher",
                            kind: "ability",
                            ref: "Researcher",
                            name: "Researcher",
                            source: { type: "background", id: "sage" },
                        },
                    ],
                }}
            />
        );

        expect(screen.getByText("Features & Traits")).toBeInTheDocument();
        expect(screen.getByText("Researcher")).toBeInTheDocument();
        expect(screen.getByText("Background")).toBeInTheDocument();
    });

    it("does not list combat actions on overview", () => {
        renderWithProviders(<PlayerSheet stored={storedCharacter} />);

        expect(screen.queryByText(/Melee main/)).not.toBeInTheDocument();
        expect(
            screen.queryByRole("button", { name: "d20 +5" })
        ).not.toBeInTheDocument();
        expect(
            screen.queryByRole("button", { name: "Expand Longsword" })
        ).not.toBeInTheDocument();
    });

    it("opens longsword attack roll from combat tab", async () => {
        const user = userEvent.setup();
        renderWithProviders(<PlayerSheet stored={storedCharacter} />);

        await user.click(screen.getByRole("tab", { name: "Actions" }));
        const longswordCard = screen
            .getByRole("button", { name: "Expand Longsword" })
            .closest("li");
        await user.click(
            within(longswordCard as HTMLElement).getByRole("button", {
                name: "d20 +5",
            })
        );

        expect(screen.getByText("Longsword — d20 +5")).toBeInTheDocument();
    });

    it("shows ability scores with modifiers", () => {
        renderWithProviders(<PlayerSheet stored={storedCharacter} />);

        const strLabel = screen.getByText("STR");
        const strCard = strLabel.closest("div");
        expect(strCard).toHaveTextContent("16");
        expect(strCard).toHaveTextContent("+3");
    });

    it("shows combat and inventory content; omits magic for non-casters", async () => {
        const user = userEvent.setup();
        renderWithProviders(<PlayerSheet stored={storedCharacter} />);

        await user.click(screen.getByRole("tab", { name: "Actions" }));
        expect(screen.getAllByText("Actions").length).toBeGreaterThan(0);
        expect(screen.queryByText("Coming soon")).not.toBeInTheDocument();

        await user.click(screen.getByRole("tab", { name: "Inventory" }));
        expect(screen.getByText("Encumbrance")).toBeInTheDocument();
        expect(screen.queryByText("Coming soon")).not.toBeInTheDocument();

        expect(
            screen.queryByRole("tab", { name: "Magic" })
        ).not.toBeInTheDocument();
    });

    it("shows stored persona fields on notes and an empty notes prompt", async () => {
        const user = userEvent.setup();
        renderWithProviders(<PlayerSheet stored={storedCharacter} />);

        await user.click(screen.getByRole("tab", { name: "Notes" }));

        expect(screen.getByText("Presence")).toBeInTheDocument();
        expect(screen.getByText("Disposition")).toBeInTheDocument();
        expect(screen.getByText("Personality")).toBeInTheDocument();
        expect(screen.getByText("Apparent Age")).toBeInTheDocument();
        expect(screen.getByText("Adult")).toBeInTheDocument();
        expect(screen.getByText("Attire")).toBeInTheDocument();
        expect(screen.getByText("Personality traits")).toBeInTheDocument();
        expect(screen.getByText("I face danger head-on.")).toBeInTheDocument();
        expect(screen.getByText("Ideals")).toBeInTheDocument();
        expect(screen.getByText("Honor")).toBeInTheDocument();
        expect(screen.getByText("Bonds")).toBeInTheDocument();
        expect(screen.getByText("My squad")).toBeInTheDocument();
        expect(screen.getByText("Flaws")).toBeInTheDocument();
        expect(screen.getByText("I never back down.")).toBeInTheDocument();
        expect(screen.getByText("Goals")).toBeInTheDocument();
        expect(screen.getByText("Protect the realm")).toBeInTheDocument();
        expect(
            screen.queryByText(
                "Worn travel clothes of rough cloth, mended more than once and without ornament."
            )
        ).not.toBeInTheDocument();
        expect(screen.getAllByText("—")).toHaveLength(4);

        const sliders = screen
            .queryAllByRole("slider")
            .filter(
                (slider) => slider.getAttribute("data-slot") === "slider-thumb"
            );
        expect(sliders).toHaveLength(5);
        for (const slider of sliders) {
            expect(slider).toHaveAttribute("data-disabled");
            expect(slider).toHaveAttribute("aria-valuenow", "10");
        }

        expect(
            screen.getByText("Use the bar below to jot a note.")
        ).toBeInTheDocument();
        expect(screen.queryByText("Coming soon")).not.toBeInTheDocument();
    });

    it("shows dashes for empty persona fields on notes", async () => {
        const user = userEvent.setup();
        renderWithProviders(
            <PlayerSheet
                stored={{
                    ...storedCharacter,
                    id: "char-sheet-empty-persona",
                    systemData: {
                        ...storedCharacter.systemData,
                        age: "",
                        goals: "   ",
                        personalityTraits: "",
                        ideals: undefined,
                        bonds: null,
                        flaws: "",
                    },
                }}
            />
        );

        await user.click(screen.getByRole("tab", { name: "Notes" }));

        expect(screen.getByText("Apparent Age")).toBeInTheDocument();
        expect(screen.getByText("Personality traits")).toBeInTheDocument();
        expect(screen.getByText("Ideals")).toBeInTheDocument();
        expect(screen.getByText("Bonds")).toBeInTheDocument();
        expect(screen.getByText("Flaws")).toBeInTheDocument();
        expect(screen.getByText("Goals")).toBeInTheDocument();
        expect(screen.queryByText("Adult")).not.toBeInTheDocument();
        expect(screen.queryByText("Protect the realm")).not.toBeInTheDocument();
        expect(screen.queryByText("Honor")).not.toBeInTheDocument();
        expect(screen.getAllByText("—")).toHaveLength(10);
        expect(
            screen
                .getAllByRole("slider")
                .filter(
                    (slider) =>
                        slider.getAttribute("data-slot") === "slider-thumb"
                )
        ).toHaveLength(5);
    });

    it("shows disabled disposition sliders for stored axes and the midpoint for the rest", async () => {
        const user = userEvent.setup();
        renderWithProviders(
            <PlayerSheet
                stored={{
                    ...storedCharacter,
                    id: "char-sheet-disposition",
                    systemData: {
                        ...storedCharacter.systemData,
                        disposition: { solitarySociable: 14 },
                    },
                }}
            />
        );

        await user.click(screen.getByRole("tab", { name: "Notes" }));

        const sliders = screen
            .getAllByRole("slider")
            .filter((slider) => slider.getAttribute("data-slot") === "slider-thumb");
        expect(sliders).toHaveLength(5);
        expect(sliders[0]).toHaveAttribute("data-disabled");
        expect(sliders[0]).toHaveAttribute("aria-valuenow", "14");
        expect(sliders.slice(1).map((slider) => slider.getAttribute("aria-valuenow"))).toEqual(
            ["10", "10", "10", "10"]
        );
        for (const slider of sliders) {
            expect(slider).toHaveAttribute("data-disabled");
        }
        expect(screen.getAllByText("—")).toHaveLength(4);
    });

    it("shows filled background details on notes and hides the block when empty", async () => {
        const user = userEvent.setup();
        renderWithProviders(
            <PlayerSheet
                stored={{
                    ...storedCharacter,
                    id: "char-sheet-guild-details",
                    selections: {
                        ...storedCharacter.selections,
                        background: "guild-artisan",
                    },
                    systemData: {
                        ...storedCharacter.systemData,
                        background: "guild-artisan",
                        backgroundDetails: { "guild-business": "Alchemists" },
                    },
                }}
            />
        );

        await user.click(screen.getByRole("tab", { name: "Notes" }));

        expect(screen.getByText("Background details")).toBeInTheDocument();
        expect(screen.getByText("Guild business")).toBeInTheDocument();
        expect(screen.getByText("Alchemists")).toBeInTheDocument();
    });

    it("omits background details on notes when the object is empty", async () => {
        const user = userEvent.setup();
        renderWithProviders(
            <PlayerSheet
                stored={{
                    ...storedCharacter,
                    id: "char-sheet-empty-details",
                    systemData: {
                        ...storedCharacter.systemData,
                        backgroundDetails: {},
                    },
                }}
            />
        );

        await user.click(screen.getByRole("tab", { name: "Notes" }));

        expect(screen.queryByText("Background details")).not.toBeInTheDocument();
        expect(screen.queryByText("Guild business")).not.toBeInTheDocument();
    });

    it("lists stored session notes on the notes tab", async () => {
        const user = userEvent.setup();
        renderWithProviders(
            <PlayerSheet
                stored={{
                    ...storedCharacter,
                    id: "char-sheet-notes",
                    notes: [
                        {
                            id: "older",
                            body: "Older clue",
                            createdAt: "2026-08-01T12:00:00.000Z",
                            updatedAt: "2026-08-01T12:00:00.000Z",
                            visibility: "private",
                        },
                        {
                            id: "newer",
                            body: "Garen\nThe barkeep at the inn",
                            createdAt: "2026-08-24T12:00:00.000Z",
                            updatedAt: "2026-08-24T12:00:00.000Z",
                            visibility: "private",
                        },
                    ],
                }}
            />
        );

        await user.click(screen.getByRole("tab", { name: "Notes" }));

        expect(screen.getByText("Garen")).toBeInTheDocument();
        expect(screen.getByText("The barkeep at the inn")).toBeInTheDocument();
        expect(screen.getByText("Older clue")).toBeInTheDocument();
        expect(
            screen.queryByText("Use the bar below to jot a note.")
        ).not.toBeInTheDocument();
    });

    it("opens a note modal to read, edit, and delete", async () => {
        const user = userEvent.setup();
        const withNotes: StoredCharacter = {
            ...storedCharacter,
            id: "char-sheet-notes-modal",
            notes: [
                {
                    id: "keep",
                    body: "Keep me",
                    createdAt: "2026-08-01T12:00:00.000Z",
                    updatedAt: "2026-08-01T12:00:00.000Z",
                    visibility: "private",
                },
                {
                    id: "garen",
                    body: "Garen\nThe barkeep at the inn",
                    createdAt: "2026-08-24T12:00:00.000Z",
                    updatedAt: "2026-08-24T12:00:00.000Z",
                    visibility: "private",
                },
            ],
        };

        function LiveSheet() {
            const stored = useCharacterStore(
                (state) =>
                    state.characters.find(
                        (character) => character.id === withNotes.id
                    ) ?? withNotes
            );
            return <PlayerSheet stored={stored} />;
        }

        renderWithCharacters(<LiveSheet />, [withNotes]);
        await user.click(screen.getByRole("tab", { name: "Notes" }));
        await user.click(
            screen.getByRole("button", { name: "Open note: Garen" })
        );

        const dialog = await screen.findByRole("dialog");
        expect(within(dialog).getByText("The barkeep at the inn")).toBeInTheDocument();

        await user.click(within(dialog).getByRole("button", { name: "Edit" }));
        const field = within(dialog).getByRole("textbox", { name: "Note" });
        await user.clear(field);
        await user.type(field, "Updated clue");
        await user.click(
            within(dialog).getByRole("button", { name: "Save note" })
        );

        await waitFor(() => {
            expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
        });
        expect(screen.getByText("Updated clue")).toBeInTheDocument();
        expect(
            useCharacterStore
                .getState()
                .characters[0]
                .notes?.find((note) => note.id === "garen")?.body
        ).toBe("Updated clue");

        await user.click(
            screen.getByRole("button", { name: "Open note: Updated clue" })
        );
        const afterSave = await screen.findByRole("dialog");
        await user.click(within(afterSave).getByRole("button", { name: "Edit" }));
        await user.clear(within(afterSave).getByRole("textbox", { name: "Note" }));
        await user.click(
            within(afterSave).getByRole("button", { name: "Save note" })
        );
        await waitFor(() => {
            expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
        });
        expect(screen.getByText("Updated clue")).toBeInTheDocument();
        expect(
            useCharacterStore
                .getState()
                .characters[0]
                .notes?.find((note) => note.id === "garen")?.body
        ).toBe("Updated clue");

        await user.click(
            screen.getByRole("button", { name: "Open note: Updated clue" })
        );
        const afterEmptySave = await screen.findByRole("dialog");
        await user.click(within(afterEmptySave).getByRole("button", { name: "Edit" }));
        await user.type(
            within(afterEmptySave).getByRole("textbox", { name: "Note" }),
            " discarded"
        );
        await user.click(
            within(afterEmptySave).getByRole("button", { name: "Close" })
        );
        await waitFor(() => {
            expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
        });
        expect(
            useCharacterStore
                .getState()
                .characters[0]
                .notes?.find((note) => note.id === "garen")?.body
        ).toBe("Updated clue");

        await user.click(
            screen.getByRole("button", { name: "Open note: Updated clue" })
        );
        const reopened = await screen.findByRole("dialog");
        await user.click(within(reopened).getByRole("button", { name: "Delete" }));
        await waitFor(() => {
            expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
        });
        expect(screen.queryByText("Updated clue")).not.toBeInTheDocument();
        expect(screen.getByText("Keep me")).toBeInTheDocument();
    });

    it("previews a note color in edit and commits it only on save", async () => {
        const user = userEvent.setup();
        const withNotes: StoredCharacter = {
            ...storedCharacter,
            id: "char-sheet-notes-color",
            notes: [
                {
                    id: "garen",
                    body: "Garen\nThe barkeep at the inn",
                    createdAt: "2026-08-24T12:00:00.000Z",
                    updatedAt: "2026-08-24T12:00:00.000Z",
                    visibility: "private",
                },
            ],
        };

        function LiveSheet() {
            const stored = useCharacterStore(
                (state) =>
                    state.characters.find(
                        (character) => character.id === withNotes.id
                    ) ?? withNotes
            );
            return <PlayerSheet stored={stored} />;
        }

        renderWithCharacters(<LiveSheet />, [withNotes]);
        await user.click(screen.getByRole("tab", { name: "Notes" }));
        await user.click(
            screen.getByRole("button", { name: "Open note: Garen" })
        );

        const dialog = await screen.findByRole("dialog");
        expect(
            screen.queryByRole("radiogroup", { name: "Note color" })
        ).not.toBeInTheDocument();

        await user.click(within(dialog).getByRole("button", { name: "Edit" }));
        const picker = within(dialog).getByRole("radiogroup", {
            name: "Note color",
        });
        expect(within(picker).getAllByRole("radio")).toHaveLength(6);

        await user.click(within(picker).getByRole("radio", { name: "Color 1" }));
        await user.clear(within(dialog).getByRole("textbox", { name: "Note" }));
        await user.click(
            within(dialog).getByRole("button", { name: "Save note" })
        );

        await waitFor(() => {
            expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
        });
        expect(
            useCharacterStore
                .getState()
                .characters[0]
                .notes?.find((note) => note.id === "garen")?.body
        ).toBe("Garen\nThe barkeep at the inn");
        expect(
            useCharacterStore
                .getState()
                .characters[0]
                .notes?.find((note) => note.id === "garen")?.color
        ).toBeUndefined();

        await user.click(
            screen.getByRole("button", { name: "Open note: Garen" })
        );
        const reopened = await screen.findByRole("dialog");
        await user.click(within(reopened).getByRole("button", { name: "Edit" }));
        await user.click(
            within(reopened).getByRole("radio", { name: "Color 1" })
        );
        await user.click(
            within(reopened).getByRole("button", { name: "Save note" })
        );

        await waitFor(() => {
            expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
        });
        expect(
            useCharacterStore
                .getState()
                .characters[0]
                .notes?.find((note) => note.id === "garen")?.color
        ).toBe("chart-1");
    });

    it("uses inverted tab surfaces and a background-colored tab panel", () => {
        renderWithProviders(<PlayerSheet stored={storedCharacter} />);

        const overviewTab = screen.getByRole("tab", { name: "Overview" });
        const combatTab = screen.getByRole("tab", { name: "Actions" });

        expect(overviewTab).toHaveClass("bg-muted");
        expect(overviewTab).toHaveClass("border-b-0");
        expect(combatTab).toHaveClass("bg-background");
        expect(combatTab).not.toHaveClass("border-b-0");

        const tabPanel = screen.getByRole("tabpanel");
        expect(tabPanel).toHaveClass("bg-muted");
    });

    it("renders overview panels on the card nested surface", () => {
        const { container } = renderWithProviders(
            <PlayerSheet stored={storedCharacter} />
        );

        const nestedPanels = container.querySelectorAll('[data-slot="card"].bg-card');
        expect(nestedPanels.length).toBeGreaterThan(0);
    });
});

describe("PlayerSheetPage", () => {
    beforeEach(() => {
        useCharacterStore.setState({ characters: [storedCharacter] });
    });

    it("renders the sheet for a known player id", () => {
        (useParams as jest.Mock).mockReturnValue({ id: storedCharacter.id });
        renderWithProviders(<PlayerSheetPage />);

        expect(
            screen.getByRole("heading", { name: /Sheet Hero/i })
        ).toBeInTheDocument();
    });

    it("shows not found for an unknown id", () => {
        (useParams as jest.Mock).mockReturnValue({ id: "missing" });
        renderWithProviders(<PlayerSheetPage />);

        expect(
            screen.getByText("Player character not found.")
        ).toBeInTheDocument();
        expect(
            screen.getByRole("link", { name: "Back to players" })
        ).toHaveAttribute("href", "/characters/player");
    });
});

describe("CharacterCardInfoBlocks full sheet CTA", () => {
    beforeEach(() => {
        useCharacterStore.setState({ characters: [storedCharacter] });
    });

    it("links to the full player sheet on the info page", () => {
        renderWithProviders(
            <CharacterCardInfoBlocks characterId={storedCharacter.id} />
        );

        const link = screen.getByRole("link", { name: "Open full sheet" });
        expect(link).toHaveAttribute(
            "href",
            `/characters/player/${storedCharacter.id}`
        );
        expect(
            within(screen.getByTestId("carousel-item")).getByRole("link", {
                name: "Open full sheet",
            })
        ).toBeInTheDocument();
    });
});

describe("PlayerSheet mobile combat UX", () => {
    const originalMatchMedia = window.matchMedia;

    beforeEach(() => {
        useCharacterStore.setState({ characters: [storedCharacter] });
        (useParams as jest.Mock).mockReturnValue({ id: storedCharacter.id });
        window.localStorage.clear();
    });

    afterEach(() => {
        window.matchMedia = originalMatchMedia;
        window.localStorage.clear();
    });

    function mockViewport(options: { maxWidthMatches?: boolean; minWidthMatches?: boolean }) {
        const maxWidthMatches = options.maxWidthMatches ?? false;
        const minWidthMatches = options.minWidthMatches ?? !maxWidthMatches;
        window.matchMedia = jest.fn().mockImplementation((query: string) => ({
            matches: query.includes("max-width")
                ? maxWidthMatches
                : query.includes("min-width")
                  ? minWidthMatches
                  : false,
            media: query,
            onchange: null,
            addListener: jest.fn(),
            removeListener: jest.fn(),
            addEventListener: jest.fn(),
            removeEventListener: jest.fn(),
            dispatchEvent: jest.fn(),
        }));
    }

    it("opens on the Combat tab on a narrow viewport", () => {
        mockViewport({ maxWidthMatches: true, minWidthMatches: false });
        renderWithProviders(<PlayerSheet stored={storedCharacter} />);

        expect(screen.getByRole("tab", { name: "Actions" })).toHaveAttribute(
            "aria-selected",
            "true"
        );
        expect(screen.getByRole("tab", { name: "Overview" })).toHaveAttribute(
            "aria-selected",
            "false"
        );
    });

    it("keeps Overview as the default tab on a wide viewport", () => {
        mockViewport({ maxWidthMatches: false, minWidthMatches: true });
        renderWithProviders(<PlayerSheet stored={storedCharacter} />);

        expect(screen.getByRole("tab", { name: "Overview" })).toHaveAttribute(
            "aria-selected",
            "true"
        );
    });

    it("keeps vitals expanded on wide viewports with editable hit points", () => {
        mockViewport({ maxWidthMatches: false, minWidthMatches: true });
        renderWithProviders(<PlayerSheet stored={storedCharacter} />);

        expect(
            screen.getByLabelText(/Hit Points 10 \/ 12/i)
        ).toBeInTheDocument();
        expect(screen.getByLabelText(/AC 13/i)).toBeInTheDocument();
        expect(screen.getByText("PB")).toBeInTheDocument();
        expect(
            screen.queryByTestId("sheet-vitals-collapsed")
        ).not.toBeInTheDocument();
    });

    it("starts with collapsed vitals on mobile and expands to edit HP", async () => {
        mockViewport({ maxWidthMatches: true, minWidthMatches: false });
        const user = userEvent.setup();
        renderWithProviders(<PlayerSheet stored={storedCharacter} />);

        expect(screen.getByTestId("sheet-vitals-collapsed")).toBeInTheDocument();
        expect(
            screen.getByLabelText(/Hit Points 10 \/ 12/i)
        ).toBeInTheDocument();
        expect(screen.queryByText("PB")).not.toBeInTheDocument();
        expect(screen.getByRole("tab", { name: "Actions" })).toBeInTheDocument();

        await user.click(
            screen.getByRole("button", { name: "Show full vitals" })
        );

        expect(
            screen.queryByTestId("sheet-vitals-collapsed")
        ).not.toBeInTheDocument();
        expect(screen.getByText("PB")).toBeInTheDocument();
        expect(screen.getByLabelText(/Apply damage/i)).toBeInTheDocument();
        expect(screen.getByRole("tab", { name: "Actions" })).toBeInTheDocument();
    });

    it("toggles combat mode from the more menu and persists preference", async () => {
        const user = userEvent.setup();
        renderWithProviders(<PlayerSheet stored={storedCharacter} />);

        await user.click(screen.getByRole("tab", { name: "Actions" }));
        expect(
            screen.queryByTestId("combat-resource-strip")
        ).not.toBeInTheDocument();

        await user.click(
            screen.getByRole("button", { name: "More sheet actions" })
        );
        await user.click(
            screen.getByRole("menuitem", { name: "Enable combat mode" })
        );

        expect(
            screen.getByTestId("combat-resource-strip")
        ).toBeInTheDocument();
        expect(
            screen.getByTestId("session-advantage-control")
        ).toBeInTheDocument();
        expect(
            window.localStorage.getItem(
                `rpv.sheet.combatMode.${storedCharacter.id}`
            )
        ).toBe("1");

        await user.click(
            screen.getByRole("button", { name: "More sheet actions" })
        );
        await user.click(
            screen.getByRole("menuitem", { name: "Exit combat mode" })
        );
        expect(
            screen.queryByTestId("combat-resource-strip")
        ).not.toBeInTheDocument();
    });

    it("segments inventory panels on mobile viewport classes", async () => {
        mockViewport({ maxWidthMatches: true, minWidthMatches: false });
        const user = userEvent.setup();
        renderWithProviders(<PlayerSheet stored={storedCharacter} />);

        await user.click(screen.getByRole("tab", { name: "Inventory" }));

        const panelNav = screen.getByRole("tablist", {
            name: "Inventory panels",
        });
        expect(panelNav).toBeInTheDocument();
        expect(
            within(panelNav).getByRole("tab", { name: "Equipment" })
        ).toHaveAttribute("aria-selected", "true");

        await user.click(
            within(panelNav).getByRole("tab", { name: "Possessions" })
        );
        expect(
            within(panelNav).getByRole("tab", { name: "Possessions" })
        ).toHaveAttribute("aria-selected", "true");
    });

    it("opens the matching inventory panel from the finder on a narrow viewport", async () => {
        mockViewport({ maxWidthMatches: true, minWidthMatches: false });
        const user = userEvent.setup();
        renderWithProviders(<PlayerSheet stored={storedCharacter} />);

        await user.click(screen.getByRole("button", { name: "Find on sheet" }));
        const results = screen.getByRole("list", { name: "Sheet places" });
        await user.click(
            within(results).getByRole("button", { name: "Possessions Inventory" })
        );

        const panelNav = screen.getByRole("tablist", {
            name: "Inventory panels",
        });
        expect(
            within(panelNav).getByRole("tab", { name: "Possessions" })
        ).toHaveAttribute("aria-selected", "true");
        expect(document.getElementById("sheet-find-possessions")).toHaveAttribute(
            "data-sheet-find-hit",
            "true"
        );
    });

    it("exposes edit and undo from the more menu", async () => {
        const user = userEvent.setup();
        renderWithProviders(<PlayerSheet stored={storedCharacter} />);

        await user.click(
            screen.getByRole("button", { name: "More sheet actions" })
        );
        expect(
            screen.getByRole("menuitem", { name: "Edit character" })
        ).toBeInTheDocument();
        expect(
            screen.getByRole("menuitem", { name: "Nothing to undo" })
        ).toHaveAttribute("aria-disabled", "true");
    });
});
