import type { CampaignShelfSnapshot } from "@/lib/campaigns/shelfTypes";
import type {
    PlayEncounter,
    PlaySessionPlanItem,
    PlaySessionRunLogEntry,
} from "@/lib/play/types";

export type CampaignIndexKind = "encounter" | "arc" | "npc" | "live";

export type CampaignIndexSection =
    | "live"
    | "queue"
    | "shelf"
    | "revealed"
    | "npc";

/** Who may see this row. Guides see the shelf and queue; players see revealed only. */
export type CampaignIndexVisibility = "guide" | "revealed";

export type CampaignIndexItem = {
    kind: CampaignIndexKind;
    id: string;
    name: string;
    summary: string | null;
    section: CampaignIndexSection;
    visibility: CampaignIndexVisibility;
};

export type CampaignIndexLabels = {
    untitledEncounter: string;
    untitledArc: string;
};

function displayName(name: string, fallback: string): string {
    const trimmed = name.trim();
    return trimmed ? trimmed : fallback;
}

function shelfSummary(
    shelf: CampaignShelfSnapshot | null,
    campaignEncounterId: string | null
): string | null {
    if (!shelf || !campaignEncounterId) return null;
    return (
        shelf.encounters.find((row) => row.id === campaignEncounterId)
            ?.summary ?? null
    );
}

function encounterItem(args: {
    id: string;
    name: string;
    summary: string | null;
    section: CampaignIndexSection;
    visibility: CampaignIndexVisibility;
    kind?: CampaignIndexKind;
    fallback: string;
}): CampaignIndexItem {
    return {
        kind: args.kind ?? "encounter",
        id: args.id,
        name: displayName(args.name, args.fallback),
        summary: args.summary,
        section: args.section,
        visibility: args.visibility,
    };
}

function revealedArcIds(args: {
    encounters: PlayEncounter[];
    runLog: PlaySessionRunLogEntry[];
}): Set<string> {
    const ids = new Set<string>();
    for (const encounter of args.encounters) {
        if (
            encounter.campaignArcId &&
            (encounter.status === "open" || encounter.status === "closed")
        ) {
            ids.add(encounter.campaignArcId);
        }
    }
    for (const entry of args.runLog) {
        if (entry.campaignArcId) ids.add(entry.campaignArcId);
    }
    return ids;
}

export function buildGuideIndex(args: {
    openEncounters: PlayEncounter[];
    planItems: PlaySessionPlanItem[];
    shelf: CampaignShelfSnapshot | null;
    labels: CampaignIndexLabels;
}): CampaignIndexItem[] {
    const items: CampaignIndexItem[] = [];
    const shelf = args.shelf;

    for (const encounter of args.openEncounters) {
        items.push(
            encounterItem({
                id: encounter.id,
                name: encounter.name,
                summary: shelfSummary(shelf, encounter.campaignEncounterId),
                section: "live",
                visibility: "revealed",
                kind: "live",
                fallback: args.labels.untitledEncounter,
            })
        );
    }

    for (const item of args.planItems) {
        items.push(
            encounterItem({
                id: item.campaignEncounterId,
                name: item.name,
                summary: shelfSummary(shelf, item.campaignEncounterId),
                section: "queue",
                visibility: "guide",
                fallback: args.labels.untitledEncounter,
            })
        );
    }

    if (shelf) {
        for (const arc of shelf.arcs) {
            items.push({
                kind: "arc",
                id: arc.id,
                name: displayName(arc.name, args.labels.untitledArc),
                summary: arc.summary,
                section: "shelf",
                visibility: "guide",
            });
        }
        for (const encounter of shelf.encounters) {
            items.push(
                encounterItem({
                    id: encounter.id,
                    name: encounter.name,
                    summary: encounter.summary,
                    section: "shelf",
                    visibility: "guide",
                    fallback: args.labels.untitledEncounter,
                })
            );
        }
    }

    return items;
}

export function buildPlayerIndex(args: {
    openEncounter: PlayEncounter | null;
    playerInFocusedEncounter: boolean;
    encounters: PlayEncounter[];
    runLog: PlaySessionRunLogEntry[];
    arcNames: Record<string, string>;
    labels: CampaignIndexLabels;
}): CampaignIndexItem[] {
    const items: CampaignIndexItem[] = [];
    const seenEncounterKeys = new Set<string>();

    function remember(encounter: {
        id?: string | null;
        campaignEncounterId?: string | null;
        name: string;
    }) {
        if (encounter.id) seenEncounterKeys.add(`play:${encounter.id}`);
        if (encounter.campaignEncounterId) {
            seenEncounterKeys.add(`shelf:${encounter.campaignEncounterId}`);
        }
        seenEncounterKeys.add(`name:${encounter.name.trim().toLocaleLowerCase()}`);
    }

    function alreadySeen(encounter: {
        id?: string | null;
        campaignEncounterId?: string | null;
        name: string;
    }): boolean {
        if (encounter.id && seenEncounterKeys.has(`play:${encounter.id}`)) {
            return true;
        }
        if (
            encounter.campaignEncounterId &&
            seenEncounterKeys.has(`shelf:${encounter.campaignEncounterId}`)
        ) {
            return true;
        }
        return seenEncounterKeys.has(
            `name:${encounter.name.trim().toLocaleLowerCase()}`
        );
    }

    if (args.playerInFocusedEncounter && args.openEncounter) {
        items.push(
            encounterItem({
                id: args.openEncounter.id,
                name: args.openEncounter.name,
                summary: null,
                section: "revealed",
                visibility: "revealed",
                kind: "live",
                fallback: args.labels.untitledEncounter,
            })
        );
        remember(args.openEncounter);
    }

    for (const entry of args.runLog) {
        if (alreadySeen(entry)) continue;
        items.push(
            encounterItem({
                id: entry.playEncounterId ?? entry.campaignEncounterId ?? entry.id,
                name: entry.name,
                summary: null,
                section: "revealed",
                visibility: "revealed",
                fallback: args.labels.untitledEncounter,
            })
        );
        remember(entry);
    }

    for (const encounter of args.encounters) {
        if (encounter.status !== "closed") continue;
        if (alreadySeen(encounter)) continue;
        items.push(
            encounterItem({
                id: encounter.id,
                name: encounter.name,
                summary: null,
                section: "revealed",
                visibility: "revealed",
                fallback: args.labels.untitledEncounter,
            })
        );
        remember(encounter);
    }

    const arcIds = revealedArcIds({
        encounters: args.encounters,
        runLog: args.runLog,
    });
    for (const arcId of arcIds) {
        const name = args.arcNames[arcId];
        if (!name) continue;
        items.push({
            kind: "arc",
            id: arcId,
            name: displayName(name, args.labels.untitledArc),
            summary: null,
            section: "revealed",
            visibility: "revealed",
        });
    }

    return items;
}

export function filterCampaignIndex(
    items: CampaignIndexItem[],
    query: string
): CampaignIndexItem[] {
    const needle = query.trim().toLocaleLowerCase();
    if (!needle) return items;
    return items.filter((item) =>
        item.name.toLocaleLowerCase().includes(needle)
    );
}

export function itemsInSection(
    items: CampaignIndexItem[],
    section: CampaignIndexSection
): CampaignIndexItem[] {
    return items.filter((item) => item.section === section);
}
