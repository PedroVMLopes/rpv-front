import { getClass } from "@rpv/content";
import {
    listClassOptions,
    listSubclassOptions,
} from "../lib/catalog/grantCatalog";
import { getCatalogSelectionSource } from "../lib/character/creation/sources";

describe("grantCatalog subclass options", () => {
    it("returns namespaced subclass options for a class", () => {
        expect(listSubclassOptions("fighter", "en")).toEqual([
            { value: "fighter-champion", label: "Champion" },
        ]);
        expect(listSubclassOptions("wizard", "en")).toEqual([
            { value: "wizard-evocation", label: "Evocation" },
            { value: "wizard-illusion", label: "Illusion" },
        ]);
    });

    it("returns empty options when class slug is missing or unknown", () => {
        expect(listSubclassOptions(undefined)).toEqual([]);
        expect(listSubclassOptions("unknown")).toEqual([]);
    });

    it("applies pt-BR content locale labels", () => {
        expect(listSubclassOptions("fighter", "pt-BR")).toEqual([
            { value: "fighter-champion", label: "Campeão" },
        ]);
    });
});

describe("grantCatalog class options", () => {
    it("keeps draft classes out of character creation but resolvable by slug", () => {
        const offered = listClassOptions("en").map((option) => option.value);

        expect(offered).not.toContain("warlock");
        expect(offered).toEqual(
            expect.arrayContaining(["fighter", "wizard", "cleric"])
        );
        expect(
            getCatalogSelectionSource("dnd", "class")
                .list("en", { characterLevel: 1 })
                .map((entry) => entry.slug)
        ).not.toContain("warlock");
        expect(getClass("warlock", "en")?.draft).toBe(true);
    });
});
