"use client";

import { Check, Maximize2 } from "lucide-react";
import { useTranslations } from "next-intl";
import type { CatalogSelectionEntry } from "@/lib/character/creation/catalogSelection.types";
import { formatCatalogCardFact } from "@/lib/character/creation/catalogCardFact";
import { selectionCardClassName } from "@/components/characters/creation/PressableSelectionCard";
import { cn } from "@/lib/utils";

type CatalogSelectionCardProps = {
    entry: CatalogSelectionEntry;
    selected: boolean;
    disabled?: boolean;
    onSelect: () => void;
    onOpen: () => void;
};

export function CatalogSelectionCard({
    entry,
    selected,
    disabled = false,
    onSelect,
    onOpen,
}: CatalogSelectionCardProps) {
    const t = useTranslations("characterCreation.selection");
    const fact = formatCatalogCardFact(entry);

    return (
        <div
            data-testid={`catalog-card-${entry.slug}`}
            data-selected={selected ? "true" : "false"}
            className={cn(
                "flex items-stretch gap-1",
                selectionCardClassName(selected, disabled)
            )}
        >
            <button
                type="button"
                disabled={disabled}
                aria-pressed={selected}
                onClick={onSelect}
                className="flex min-w-0 flex-1 flex-col gap-1 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
                <span className="inline-flex min-w-0 items-center gap-1.5">
                    {selected ? (
                        <Check
                            className="size-4 shrink-0 text-primary"
                            aria-hidden
                        />
                    ) : null}
                    <span className="min-w-0 flex-1 font-serif text-base font-semibold leading-tight">
                        {entry.title}
                    </span>
                    {selected ? (
                        <span className="sr-only">{t("selectedSeal")}</span>
                    ) : null}
                </span>
                {fact ? (
                    <span className="line-clamp-1 text-xs leading-snug text-muted-foreground">
                        {fact}
                    </span>
                ) : null}
                {entry.optionsSummary ? (
                    <span className="line-clamp-2 text-xs leading-snug text-muted-foreground">
                        {entry.optionsSummary}
                    </span>
                ) : null}
            </button>
            <button
                type="button"
                disabled={disabled}
                data-testid={`catalog-expand-${entry.slug}`}
                aria-label={t("expandDetails")}
                onClick={onOpen}
                className="flex size-11 shrink-0 items-center justify-center rounded-lg outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
            >
                <Maximize2 className="size-4" aria-hidden />
            </button>
        </div>
    );
}
