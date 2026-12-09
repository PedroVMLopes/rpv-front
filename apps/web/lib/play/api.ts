import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import type { Json } from "@/lib/supabase/database.types";
import type {
    EncounterKind,
    LoadPlayTableOptions,
    PlayCombatant,
    PlayEncounter,
    PlayParticipant,
    PlayRoll,
    PlaySession,
    PlaySessionPlanItem,
    PlaySessionRunLogEntry,
    PlayTableSnapshot,
    PlayTurn,
    PlayTurnEntry,
} from "./types";

/** Pick which open encounter receives detail + roll stamp. */
export function resolvePlayEncounterFocus(args: {
    openEncounters: PlayEncounter[];
    preferredId?: string | null;
    viewerEncounterIds?: string[] | null;
}): PlayEncounter | null {
    const opens = args.openEncounters;
    if (opens.length === 0) return null;

    if (args.preferredId) {
        const preferred = opens.find((encounter) => encounter.id === args.preferredId);
        if (preferred) return preferred;
    }

    const viewerIds = new Set(args.viewerEncounterIds ?? []);
    if (viewerIds.size > 0) {
        const forViewer = opens.filter((encounter) => viewerIds.has(encounter.id));
        if (forViewer.length === 1) return forViewer[0]!;
        if (forViewer.length > 1) {
            return [...forViewer].sort((a, b) =>
                b.openedAt.localeCompare(a.openedAt)
            )[0]!;
        }
    }

    // Encounter rows are loaded opened_at desc.
    return opens[0]!;
}

export function isCharacterAlreadyInOpenEncounterError(error: unknown): boolean {
    const message =
        error instanceof Error
            ? error.message
            : typeof error === "string"
              ? error
              : "";
    return message.includes("character is already in an open encounter");
}

function asRecord(value: Json | null): Record<string, Json | undefined> {
    if (value && typeof value === "object" && !Array.isArray(value)) {
        return value as Record<string, Json | undefined>;
    }
    throw new Error("Unexpected play response");
}

function text(value: Json | undefined): string {
    return typeof value === "string" ? value : "";
}

function day(value: string): string {
    return value.slice(0, 10);
}

function kindOf(value: string): EncounterKind {
    if (
        value === "combat" ||
        value === "social" ||
        value === "exploration" ||
        value === "other"
    ) {
        return value;
    }
    return "other";
}

function mapSession(row: {
    id: string;
    campaign_id: string;
    name: string;
    played_on: string;
    status: string;
    opened_at: string;
    closed_at: string | null;
}): PlaySession {
    return {
        id: row.id,
        campaignId: row.campaign_id,
        name: row.name,
        playedOn: day(row.played_on),
        status: row.status === "closed" ? "closed" : "open",
        openedAt: row.opened_at,
        closedAt: row.closed_at,
    };
}

function mapEncounter(row: {
    id: string;
    play_session_id: string;
    campaign_id: string;
    name: string;
    kind: string;
    status: string;
    turn_state: string;
    turn_index: number | null;
    combatant_secrets?: boolean | null;
    opened_at: string;
    closed_at: string | null;
    campaign_encounter_id?: string | null;
    campaign_arc_id?: string | null;
}): PlayEncounter {
    return {
        id: row.id,
        playSessionId: row.play_session_id,
        campaignId: row.campaign_id,
        name: row.name,
        kind: kindOf(row.kind),
        status: row.status === "closed" ? "closed" : "open",
        turnState: row.turn_state === "running" ? "running" : "setup",
        turnIndex: row.turn_index,
        combatantSecrets: row.combatant_secrets === true,
        openedAt: row.opened_at,
        closedAt: row.closed_at,
        campaignEncounterId: row.campaign_encounter_id ?? null,
        campaignArcId: row.campaign_arc_id ?? null,
    };
}

function rollTotal(payload: Json): number | null {
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
        return null;
    }
    const total = (payload as { total?: unknown }).total;
    return typeof total === "number" ? total : null;
}

async function loadViewerOpenEncounterIds(
    characterId: string,
    openEncounterIds: string[]
): Promise<string[]> {
    if (!characterId || openEncounterIds.length === 0) return [];
    const client = getSupabaseBrowserClient();
    const { data, error } = await client
        .from("play_encounter_participants")
        .select("play_encounter_id")
        .eq("character_id", characterId)
        .in("play_encounter_id", openEncounterIds);
    if (error) throw new Error(error.message);
    return (data ?? [])
        .map((row) => row.play_encounter_id)
        .filter((id): id is string => typeof id === "string");
}

