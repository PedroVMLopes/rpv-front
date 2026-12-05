"use client";

import { useMemo } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { StatKey } from "@rpv/domain";
import { contentRepo } from "@/lib/content/contentRepository";
import type { SpellAction } from "@/lib/character/combatActions";
import {
    buildSpellAttackOnlyRollRequest,
    buildSpellDamageRollRequest,
} from "@/lib/roll/buildRollRequest";
import type { RollRequest } from "@/lib/roll/rollRequest.types";
import type { StoredCharacter } from "@/lib/character/storedCharacter";
import { useContentLocale } from "@/store/useContentLocale";
import { useCharacterStore } from "@/store/useCharacterStore";
import {
    buildSpellContentModel,
    type SpellContentFormatters,
} from "@/lib/content/buildSpellContentModel";
import type {
    ContentDetailModel,
    ContentSummaryModel,
    ContentUseActionSpec,
} from "@/lib/content/contentDetail.types";
import { ContentActionCard } from "../ContentActionCard";

type SpellActionCardProps = {
    stored: StoredCharacter;
    spell: SpellAction;
    spellcastingAbility?: StatKey | null;
    openRollRequest: (request: RollRequest) => void;
    /** When false, card is read-only (known but unprepared). Defaults to true. */
    castable?: boolean;
};

function spellBaseLevel(
    spell: SpellAction,
    catalogLevel: number | undefined
): number {
    const fromCatalog = catalogEntryLevel(catalogLevel);
    if (fromCatalog !== undefined) {
        return fromCatalog;
    }

    return spell.levelInt && spell.levelInt > 0 ? spell.levelInt : 1;
}

function catalogEntryLevel(level: number | undefined): number | undefined {
    if (level === undefined || level < 1) {
        return undefined;
    }

    return level;
}

function withDisabledUseActions(
    model: ContentSummaryModel
): ContentSummaryModel {
    return {
        ...model,
        useAction: model.useAction
            ? { ...model.useAction, disabled: true }
            : undefined,
        useActions: model.useActions?.map((action) => ({
            ...action,
            disabled: true,
        })),
    };
}

function withDisabledDetailUse(
    model: ContentDetailModel
): ContentDetailModel {
    return {
        ...model,
        useAction: model.useAction
            ? { ...model.useAction, disabled: true }
            : undefined,
        useActions: model.useActions?.map((action) => ({
            ...action,
            disabled: true,
        })),
    };
}

export function SpellActionCard({
    stored,
    spell,
    spellcastingAbility,
    openRollRequest,
    castable = true,
}: SpellActionCardProps) {
    const tContentDetail = useTranslations("contentDetail");
    const tSpells = useTranslations("spells");
    const tAbilities = useTranslations("abilities");
    const tCombat = useTranslations("playerSheet.combat");
    const tMagic = useTranslations("playerSheet.magic");
    const contentLocale = useContentLocale((state) => state.contentLocale);
    const setCharacterSession = useCharacterStore(
        (state) => state.setCharacterSession
    );
    const concentratingOn = useCharacterStore(
        (state) =>
            state.characters.find((character) => character.id === stored.id)
                ?.session?.concentratingOn
    );

    const catalogEntry = contentRepo(stored.system).getSpell(
        spell.slug,
        contentLocale
    );
    const concentrating = concentratingOn?.slug === spell.slug;
    const baseLevel = spellBaseLevel(spell, catalogEntry?.levelInt);
    const canUpcast = (catalogEntry?.levelInt ?? spell.levelInt ?? 0) > 0;

    const formatters = useMemo<SpellContentFormatters>(
        () => ({
            tSpells: (key, values) => tSpells(key, values),
            tAbilities: (key) => tAbilities(key),
            tContentDetail: (key) => tContentDetail(key),
            tUse: () => tCombat("use"),
            tRitual: () => tCombat("castAsRitual"),
            missingValue: "—",
        }),
        [tAbilities, tCombat, tContentDetail, tSpells]
    );

    const { summary, detail } = useMemo(() => {
        const models = buildSpellContentModel(
            {
                spell,
                catalogEntry,
                spellcastingAbility,
                concentrating,
            },
            formatters
        );

        if (castable) {
            return models;
        }

        const unpreparedBadge = {
            label: tMagic("unpreparedBadge"),
            variant: "muted" as const,
        };

        return {
            summary: withDisabledUseActions({
                ...models.summary,
                badges: [...models.summary.badges, unpreparedBadge],
            }),
            detail: withDisabledDetailUse(models.detail),
        };
    }, [
        castable,
        catalogEntry,
        concentrating,
        formatters,
        spell,
        spellcastingAbility,
        tMagic,
    ]);

    const handleUse = (useAction: ContentUseActionSpec) => {
        if (!castable || useAction.disabled) {
            return;
        }

        if (useAction.kind === "cast") {
            const ritual = useAction.role === "ritual";

            if (catalogEntry?.requiresConcentration && canUpcast) {
                openRollRequest({
                    kind: "spell_cast",
                    id: `spell-cast:${spell.slug}`,
                    label: spell.name,
                    characterId: stored.id,
                    spellSlug: spell.slug,
                    baseLevel,
                    maxLevel: 9,
                    ritual,
                });
                return;
            }

            const ritualLabel = ritual ? tCombat("castAsRitual") : null;
            toast(ritualLabel ? `${spell.name} (${ritualLabel})` : spell.name);

            if (catalogEntry?.requiresConcentration) {
                setCharacterSession(stored.id, {
                    concentratingOn: { slug: spell.slug },
                });
            }
            return;
        }

        if (useAction.kind !== "roll") {
            return;
        }

        if (useAction.role === "attack") {
            const request = buildSpellAttackOnlyRollRequest(spell);
            if (request) {
                openRollRequest(request);
            }
            return;
        }

        const request = buildSpellDamageRollRequest(spell);
        if (request) {
            openRollRequest(request);
        }
    };

    const canUse =
        Boolean(summary.useActions?.length) || Boolean(summary.useAction);

    return (
        <ContentActionCard
            summary={summary}
            detail={detail}
            expandLabel={tContentDetail("expand", { title: spell.name })}
            onUse={canUse ? handleUse : undefined}
            className={castable ? undefined : "opacity-60"}
        />
    );
}
