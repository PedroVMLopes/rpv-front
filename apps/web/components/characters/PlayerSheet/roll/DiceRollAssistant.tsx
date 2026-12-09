"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import {
    resolveAttackRollTotal,
    resolveAttackThenDamageTotal,
    resolveD20TestTotal,
    resolveDamageOnlyTotal,
    resolveHealTotal,
} from "@/lib/roll/buildRollRequest";
import type { D20TestRequest } from "@/lib/roll/rollRequest.types";
import type { RollLogDie, RollLogKind } from "@/lib/sync/events";
import type { RollLogVisibility } from "@/lib/sync/events/rollLog.types";
import { formatModifier } from "@/lib/character/skillModifiers";
import { INSPIRATION_REF } from "@/lib/character/sessionMetaPoints";
import { d20ModeHintKey, d20StepTitleKey } from "@/lib/roll/rollHints";
import {
    pickD20,
    resolvePickMode,
    spendsInspiration,
    type D20RollMode,
} from "@/lib/roll/rollRiders";
import { Button } from "@/components/ui/button";
import { DiceResultStep } from "./DiceResultStep";
import { DiceSelectStep } from "./DiceSelectStep";
import {
    getActiveRollSides,
    getRequestPhase,
    useRollAssistant,
} from "./RollAssistantProvider";
import { selectStoredCharacter, useCharacterStore } from "@/store/useCharacterStore";
import { getSystemRules } from "@/lib/character/systemRules";
import {
    suggestDeathSaveOutcome,
    type DeathSaveOutcome,
} from "@/lib/character/vitality";
import { cn } from "@/lib/utils";

type DiceRollAssistantProps = {
    onDismiss: () => void;
};

const BASE_D20_ROLL_MODES: D20RollMode[] = [
    "normal",
    "advantage",
    "disadvantage",
];

const DEATH_SAVE_OUTCOMES: DeathSaveOutcome[] = [
    "success",
    "failure",
    "critical_failure",
    "critical_success",
];

