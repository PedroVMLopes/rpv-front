/**
 * @jest-environment jsdom
 */
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { InventoryTab } from "../components/characters/PlayerSheet/tabs/InventoryTab";
import { RollAssistantProvider } from "../components/characters/PlayerSheet/roll/RollAssistantProvider";
import { useCharacterStore } from "../store/useCharacterStore";
import type { StoredCharacter } from "../lib/character/storedCharacter";
import enMessages from "../messages/en.json";

jest.mock("../components/ui/HealthSlider", () => ({
    HealthSlider: () => <div data-testid="health-slider" />,
}));

const CHARACTER_ID = "char-attunement-1";

const stored: StoredCharacter = {
    id: CHARACTER_ID,
    schemaVersion: 1,
    type: "player",
    system: "dnd",
    language: "en",
    name: "Warded Hero",
    baseStats: {
        strength: 14,
        dexterity: 12,
        constitution: 14,
        intelligence: 10,
        wisdom: 10,
        charisma: 8,
        armorClass: 14,
        hitPoints: 12,
    },
    modifiers: [],
    grants: [],
    selections: {
        race: "human",
        characterClass: "fighter",
        choices: {},
        inventory: {
            bag: [
                { slug: "rpv_amulet-of-warding", quantity: 1 },
                { slug: "rpv_ring-of-warding", quantity: 1 },
                { slug: "rpv_cloak-of-warding", quantity: 1 },
                { slug: "rpv_boots-of-warding", quantity: 1 },
            ],
            equipped: {},
            equippedMulti: {},
        },
    },
    resources: { hp: 12 },
    systemData: { characterClass: "fighter", level: 1 },
};

function InventoryTabLive() {
    const current = useCharacterStore((state) =>
        state.characters.find((character) => character.id === CHARACTER_ID)
    );
    return current ? <InventoryTab stored={current} /> : null;
}

function renderInventory() {
    useCharacterStore.setState({
        characters: [JSON.parse(JSON.stringify(stored)) as StoredCharacter],
    });

    return render(
        <NextIntlClientProvider locale="en" messages={enMessages}>
            <RollAssistantProvider>
                <InventoryTabLive />
            </RollAssistantProvider>
        </NextIntlClientProvider>
    );
}

function cardForName(name: string) {
    const heading = screen.getByRole("button", { name: `Expand ${name}` });
    const card = heading.closest("[data-testid^='inventory-card-']");
    if (!card || !(card instanceof HTMLElement)) {
        throw new Error(`No card for ${name}`);
    }
    return card;
}

function attuned() {
    return useCharacterStore.getState().characters[0]?.selections.inventory
        .attuned;
}

describe("InventoryTab attunement", () => {
    it("shows the counter and a requires-attunement badge", () => {
        renderInventory();

        expect(screen.getByTestId("inventory-attunement-counter")).toHaveTextContent(
            "Attuned: 0/3"
        );
        expect(
            within(cardForName("Amulet of Warding")).getByText(
                /Requires attunement/
            )
        ).toBeInTheDocument();
    });

    it("attunes and ends attunement from the card", async () => {
        const user = userEvent.setup();
        renderInventory();

        await user.click(
            within(cardForName("Amulet of Warding")).getByRole("button", {
                name: "Attune",
            })
        );

        expect(attuned()).toEqual(["rpv_amulet-of-warding"]);
        expect(screen.getByTestId("inventory-attunement-counter")).toHaveTextContent(
            "Attuned: 1/3"
        );
        const card = cardForName("Amulet of Warding");
        expect(within(card).getByText(/Attuned/)).toBeInTheDocument();

        await user.click(
            within(card).getByRole("button", { name: "End attunement" })
        );
        expect(attuned()).toBeUndefined();
    });

    it("blocks the fourth attunement at the limit", async () => {
        const user = userEvent.setup();
        renderInventory();

        for (const name of [
            "Amulet of Warding",
            "Ring of Warding",
            "Cloak of Warding",
        ]) {
            await user.click(
                within(cardForName(name)).getByRole("button", {
                    name: "Attune",
                })
            );
        }

        await user.click(
            within(cardForName("Boots of Warding")).getByRole("button", {
                name: "Attune",
            })
        );

        expect(attuned()).toEqual([
            "rpv_amulet-of-warding",
            "rpv_ring-of-warding",
            "rpv_cloak-of-warding",
        ]);
        expect(screen.getByTestId("inventory-attunement-counter")).toHaveTextContent(
            "Attuned: 3/3"
        );
    });

    it("warns when an attunable item is equipped without attunement", () => {
        const equippedStored = JSON.parse(
            JSON.stringify(stored)
        ) as StoredCharacter;
        equippedStored.selections.inventory = {
            bag: [],
            equipped: { amulet: "rpv_amulet-of-warding" },
            equippedMulti: {},
        };
        useCharacterStore.setState({ characters: [equippedStored] });

        render(
            <NextIntlClientProvider locale="en" messages={enMessages}>
                <RollAssistantProvider>
                    <InventoryTabLive />
                </RollAssistantProvider>
            </NextIntlClientProvider>
        );

        expect(
            within(cardForName("Amulet of Warding")).getByText(
                /Not attuned — effects inactive/
            )
        ).toBeInTheDocument();
    });
});
