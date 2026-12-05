"use client";

import { useTranslations } from "next-intl";
import type { D20RollMode } from "@/lib/roll/rollRiders";
import { cn } from "@/lib/utils";
import { useRollAssistant } from "../roll/RollAssistantProvider";
import { sheetInset } from "../playerSheetSurfaces";

const MODES: D20RollMode[] = ["normal", "advantage", "disadvantage"];

export function SessionAdvantageControl() {
    const t = useTranslations("playerSheet.roll");
    const { sessionD20RollMode, setD20RollMode, hasInspirationAvailable } =
        useRollAssistant();

    const modes: D20RollMode[] = hasInspirationAvailable
        ? [...MODES, "inspiration"]
        : MODES;

    return (
        <div
            className={cn("flex flex-wrap gap-1 rounded-lg p-1", sheetInset)}
            role="group"
            aria-label={t("advantageMode")}
            data-testid="session-advantage-control"
        >
            {modes.map((mode) => {
                const pressed = sessionD20RollMode === mode;
                return (
                    <button
                        key={mode}
                        type="button"
                        aria-pressed={pressed}
                        className={cn(
                            "min-h-11 rounded-lg px-3 py-2 text-sm font-medium transition-colors",
                            pressed
                                ? "border border-card-foreground/10 bg-card text-card-foreground shadow-sm"
                                : "text-card-foreground/60 hover:text-card-foreground"
                        )}
                        onClick={() => setD20RollMode(mode)}
                    >
                        {t(mode)}
                    </button>
                );
            })}
        </div>
    );
}
