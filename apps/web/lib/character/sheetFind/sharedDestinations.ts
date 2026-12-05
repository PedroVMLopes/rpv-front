import { SHEET_FIND_ANCHORS, sheetFindTabAnchor } from "./anchors";
import type { SheetDestination } from "./types";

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

/** Places every system sheet can offer. A new system spreads these into its own list. */
export function sharedSheetDestinations(): SheetDestination[] {
    return [
        destination(
            "inventory",
            "playerSheet.tabs.inventory",
            "playerSheet.finder.hints.tab",
            {
                tab: "inventory",
                anchorId: sheetFindTabAnchor("inventory"),
                highlight: "tab",
            }
        ),
        destination(
            "equipment",
            "playerSheet.inventory.equipmentTitle",
            "playerSheet.tabs.inventory",
            {
                tab: "inventory",
                anchorId: SHEET_FIND_ANCHORS.equipment,
                inventoryPanel: "equipment",
                highlight: "section",
            }
        ),
        destination(
            "possessions",
            "playerSheet.inventory.possessionsTitle",
            "playerSheet.tabs.inventory",
            {
                tab: "inventory",
                anchorId: SHEET_FIND_ANCHORS.possessions,
                inventoryPanel: "possessions",
                highlight: "section",
            }
        ),
        destination(
            "cosmetic",
            "playerSheet.inventory.cosmeticTitle",
            "playerSheet.tabs.inventory",
            {
                tab: "inventory",
                anchorId: SHEET_FIND_ANCHORS.cosmetic,
                inventoryPanel: "cosmetic",
                highlight: "section",
            }
        ),
        destination(
            "notes",
            "playerSheet.tabs.notes",
            "playerSheet.finder.hints.tab",
            {
                tab: "notes",
                anchorId: sheetFindTabAnchor("notes"),
                highlight: "tab",
            }
        ),
    ];
}
