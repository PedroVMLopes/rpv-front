"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import type { ContentDetailModel } from "@/lib/content/contentDetail.types";
import type { ExclusiveBranchSummary } from "@/lib/character/buildExclusiveBranchSummaries";
import { ContentDetailModal } from "@/components/content/ContentDetailModal";
import { CreationChoiceRow } from "@/components/characters/creation/CreationChoiceRow";
import { cn } from "@/lib/utils";

type ExclusiveBranchChoiceProps = {
    groupKey: string;
    groupLabel: string;
    sourceLabel: string;
    branches: ExclusiveBranchSummary[];
    selectedBranchId: string;
    onSelect: (branchId: string) => void;
    focusKey?: string;
};

export function ExclusiveBranchChoice({
    groupKey,
    groupLabel,
    sourceLabel,
    branches,
    selectedBranchId,
    onSelect,
    focusKey,
}: ExclusiveBranchChoiceProps) {
    const t = useTranslations("characterCreation");
    const tEquip = useTranslations("startingEquipment");
    const [detailModel, setDetailModel] = useState<ContentDetailModel | null>(
        null
    );
    const isFocused = focusKey === groupKey;

    function openBranchDetail(branch: ExclusiveBranchSummary) {
        setDetailModel({
            id: `${groupKey}:${branch.branchId}`,
            kind: "item",
            title: branch.label,
            sections: [
                {
                    rows: [
                        {
                            labelKey: "contents",
                            value:
                                branch.detailLines.length > 0
                                    ? branch.detailLines.join(", ")
                                    : branch.summary,
                        },
                    ],
                },
            ],
            description:
                branch.detailLines.length > 0
                    ? branch.detailLines.join("\n")
                    : branch.summary,
        });
    }

    return (
        <section
            data-focus-key={groupKey}
            data-testid={`exclusive-choice-${groupKey}`}
            className={cn(
                "flex flex-col gap-3 rounded-lg",
                isFocused && "ring-2 ring-primary ring-offset-2"
            )}
        >
            <h3 className="text-sm font-semibold">
                {tEquip("exclusiveTitle")}{" "}
                <span className="font-normal text-muted-foreground">
                    ({sourceLabel})
                </span>
                {groupLabel ? (
                    <span className="mt-0.5 block text-xs font-normal text-muted-foreground">
                        {groupLabel}
                    </span>
                ) : null}
            </h3>
            <div className="flex flex-col gap-3 md:grid md:grid-cols-2 md:gap-4">
                {branches.map((branch) => {
                    const isSelected = branch.branchId === selectedBranchId;

                    return (
                        <CreationChoiceRow
                            key={branch.branchId}
                            testId={`exclusive-branch-${branch.branchId}`}
                            selected={isSelected}
                            title={branch.label}
                            meta={branch.summary}
                            expandLabel={t("selection.expandDetails")}
                            onSelect={() => {
                                if (isSelected) {
                                    onSelect("");
                                    return;
                                }
                                onSelect(branch.branchId);
                            }}
                            onExpand={() => openBranchDetail(branch)}
                        />
                    );
                })}
            </div>

            {detailModel ? (
                <ContentDetailModal
                    model={detailModel}
                    open
                    onOpenChange={(open) => {
                        if (!open) {
                            setDetailModel(null);
                        }
                    }}
                />
            ) : null}
        </section>
    );
}
