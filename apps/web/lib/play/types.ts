export type EncounterKind = "combat" | "social" | "exploration" | "other";

export type PlaySessionStatus = "open" | "closed";

export type PlaySession = {
    id: string;
    campaignId: string;
    name: string;
    /** Calendar day the guide typed, `YYYY-MM-DD`. */
    playedOn: string;
    status: PlaySessionStatus;
    openedAt: string;
    closedAt: string | null;
};

export type PlayEncounter = {
    id: string;
    playSessionId: string;
    campaignId: string;
    name: string;
    kind: EncounterKind;
    status: PlaySessionStatus;
    turnState: "setup" | "running";
    /** Position of the acting entry. Null until the order starts, and after it ends. */
    turnIndex: number | null;
    /** When true, non-guides see combatants without hp/note. */
    combatantSecrets: boolean;
    openedAt: string;
    closedAt: string | null;
};

export type PlayParticipant = {
    characterId: string;
    initiative: number | null;
};

export type CombatantStatus = "up" | "defeated" | "removed";

export type PlayCombatant = {
    id: string;
    name: string;
    /** Null when secrets hide vitals from this viewer. */
    hp: number | null;
    maxHp: number | null;
    note: string | null;
    status: CombatantStatus;
    initiative: number | null;
    createdAt: string;
};

export type PlayTurn = {
    position: number;
    subjectKind: "character" | "combatant";
    characterId: string | null;
    combatantId: string | null;
};

export type PlayTurnEntry = {
    kind: "character" | "combatant";
    id: string;
};

export type PlayRoll = {
    id: string;
    label: string;
    total: number | null;
    visibility: "private" | "party" | "gm";
    actorId: string | null;
    characterId: string | null;
    playEncounterId: string | null;
    clientCreatedAt: string;
};

export type PlayTableSnapshot = {
    sessions: PlaySession[];
    openSession: PlaySession | null;
    encounters: PlayEncounter[];
    /** All open encounters on the sitting (party split). */
    openEncounters: PlayEncounter[];
    /** Focused open encounter whose detail rows are loaded. */
    openEncounter: PlayEncounter | null;
    participants: PlayParticipant[];
    combatants: PlayCombatant[];
    turns: PlayTurn[];
    sessionRolls: PlayRoll[];
};

export type LoadPlayTableOptions = {
    focusEncounterId?: string | null;
    viewerCharacterId?: string | null;
};