export function DiceRollAssistant({ onDismiss }: DiceRollAssistantProps) {
    const t = useTranslations("playerSheet.roll");
    const tCombat = useTranslations("playerSheet.combat");
    const tVitality = useTranslations("playerSheet.vitality");
    const tInspiration = useTranslations("playerSheet.inspiration");
    const applyVitalityChange = useCharacterStore(
        (state) => state.applyVitalityChange
    );
    const setCharacterSession = useCharacterStore(
        (state) => state.setCharacterSession
    );
    const recordRollLog = useCharacterStore((state) => state.recordRollLog);
    const getResolvedStats = useCharacterStore((state) => state.getResolvedStats);
    const {
        state,
        characterId,
        hasInspirationAvailable,
        selectDie,
        submitRollValue,
        setD20RollMode,
    } = useRollAssistant();
    const { mode, request, selectedDie, stepIndex, attackRoll, damageRolls } =
        state;
    const [slotLevel, setSlotLevel] = useState(1);
    const [rollVisibility, setRollVisibility] =
        useState<RollLogVisibility>("party");
    const logRoll = (
        input: Parameters<typeof recordRollLog>[0]
    ): ReturnType<typeof recordRollLog> =>
        recordRollLog({
            ...input,
            visibility: input.visibility ?? rollVisibility,
        });
    const visibilityModes: RollLogVisibility[] = ["party", "private", "gm"];

    useEffect(() => {
        if (request?.kind === "spell_cast") {
            setSlotLevel(request.baseLevel);
        }
    }, [request]);
    const phase = getRequestPhase(state);
    const showAdvantageToggle =
        mode === "request" &&
        (request?.kind === "d20_test" ||
            request?.kind === "attack_then_damage" ||
            request?.kind === "death_save") &&
        state.d20Rolls.length === 0 &&
        state.extraDieRolls.length === 0;

    const rollModes = hasInspirationAvailable
        ? [...BASE_D20_ROLL_MODES, "inspiration" as const]
        : BASE_D20_ROLL_MODES;

    const spendInspirationIfNeeded = () => {
        if (!characterId || !spendsInspiration(state.d20RollMode)) {
            return;
        }

        setCharacterSession(characterId, {
            metaPoints: { [INSPIRATION_REF]: 0 },
        });
        toast(tInspiration("spent"));
    };

    const handleDismiss = () => {
        onDismiss();
    };

    const confirmSpellCast = () => {
        if (request?.kind !== "spell_cast") {
            return;
        }

        setCharacterSession(request.characterId, {
            concentratingOn: {
                slug: request.spellSlug,
                slotLevel,
            },
        });
        const ritualLabel = request.ritual ? tCombat("castAsRitual") : null;
        toast(ritualLabel ? `${request.label} (${ritualLabel})` : request.label);
        handleDismiss();
    };

    const completeManualRoll = (sides: number, value: number) => {
        logRoll({
            characterId: characterId ?? null,
            rollKind: "custom",
            label: `d${sides}`,
            payload: {
                notation: `1d${sides}`,
                dice: [{ sides, result: value, kept: true }],
                total: value,
            },
        });
        toast(t("toastResult", { sides, value }));
        handleDismiss();
    };

    const confirmDeathSave = (outcome: DeathSaveOutcome) => {
        if (request?.kind !== "death_save") {
            return;
        }

        const picked = pickD20(state.d20Rolls, state.d20RollMode);
        const extraSum = state.extraDieRolls.reduce((sum, v) => sum + v, 0);
        const roll = logRoll({
            characterId: request.characterId,
            rollKind: "death_save",
            label: request.label,
            payload: {
                notation: "1d20",
                dice: buildD20DiceEntries(
                    state.d20Rolls,
                    state.d20RollMode,
                    state.extraDice,
                    state.extraDieRolls
                ),
                mode: resolvePickMode(state.d20RollMode),
                total: picked + extraSum,
                extra: { outcome },
            },
        });
        applyVitalityChange(
            request.characterId,
            {
                type: "deathSave",
                outcome,
            },
            { rollLogId: roll.id }
        );
        toast(
            t("contextToast", {
                label: request.label,
                total: outcomeLabel(outcome),
            })
        );
        handleDismiss();
    };

    const outcomeLabel = (outcome: DeathSaveOutcome) => {
        switch (outcome) {
            case "success":
                return tVitality("success");
            case "failure":
                return tVitality("failure");
            case "critical_failure":
                return tVitality("criticalFailure");
            case "critical_success":
                return tVitality("criticalSuccess");
        }
    };

    const handleSelectValue = (value: number) => {
        if (mode === "manual" && selectedDie !== null) {
            completeManualRoll(selectedDie, value);
            return;
        }

        if (mode !== "request" || !request) {
            return;
        }

        if (request.kind === "death_save") {
            const priorPhase = phase;
            submitRollValue(value);
            const nextPhase = getRequestPhase({
                ...state,
                ...appendRollValueForPhase(state, value, priorPhase),
            });

            if (nextPhase?.type === "death_save_outcome") {
                spendInspirationIfNeeded();
            }

            return;
        }

        if (request.kind === "hit_die") {
            const character = selectStoredCharacter(
                useCharacterStore.getState(),
                request.characterId
            );
            const constitution =
                getResolvedStats(request.characterId)?.constitution ?? 10;
            const heal =
                character
                    ? (getSystemRules(character.system).vitality?.hitDieHeal(
                          value,
                          constitution
                      ) ?? Math.max(1, value))
                    : Math.max(1, value);
            const roll = logRoll({
                characterId: request.characterId,
                rollKind: "hit_die",
                label: request.label,
                payload: {
                    notation: `1d${request.die}`,
                    dice: [{ sides: request.die, result: value, kept: true }],
                    ...(heal !== value
                        ? {
                              modifiers: [
                                  { label: "hit_die_bonus", value: heal - value },
                              ],
                          }
                        : {}),
                    total: heal,
                },
            });
            applyVitalityChange(
                request.characterId,
                {
                    type: "spendHitDie",
                    dieRoll: value,
                },
                { rollLogId: roll.id }
            );
            toast(
                tVitality("hitDieToast", {
                    label: request.label,
                    total: heal,
                })
            );
            submitRollValue(value);
            handleDismiss();
            return;
        }

        if (request.kind === "heal") {
            const nextRolls = [...damageRolls, value];

            if (stepIndex + 1 < request.diceCount) {
                submitRollValue(value);
                return;
            }

            const total = resolveHealTotal(request, nextRolls);
            const roll = logRoll({
                characterId: request.characterId,
                rollKind: "heal",
                label: request.label,
                payload: {
                    notation: `${request.diceCount}d${request.die}${request.flat ? formatModifier(request.flat) : ""}`,
                    dice: nextRolls.map((result) => ({
                        sides: request.die,
                        result,
                        kept: true,
                    })),
                    ...(request.flat
                        ? {
                              modifiers: [
                                  { label: "flat", value: request.flat },
                              ],
                          }
                        : {}),
                    total,
                    extra: { healingKind: request.healingKind ?? "hp" },
                },
            });
            if (request.healingKind === "temp_hp") {
                applyVitalityChange(
                    request.characterId,
                    {
                        type: "setTempHp",
                        value: total,
                    },
                    { rollLogId: roll.id }
                );
            } else {
                applyVitalityChange(
                    request.characterId,
                    {
                        type: "heal",
                        amount: total,
                    },
                    { rollLogId: roll.id }
                );
            }
            toast(
                tVitality("healToast", {
                    label: request.label,
                    total,
                })
            );
            submitRollValue(value);
            handleDismiss();
            return;
        }

        if (request.kind === "d20_test") {
            const priorPhase = phase;
            const result = submitRollValue(value);
            if (result === "continue") {
                return;
            }

            const d20Rolls =
                priorPhase?.type === "d20"
                    ? [...state.d20Rolls, value]
                    : state.d20Rolls;
            const extraDieRolls =
                priorPhase?.type === "extra_die"
                    ? [...state.extraDieRolls, value]
                    : state.extraDieRolls;
            const total = resolveD20TestTotal(
                request,
                pickD20(d20Rolls, state.d20RollMode),
                extraDieRolls
            );
            logRoll({
                characterId: characterId ?? null,
                rollKind: resolveD20RollKind(request),
                label: request.label,
                payload: {
                    notation: `1d${request.die}${request.modifier !== 0 ? formatModifier(request.modifier) : ""}`,
                    dice: buildD20DiceEntries(
                        d20Rolls,
                        state.d20RollMode,
                        state.extraDice,
                        extraDieRolls
                    ),
                    ...(request.breakdown && request.breakdown.length > 0
                        ? { modifiers: request.breakdown }
                        : request.modifier !== 0
                          ? {
                                modifiers: [
                                    {
                                        label: "modifier",
                                        value: request.modifier,
                                    },
                                ],
                            }
                          : {}),
                    mode: resolvePickMode(state.d20RollMode),
                    total,
                },
            });
            spendInspirationIfNeeded();
            toast(t("contextToast", { label: request.label, total }));
            handleDismiss();
            return;
        }

        if (request.kind === "attack_then_damage") {
            if (phase?.type === "d20" || phase?.type === "extra_die") {
                const priorPhase = phase;
                submitRollValue(value);
                const nextState = {
                    ...state,
                    ...appendRollValueForPhase(state, value, priorPhase),
                };
                const nextPhase = getRequestPhase(nextState);

                if (nextPhase?.type === "attack_damage") {
                    const attackTotal = resolveAttackRollTotal(
                        request,
                        pickD20(nextState.d20Rolls, state.d20RollMode),
                        nextState.extraDieRolls
                    );
                    logRoll({
                        characterId: characterId ?? null,
                        rollKind: "attack",
                        label: request.label,
                        payload: {
                            notation: `1d${request.attack.die}${request.attack.modifier !== 0 ? formatModifier(request.attack.modifier) : ""}`,
                            dice: buildD20DiceEntries(
                                nextState.d20Rolls,
                                state.d20RollMode,
                                state.extraDice,
                                nextState.extraDieRolls
                            ),
                            ...(request.attack.modifier !== 0
                                ? {
                                      modifiers: [
                                          {
                                              label: "attack",
                                              value: request.attack.modifier,
                                          },
                                      ],
                                  }
                                : {}),
                            mode: resolvePickMode(state.d20RollMode),
                            total: attackTotal,
                        },
                    });
                    spendInspirationIfNeeded();
                }

                return;
            }

            const { attackTotal, damageTotal } = resolveAttackThenDamageTotal(
                request,
                pickD20(state.d20Rolls, state.d20RollMode) ||
                    attackRoll ||
                    value,
                value,
                state.extraDieRolls
            );
            logRoll({
                characterId: characterId ?? null,
                rollKind: "damage",
                label: request.label,
                payload: {
                    ...(request.damage.sides
                        ? {
                              notation: `1d${request.damage.sides}${request.damage.flat ? formatModifier(request.damage.flat) : ""}`,
                          }
                        : {}),
                    dice: request.damage.sides
                        ? [
                              {
                                  sides: request.damage.sides,
                                  result: value,
                                  kept: true,
                              },
                          ]
                        : [],
                    ...(request.damage.flat
                        ? {
                              modifiers: [
                                  { label: "flat", value: request.damage.flat },
                              ],
                          }
                        : {}),
                    total: damageTotal,
                    ...(request.damage.damageType
                        ? { extra: { damageType: request.damage.damageType } }
                        : {}),
                },
            });
            toast(
                t("attackDamageToast", {
                    label: request.label,
                    attackTotal,
                    damageTotal,
                })
            );
            handleDismiss();
            return;
        }

        if (request.kind === "damage_only") {
            const nextRolls = [...damageRolls, value];

            if (stepIndex + 1 < request.steps.length) {
                submitRollValue(value);
                return;
            }

            const total = resolveDamageOnlyTotal(request.steps, nextRolls);
            const damageDice: RollLogDie[] = [];
            let flatSum = 0;
            request.steps.forEach((step, idx) => {
                if (step.sides != null) {
                    damageDice.push({
                        sides: step.sides,
                        result: nextRolls[idx] ?? 0,
                        kept: true,
                    });
                }
                if (step.flat) {
                    flatSum += step.flat;
                }
            });
            logRoll({
                characterId: characterId ?? null,
                rollKind: "damage",
                label: request.label,
                payload: {
                    dice: damageDice,
                    ...(flatSum !== 0
                        ? { modifiers: [{ label: "flat", value: flatSum }] }
                        : {}),
                    total,
                    ...(request.saveDc !== undefined
                        ? {
                              extra: {
                                  saveDc: request.saveDc,
                                  ...(request.saveAbility
                                      ? { saveAbility: request.saveAbility }
                                      : {}),
                              },
                          }
                        : {}),
                },
            });
            toast(
                t("damageOnlyToast", {
                    label: request.label,
                    total,
                })
            );
            handleDismiss();
        }
    };

    const panelTitle = (() => {
        if (mode === "request" && request) {
            if (request.kind === "spell_cast") {
                return request.label;
            }

            if (phase?.type === "death_save_outcome") {
                return tVitality("outcomeTitle");
            }

            if (phase?.type === "extra_die") {
                return t("extraDieStepTitle", {
                    label: request.label,
                    sides: phase.sides,
                });
            }

            if (request.kind === "d20_test" || request.kind === "death_save") {
                const modifier =
                    request.kind === "d20_test"
                        ? formatModifier(request.modifier)
                        : formatModifier(0);
                if (phase?.type === "d20") {
                    const titleKey = d20StepTitleKey(
                        state.d20RollMode,
                        "test",
                        phase.of
                    );
                    if (phase.of > 1) {
                        return t(titleKey, {
                            label: request.label,
                            modifier,
                            index: phase.index + 1,
                            of: phase.of,
                        });
                    }

                    return t(titleKey, {
                        label: request.label,
                        modifier,
                    });
                }

                return t("contextTitle", {
                    label: request.label,
                    modifier,
                });
            }

            if (request.kind === "hit_die") {
                return t("damageOnlyStepTitle", {
                    label: request.label,
                    index: 1,
                    total: 1,
                    sides: request.die,
                });
            }

            if (request.kind === "heal" && phase?.type === "heal") {
                return t("damageOnlyStepTitle", {
                    label: request.label,
                    index: phase.index + 1,
                    total: phase.of,
                    sides: request.die,
                });
            }

            if (request.kind === "attack_then_damage") {
                if (phase?.type === "d20") {
                    const modifier = formatModifier(request.attack.modifier);
                    const titleKey = d20StepTitleKey(
                        state.d20RollMode,
                        "attack",
                        phase.of
                    );
                    if (phase.of > 1) {
                        return t(titleKey, {
                            label: request.label,
                            modifier,
                            index: phase.index + 1,
                            of: phase.of,
                        });
                    }

                    return t(titleKey, {
                        label: request.label,
                        modifier,
                    });
                }

                return t("damageStepTitle", {
                    label: request.label,
                    sides: request.damage.sides ?? 6,
                });
            }

            if (request.kind === "damage_only") {
                const saveDcLabel =
                    request.saveDc !== undefined && stepIndex === 0
                        ? ` (${t("saveDcLabel", { dc: request.saveDc })})`
                        : "";

                return `${t("damageOnlyStepTitle", {
                    label: request.label,
                    index: stepIndex + 1,
                    total: request.steps.length,
                    sides: request.steps[stepIndex]?.sides ?? 6,
                })}${saveDcLabel}`;
            }
        }

        return selectedDie === null
            ? t("selectDie")
            : t("pickResult", { sides: selectedDie });
    })();

    const showDieSelection = mode === "manual" && selectedDie === null;
    const resultSides = getActiveRollSides(state);
    const showResultStep =
        mode === "request" || (mode === "manual" && selectedDie !== null);
    const extraTotal = state.extraDieRolls.reduce(
        (sum, value) => sum + value,
        0
    );
    const suggestedOutcome =
        request?.kind === "death_save" && phase?.type === "death_save_outcome"
            ? suggestDeathSaveOutcome(
                  pickD20(state.d20Rolls, state.d20RollMode),
                  extraTotal
              )
            : null;

    return (
        <div className="flex flex-col gap-3">
            <p className="text-center text-sm font-medium sm:text-left">
                {panelTitle}
            </p>
            <div
                role="group"
                aria-label={t("visibilityMode")}
                className="flex flex-wrap justify-center gap-1 sm:justify-start"
            >
                {visibilityModes.map((entry) => (
                    <Button
                        key={entry}
                        type="button"
                        size="sm"
                        className="min-h-11 sm:min-h-9"
                        variant={rollVisibility === entry ? "default" : "outline"}
                        aria-pressed={rollVisibility === entry}
                        onClick={() => setRollVisibility(entry)}
                    >
                        {entry === "party"
                            ? t("visibilityParty")
                            : entry === "private"
                              ? t("visibilityPrivate")
                              : t("visibilityGm")}
                    </Button>
                ))}
            </div>
            {showAdvantageToggle ? (
                <div className="flex flex-col gap-1.5">
                    <div
                        role="group"
                        aria-label={t("advantageMode")}
                        className="flex flex-wrap justify-center gap-1 sm:justify-start"
                    >
                        {rollModes.map((entry) => (
                            <Button
                                key={entry}
                                type="button"
                                size="sm"
                                className="min-h-11 sm:min-h-9"
                                variant={
                                    state.d20RollMode === entry
                                        ? "default"
                                        : "outline"
                                }
                                aria-pressed={state.d20RollMode === entry}
                                onClick={() => setD20RollMode(entry)}
                            >
                                {t(entry)}
                            </Button>
                        ))}
                    </div>
                    <p className="text-center text-xs text-muted-foreground sm:text-left">
                        {t(d20ModeHintKey(state.d20RollMode))}
                    </p>
                </div>
            ) : null}
            {showDieSelection ? (
                <DiceSelectStep onSelectDie={selectDie} />
            ) : null}
            {showResultStep && resultSides !== null ? (
                <DiceResultStep
                    sides={resultSides}
                    onSelectValue={handleSelectValue}
                />
            ) : null}
            {request?.kind === "spell_cast" ? (
                <div className="flex flex-col gap-2">
                    <label className="flex items-center justify-between gap-2 text-sm">
                        <span>{tCombat("upcastSlot")}</span>
                        <select
                            className="rounded-md border bg-muted px-2 py-1 text-sm text-muted-foreground"
                            value={slotLevel}
                            aria-label={tCombat("upcastSlot")}
                            onChange={(event) =>
                                setSlotLevel(Number(event.target.value))
                            }
                        >
                            {Array.from(
                                {
                                    length:
                                        request.maxLevel - request.baseLevel + 1,
                                },
                                (_, index) => request.baseLevel + index
                            ).map((level) => (
                                <option key={level} value={level}>
                                    {tCombat("slotLevel", { level })}
                                </option>
                            ))}
                        </select>
                    </label>
                    <Button type="button" onClick={confirmSpellCast}>
                        {t("confirmCast")}
                    </Button>
                </div>
            ) : null}
            {phase?.type === "death_save_outcome" ? (
                <div className="flex flex-col gap-2">
                    {DEATH_SAVE_OUTCOMES.map((outcome) => (
                        <Button
                            key={outcome}
                            type="button"
                            variant={
                                outcome === suggestedOutcome
                                    ? "default"
                                    : "outline"
                            }
                            className={cn(
                                "justify-between",
                                outcome === suggestedOutcome && "ring-2"
                            )}
                            onClick={() => confirmDeathSave(outcome)}
                        >
                            <span>{outcomeLabel(outcome)}</span>
                            {outcome === suggestedOutcome ? (
                                <span className="text-xs opacity-80">
                                    {tVitality("suggested")}
                                </span>
                            ) : null}
                        </Button>
                    ))}
                </div>
            ) : null}
        </div>
    );
}

