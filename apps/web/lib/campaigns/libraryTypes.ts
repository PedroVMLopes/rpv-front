export type LibraryEncounterKind =
    | "combat"
    | "social"
    | "exploration"
    | "other";

export interface LibraryEncounterDef {
    id: string;
    name: string;
    kind: LibraryEncounterKind;
    summary: string | null;
    systemKey: string;
}

export interface LibraryArcDef {
    id: string;
    name: string;
    summary: string | null;
    systemKey: string;
}

export interface LibraryArcMember {
    arcDefId: string;
    encounterDefId: string;
    position: number;
}

export interface PersonalLibrarySnapshot {
    encounters: LibraryEncounterDef[];
    arcs: LibraryArcDef[];
    members: LibraryArcMember[];
}
