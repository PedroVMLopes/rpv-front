import type { StoredCharacter } from "@/lib/character/storedCharacter";
import type { LocalRosterLink } from "@/lib/localDb";
import type { GameEventType } from "@/lib/sync/events";

export interface CharacterTableStamp {
    campaignId: string;
    sessionId: string;
}

/**
 * Characters whose owner is someone else belong to the table, not the
 * personal library. A missing owner stays in the library so in-memory
 * fixtures and not-yet-hydrated rows are not hidden.
 */
export function partitionStoredCharacters(
    all: readonly StoredCharacter[],
    owners: Readonly<Record<string, string>>,
    selfId: string
): { characters: StoredCharacter[]; tableCharacters: StoredCharacter[] } {
    const characters: StoredCharacter[] = [];
    const tableCharacters: StoredCharacter[] = [];
    for (const character of all) {
        const owner = owners[character.id];
        if (owner !== undefined && owner !== selfId) {
            tableCharacters.push(character);
        } else {
            characters.push(character);
        }
    }
    return { characters, tableCharacters };
}

export function stampsFromRosterLinks(
    links: readonly LocalRosterLink[]
): Record<string, CharacterTableStamp> {
    const stamp: Record<string, CharacterTableStamp> = {};
    for (const link of links) {
        if (!link.characterId) continue;
        stamp[link.characterId] = {
            campaignId: link.campaignId,
            sessionId: link.sessionId,
        };
    }
    return stamp;
}

/** Events a non-owner (the GM) may commit against someone else's sheet. */
export const NON_OWNER_EVENT_TYPES: ReadonlySet<GameEventType> = new Set([
    "VITALITY_DAMAGE",
    "VITALITY_HEAL",
    "TEMP_HP_SET",
    "CONDITION_ADDED",
    "CONDITION_REMOVED",
    "REST_APPLIED",
]);
