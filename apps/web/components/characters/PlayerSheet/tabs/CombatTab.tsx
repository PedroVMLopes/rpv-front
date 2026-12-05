"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import type { StoredCharacter } from "@/lib/character/storedCharacter";
import { useSheetFindRequest } from "../find/SheetFindProvider";
import { AttacksActionsPanel } from "../combat/AttacksActionsPanel";
import { CastingStatsPanel } from "../combat/CastingStatsPanel";
import { ClassResourcesPanel } from "../combat/ClassResourcesPanel";
import { CombatResourceStrip } from "../combat/CombatResourceStrip";
import { DefenseSavesPanel } from "../combat/DefenseSavesPanel";
import { ConditionsPanel } from "../combat/ConditionsPanel";
import { DamageAffinityPanel } from "../combat/DamageAffinityPanel";
import { CombatRemindersPanel } from "../combat/CombatRemindersPanel";
import { RestActions } from "../combat/RestActions";

type CombatTabProps = {
    stored: StoredCharacter;
    combatMode?: boolean;
};

export function CombatTab({ stored, combatMode = false }: CombatTabProps) {
    const t = useTranslations("playerSheet");
    const request = useSheetFindRequest();
    const [moreOpen, setMoreOpen] = useState(false);
    const [appliedFindToken, setAppliedFindToken] = useState<number | null>(
        null
    );

    const openingMore =
        request !== null &&
        appliedFindToken !== request.token &&
        request.target.tab === "combat" &&
        Boolean(request.target.revealCombatMore);

    if (request && appliedFindToken !== request.token) {
        setAppliedFindToken(request.token);
        if (openingMore && !moreOpen) {
            setMoreOpen(true);
        }
    }

    const morePanelsOpen = moreOpen || openingMore;

    if (combatMode) {
        return (
            <div className="flex flex-col gap-4">
                <CombatResourceStrip stored={stored} className="md:static" />
                <AttacksActionsPanel stored={stored} />
                <DefenseSavesPanel stored={stored} />
                <ConditionsPanel stored={stored} />
                <details
                    className="group rounded-xl border border-border/60 px-3 py-2"
                    open={morePanelsOpen}
                    onToggle={(event) => {
                        setMoreOpen(event.currentTarget.open);
                    }}
                >
                    <summary className="cursor-pointer list-none text-sm font-semibold marker:content-none [&::-webkit-details-marker]:hidden">
                        <span className="underline-offset-2 group-open:underline">
                            {t("combatMode.morePanels")}
                        </span>
                    </summary>
                    <div className="mt-3 flex flex-col gap-4">
                        {/* Full resource panels kept for detailed slot toggles. */}
                        <ClassResourcesPanel stored={stored} />
                        <CastingStatsPanel stored={stored} />
                        <RestActions stored={stored} />
                        <DamageAffinityPanel stored={stored} />
                        <CombatRemindersPanel stored={stored} />
                    </div>
                </details>
            </div>
        );
    }

    return (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1.4fr_1fr] lg:gap-6">
            <div className="flex min-w-0 flex-col gap-4">
                <AttacksActionsPanel stored={stored} />
            </div>
            <div className="flex min-w-0 flex-col gap-4">
                {/* Mobile single-column order: actions (left/above) → resources →
                    defense/conditions → casting → rest → affinity/reminders. */}
                <ClassResourcesPanel stored={stored} />
                <DefenseSavesPanel stored={stored} />
                <ConditionsPanel stored={stored} />
                <CastingStatsPanel stored={stored} />
                <RestActions stored={stored} />
                <DamageAffinityPanel stored={stored} />
                <CombatRemindersPanel stored={stored} />
            </div>
        </div>
    );
}
