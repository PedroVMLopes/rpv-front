import type { NoteVisibility } from "@/lib/character/storedCharacter";

/**
 * System-agnostic roll log contracts. A roll log row is an immutable fact
 * ("someone rolled X") that is persisted/synced next to `GameEvent`s but is
 * never replayed into character state.
 */

/** Open set: systems may register their own kinds via the `custom` bucket. */
export type RollLogKind =
    | "check"
    | "save"
    | "attack"
    | "damage"
    | "heal"
    | "initiative"
    | "death_save"
    | "hit_die"
    | "custom";

export type RollLogVisibility = NoteVisibility | "party" | "gm";

/** One physical die result inside a roll. */
export type RollLogDie = {
    sides: number;
    result: number;
    /** `false` when the die was dropped/rerolled (e.g. advantage). */
    kept?: boolean;
};

/** Advantage-like roll mode, kept as an opaque tag so any system can reuse it. */
export type RollLogMode = "normal" | "advantage" | "disadvantage";

export type RollLogModifier = {
    /** Opaque label (stat key, source slug, "proficiency", …). */
    label: string;
    value: number;
};

export type RollLogDetail = {
    /** Dice notation as requested, e.g. `1d20+5`. */
    notation?: string;
    dice: RollLogDie[];
    modifiers?: RollLogModifier[];
    mode?: RollLogMode;
    /** Final total after modifiers. */
    total: number;
    /** Free-form, JSON-safe extras (target DC, damage type, …). */
    extra?: Record<string, unknown>;
};

export type RollLogEntry = {
    id: string;
    campaignId: string | null;
    sessionId: string | null;
    /** Sitting this roll belongs to. Absent on rolls made with no session open. */
    playSessionId?: string | null;
    /** Open encounter at roll time, when there is one. */
    playEncounterId?: string | null;
    characterId: string | null;
    actorId: string;
    deviceId: string;
    rollKind: RollLogKind;
    label: string;
    payload: RollLogDetail;
    /** True when the roll was produced while the device had no connection. */
    rolledOffline: boolean;
    visibility: RollLogVisibility;
    /** ISO-8601 */
    clientCreatedAt: string;
    serverSeq?: number;
};
