import type { SheetFindItem } from "./types";

/**
 * Match a query against labels already resolved for one locale.
 * Sheet targets stay on the items; this function never reads them.
 * A later campaign or content search can reuse it with its own targets.
 */
export function normalizeSheetFindText(value: string): string {
    return value
        .normalize("NFD")
        .replace(/\p{M}/gu, "")
        .toLowerCase()
        .trim();
}

export function splitSheetFindSynonyms(value: string): string[] {
    return value
        .split(",")
        .map((part) => part.trim())
        .filter((part) => part.length > 0);
}

export function filterSheetDestinations<T extends SheetFindItem>(
    items: readonly T[],
    query: string
): T[] {
    const needle = normalizeSheetFindText(query);
    if (!needle) {
        return [...items];
    }

    return items.filter((item) => {
        const fields = [item.label, item.hint, ...item.synonyms];
        return fields.some((field) =>
            normalizeSheetFindText(field).includes(needle)
        );
    });
}
