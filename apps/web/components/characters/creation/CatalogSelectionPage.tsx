"use client";

import { useMemo, useState } from "react";
import { useWatch, type UseFormReturn } from "react-hook-form";
import type { Locale } from "@rpv/domain";
import type { ModifierSource } from "@rpv/domain";
import type {
    CatalogFormField,
    CatalogSelectionContext,
    CatalogSelectionEntry,
    CatalogSelectionKind,
} from "@/lib/character/creation/catalogSelection.types";
import { getCatalogSelectionKindForField } from "@/lib/character/creation/catalogSelection.types";
import { buildCatalogDetailModel } from "@/lib/character/creation/buildCatalogDetailModel";
import { getCatalogSelectionSource } from "@/lib/character/creation/sources";
import { useTranslations } from "next-intl";
import { CatalogSelectionCard } from "@/components/characters/creation/CatalogSelectionCard";
import { CatalogSelectionGrid } from "@/components/characters/creation/CatalogSelectionGrid";
import { CatalogSelectionDetailPanel } from "@/components/characters/creation/CatalogSelectionDetailPanel";
import { CatalogDetailModal } from "@/components/characters/creation/CatalogDetailModal";
import { buildRaceResourcePreviewChips } from "@/lib/character/creation/raceCatalogResourceChips";
import type { SystemKey } from "@/presets";
import { readLevelFromForm } from "@/lib/character/level";

type CatalogSelectionPageProps = {
    formField: CatalogFormField;
    form: UseFormReturn<Record<string, unknown>>;
    contentLocale: Locale;
    system: SystemKey;
    context?: CatalogSelectionContext;
    disabled?: boolean;
};

function stripChips(
    entry: CatalogSelectionEntry,
    kind: CatalogSelectionKind,
    labels: {
        speed: (speed: number) => string;
        darkvision: () => string;
        darkvisionWithRange: (range: number) => string;
    }
): string[] {
    const chips = (entry.badges ?? [])
        .map((badge) => badge.label.trim())
        .filter((label) => label.length > 0);

    if (kind === "race") {
        for (const chip of buildRaceResourcePreviewChips(entry.metadata, labels)) {
            if (!chips.includes(chip.label)) {
                chips.push(chip.label);
            }
        }
    }

    if (chips.length === 0 && entry.summary.trim()) {
        chips.push(entry.summary.trim());
    }

    return chips.slice(0, 3);
}

function buildSourceForField(
    formField: CatalogFormField,
    entry: CatalogSelectionEntry
): ModifierSource {
    switch (formField) {
        case "race":
            return { type: "race", id: entry.slug };
        case "subrace":
            return { type: "race", id: entry.slug };
        case "characterClass":
            return { type: "class", id: entry.slug };
        case "subclass":
            return { type: "subclass", id: entry.slug };
        case "background":
            return { type: "background", id: entry.slug };
    }
}

export function CatalogSelectionPage({
    formField,
    form,
    contentLocale,
    system,
    context = {},
    disabled = false,
}: CatalogSelectionPageProps) {
    const t = useTranslations("characterCreation");
    const kind: CatalogSelectionKind = getCatalogSelectionKindForField(formField);
    const catalogSource = getCatalogSelectionSource(system, kind);

    const { control } = form;
    const selectedSlug = useWatch({ control, name: formField });
    const watchedLevel = useWatch({ control, name: "level" });
    const characterLevel = readLevelFromForm({ level: watchedLevel });

    const resolvedContext: CatalogSelectionContext = useMemo(
        () => ({
            ...context,
            characterLevel: context.characterLevel ?? characterLevel,
        }),
        [context, characterLevel]
    );

    const entries = useMemo(
        () => catalogSource.list(contentLocale, resolvedContext),
        [catalogSource, contentLocale, resolvedContext]
    );

    const selectedEntry = useMemo(() => {
        if (typeof selectedSlug !== "string" || !selectedSlug) {
            return null;
        }

        return entries.find((entry) => entry.slug === selectedSlug) ?? null;
    }, [entries, selectedSlug]);

    const selectedSource = selectedEntry
        ? buildSourceForField(formField, selectedEntry)
        : null;

    const [expandedEntry, setExpandedEntry] =
        useState<CatalogSelectionEntry | null>(null);

    function applySelection(nextSlug: string) {
        form.setValue(formField, nextSlug, {
            shouldDirty: true,
            shouldValidate: true,
        });
    }

    function handleSelect(entry: CatalogSelectionEntry) {
        if (disabled) {
            return;
        }

        applySelection(entry.slug);
    }

    function handleOpen(entry: CatalogSelectionEntry) {
        if (disabled) {
            return;
        }

        setExpandedEntry(entry);
    }

    function handleCancel() {
        setExpandedEntry(null);
    }

    function handleChoose() {
        if (!expandedEntry) {
            return;
        }

        applySelection(expandedEntry.slug);
        setExpandedEntry(null);
    }

    const expandedModel = expandedEntry
        ? buildCatalogDetailModel(expandedEntry, kind)
        : null;

    const stripLabels = selectedEntry
        ? stripChips(selectedEntry, kind, {
              speed: (speed) =>
                  t("selection.preview.speedValue", { speed }),
              darkvision: () => t("selection.preview.darkvision"),
              darkvisionWithRange: (range) =>
                  t("selection.preview.darkvisionValue", { range }),
          })
        : [];

    return (
        <div className="flex flex-col gap-3 md:grid md:grid-cols-[minmax(0,1fr)_20rem] md:items-start">
            <div className="flex min-w-0 flex-col gap-2">
                {selectedEntry ? (
                    <button
                        type="button"
                        data-testid="catalog-selection-strip"
                        className="flex flex-col gap-2 rounded-xl border border-primary bg-card p-3 text-left text-card-foreground md:hidden"
                        onClick={() => handleOpen(selectedEntry)}
                    >
                        <span className="font-serif text-base font-semibold">
                            {selectedEntry.title}
                        </span>
                        {stripLabels.length > 0 ? (
                            <span className="flex flex-wrap gap-1">
                                {stripLabels.map((label) => (
                                    <span
                                        key={label}
                                        className="rounded-full bg-muted px-2 py-0.5 text-xs text-foreground"
                                    >
                                        {label}
                                    </span>
                                ))}
                            </span>
                        ) : null}
                    </button>
                ) : null}

                <CatalogSelectionGrid>
                    {entries.map((entry) => (
                        <CatalogSelectionCard
                            key={entry.slug}
                            entry={entry}
                            selected={selectedSlug === entry.slug}
                            disabled={disabled}
                            onSelect={() => handleSelect(entry)}
                            onOpen={() => handleOpen(entry)}
                        />
                    ))}
                </CatalogSelectionGrid>
            </div>

            <div className="hidden md:sticky md:top-0 md:block">
                <CatalogSelectionDetailPanel
                    entry={selectedEntry}
                    selectionKind={kind}
                    contentLocale={contentLocale}
                    system={system}
                    source={selectedSource}
                />
            </div>

            {expandedModel && expandedEntry ? (
                <CatalogDetailModal
                    model={expandedModel}
                    open
                    onOpenChange={(open) => {
                        if (!open) {
                            setExpandedEntry(null);
                        }
                    }}
                    contentLocale={contentLocale}
                    system={system}
                    source={buildSourceForField(formField, expandedEntry)}
                    selectionKind={kind}
                    metadata={expandedEntry.metadata}
                    onCancel={handleCancel}
                    onChoose={handleChoose}
                />
            ) : null}
        </div>
    );
}
