import type { StatKey } from "@rpv/domain";
import type { DieSides } from "./diceRoll";
import type { RollEffectAppliesTo } from "@rpv/content";

export type RollModifierPart = {
    label: string;
    value: number;
};

export type D20TestRequest = {
    kind: "d20_test";
    id: string;
    label: string;
    die: 20;
    modifier: number;
    breakdown?: RollModifierPart[];
    appliesTo: RollEffectAppliesTo;
};

export type DamageStep = {
    sides?: DieSides;
    flat?: number;
    damageType?: string;
};

export type AttackThenDamageRequest = {
    kind: "attack_then_damage";
    id: string;
    label: string;
    attack: { die: 20; modifier: number };
    damage: DamageStep;
};

export type DamageOnlyRequest = {
    kind: "damage_only";
    id: string;
    label: string;
    saveDc?: number;
    saveAbility?: StatKey;
    steps: DamageStep[];
};

export type HitDieRequest = {
    kind: "hit_die";
    id: string;
    label: string;
    characterId: string;
    die: DieSides;
};

export type HealRequest = {
    kind: "heal";
    id: string;
    label: string;
    characterId: string;
    /** Number of dice to roll (e.g. 2 for 2d4). */
    diceCount: number;
    die: DieSides;
    flat?: number;
    healingKind?: "hp" | "temp_hp";
};

export type DeathSaveRequest = {
    kind: "death_save";
    id: string;
    label: string;
    characterId: string;
    die: 20;
};

/** Confirms a concentration cast and records the slot level. No dice. */
export type SpellCastRequest = {
    kind: "spell_cast";
    id: string;
    label: string;
    characterId: string;
    spellSlug: string;
    baseLevel: number;
    maxLevel: number;
    ritual?: boolean;
};

export type RollRequest =
    | D20TestRequest
    | AttackThenDamageRequest
    | DamageOnlyRequest
    | HitDieRequest
    | HealRequest
    | DeathSaveRequest
    | SpellCastRequest;
