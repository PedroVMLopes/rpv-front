import type { CharacterGrant, Locale, Modifier, ModifierSource, ModifierSourceType } from "@rpv/domain";
import {
    abilityScoreGrantsToModifiers,
    choiceGrantToCharacterGrant,
    countLanguageChoices,
    fixedGrantsToCharacterGrants,
    getBackgroundGrants,
    getItemGrants,
    getClassGrantSourcesForLevel,
    getClassSubclassLevel,
    getSubclass,
    getSubclassGrantSourcesForLevel,
    getLanguage,
    getSpell,
    resolveAbilityScoreGrants,
    statModifierGrantsToModifiers,
    type Grant,
} from "@rpv/content";
import { getRace, getSubrace } from "@/lib/catalog/raceCatalog";
import { contentRepo } from "@/lib/content/contentRepository";
import type { SystemKey } from "@/presets";
import type { CharacterSelections } from "./storedCharacter";
import {
    collectPendingChoiceGrants,
    type PendingChoiceGrant,
} from "./grantChoices";
import { activeItemSlugs } from "./inventory";

export type GrantSourceEntry = {
    source: ModifierSource;
    grants: Grant[];
    featureLevel?: number;
};

export function collectGrantSources(
    selections: CharacterSelections,
    locale: Locale,
    characterLevel = 1,
    system: SystemKey = "dnd"
): GrantSourceEntry[] {
    const sources: GrantSourceEntry[] = [];

    const repo = contentRepo(system);
    const systemGrants = repo.getSystemCombatGrants();
    if (systemGrants.length > 0) {
        sources.push({
            source: {
                type: "system",
                id: repo.systemCombatSourceId ?? `${system}-combat`,
            },
            grants: systemGrants,
        });
    }

    if (selections.race) {
        const race = getRace(selections.race, locale);
        const raceLevelGrants = race?.levelGrants ?? [];
        const traitGrants = race?.traits.flatMap((trait) => trait.grants) ?? [];

        sources.push({
            source: { type: "race", id: selections.race },
            grants: [...raceLevelGrants, ...traitGrants],
        });
    }

    if (selections.subrace) {
        const subrace = getSubrace(selections.subrace, locale);
        if (subrace) {
            sources.push({
                source: { type: "race", id: selections.subrace },
                grants: subrace.traits.flatMap((trait) => trait.grants),
            });
        }
    }

    if (selections.background) {
        sources.push({
            source: { type: "background", id: selections.background },
            grants: getBackgroundGrants(selections.background),
        });
    }

    for (const itemSlug of activeItemSlugs(selections.inventory, system)) {
        sources.push({
            source: { type: "item", id: itemSlug },
            grants: getItemGrants(itemSlug),
        });
    }

    if (selections.characterClass) {
        for (const block of getClassGrantSourcesForLevel(
            selections.characterClass,
            characterLevel
        )) {
            sources.push({
                source: { type: "class", id: selections.characterClass },
                grants: block.grants,
                featureLevel: block.featureLevel,
            });
        }
    }

    if (selections.subclass) {
        const subclassLevel = selections.characterClass
            ? getClassSubclassLevel(selections.characterClass)
            : undefined;
        const subclassUnlocked =
            subclassLevel === undefined || characterLevel >= subclassLevel;

        if (subclassUnlocked) {
            const subclass = getSubclass(selections.subclass, locale);
            if (
                subclass &&
                subclass.classSlug === selections.characterClass
            ) {
                const source = {
                    type: "subclass" as const,
                    id: selections.subclass,
                };
                for (const block of getSubclassGrantSourcesForLevel(
                    selections.subclass,
                    characterLevel
                )) {
                    sources.push({
                        source,
                        grants: block.grants,
                        featureLevel: block.featureLevel,
                    });
                }
            }
        }
    }

    return sources;
}

export function collectArmorClassFormulaGrants(
    selections: CharacterSelections,
    locale: Locale,
    characterLevel = 1,
    system: SystemKey = "dnd"
): Grant[] {
    return collectGrantSources(selections, locale, characterLevel, system)
        .flatMap((entry) => entry.grants)
        .filter((grant) => grant.grantType === "armor_class_formula");
}

export function getFixedRefsForGrantType(
    selections: CharacterSelections,
    locale: Locale,
    grantType: Grant["grantType"],
    characterLevel = 1,
    system: SystemKey = "dnd"
): Set<string> {
    const refs = new Set<string>();

    // Ability score bonuses stack (racial + ASI), so a fixed bonus never makes a
    // stat unavailable for a later pick; each choice grant already restricts its
    // own pool through `options`.
    if (grantType === "ability_score") {
        return refs;
    }

    const sources = collectGrantSources(selections, locale, characterLevel, system);

    for (const entry of sources) {
        for (const grant of entry.grants) {
            if (grant.choose !== 0 || grant.grantType !== grantType) {
                continue;
            }

            for (const option of grant.options ?? []) {
                if ("ref" in option) {
                    refs.add(option.ref);
                }
            }
        }
    }

    return refs;
}

