import {
    filterSheetDestinations,
    listDndSheetDestinations,
    listSheetDestinations,
    type SheetFindItem,
} from "../lib/character/sheetFind";

const places: SheetFindItem[] = [
    {
        id: "proficiencies",
        label: "Proficiências",
        hint: "Visão geral",
        synonyms: ["proficiência", "arma", "spell"],
    },
    {
        id: "magic",
        label: "Magia",
        hint: "Aba",
        synonyms: ["spell", "feitiço"],
    },
];

describe("filterSheetDestinations", () => {
    it("returns every place when the query is empty", () => {
        expect(filterSheetDestinations(places, "")).toEqual(places);
        expect(filterSheetDestinations(places, "   ")).toEqual(places);
    });

    it("matches labels without accents or case", () => {
        expect(filterSheetDestinations(places, "proficiencias").map((item) => item.id)).toEqual([
            "proficiencies",
        ]);
        expect(filterSheetDestinations(places, "MAGIA").map((item) => item.id)).toEqual([
            "magic",
        ]);
    });

    it("matches synonyms and drops queries that hit nothing", () => {
        expect(filterSheetDestinations(places, "feitiço").map((item) => item.id)).toEqual([
            "magic",
        ]);
        expect(filterSheetDestinations(places, "spell").map((item) => item.id)).toEqual([
            "proficiencies",
            "magic",
        ]);
        expect(filterSheetDestinations(places, "zzzz")).toEqual([]);
    });
});

describe("listDndSheetDestinations", () => {
    const ids = (hasMagic: boolean, canPrepareSpells: boolean) =>
        listDndSheetDestinations({ hasMagic, canPrepareSpells }).map(
            (destination) => destination.id
        );

    it("omits magic places when the character has no magic", () => {
        const listed = ids(false, false);
        expect(listed).not.toContain("magic");
        expect(listed).not.toContain("spellbook");
        expect(listed).not.toContain("spellSlots");
        expect(listed).not.toContain("prepareSpells");
        expect(listed).toContain("proficiencies");
        expect(listed).toContain("inventory");
        expect(listed).toContain("notes");
    });

    it("includes spell preparation only when the character can prepare", () => {
        expect(ids(true, false)).toEqual(
            expect.arrayContaining(["magic", "spellbook", "spellSlots"])
        );
        expect(ids(true, false)).not.toContain("prepareSpells");
        expect(ids(true, true)).toContain("prepareSpells");
    });

    it("is the list the sheet asks for by system", () => {
        expect(
            listSheetDestinations("dnd", {
                hasMagic: false,
                canPrepareSpells: false,
            }).map((destination) => destination.id)
        ).toEqual(ids(false, false));
    });
});
