import type { CatalogSelectionEntry } from "./catalogSelection.types";

export function formatCatalogCardFact(entry: CatalogSelectionEntry): string {
    const badgeLabels = (entry.badges ?? [])
        .map((badge) => badge.label.trim())
        .filter((label) => label.length > 0);

    if (badgeLabels.length > 0) {
        return badgeLabels.join(" · ");
    }

    return entry.summary.trim();
}