export const STAT_MODIFIER_SOURCE_TYPES: ModifierSourceType[] = ["item", "feat"];

export function deriveAbilityScoreModifiers(
    selections: CharacterSelections,
    locale: Locale,
    characterLevel = 1,
    system: SystemKey = "dnd"
): Modifier[] {
    const grantPicks = selections.choices?.grantPicks ?? {};

    return collectGrantSources(selections, locale, characterLevel, system).flatMap(
        (entry) => [
            ...abilityScoreGrantsToModifiers(entry.grants, entry.source),
            ...resolveAbilityScoreGrants(entry.grants, grantPicks, {
                sourceType: entry.source.type,
                sourceId: entry.source.id,
                featureLevel: entry.featureLevel,
            }),
        ]
    );
}

export function deriveStatModifiers(
    selections: CharacterSelections,
    locale: Locale,
    characterLevel = 1,
    system: SystemKey = "dnd"
): Modifier[] {
    return collectGrantSources(selections, locale, characterLevel, system)
        .filter((entry) =>
            STAT_MODIFIER_SOURCE_TYPES.includes(entry.source.type)
        )
        .flatMap((entry) =>
            statModifierGrantsToModifiers(entry.grants, entry.source)
        );
}

function resolveChoiceGrant(
    pending: PendingChoiceGrant,
    ref: string,
    locale: Locale
): CharacterGrant | null {
    const name =
        pending.grant.grantType === "language"
            ? getLanguage(ref)?.name
            : pending.grant.grantType === "spell"
              ? getSpell(ref, locale)?.name
              : ref;

    return choiceGrantToCharacterGrant(
        pending.grant,
        pending.source,
        pending.key,
        ref,
        name
    );
}

function resolveChoiceGrants(
    selections: CharacterSelections,
    locale: Locale,
    characterLevel: number,
    system: SystemKey
): CharacterGrant[] {
    const grantPicks =
        (selections.choices.grantPicks as Record<string, string> | undefined) ??
        {};
    const pending = collectPendingChoiceGrants(
        selections,
        locale,
        characterLevel,
        system
    );
    const resolved: CharacterGrant[] = [];

    for (const choice of pending) {
        const ref = grantPicks[choice.key];
        if (!ref) {
            continue;
        }

        const grant = resolveChoiceGrant(choice, ref, locale);
        if (grant) {
            resolved.push(grant);
        }
    }

    return resolved;
}

export function getLanguageBudget(
    selections: CharacterSelections,
    locale: Locale,
    characterLevel = 1,
    system: SystemKey = "dnd"
): number {
    const sources = collectGrantSources(selections, locale, characterLevel, system);
    const allGrants = sources.flatMap((entry) => entry.grants);
    return countLanguageChoices(allGrants);
}

export function getFixedLanguageGrants(
    selections: CharacterSelections,
    locale: Locale,
    characterLevel = 1,
    system: SystemKey = "dnd"
): CharacterGrant[] {
    const sources = collectGrantSources(selections, locale, characterLevel, system);
    const grants: CharacterGrant[] = [];

    for (const entry of sources) {
        const languageGrants = entry.grants.filter(
            (grant) => grant.grantType === "language" && grant.choose === 0
        );
        grants.push(
            ...fixedGrantsToCharacterGrants(languageGrants, entry.source, {
                featureLevel: entry.featureLevel,
            }).map(
                (grant) => ({
                    ...grant,
                    name: getLanguage(grant.ref)?.name ?? grant.name,
                })
            )
        );
    }

    return grants;
}

export function deriveCharacterGrants(
    selections: CharacterSelections,
    locale: Locale,
    characterLevel = 1,
    system: SystemKey
): CharacterGrant[] {
    const sources = collectGrantSources(selections, locale, characterLevel, system);
    const fixedGrants = sources.flatMap((entry) =>
        fixedGrantsToCharacterGrants(entry.grants, entry.source, {
            featureLevel: entry.featureLevel,
        }).map((grant) => {
            if (grant.kind === "language") {
                return {
                    ...grant,
                    name: getLanguage(grant.ref)?.name ?? grant.name,
                };
            }

            if (grant.kind === "spell") {
                return {
                    ...grant,
                    name: getSpell(grant.ref, locale)?.name ?? grant.name,
                };
            }

            return grant;
        })
    );

    const choiceGrants = resolveChoiceGrants(
        selections,
        locale,
        characterLevel,
        system
    );

    return [...fixedGrants, ...choiceGrants];
}