function appendRollValueForPhase(
    state: {
        d20Rolls: number[];
        extraDieRolls: number[];
    },
    value: number,
    phase: ReturnType<typeof getRequestPhase>
): Pick<typeof state, "d20Rolls" | "extraDieRolls"> {
    if (phase?.type === "d20") {
        return {
            d20Rolls: [...state.d20Rolls, value],
            extraDieRolls: state.extraDieRolls,
        };
    }

    if (phase?.type === "extra_die") {
        return {
            d20Rolls: state.d20Rolls,
            extraDieRolls: [...state.extraDieRolls, value],
        };
    }

    return {
        d20Rolls: state.d20Rolls,
        extraDieRolls: state.extraDieRolls,
    };
}

function buildD20DiceEntries(
    d20Rolls: number[],
    mode: D20RollMode,
    extraDice: number[],
    extraDieRolls: number[]
): RollLogDie[] {
    const picked = pickD20(d20Rolls, mode);
    let keptMarked = false;
    const dice: RollLogDie[] = d20Rolls.map((result) => {
        const kept = !keptMarked && result === picked;
        if (kept) {
            keptMarked = true;
        }
        return { sides: 20, result, kept };
    });

    extraDieRolls.forEach((result, index) => {
        dice.push({
            sides: extraDice[index] ?? 4,
            result,
            kept: true,
        });
    });

    return dice;
}

function resolveD20RollKind(request: D20TestRequest): RollLogKind {
    if (request.id.includes("initiative")) {
        return "initiative";
    }
    if (request.appliesTo === "save") {
        return "save";
    }
    if (request.appliesTo === "attack") {
        return "attack";
    }
    if (request.appliesTo === "ability_check") {
        return "check";
    }
    return "custom";
}
