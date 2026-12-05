import { resolveCreationIdentity } from "../lib/character/creation/resolveCreationIdentity";

describe("resolveCreationIdentity", () => {
    it("returns null fields until choices exist", () => {
        expect(resolveCreationIdentity({}, "dnd", "en")).toEqual({
            name: null,
            race: null,
            characterClass: null,
            background: null,
        });
    });

    it("joins race with subrace and class with subclass", () => {
        expect(
            resolveCreationIdentity(
                {
                    name: "Mira",
                    race: "dwarf",
                    subrace: "hill-dwarf",
                    characterClass: "fighter",
                    subclass: "fighter-champion",
                    background: "acolyte",
                },
                "dnd",
                "en"
            )
        ).toEqual({
            name: "Mira",
            race: "Dwarf · Hill Dwarf",
            characterClass: "Fighter · Champion",
            background: "Acolyte",
        });
    });
});
