import type { CampaignShelfSnapshot } from "@/lib/campaigns/shelfTypes";
import type {
    EncounterKind,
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

export function canOpenCampaignReading(item: CampaignIndexItem): boolean {
    return item.kind !== "npc";
}

export type CampaignReadingDetails = {
    item: CampaignIndexItem;
    encounterKind: EncounterKind | null;
    campaignEncounterId: string | null;
    campaignArcId: string | null;
    arcEncounters: CampaignIndexItem[];
};

type ReadingLookup = {
    item: CampaignIndexItem;
    shelf: CampaignShelfSnapshot | null;
    encounters: PlayEncounter[];
    openEncounters: PlayEncounter[];
    planItems: PlaySessionPlanItem[];
    runLog: PlaySessionRunLogEntry[];
    visibleItems: CampaignIndexItem[];
    canRunTable: boolean;
    playerInFocusedEncounter: boolean;
    campaignArcIdHint?: string | null;
    labels: CampaignIndexLabels;
};

function findPlayEncounter(
    lookup: ReadingLookup,
    id: string
): PlayEncounter | undefined {
    return (
        lookup.openEncounters.find((row) => row.id === id) ??
        lookup.encounters.find((row) => row.id === id) ??
        lookup.openEncounters.find((row) => row.campaignEncounterId === id) ??
        lookup.encounters.find((row) => row.campaignEncounterId === id)
    );
}

function findPlanItem(
    lookup: ReadingLookup,
    campaignEncounterId: string
): PlaySessionPlanItem | undefined {
    return lookup.planItems.find(
        (row) => row.campaignEncounterId === campaignEncounterId
    );
}

function findRunLog(
    lookup: ReadingLookup,
    id: string
): PlaySessionRunLogEntry | undefined {
    return lookup.runLog.find(
        (row) =>
            row.playEncounterId === id ||
            row.campaignEncounterId === id ||
            row.id === id
    );
}

function arcIdForEncounter(
    lookup: ReadingLookup,
    campaignEncounterId: string | null
): string | null {
    if (lookup.campaignArcIdHint) return lookup.campaignArcIdHint;
    if (!campaignEncounterId) return null;
    const planned = findPlanItem(lookup, campaignEncounterId);
    if (planned?.campaignArcId) return planned.campaignArcId;
    const played =
        findPlayEncounter(lookup, campaignEncounterId) ??
        lookup.encounters.find(
            (row) => row.campaignEncounterId === campaignEncounterId
        );
    if (played?.campaignArcId) return played.campaignArcId;
    const member = lookup.shelf?.members.find(
        (row) => row.campaignEncounterId === campaignEncounterId
    );
    return member?.campaignArcId ?? null;
}

function guideArcEncounters(
    lookup: ReadingLookup,
    arcId: string
): CampaignIndexItem[] {
    const shelf = lookup.shelf;
    if (!shelf) return [];
    return shelf.members
        .filter((row) => row.campaignArcId === arcId)
        .slice()
        .sort((left, right) => left.position - right.position)
        .flatMap((member) => {
            const encounter = shelf.encounters.find(
                (row) => row.id === member.campaignEncounterId
            );
            if (!encounter) return [];
            return [
                encounterItem({
                    id: encounter.id,
                    name: encounter.name,
                    summary: encounter.summary,
                    section: "shelf",
                    visibility: "guide",
                    fallback: lookup.labels.untitledEncounter,
                }),
            ];
        });
}

function playerCanSeeEncounter(
    lookup: ReadingLookup,
    encounter: {
        id?: string | null;
        campaignEncounterId?: string | null;
        name: string;
    }
): boolean {
    const name = encounter.name.trim().toLocaleLowerCase();
    return lookup.visibleItems.some((item) => {
        if (item.kind === "arc" || item.kind === "npc") return false;
        if (encounter.id && item.id === encounter.id) return true;
        if (
            encounter.campaignEncounterId &&
            item.id === encounter.campaignEncounterId
        ) {
            return true;
        }
        return item.name.trim().toLocaleLowerCase() === name;
    });
}

function playerArcEncounters(
    lookup: ReadingLookup,
    arcId: string
): CampaignIndexItem[] {
    const items: CampaignIndexItem[] = [];
    const seen = new Set<string>();

    function remember(id: string, name: string) {
        seen.add(`id:${id}`);
        seen.add(`name:${name.trim().toLocaleLowerCase()}`);
    }

    function alreadySeen(id: string, name: string): boolean {
        return (
            seen.has(`id:${id}`) ||
            seen.has(`name:${name.trim().toLocaleLowerCase()}`)
        );
    }

    for (const encounter of lookup.openEncounters) {
        if (encounter.campaignArcId !== arcId) continue;
        if (!lookup.playerInFocusedEncounter) continue;
        if (!playerCanSeeEncounter(lookup, encounter)) continue;
        items.push(
            encounterItem({
                id: encounter.id,
                name: encounter.name,
                summary: null,
                section: "revealed",
                visibility: "revealed",
                kind: "live",
                fallback: lookup.labels.untitledEncounter,
            })
        );
        remember(encounter.id, encounter.name);
        if (encounter.campaignEncounterId) {
            remember(encounter.campaignEncounterId, encounter.name);
        }
    }

    for (const entry of lookup.runLog) {
        if (entry.campaignArcId !== arcId) continue;
        const id =
            entry.playEncounterId ?? entry.campaignEncounterId ?? entry.id;
        if (alreadySeen(id, entry.name)) continue;
        if (!playerCanSeeEncounter(lookup, entry)) continue;
        items.push(
            encounterItem({
                id,
                name: entry.name,
                summary: null,
                section: "revealed",
                visibility: "revealed",
                fallback: lookup.labels.untitledEncounter,
            })
        );
        remember(id, entry.name);
    }

    for (const encounter of lookup.encounters) {
        if (encounter.status !== "closed") continue;
        if (encounter.campaignArcId !== arcId) continue;
        if (alreadySeen(encounter.id, encounter.name)) continue;
        if (!playerCanSeeEncounter(lookup, encounter)) continue;
        items.push(
            encounterItem({
                id: encounter.id,
                name: encounter.name,
                summary: null,
                section: "revealed",
                visibility: "revealed",
                fallback: lookup.labels.untitledEncounter,
            })
        );
        remember(encounter.id, encounter.name);
    }

    return items;
}

export function resolveCampaignReading(
    lookup: ReadingLookup
): CampaignReadingDetails {
    const item = lookup.item;
    if (item.kind === "arc") {
        const arc = lookup.shelf?.arcs.find((row) => row.id === item.id);
        return {
            item: {
                ...item,
                name: displayName(
                    arc?.name ?? item.name,
                    lookup.labels.untitledArc
                ),
                summary: item.summary ?? arc?.summary ?? null,
            },
            encounterKind: null,
            campaignEncounterId: null,
            campaignArcId: item.id,
            arcEncounters: lookup.canRunTable
                ? guideArcEncounters(lookup, item.id)
                : playerArcEncounters(lookup, item.id),
        };
    }

    if (item.kind === "live") {
        const live = findPlayEncounter(lookup, item.id);
        const campaignEncounterId = live?.campaignEncounterId ?? null;
        return {
            item: {
                ...item,
                name: displayName(
                    live?.name ?? item.name,
                    lookup.labels.untitledEncounter
                ),
                summary:
                    item.summary ??
                    shelfSummary(lookup.shelf, campaignEncounterId),
            },
            encounterKind: live?.kind ?? null,
            campaignEncounterId,
            campaignArcId: live?.campaignArcId ?? null,
            arcEncounters: [],
        };
    }

    const shelfEncounter = lookup.shelf?.encounters.find(
        (row) => row.id === item.id
    );
    const planned = findPlanItem(lookup, item.id);
    const played = findPlayEncounter(lookup, item.id);
    const logged = findRunLog(lookup, item.id);
    const campaignEncounterId =
        shelfEncounter?.id ??
        planned?.campaignEncounterId ??
        played?.campaignEncounterId ??
        logged?.campaignEncounterId ??
        (item.kind === "encounter" ? item.id : null);

    return {
        item: {
            ...item,
            name: displayName(
                shelfEncounter?.name ??
                    planned?.name ??
                    played?.name ??
                    logged?.name ??
                    item.name,
                lookup.labels.untitledEncounter
            ),
            summary:
                item.summary ??
                shelfEncounter?.summary ??
                shelfSummary(lookup.shelf, campaignEncounterId),
        },
        encounterKind:
            shelfEncounter?.kind ??
            planned?.kind ??
            played?.kind ??
            logged?.kind ??
            null,
        campaignEncounterId,
        campaignArcId: arcIdForEncounter(lookup, campaignEncounterId),
        arcEncounters: [],
    };
}
