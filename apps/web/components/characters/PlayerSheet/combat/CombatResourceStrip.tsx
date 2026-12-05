"use client";

import { useMemo } from "react";
import { useTranslations } from "next-intl";
import { FaMinus, FaPlus } from "react-icons/fa6";
import {
    canAdjustCombatResource,
    isSlotDisplay,
    listCombatResources,
    type CombatResourceEntry,
} from "@/lib/character/combatResources";
import { formatResourceRefLabel } from "@/lib/character/resourceLabels";
import type { StoredCharacter } from "@/lib/character/storedCharacter";
import { useCharacterStore } from "@/store/useCharacterStore";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { sheetInset } from "../playerSheetSurfaces";
import { SessionAdvantageControl } from "./SessionAdvantageControl";
import { useSheetCapabilities } from "../SheetAccess";

type CombatResourceStripProps = {
    stored: StoredCharacter;
    className?: string;
};

export function CombatResourceStrip({
    stored,
    className,
}: CombatResourceStripProps) {
    const t = useTranslations("playerSheet");
    const tResources = useTranslations("classResources");
    const updateResource = useCharacterStore((state) => state.updateResource);
    const { canEditResources } = useSheetCapabilities();

    const entries = useMemo(
        () => listCombatResources(stored.grants ?? [], stored.resources),
        [stored.grants, stored.resources]
    );

    const compactEntries = useMemo(() => {
        const slots = entries.filter(
            (entry) =>
                isSlotDisplay(entry) || entry.ref.startsWith("spell-slots-")
        );
        const other = entries.filter(
            (entry) =>
                !isSlotDisplay(entry) && !entry.ref.startsWith("spell-slots-")
        );
        return [...other, ...slots];
    }, [entries]);

    const adjust = (entry: CombatResourceEntry, delta: number) => {
        if (!canAdjustCombatResource(entry, delta)) {
            return;
        }
        const storeCurrent = stored.resources[entry.ref] ?? 0;
        const next = entry.current + delta;
        const actualDelta = next - storeCurrent;
        if (actualDelta !== 0) {
            updateResource(stored.id, entry.ref, actualDelta);
        }
    };

    return (
        <div
            className={cn(
                "sticky top-[var(--sheet-sticky-offset,0px)] z-[9] flex flex-col gap-2 rounded-xl border border-border/60 bg-background/95 p-2 backdrop-blur",
                className
            )}
            aria-label={t("combatMode.resourceStripLabel")}
            data-testid="combat-resource-strip"
        >
            {canEditResources ? <SessionAdvantageControl /> : null}
            {compactEntries.length > 0 ? (
                <ul className="flex gap-2 overflow-x-auto pb-0.5">
                    {compactEntries.map((entry) => {
                        const displayLabel = formatResourceRefLabel(
                            entry.ref,
                            (key) => tResources(key),
                            (key) => tResources.has(key)
                        );
                        const shortLabel =
                            entry.spellLevel !== undefined
                                ? t("spellLevel", { level: entry.spellLevel })
                                : displayLabel;

                        return (
                            <li
                                key={entry.ref}
                                className={cn(
                                    "flex shrink-0 items-center gap-1 rounded-lg px-2 py-1",
                                    sheetInset
                                )}
                            >
                                <div className="min-w-0">
                                    <p className="max-w-[7rem] truncate text-xs font-semibold">
                                        {shortLabel}
                                    </p>
                                    <p className="text-xs tabular-nums text-muted-foreground">
                                        {entry.current}/{entry.max}
                                    </p>
                                </div>
                                <Button
                                    type="button"
                                    variant="ghost"
                                    size="icon"
                                    className="size-11 shrink-0"
                                    disabled={
                                        !canEditResources ||
                                        !canAdjustCombatResource(entry, -1)
                                    }
                                    aria-label={`${displayLabel} −`}
                                    onClick={() => adjust(entry, -1)}
                                >
                                    <FaMinus className="size-3" />
                                </Button>
                                <Button
                                    type="button"
                                    variant="ghost"
                                    size="icon"
                                    className="size-11 shrink-0"
                                    disabled={
                                        !canEditResources ||
                                        !canAdjustCombatResource(entry, 1)
                                    }
                                    aria-label={`${displayLabel} +`}
                                    onClick={() => adjust(entry, 1)}
                                >
                                    <FaPlus className="size-3" />
                                </Button>
                            </li>
                        );
                    })}
                </ul>
            ) : null}
        </div>
    );
}