export async function loadPlayTable(
    campaignId: string,
    options: LoadPlayTableOptions = {}
): Promise<PlayTableSnapshot> {
    const client = getSupabaseBrowserClient();
    const { data: sessionRows, error: sessionError } = await client
        .from("play_sessions")
        .select(
            "id, campaign_id, name, played_on, status, opened_at, closed_at"
        )
        .eq("campaign_id", campaignId)
        .order("opened_at", { ascending: false });
    if (sessionError) throw new Error(sessionError.message);

    const sessions = (sessionRows ?? []).map(mapSession);
    const openSession = sessions.find((session) => session.status === "open") ?? null;
    if (!openSession) {
        return {
            sessions,
            openSession: null,
            encounters: [],
            openEncounters: [],
            openEncounter: null,
            participants: [],
            combatants: [],
            turns: [],
            sessionRolls: [],
            planItems: [],
            runLog: [],
        };
    }

    const { data: encounterRows, error: encounterError } = await client
        .from("play_encounters")
        .select(
            "id, play_session_id, campaign_id, name, kind, status, turn_state, turn_index, combatant_secrets, opened_at, closed_at, campaign_encounter_id, campaign_arc_id"
        )
        .eq("play_session_id", openSession.id)
        .order("opened_at", { ascending: false });
    if (encounterError) throw new Error(encounterError.message);

    const encounters = (encounterRows ?? []).map(mapEncounter);
    const openEncounters = encounters.filter(
        (encounter) => encounter.status === "open"
    );

    const viewerEncounterIds = options.viewerCharacterId
        ? await loadViewerOpenEncounterIds(
              options.viewerCharacterId,
              openEncounters.map((encounter) => encounter.id)
          )
        : [];

    const openEncounter = resolvePlayEncounterFocus({
        openEncounters,
        preferredId: options.focusEncounterId,
        viewerEncounterIds,
    });

    const [participants, combatants, turns, sessionRolls] = await Promise.all([
        openEncounter
            ? loadParticipants(openEncounter.id)
            : Promise.resolve([]),
        openEncounter
            ? loadCombatants(openEncounter.id)
            : Promise.resolve([]),
        openEncounter ? loadTurns(openEncounter.id) : Promise.resolve([]),
        loadRolls(openSession.id),
    ]);
    const planItems = await loadPlanItems(openSession.id);
    const runLog = await loadRunLog(openSession.id);

    return {
        sessions,
        openSession,
        encounters,
        openEncounters,
        openEncounter,
        participants,
        combatants,
        turns,
        sessionRolls,
        planItems,
        runLog,
    };
}

async function loadParticipants(encounterId: string): Promise<PlayParticipant[]> {
    const client = getSupabaseBrowserClient();
    const { data, error } = await client
        .from("play_encounter_participants")
        .select("character_id, initiative")
        .eq("play_encounter_id", encounterId);
    if (error) throw new Error(error.message);
    return (data ?? []).map((row) => ({
        characterId: row.character_id,
        initiative:
            typeof row.initiative === "number" ? row.initiative : null,
    }));
}

async function loadCombatants(encounterId: string): Promise<PlayCombatant[]> {
    const data = await call("list_play_encounter_combatants", {
        p_encounter_id: encounterId,
    });
    if (!Array.isArray(data)) {
        throw new Error("Unexpected combatant list");
    }
    return data.map((raw) => {
        const row = asRecord(raw as Json);
        const statusText = text(row.status);
        return {
            id: text(row.id),
            name: text(row.name),
            hp: typeof row.hp === "number" ? row.hp : null,
            maxHp: typeof row.max_hp === "number" ? row.max_hp : null,
            note: typeof row.note === "string" ? row.note : null,
            status:
                statusText === "defeated" || statusText === "removed"
                    ? statusText
                    : "up",
            initiative:
                typeof row.initiative === "number" ? row.initiative : null,
            createdAt: text(row.created_at),
        };
    });
}

async function loadTurns(encounterId: string): Promise<PlayTurn[]> {
    const client = getSupabaseBrowserClient();
    const { data, error } = await client
        .from("play_encounter_turns")
        .select("position, subject_kind, character_id, combatant_id")
        .eq("play_encounter_id", encounterId)
        .order("position", { ascending: true });
    if (error) throw new Error(error.message);
    return (data ?? []).map((row) => ({
        position: row.position,
        subjectKind: row.subject_kind === "combatant" ? "combatant" : "character",
        characterId: row.character_id,
        combatantId: row.combatant_id,
    }));
}

