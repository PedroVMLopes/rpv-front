import { SHEET_FIND_ANCHORS, sheetFindTabAnchor } from "./anchors";
import { sharedSheetDestinations } from "./sharedDestinations";
import type { SheetDestination, SheetFindContext } from "./types";

function destination(
    id: string,
    labelKey: string,
    hintKey: string,
    target: SheetDestination["target"]
): SheetDestination {
    return {
        id,
        labelKey,
        hintKey,
        synonymKey: `playerSheet.finder.synonyms.${id}`,
        target,
    };
}

function magicDestinations(ctx: SheetFindContext): SheetDestination[] {
    const destinations: SheetDestination[] = [
        destination(
            "magic",
            "playerSheet.tabs.magic",
            "playerSheet.finder.hints.tab",
            {
                tab: "magic",
                anchorId: sheetFindTabAnchor("magic"),
                highlight: "tab",
            }
        ),
        destination(
            "spellbook",
            "playerSheet.magic.spellbookTitle",
            "playerSheet.tabs.magic",
            {
                tab: "magic",
                anchorId: SHEET_FIND_ANCHORS.spellbook,
                highlight: "section",
            }
        ),
        destination(
            "spellSlots",
            "playerSheet.combat.spellSlots",
            "playerSheet.tabs.magic",
            {
                tab: "magic",
                anchorId: SHEET_FIND_ANCHORS.spellSlots,
                highlight: "section",
            }
        ),
    ];

    if (ctx.canPrepareSpells) {
        destinations.push(
            destination(
                "prepareSpells",
                "playerSheet.magic.preparePanelTitle",
                "playerSheet.tabs.magic",
                {
                    tab: "magic",
                    anchorId: SHEET_FIND_ANCHORS.prepareSpells,
                    highlight: "section",
                }
            )
        );
    }

    return destinations;
}

export function listDndSheetDestinations(
    ctx: SheetFindContext
): SheetDestination[] {
    const shared = sharedSheetDestinations();
    const inventory = shared.filter((item) => item.target.tab === "inventory");
    const notes = shared.filter((item) => item.target.tab === "notes");

    return [
        destination(
            "overview",
            "playerSheet.tabs.overview",
            "playerSheet.finder.hints.tab",
            {
                tab: "overview",
                anchorId: sheetFindTabAnchor("overview"),
                highlight: "tab",
            }
        ),
        destination(
            "abilities",
            "characterCreation.macro.abilities",
            "playerSheet.tabs.overview",
            {
                tab: "overview",
                anchorId: SHEET_FIND_ANCHORS.abilities,
                highlight: "section",
            }
        ),
        destination(
            "skills",
            "playerSheet.skillsCardTitle",
            "playerSheet.tabs.overview",
            {
                tab: "overview",
                anchorId: SHEET_FIND_ANCHORS.skills,
                highlight: "section",
            }
        ),
        destination(
            "proficiencies",
            "playerSheet.proficienciesCardTitle",
            "playerSheet.tabs.overview",
            {
                tab: "overview",
                anchorId: SHEET_FIND_ANCHORS.proficiencies,
                highlight: "section",
            }
        ),
        destination(
            "features",
            "playerSheet.featuresTraitsTitle",
            "playerSheet.tabs.overview",
            {
                tab: "overview",
                anchorId: SHEET_FIND_ANCHORS.features,
                highlight: "section",
            }
        ),
        destination(
            "combat",
            "playerSheet.tabs.combat",
            "playerSheet.finder.hints.tab",
            {
                tab: "combat",
                anchorId: sheetFindTabAnchor("combat"),
                highlight: "tab",
            }
        ),
        destination(
            "attacks",
            "playerSheet.combat.attacksActions",
            "playerSheet.tabs.combat",
            {
                tab: "combat",
                anchorId: SHEET_FIND_ANCHORS.attacks,
                highlight: "section",
            }
        ),
        destination(
            "classResources",
            "playerSheet.combat.classResources",
            "playerSheet.tabs.combat",
            {
                tab: "combat",
                anchorId: SHEET_FIND_ANCHORS.classResources,
                revealCombatMore: true,
                highlight: "section",
            }
        ),
        destination(
            "defense",
            "playerSheet.combat.defenseSaves",
            "playerSheet.tabs.combat",
            {
                tab: "combat",
                anchorId: SHEET_FIND_ANCHORS.defense,
                highlight: "section",
            }
        ),
        destination(
            "conditions",
            "playerSheet.combat.conditionsImmunities",
            "playerSheet.tabs.combat",
            {
                tab: "combat",
                anchorId: SHEET_FIND_ANCHORS.conditions,
                highlight: "section",
            }
        ),
        destination(
            "casting",
            "playerSheet.combat.casting",
            "playerSheet.tabs.combat",
            {
                tab: "combat",
                anchorId: SHEET_FIND_ANCHORS.casting,
                revealCombatMore: true,
                highlight: "section",
            }
        ),
        destination(
            "rest",
            "playerSheet.combat.rest",
            "playerSheet.tabs.combat",
            {
                tab: "combat",
                anchorId: SHEET_FIND_ANCHORS.rest,
                revealCombatMore: true,
                highlight: "section",
            }
        ),
        destination(
            "damageAffinity",
            "playerSheet.combat.damageAffinities",
            "playerSheet.tabs.combat",
            {
                tab: "combat",
                anchorId: SHEET_FIND_ANCHORS.damageAffinity,
                revealCombatMore: true,
                highlight: "section",
            }
        ),
        destination(
            "reminders",
            "playerSheet.combat.group.passive",
            "playerSheet.tabs.combat",
            {
                tab: "combat",
                anchorId: SHEET_FIND_ANCHORS.reminders,
                revealCombatMore: true,
                highlight: "section",
            }
        ),
        ...inventory,
        ...(ctx.hasMagic ? magicDestinations(ctx) : []),
        ...notes,
    ];
}
