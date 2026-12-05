export type SheetFindTab =
    | "overview"
    | "combat"
    | "inventory"
    | "magic"
    | "notes";

export type SheetFindInventoryPanel = "equipment" | "possessions" | "cosmetic";

/** `section` highlights the card. `tab` highlights the tab button and scrolls the sheet body. */
export type SheetFindHighlight = "section" | "tab";

/**
 * Where a sheet result sends the player. A future screen (campaign, content)
 * can keep the same filter and use a different target shape.
 */
export type SheetFindTarget = {
    tab: SheetFindTab;
    anchorId: string;
    inventoryPanel?: SheetFindInventoryPanel;
    /** Open the combat-mode "more panels" disclosure before scrolling. */
    revealCombatMore?: boolean;
    highlight: SheetFindHighlight;
};

export type SheetDestination = {
    id: string;
    /** Full next-intl key, e.g. `playerSheet.tabs.overview`. */
    labelKey: string;
    hintKey: string;
    synonymKey: string;
    target: SheetFindTarget;
};

export type SheetFindContext = {
    hasMagic: boolean;
    canPrepareSpells: boolean;
};

/** Strings already resolved for the active locale. The filter only sees these. */
export type SheetFindItem = {
    id: string;
    label: string;
    hint: string;
    synonyms: string[];
};