async function loadRolls(playSessionId: string): Promise<PlayRoll[]> {
    const client = getSupabaseBrowserClient();
    const { data, error } = await client
        .from("roll_log")
        .select(
            "id, label, payload, visibility, actor_id, character_id, play_encounter_id, client_created_at"
        )
        .eq("play_session_id", playSessionId)
        .order("seq", { ascending: false })
        .limit(40);
    if (error) throw new Error(error.message);
    return (data ?? []).map((row) => ({
        id: row.id,
        label: row.label,
        total: rollTotal(row.payload),
        visibility:
            row.visibility === "private" || row.visibility === "gm"
                ? row.visibility
                : "party",
        actorId: row.actor_id ?? null,
        characterId: row.character_id,
        playEncounterId: row.play_encounter_id,
        clientCreatedAt: row.client_created_at,
    }));
}

async function call(name: string, args: Record<string, Json>): Promise<Json> {
    const client = getSupabaseBrowserClient();
    const { data, error } = await client.rpc(
        name as "open_play_session",
        args as { p_campaign_id: string; p_name: string; p_played_on: string }
    );
    if (error) throw new Error(error.message);
    return data;
}

export async function openPlaySession(
    campaignId: string,
    name: string,
    playedOn: string
): Promise<string> {
    const data = await call("open_play_session", {
        p_campaign_id: campaignId,
        p_name: name,
        p_played_on: playedOn,
    });
    return text(asRecord(data).play_session_id);
}

export async function closePlaySession(playSessionId: string): Promise<void> {
    await call("close_play_session", { p_play_session_id: playSessionId });
}

export async function openPlayEncounter(
    playSessionId: string,
    name: string,
    kind: EncounterKind,
    bridges?: {
        campaignEncounterId?: string | null;
        campaignArcId?: string | null;
    }
): Promise<string> {
    const data = await call("open_play_encounter", {
        p_play_session_id: playSessionId,
        p_name: name,
        p_kind: kind,
        p_campaign_encounter_id: bridges?.campaignEncounterId ?? null,
        p_campaign_arc_id: bridges?.campaignArcId ?? null,
    });
    return text(asRecord(data).play_encounter_id);
}

export async function closePlayEncounter(encounterId: string): Promise<void> {
    await call("close_play_encounter", { p_encounter_id: encounterId });
}

export async function reopenPlayEncounter(encounterId: string): Promise<void> {
    await call("reopen_play_encounter", { p_encounter_id: encounterId });
}

export async function reopenPlaySession(playSessionId: string): Promise<void> {
    await call("reopen_play_session", { p_play_session_id: playSessionId });
}

async function loadPlanItems(
    playSessionId: string
): Promise<PlaySessionPlanItem[]> {
    const client = getSupabaseBrowserClient();
    const { data, error } = await client
        .from("play_session_plan_items")
        .select(
            "id, play_session_id, campaign_encounter_id, campaign_arc_id, position, campaign_encounters(name, kind)"
        )
        .eq("play_session_id", playSessionId)
        .order("position", { ascending: true });
    if (error) throw new Error(error.message);
    return (data ?? []).map((row) => {
        const joined = row.campaign_encounters as
            | { name?: string; kind?: string }
            | { name?: string; kind?: string }[]
            | null;
        const encounter = Array.isArray(joined) ? joined[0] : joined;
        return {
            id: row.id,
            playSessionId: row.play_session_id,
            campaignEncounterId: row.campaign_encounter_id,
            campaignArcId: row.campaign_arc_id,
            position: row.position,
            name:
                typeof encounter?.name === "string" && encounter.name
                    ? encounter.name
                    : "",
            kind: kindOf(
                typeof encounter?.kind === "string" ? encounter.kind : "other"
            ),
        };
    });
}

async function loadRunLog(
    playSessionId: string
): Promise<PlaySessionRunLogEntry[]> {
    const client = getSupabaseBrowserClient();
    const { data, error } = await client
        .from("play_session_run_log")
        .select(
            "id, play_session_id, name, kind, logged_at, play_encounter_id, campaign_encounter_id, campaign_arc_id"
        )
        .eq("play_session_id", playSessionId)
        .order("logged_at", { ascending: true });
    if (error) throw new Error(error.message);
    return (data ?? []).map((row) => ({
        id: row.id,
        playSessionId: row.play_session_id,
        name: row.name,
        kind: kindOf(row.kind),
        loggedAt: row.logged_at,
        playEncounterId: row.play_encounter_id,
        campaignEncounterId: row.campaign_encounter_id,
        campaignArcId: row.campaign_arc_id,
    }));
}

export type SessionPlanDraftItem = {
    campaignEncounterId: string;
    campaignArcId?: string | null;
};

export async function setPlaySessionPlan(
    playSessionId: string,
    items: SessionPlanDraftItem[]
): Promise<void> {
    await call("set_play_session_plan", {
        p_play_session_id: playSessionId,
        p_items: items.map((item) => ({
            campaign_encounter_id: item.campaignEncounterId,
            campaign_arc_id: item.campaignArcId ?? null,
        })),
    });
}

