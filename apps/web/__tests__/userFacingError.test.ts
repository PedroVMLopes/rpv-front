import {
    knownUserErrorKey,
    localizeUserFacingError,
} from "../lib/campaigns/userFacingError";

const labels: Record<string, string> = {
    errorGeneric: "That did not work.",
    errorCharacterInOpenEncounter: "Already open.",
    errorSessionAlreadyOpen: "Session open.",
    errorSessionNotOpen: "Session closed.",
    errorEncounterNotFound: "Missing encounter.",
};

describe("userFacingError", () => {
    it("maps known RPC substrings", () => {
        expect(
            knownUserErrorKey(new Error("a session is already open"))
        ).toBe("errorSessionAlreadyOpen");
        expect(
            knownUserErrorKey(new Error("play session is not open"))
        ).toBe("errorSessionNotOpen");
        expect(
            knownUserErrorKey(new Error("campaign encounter not found"))
        ).toBe("errorEncounterNotFound");
        expect(knownUserErrorKey(null)).toBe("errorGeneric");
        expect(knownUserErrorKey(new Error("permission denied"))).toBeNull();
    });

    it("localizes known keys and passes through unknowns", () => {
        const t = (key: string) => labels[key] ?? key;
        expect(
            localizeUserFacingError(new Error("a session is already open"), t)
        ).toBe("Session open.");
        expect(
            localizeUserFacingError(new Error("permission denied"), t)
        ).toBe("permission denied");
        expect(localizeUserFacingError(null, t)).toBe("That did not work.");
    });
});
