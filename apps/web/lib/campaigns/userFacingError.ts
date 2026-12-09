/** Stable English substrings from SECURITY DEFINER RPCs. */
const KNOWN: Array<{ match: string; key: KnownUserErrorKey }> = [
    {
        match: "character is already in an open encounter",
        key: "errorCharacterInOpenEncounter",
    },
    {
        match: "a session is already open",
        key: "errorSessionAlreadyOpen",
    },
    {
        match: "play session is not open",
        key: "errorSessionNotOpen",
    },
    {
        match: "encounter not found",
        key: "errorEncounterNotFound",
    },
    {
        match: "campaign encounter not found",
        key: "errorEncounterNotFound",
    },
];

export type KnownUserErrorKey =
    | "errorGeneric"
    | "errorCharacterInOpenEncounter"
    | "errorSessionAlreadyOpen"
    | "errorSessionNotOpen"
    | "errorEncounterNotFound";

export function extractErrorText(error: unknown): string | null {
    if (error instanceof Error && error.message) return error.message;
    if (
        error &&
        typeof error === "object" &&
        "message" in error &&
        typeof (error as { message?: unknown }).message === "string"
    ) {
        return (error as { message: string }).message;
    }
    if (typeof error === "string" && error.trim()) return error;
    return null;
}

export function knownUserErrorKey(error: unknown): KnownUserErrorKey | null {
    const text = extractErrorText(error);
    if (!text) return "errorGeneric";
    const lower = text.toLowerCase();
    for (const entry of KNOWN) {
        if (lower.includes(entry.match)) return entry.key;
    }
    return null;
}

/** Localize known RPC/client errors; pass through unmapped messages. */
export function localizeUserFacingError(
    error: unknown,
    t: (key: KnownUserErrorKey) => string
): string {
    const key = knownUserErrorKey(error);
    if (key) return t(key);
    return extractErrorText(error) ?? t("errorGeneric");
}
