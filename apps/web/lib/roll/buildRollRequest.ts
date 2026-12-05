import type { DieSides } from "./diceRoll";
import { parseDiceNotation } from "./parseDiceNotation";
import type { StatKey } from "@rpv/domain";
import type { SavingThrowModifier } from "@/lib/character/savingThrowModifiers";
import type { SkillModifier } from "@/lib/character/skillModifiers";
import type { SpellAction, WeaponAction } from "@/lib/character/combatActions";
import type {
    AttackThenDamageRequest,
    DamageOnlyRequest,
    DamageStep,
    D20TestRequest,
    DeathSaveRequest,
    HealRequest,
    HitDieRequest,
} from "./rollRequest.types";

export function buildSkillRollRequest(
    skill: SkillModifier,
    label: string
): D20TestRequest {
    return {
        kind: "d20_test",
        id: `skill:${skill.slug}`,
        label,
        die: 20,
        modifier: skill.modifier,
        appliesTo: "ability_check",
    };
}

export function buildSavingThrowRollRequest(
    save: SavingThrowModifier,
    label: string
): D20TestRequest {
    return {
        kind: "d20_test",
        id: `save:${save.stat}`,
        label,
        die: 20,
        modifier: save.modifier,
        appliesTo: "save",
    };
}

export function buildAbilityCheckRollRequest(
    stat: StatKey,
    label: string,
    modifier: number
): D20TestRequest {
    return {
        kind: "d20_test",
        id: `ability:${stat}`,
        label,
        die: 20,
        modifier,
        appliesTo: "ability_check",
    };
}

export function buildInitiativeRollRequest(
    label: string,
    modifier: number
): D20TestRequest {
    return {
        kind: "d20_test",
        id: "initiative",
        label,
        die: 20,
        modifier,
        appliesTo: "ability_check",
    };
}

function toDamageStep(
    diceNotation: string,
    flat: number,
    damageType?: string
): DamageStep {
    const parsed = parseDiceNotation(diceNotation);

    if (parsed.count !== 1) {
        throw new Error(
            `Attack damage expects a single die notation, got ${diceNotation}`
        );
    }

    return {
        sides: parsed.sides as DieSides,
        flat: flat === 0 ? undefined : flat,
        damageType,
    };
}

function expandDamageSteps(
    diceNotation: string,
    damageType?: string
): DamageStep[] {
    const parsed = parseDiceNotation(diceNotation);

    return Array.from({ length: parsed.count }, () => ({
        sides: parsed.sides as DieSides,
        damageType,
    }));
}

export function buildWeaponAttackRollRequest(
    weapon: WeaponAction
): AttackThenDamageRequest | null {
    if (
        weapon.attackModifier === null ||
        !weapon.damageDice ||
        weapon.damageFlat === undefined
    ) {
        return null;
    }

    return {
        kind: "attack_then_damage",
        id: weapon.id,
        label: weapon.name,
        attack: {
            die: 20,
            modifier: weapon.attackModifier,
        },
        damage: toDamageStep(
            weapon.damageDice,
            weapon.damageFlat,
            weapon.damageType
        ),
    };
}

/** Attack roll only (d20 + modifier), without chaining into damage. */
export function buildWeaponAttackOnlyRollRequest(
    weapon: WeaponAction
): D20TestRequest | null {
    if (weapon.attackModifier === null) {
        return null;
    }

    return {
        kind: "d20_test",
        id: weapon.id,
        label: weapon.name,
        die: 20,
        modifier: weapon.attackModifier,
        appliesTo: "attack",
    };
}

/** Damage dice only for a weapon strike. */
export function buildWeaponDamageRollRequest(
    weapon: WeaponAction
): DamageOnlyRequest | null {
    if (weapon.damageDice) {
        const flat = weapon.damageFlat ?? 0;
        const steps = expandDamageSteps(weapon.damageDice, weapon.damageType);

        if (flat !== 0 && steps.length > 0) {
            const last = steps.length - 1;
            steps[last] = { ...steps[last], flat };
        }

        return {
            kind: "damage_only",
            id: weapon.id,
            label: weapon.name,
            steps,
        };
    }

    if (weapon.damageBase == null && weapon.damageFlat === undefined) {
        return null;
    }

    const flat = Math.max(
        0,
        (weapon.damageBase ?? 0) + (weapon.damageFlat ?? 0)
    );

    return {
        kind: "damage_only",
        id: weapon.id,
        label: weapon.name,
        steps: [{ flat, damageType: weapon.damageType }],
    };
}

export function isFlatOnlyDamageRequest(
    request: DamageOnlyRequest
): boolean {
    return (
        request.steps.length > 0 &&
        request.steps.every((step) => step.sides == null)
    );
}

export function resolveFlatDamageTotal(request: DamageOnlyRequest): number {
    return request.steps.reduce((total, step) => total + (step.flat ?? 0), 0);
}

export function buildSpellAttackRollRequest(
    spell: SpellAction
): AttackThenDamageRequest | null {
    if (
        spell.rollProfile?.mode !== "attack" ||
        spell.attackModifier === null
    ) {
        return null;
    }

    return {
        kind: "attack_then_damage",
        id: spell.id,
        label: spell.name,
        attack: {
            die: 20,
            modifier: spell.attackModifier,
        },
        damage: toDamageStep(
            spell.rollProfile.damageDice,
            0,
            spell.rollProfile.damageType
        ),
    };
}

