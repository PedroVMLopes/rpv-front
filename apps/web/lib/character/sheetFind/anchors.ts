import type { SheetFindTab } from "./types";

/** Scroll target for tab-level results. The tab button itself is only highlighted. */
export const SHEET_TABPANEL_ID = "sheet-tabpanel";

export const SHEET_FIND_ANCHORS = {
    abilities: "sheet-find-abilities",
    skills: "sheet-find-skills",
    proficiencies: "sheet-find-proficiencies",
    features: "sheet-find-features",
    attacks: "sheet-find-attacks",
    classResources: "sheet-find-class-resources",
    defense: "sheet-find-defense",
    conditions: "sheet-find-conditions",
    casting: "sheet-find-casting",
    rest: "sheet-find-rest",
    damageAffinity: "sheet-find-damage-affinity",
    reminders: "sheet-find-reminders",
    equipment: "sheet-find-equipment",
    possessions: "sheet-find-possessions",
    cosmetic: "sheet-find-cosmetic",
    spellbook: "sheet-find-spellbook",
    spellSlots: "sheet-find-spell-slots",
    prepareSpells: "sheet-find-prepare-spells",
} as const;

export function sheetFindTabAnchor(tab: SheetFindTab): string {
    return `sheet-find-tab-${tab}`;
}

/** Clears the sticky sheet header when a section is scrolled into view. */
export const SHEET_FIND_SCROLL_MARGIN = "scroll-mt-36 md:scroll-mt-28";
