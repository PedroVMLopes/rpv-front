/**
 * @jest-environment jsdom
 */
import { act, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { RestActions } from "../components/characters/PlayerSheet/combat/RestActions";
import { SheetAccessProvider } from "../components/characters/PlayerSheet/SheetAccess";
import {
    partitionStoredCharacters,
    stampsFromRosterLinks,
} from "../lib/campaigns/library";
import { isInAppBrowser } from "../lib/campaigns/inAppBrowser";
import type { StoredCharacter } from "../lib/character/storedCharacter";
import enMessages from "../messages/en.json";
import { useCharacterStore } from "../store/useCharacterStore";
import { useContentLocale } from "../store/useContentLocale";

const baseFormData = {
    name: "Roster Hero",
    ac: 12,
    attributes: [
        { name: "strength", value: 10 },
        { name: "dexterity", value: 10 },
        { name: "constitution", value: 14 },
        { name: "intelligence", value: 10 },
        { name: "wisdom", value: 10 },
        { name: "charisma", value: 10 },
    ],
};

function addHero(name: string): StoredCharacter {
    act(() => {
        useCharacterStore.getState().addCharacter(
            { ...baseFormData, name, characterClass: "fighter", level: 1 },
            "player",
            "dnd"
        );
    });
    const created = useCharacterStore
        .getState()
        .characters.find((character) => character.name === name);
    if (!created) throw new Error(`missing ${name}`);
    return created;
}

describe("campaign roster library", () => {
    it("keeps owned and unowned rows in the library and parks foreign rows on the table", () => {
        const owned = { id: "mine" } as StoredCharacter;
        const foreign = { id: "theirs" } as StoredCharacter;
        const unknown = { id: "fresh" } as StoredCharacter;
        const split = partitionStoredCharacters(
            [owned, foreign, unknown],
            { mine: "self", theirs: "other" },
            "self"
        );
        expect(split.characters.map((character) => character.id)).toEqual([
            "mine",
            "fresh",
        ]);
        expect(split.tableCharacters.map((character) => character.id)).toEqual([
            "theirs",
        ]);
    });

    it("stamps the latest roster link for a character", () => {
        expect(
            stampsFromRosterLinks([
                {
                    characterId: "hero",
                    campaignId: "old",
                    sessionId: "old-session",
                    userId: "user",
                },
                {
                    characterId: "hero",
                    campaignId: "camp",
                    sessionId: "sess",
                    userId: "user",
                },
            ])
        ).toEqual({
            hero: { campaignId: "camp", sessionId: "sess" },
        });
    });

    it("recognizes an in-app browser without blocking a normal one", () => {
        expect(isInAppBrowser("Mozilla/5.0 Discord/1.0")).toBe(true);
        expect(isInAppBrowser("Mozilla/5.0 Chrome/120.0")).toBe(false);
    });
});

describe("campaign sheet stamp and access", () => {
    beforeEach(() => {
        act(() => {
            useCharacterStore.setState({
                characters: [],
                tableCharacters: [],
                characterOwners: {},
                characterTableStamp: {},
                characterEventHistory: {},
            });
            useContentLocale.setState({ contentLocale: "en" });
        });
    });

    it("stamps only the linked character, allows guide rest, and refuses inventory for a foreign owner", () => {
        const linked = addHero("Linked");
        const solo = addHero("Solo");
        act(() => {
            useCharacterStore.setState({
                characters: [solo],
                tableCharacters: [linked],
                characterOwners: { [linked.id]: "other-user" },
                characterTableStamp: {
                    [linked.id]: { campaignId: "camp-1", sessionId: "sess-1" },
                },
            });
        });

        act(() => {
            useCharacterStore.getState().applyVitalityChange(linked.id, {
                type: "damage",
                amount: 3,
            });
            useCharacterStore.getState().applyVitalityChange(solo.id, {
                type: "damage",
                amount: 1,
            });
            useCharacterStore.getState().applyRest(linked.id, "long_rest");
            useCharacterStore.getState().setBagQuantity(linked.id, "torch", 2);
        });

        const state = useCharacterStore.getState();
        const linkedEvents = state.characterEventHistory[linked.id] ?? [];
        const soloEvents = state.characterEventHistory[solo.id] ?? [];
        expect(linkedEvents.map((event) => event.type)).toEqual([
            "VITALITY_DAMAGE",
            "REST_APPLIED",
        ]);
        expect(linkedEvents[0]?.sessionId).toBe("sess-1");
        expect(linkedEvents[0]?.campaignId).toBe("camp-1");
        expect(linkedEvents[1]?.sessionId).toBe("sess-1");
        expect(soloEvents[0]?.sessionId).not.toBe("sess-1");
        const bag =
            state.tableCharacters.find((character) => character.id === linked.id)
                ?.selections.inventory.bag ?? [];
        expect(bag).not.toEqual(
            expect.arrayContaining([expect.objectContaining({ slug: "torch" })])
        );
    });
});

describe("RestActions access", () => {
    let stored: StoredCharacter;

    beforeEach(() => {
        act(() => {
            useCharacterStore.setState({
                characters: [],
                tableCharacters: [],
                characterOwners: {},
                characterTableStamp: {},
                characterEventHistory: {},
            });
            useContentLocale.setState({ contentLocale: "en" });
        });
        stored = addHero("Rest Hero");
    });

    function renderRest(access: "owner" | "gm" | "read") {
        return render(
            <NextIntlClientProvider locale="en" messages={enMessages}>
                <SheetAccessProvider access={access}>
                    <RestActions stored={stored} />
                </SheetAccessProvider>
            </NextIntlClientProvider>
        );
    }

    it("hides rest for the guide and for a reader", () => {
        const gm = renderRest("gm");
        expect(screen.queryByRole("button", { name: "Short Rest" })).toBeNull();
        gm.unmount();
        renderRest("read");
        expect(screen.queryByRole("button", { name: "Short Rest" })).toBeNull();
    });

    it("keeps rest for the owner", () => {
        renderRest("owner");
        expect(screen.getByRole("button", { name: "Short Rest" })).toBeTruthy();
    });
});