/** Attack roll only (d20 + modifier), without chaining into damage. */
export function buildSpellAttackOnlyRollRequest(
    spell: SpellAction
): D20TestRequest | null {
    if (
        spell.rollProfile?.mode !== "attack" ||
        spell.attackModifier === null
    ) {
        return null;
    }

    return {
        kind: "d20_test",
        id: spell.id,
        label: spell.name,
        die: 20,
        modifier: spell.attackModifier,
        appliesTo: "attack",
    };
}

export function buildSpellDamageRollRequest(
    spell: SpellAction
): DamageOnlyRequest | null {
    const profile = spell.rollProfile;

    if (!profile) {
        return null;
    }

    if (profile.mode === "attack") {
        return {
            kind: "damage_only",
            id: spell.id,
            label: spell.name,
            steps: expandDamageSteps(
                profile.damageDice,
                profile.damageType
            ),
        };
    }

    if (profile.mode === "save") {
        return {
            kind: "damage_only",
            id: spell.id,
            label: spell.name,
            saveDc: spell.saveDcValue ?? undefined,
            saveAbility: profile.saveAbility,
            steps: expandDamageSteps(
                profile.damageDice,
                profile.damageType
            ),
        };
    }

    if (profile.mode === "damage_only") {
        const parsedSteps = expandDamageSteps(
            profile.damageDice,
            profile.damageType
        );

        const steps =
            profile.flatPerDie !== undefined
                ? parsedSteps.map((step) => ({
                      ...step,
                      flat: profile.flatPerDie,
                  }))
                : parsedSteps;

        return {
            kind: "damage_only",
            id: spell.id,
            label: spell.name,
            steps,
        };
    }

    return null;
}

export function hasSpellRollAction(spell: SpellAction): boolean {
    return (
        buildSpellAttackOnlyRollRequest(spell) !== null ||
        buildSpellDamageRollRequest(spell) !== null
    );
}

export function resolveD20TestTotal(
    request: D20TestRequest,
    dieValue: number,
    extraDiceValues: number[] = []
): number {
    const extra = extraDiceValues.reduce((total, value) => total + value, 0);
    return dieValue + request.modifier + extra;
}

export function resolveAttackRollTotal(
    request: AttackThenDamageRequest,
    dieValue: number,
    extraDiceValues: number[] = []
): number {
    const extra = extraDiceValues.reduce((total, value) => total + value, 0);
    return dieValue + request.attack.modifier + extra;
}

export function resolveAttackThenDamageTotal(
    request: AttackThenDamageRequest,
    attackValue: number,
    damageValue: number,
    extraDiceValues: number[] = []
): { attackTotal: number; damageTotal: number } {
    const attackTotal = resolveAttackRollTotal(
        request,
        attackValue,
        extraDiceValues
    );
    const damageTotal = damageValue + (request.damage.flat ?? 0);

    return { attackTotal, damageTotal };
}

export function resolveDamageOnlyTotal(
    steps: DamageStep[],
    values: number[]
): number {
    if (values.length !== steps.length) {
        throw new Error("Damage roll count does not match step count");
    }

    return values.reduce(
        (total, value, index) => {
            const step = steps[index];
            const rolled = step?.sides == null ? 0 : value;
            return total + rolled + (step?.flat ?? 0);
        },
        0
    );
}

export function buildDeathSaveRollRequest(
    characterId: string,
    label: string
): DeathSaveRequest {
    return {
        kind: "death_save",
        id: `death-save:${characterId}`,
        label,
        characterId,
        die: 20,
    };
}

export function buildHitDieRollRequest(
    characterId: string,
    label: string,
    die: DieSides
): HitDieRequest {
    return {
        kind: "hit_die",
        id: `hit-die:${characterId}`,
        label,
        characterId,
        die,
    };
}

export function buildHealRollRequest(params: {
    characterId: string;
    label: string;
    id: string;
    dice: string;
    flat?: number;
    healingKind?: "hp" | "temp_hp";
}): HealRequest {
    const parsed = parseDiceNotation(params.dice);
    return {
        kind: "heal",
        id: params.id,
        label: params.label,
        characterId: params.characterId,
        diceCount: parsed.count,
        die: parsed.sides as DieSides,
        flat: params.flat,
        healingKind: params.healingKind ?? "hp",
    };
}

/** Damage (and optional improvised attack) for consumable useEffects. */
export function buildConsumableDamageRollRequest(params: {
    id: string;
    label: string;
    dice: string;
    damageType: string;
    attack?: "ranged_improvised";
    attackModifier?: number;
}): AttackThenDamageRequest | DamageOnlyRequest {
    const steps = expandDamageSteps(params.dice, params.damageType);
    const damage = steps[0] ?? { damageType: params.damageType };

    if (params.attack === "ranged_improvised") {
        return {
            kind: "attack_then_damage",
            id: params.id,
            label: params.label,
            attack: {
                die: 20,
                modifier: params.attackModifier ?? 0,
            },
            damage,
        };
    }

    return {
        kind: "damage_only",
        id: params.id,
        label: params.label,
        steps,
    };
}

export function resolveHealTotal(
    request: Pick<HealRequest, "diceCount" | "flat">,
    rolls: number[]
): number {
    if (rolls.length !== request.diceCount) {
        throw new Error("Heal roll count does not match dice count");
    }
    const diceSum = rolls.reduce((total, value) => total + value, 0);
    return diceSum + (request.flat ?? 0);
}
