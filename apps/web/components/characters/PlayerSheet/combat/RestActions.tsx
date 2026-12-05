"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import type { RestKind } from "@/lib/character/applyRest";
import {
    listShortRestRecoveries,
    type ShortRestRecovery,
} from "@/lib/character/combatResources";
import type { StoredCharacter } from "@/lib/character/storedCharacter";
import { useCharacterStore } from "@/store/useCharacterStore";
import { SHEET_FIND_ANCHORS } from "@/lib/character/sheetFind";
import { OverviewPanel } from "../overview/OverviewPanel";
import { HitDiceControl } from "./HitDiceControl";
import { ShortRestModal } from "./ShortRestModal";
import { useSheetCapabilities } from "../SheetAccess";

type RestActionsProps = {
    stored: StoredCharacter;
};

export function RestActions({ stored }: RestActionsProps) {
    const t = useTranslations("playerSheet.combat");
    const applyRest = useCharacterStore((state) => state.applyRest);
    const [shortRestOpen, setShortRestOpen] = useState(false);
    const [recoveries, setRecoveries] = useState<ShortRestRecovery[]>([]);
    const { canRest } = useSheetCapabilities();

    const rest = (kind: RestKind) => {
        if (kind === "short_rest") {
            setRecoveries(
                listShortRestRecoveries(stored.grants ?? [], stored.resources)
            );
            applyRest(stored.id, "short_rest");
            setShortRestOpen(true);
            return;
        }

        applyRest(stored.id, kind);
    };

    if (!canRest) return null;

    return (
        <OverviewPanel
            id={SHEET_FIND_ANCHORS.rest}
            title={t("rest")}
            headerAction={
                <HitDiceControl
                    stored={stored}
                    showSpend={false}
                    className="shrink-0 text-right"
                />
            }
        >
            <div className="flex gap-2">
                <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    className="h-8 min-w-0 flex-1"
                    onClick={() => rest("short_rest")}
                >
                    {t("shortRest")}
                </Button>
                <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    className="h-8 min-w-0 flex-1"
                    onClick={() => rest("long_rest")}
                >
                    {t("longRest")}
                </Button>
            </div>
            <ShortRestModal
                stored={stored}
                recoveries={recoveries}
                open={shortRestOpen}
                onOpenChange={setShortRestOpen}
            />
        </OverviewPanel>
    );
}
