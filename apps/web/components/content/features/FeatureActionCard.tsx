"use client";

import { useMemo } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { FaMinus, FaPlus } from "react-icons/fa6";
import type { DisplayAction } from "@/lib/character/actionDisplay";
import { buildFeatureContentModel } from "@/lib/content/buildFeatureContentModel";
import type { ContentUseActionSpec } from "@/lib/content/contentDetail.types";
import { ContentActionCard } from "@/components/content/ContentActionCard";
import { Button } from "@/components/ui/button";
import { useCharacterStore } from "@/store/useCharacterStore";

type FeatureActionCardProps = {
    action: DisplayAction;
    characterId: string;
    costLabel?: string;
    sourceLabel: string;
    hideShortDescription?: boolean;
};

export function FeatureActionCard({
    action,
    characterId,
    costLabel,
    sourceLabel,
    hideShortDescription,
}: FeatureActionCardProps) {
    const tContentDetail = useTranslations("contentDetail");
    const tCombat = useTranslations("playerSheet.combat");
    const updateResource = useCharacterStore((state) => state.updateResource);

    const isPassive = action.actionCost === "passive";
    const resource = action.resource;
    const resourceLabel =
        resource?.current != null && resource.max != null
            ? `${resource.current}/${resource.max}`
            : undefined;
    const { summary, detail } = useMemo(
        () =>
            buildFeatureContentModel({
                id: action.id,
                title: action.title,
                description: action.description,
                sourceLabel,
                costLabel,
                resourceLabel,
                useLabel: isPassive ? undefined : tCombat("use"),
                depleted: action.availability === "depleted",
            }),
        [
            action.availability,
            action.description,
            action.id,
            action.title,
            costLabel,
            isPassive,
            resourceLabel,
            sourceLabel,
            tCombat,
        ]
    );

    const adjustResource = (delta: number) => {
        if (!resource) {
            return;
        }
        const current = resource.current ?? 0;
        const max = resource.max ?? Number.POSITIVE_INFINITY;
        const next = current + delta;
        if (next < 0 || next > max) {
            return;
        }
        updateResource(characterId, resource.ref, delta);
    };

    const handleUse = (useAction: ContentUseActionSpec) => {
        if (useAction.kind !== "cast") {
            return;
        }
        if (resource && (resource.current ?? 0) > 0) {
            updateResource(characterId, resource.ref, -1);
        }
        toast(action.title);
    };

    const afterContent =
        resource && resource.max != null ? (
            <div className="flex items-center justify-end gap-1">
                <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="size-11"
                    disabled={(resource.current ?? 0) <= 0}
                    aria-label={`${resource.label} −`}
                    onClick={() => adjustResource(-1)}
                >
                    <FaMinus className="size-3" />
                </Button>
                <span className="min-w-[3rem] text-center text-xs tabular-nums">
                    {resource.current ?? 0}/{resource.max}
                </span>
                <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="size-11"
                    disabled={(resource.current ?? 0) >= (resource.max ?? 0)}
                    aria-label={`${resource.label} +`}
                    onClick={() => adjustResource(1)}
                >
                    <FaPlus className="size-3" />
                </Button>
            </div>
        ) : undefined;

    return (
        <ContentActionCard
            summary={summary}
            detail={detail}
            expandLabel={tContentDetail("expand", { title: action.title })}
            onUse={handleUse}
            hideShortDescription={hideShortDescription}
            afterContent={afterContent}
        />
    );
}
