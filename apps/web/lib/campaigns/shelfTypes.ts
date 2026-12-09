export type ShelfEncounterKind = "combat" | "social" | "exploration" | "other";

export type ShelfMemberProgress = "pending" | "done";

export interface ShelfEncounter {
    id: string;
    campaignId: string;
    name: string;
    kind: ShelfEncounterKind;
    summary: string | null;
    systemKey: string;
}

export interface ShelfArc {
    id: string;
    campaignId: string;
    name: string;
    summary: string | null;
    systemKey: string;
}

export interface ShelfArcMember {
    campaignArcId: string;
    campaignEncounterId: string;
    position: number;
    progress: ShelfMemberProgress;
}

export interface CampaignShelfSnapshot {
    encounters: ShelfEncounter[];
    arcs: ShelfArc[];
    members: ShelfArcMember[];
}
