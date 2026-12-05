"use client";

import { Dices } from "lucide-react";
import { useTranslations } from "next-intl";
import { FaShieldHalved } from "react-icons/fa6";
import { HitPointsControl } from "@/components/characters/HitPointsControl";
import { formatModifier } from "@/lib/character/skillModifiers";
import { buildInitiativeRollRequest } from "@/lib/roll/buildRollRequest";
import { cn } from "@/lib/utils";
import { useOptionalRollAssistant } from "./roll/RollAssistantProvider";

export type CombatStatsBlockProps = {
    characterId: string;
    ac: number;
    initiative: number;
    walkSpeed: number | undefined;
    proficiencyBonus?: number;
    className?: string;
};

export function CombatStatsBlock({
    characterId,
    ac,
    initiative,
    walkSpeed,
    proficiencyBonus,
    className,
}: CombatStatsBlockProps) {
    const t = useTranslations("playerSheet");
    const tCharacter = useTranslations("character");
    const tCombat = useTranslations("combat");
    const tRoll = useTranslations("playerSheet.roll");
    const rollAssistant = useOptionalRollAssistant();

    const initiativeLabel = formatModifier(initiative);
    const initiativeName = tCharacter("initiative");
    const initiativeClassName =
        "flex min-h-11 min-w-0 flex-1 flex-row items-center justify-center gap-1 rounded-2xl border border-border/50 bg-card px-3 py-2 text-card-foreground sm:min-w-16 sm:flex-none sm:border-3";

    return (
        <div
            className={cn(
                "flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:items-stretch",
                className
            )}
        >
            <div className="flex w-full flex-col justify-center gap-2 sm:w-auto">
                <div className="flex w-full flex-wrap items-stretch gap-2">
                    <div
                        className="flex min-h-11 min-w-0 flex-1 flex-row items-center justify-center gap-1 rounded-2xl border border-border/50 bg-card px-3 py-2 text-card-foreground sm:min-w-16 sm:flex-none sm:border-3"
                        aria-label={`${tCombat("ac")} ${ac}`}
                    >
                        <FaShieldHalved className="size-4 shrink-0" aria-hidden />
                        <span className="font-bold tabular-nums">{ac}</span>
                    </div>

                    {rollAssistant ? (
                        <button
                            type="button"
                            className={initiativeClassName}
                            aria-label={tRoll("rollAction", {
                                label: initiativeName,
                            })}
                            onClick={() =>
                                rollAssistant.openRollRequest(
                                    buildInitiativeRollRequest(
                                        initiativeName,
                                        initiative
                                    )
                                )
                            }
                        >
                            <span className="text-sm font-semibold font-serif">
                                {initiativeName}
                            </span>
                            <span className="font-bold tabular-nums">
                                {initiativeLabel}
                            </span>
                            <Dices
                                className="size-3.5 shrink-0 opacity-70"
                                aria-hidden
                            />
                        </button>
                    ) : (
                        <div
                            className={initiativeClassName}
                            aria-label={`${initiativeName} ${initiativeLabel}`}
                        >
                            <span className="text-sm font-semibold font-serif">
                                {initiativeName}
                            </span>
                            <span className="font-bold tabular-nums">
                                {initiativeLabel}
                            </span>
                        </div>
                    )}

                    {proficiencyBonus !== undefined ? (
                        <div
                            className="flex min-h-11 min-w-0 flex-1 flex-row items-center justify-center gap-1 rounded-2xl border border-border/50 bg-card px-3 py-2 text-card-foreground sm:min-w-16 sm:flex-none sm:border-3"
                            aria-label={`${tCharacter("proficiencyBonus")} ${formatModifier(proficiencyBonus)}`}
                        >
                            <span className="text-sm font-semibold font-serif">
                                {t("pb")}
                            </span>
                            <span className="font-bold tabular-nums">
                                {formatModifier(proficiencyBonus)}
                            </span>
                        </div>
                    ) : null}
                </div>

                {walkSpeed !== undefined ? (
                    <div
                        className="flex min-h-11 w-full flex-row items-center justify-center gap-1 rounded-2xl border border-border/50 bg-card px-3 py-2 text-card-foreground sm:border-3"
                        aria-label={`${t("speed")} ${t("speedValue", { speed: walkSpeed })}`}
                    >
                        <span className="text-sm font-semibold font-serif">
                            {t("speed")}
                        </span>
                        <span className="font-bold tabular-nums">
                            {t("speedValue", { speed: walkSpeed })}
                        </span>
                    </div>
                ) : null}
            </div>

            <HitPointsControl
                characterId={characterId}
                className="w-full sm:w-auto"
            />
        </div>
    );
}
