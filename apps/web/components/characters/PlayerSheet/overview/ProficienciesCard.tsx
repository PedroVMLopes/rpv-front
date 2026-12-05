"use client";

import { useTranslations } from "next-intl";
import type { StoredCharacter } from "@/lib/character/storedCharacter";
import { OtherProficienciesSection } from "./OtherProficienciesSection";
import { SHEET_FIND_ANCHORS } from "@/lib/character/sheetFind";
import { OverviewPanel } from "./OverviewPanel";

type ProficienciesCardProps = {
    stored: StoredCharacter;
};

export function ProficienciesCard({ stored }: ProficienciesCardProps) {
    const t = useTranslations("playerSheet");

    return (
        <OverviewPanel
            id={SHEET_FIND_ANCHORS.proficiencies}
            title={t("proficienciesCardTitle")}
        >
            <OtherProficienciesSection stored={stored} />
        </OverviewPanel>
    );
}