export async function appendPlaySessionRunLog(args: {
    playSessionId: string;
    name: string;
    kind: EncounterKind;
    playEncounterId?: string | null;
    campaignEncounterId?: string | null;
    campaignArcId?: string | null;
}): Promise<void> {
    await call("append_play_session_run_log", {
        p_play_session_id: args.playSessionId,
        p_name: args.name,
        p_kind: args.kind,
        p_play_encounter_id: args.playEncounterId ?? null,
        p_campaign_encounter_id: args.campaignEncounterId ?? null,
        p_campaign_arc_id: args.campaignArcId ?? null,
    });
}

/** Open a shelf scene from the plan and drop it from the agenda. */
export async function runPlanItem(args: {
    playSessionId: string;
    item: PlaySessionPlanItem;
    remainingItems: PlaySessionPlanItem[];
}): Promise<string> {
    const playEncounterId = await openPlayEncounter(
        args.playSessionId,
        args.item.name,
        args.item.kind,
        {
            campaignEncounterId: args.item.campaignEncounterId,
            campaignArcId: args.item.campaignArcId,
        }
    );
    await setPlaySessionPlan(
        args.playSessionId,
        args.remainingItems
            .filter((row) => row.id !== args.item.id)
            .map((row) => ({
                campaignEncounterId: row.campaignEncounterId,
                campaignArcId: row.campaignArcId,
            }))
    );
    return playEncounterId;
}

export async function removeEncounterParticipant(
    encounterId: string,
    characterId: string
): Promise<void> {
    await call("remove_encounter_participant", {
        p_encounter_id: encounterId,
        p_character_id: characterId,
    });
}

export async function addEncounterParticipant(
    encounterId: string,
    characterId: string
): Promise<void> {
    await call("add_encounter_participant", {
        p_encounter_id: encounterId,
        p_character_id: characterId,
    });
}

export async function moveEncounterParticipant(
    encounterId: string,
    characterId: string
): Promise<void> {
    await call("move_encounter_participant", {
        p_encounter_id: encounterId,
        p_character_id: characterId,
    });
}

export async function addEncounterCombatant(
    encounterId: string,
    name: string,
    maxHp: number,
    note: string
): Promise<void> {
    await call("add_encounter_combatant", {
        p_encounter_id: encounterId,
        p_name: name,
        p_max_hp: maxHp,
        p_note: note,
    });
}

export async function setCombatantHp(
    combatantId: string,
    hp: number
): Promise<void> {
    await call("set_combatant_hp", { p_combatant_id: combatantId, p_hp: hp });
}

export async function setCombatantNote(
    combatantId: string,
    note: string
): Promise<void> {
    await call("set_combatant_note", {
        p_combatant_id: combatantId,
        p_note: note,
    });
}

export async function defeatEncounterCombatant(
    combatantId: string
): Promise<void> {
    await call("defeat_encounter_combatant", { p_combatant_id: combatantId });
}

export async function removeEncounterCombatant(
    combatantId: string
): Promise<void> {
    await call("remove_encounter_combatant", { p_combatant_id: combatantId });
}

export async function restoreEncounterCombatant(
    combatantId: string
): Promise<void> {
    await call("restore_encounter_combatant", { p_combatant_id: combatantId });
}

export async function setEncounterOrder(
    encounterId: string,
    entries: readonly PlayTurnEntry[]
): Promise<void> {
    await call("set_encounter_order", {
        p_encounter_id: encounterId,
        p_entries: entries.map((entry) => ({ kind: entry.kind, id: entry.id })),
    });
}

export async function startEncounterTurns(encounterId: string): Promise<void> {
    await call("start_encounter_turns", { p_encounter_id: encounterId });
}

export async function advanceEncounterTurn(encounterId: string): Promise<void> {
    await call("advance_encounter_turn", { p_encounter_id: encounterId });
}

export async function rewindEncounterTurn(encounterId: string): Promise<void> {
    await call("rewind_encounter_turn", { p_encounter_id: encounterId });
}

export async function setEncounterCombatantSecrets(
    encounterId: string,
    secrets: boolean
): Promise<void> {
    await call("set_encounter_combatant_secrets", {
        p_encounter_id: encounterId,
        p_secrets: secrets,
    });
}

export async function setEncounterInitiative(
    encounterId: string,
    entries: readonly {
        kind: "character" | "combatant";
        id: string;
        initiative: number | null;
    }[]
): Promise<void> {
    await call("set_encounter_initiative", {
        p_encounter_id: encounterId,
        p_entries: entries.map((entry) => ({
            kind: entry.kind,
            id: entry.id,
            initiative: entry.initiative,
        })),
    });
}
