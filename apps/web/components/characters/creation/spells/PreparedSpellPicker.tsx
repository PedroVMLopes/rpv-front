"use client";

import { useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { getSpell } from "@rpv/content";
import type { Locale } from "@rpv/domain";
import { buildSpellPickContentModel } from "@/lib/content/buildSpellPickContentModel";
import type { ContentDetailModel } from "@/lib/content/contentDetail.types";
import { ContentDetailModal } from "@/components/content/ContentDetailModal";
import { CreationChoiceRow } from "@/components/characters/creation/CreationChoiceRow";
import { QuotaPips } from "@/components/characters/creation/QuotaPips";

export type PreparedSpellPickerProps = {
    pool: readonly string[];
    prepared: readonly string[];
    locked: ReadonlySet<string>;
    quota: number;
    contentLocale: Locale;
    onToggle: (slug: string) => void;
    countLabel: string;
    emptyLabel: string;
    expandDetailsLabel: string;
};

export function PreparedSpellPicker({
    pool,
    prepared,
    locked,
    quota,
    contentLocale,
    onToggle,
    countLabel,
    emptyLabel,
    expandDetailsLabel,
}: PreparedSpellPickerProps) {
    const tSpells = useTranslations("spells");
    const tAbilities = useTranslations("abilities");
    const tContentDetail = useTranslations("contentDetail");

    const preparedSet = useMemo(() => new Set(prepared), [prepared]);

    const spellCards = useMemo(() => {
        return pool.map((slug) => {
            const catalogEntry = getSpell(slug, contentLocale);

            return {
                slug,
                name: catalogEntry?.name ?? slug,
                shortDescription:
                    catalogEntry?.shortDescription.trim() || undefined,
                catalogEntry,
            };
        });
    }, [pool, contentLocale]);

    const [detailModel, setDetailModel] = useState<ContentDetailModel | null>(
        null
    );

    const playerPrepared = prepared.filter((slug) => !locked.has(slug));
    const poolFull = playerPrepared.length >= quota;

    function openSpellDetail(spellRef: string) {
        const catalogEntry = getSpell(spellRef, contentLocale);

        if (!catalogEntry) {
            return;
        }

        const { detail } = buildSpellPickContentModel(catalogEntry, {
            tSpells: (key, values) => tSpells(key as never, values as never),
            tAbilities: (key) => tAbilities(key),
            tContentDetail: (key) => tContentDetail(key as never),
            tUse: () => tContentDetail("use"),
            tRitual: () => tContentDetail("fields.ritual"),
            missingValue: "—",
        });

        setDetailModel(detail);
    }

    if (spellCards.length === 0) {
        return <p className="text-sm text-muted-foreground">{emptyLabel}</p>;
    }

    return (
        <div className="flex flex-col gap-4">
            <QuotaPips
                selected={playerPrepared.length}
                quota={quota}
                label={countLabel}
            />
            <div className="flex flex-col gap-3 md:grid md:grid-cols-2 md:gap-4 lg:grid-cols-3">
                {spellCards.map((spell) => {
                    const isLocked = locked.has(spell.slug);
                    const isSelected = isLocked || preparedSet.has(spell.slug);
                    const selectDisabled =
                        isLocked || (poolFull && !isSelected);

                    return (
                        <CreationChoiceRow
                            key={spell.slug}
                            selected={isSelected}
                            disabled={selectDisabled}
                            title={spell.name}
                            description={spell.shortDescription}
                            expandLabel={expandDetailsLabel}
                            onSelect={() => onToggle(spell.slug)}
                            onExpand={() => openSpellDetail(spell.slug)}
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
        </div>
    );
}
