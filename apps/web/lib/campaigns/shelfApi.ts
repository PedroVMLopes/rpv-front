import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import type { Json } from "@/lib/supabase/database.types";
import type {
    CampaignShelfSnapshot,
    ShelfArc,
    ShelfArcMember,
    ShelfEncounter,
    ShelfEncounterKind,
    ShelfMemberProgress,
} from "./shelfTypes";

function asRecord(value: Json | null): Record<string, Json | undefined> {
    if (value && typeof value === "object" && !Array.isArray(value)) {
        return value as Record<string, Json | undefined>;
    }
    throw new Error("Unexpected shelf response");
}

function text(value: Json | undefined): string {
    return typeof value === "string" ? value : "";
}

function kindOf(value: string): ShelfEncounterKind {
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

function progressOf(value: string): ShelfMemberProgress {
    return value === "done" ? "done" : "pending";
}

async function call(name: string, args: Record<string, Json>): Promise<Json> {
    const client = getSupabaseBrowserClient();
    const { data, error } = await client.rpc(
        name as "open_play_session",
        args as { p_campaign_id: string; p_name: string; p_played_on: string }
    );
    if (error) throw new Error(error.message);
    return data as Json;
}

function mapEncounter(row: {
    id: string;
    campaign_id: string;
    name: string;
    kind: string;
    summary: string | null;
    system_key: string;
}): ShelfEncounter {
    return {
        id: row.id,
        campaignId: row.campaign_id,
        name: row.name,
        kind: kindOf(row.kind),
        summary: row.summary,
        systemKey: row.system_key,
    };
}

function mapArc(row: {
    id: string;
    campaign_id: string;
    name: string;
    summary: string | null;
    system_key: string;
}): ShelfArc {
    return {
        id: row.id,
        campaignId: row.campaign_id,
        name: row.name,
        summary: row.summary,
        systemKey: row.system_key,
    };
}

function mapMember(row: {
    campaign_arc_id: string;
    campaign_encounter_id: string;
    position: number;
    progress: string;
}): ShelfArcMember {
    return {
        campaignArcId: row.campaign_arc_id,
        campaignEncounterId: row.campaign_encounter_id,
        position: row.position,
        progress: progressOf(row.progress),
    };
}

export async function loadCampaignShelf(
    campaignId: string
): Promise<CampaignShelfSnapshot> {
    const client = getSupabaseBrowserClient();

    const encountersQuery = await client
        .from("campaign_encounters")
        .select("id, campaign_id, name, kind, summary, system_key")
        .eq("campaign_id", campaignId)
        .is("deleted_at", null)
        .order("created_at", { ascending: true });
    if (encountersQuery.error) throw new Error(encountersQuery.error.message);

    const arcsQuery = await client
        .from("campaign_arcs")
        .select("id, campaign_id, name, summary, system_key")
        .eq("campaign_id", campaignId)
        .is("deleted_at", null)
        .order("created_at", { ascending: true });
    if (arcsQuery.error) throw new Error(arcsQuery.error.message);

    const arcs = (arcsQuery.data ?? []).map(mapArc);
    const arcIds = arcs.map((arc) => arc.id);

    let members: ShelfArcMember[] = [];
    if (arcIds.length > 0) {
        const membersQuery = await client
            .from("campaign_arc_members")
            .select(
                "campaign_arc_id, campaign_encounter_id, position, progress"
            )
            .in("campaign_arc_id", arcIds)
            .order("position", { ascending: true });
        if (membersQuery.error) throw new Error(membersQuery.error.message);
        members = (membersQuery.data ?? []).map(mapMember);
    }

    return {
        encounters: (encountersQuery.data ?? []).map(mapEncounter),
        arcs,
        members,
    };
}

export async function createCampaignEncounter(args: {
    campaignId: string;
    name: string;
    kind: ShelfEncounterKind;
    systemKey: string;
    summary?: string | null;
}): Promise<{ campaignEncounterId: string }> {
    const data = asRecord(
        await call("create_campaign_encounter", {
            p_campaign_id: args.campaignId,
            p_name: args.name,
            p_kind: args.kind,
            p_system_key: args.systemKey,
            p_summary: args.summary ?? null,
        })
    );
    return { campaignEncounterId: text(data.campaign_encounter_id) };
}

export async function createCampaignArc(args: {
    campaignId: string;
    name: string;
    systemKey: string;
    summary?: string | null;
}): Promise<{ campaignArcId: string }> {
    const data = asRecord(
        await call("create_campaign_arc", {
            p_campaign_id: args.campaignId,
            p_name: args.name,
            p_system_key: args.systemKey,
            p_summary: args.summary ?? null,
        })
    );
    return { campaignArcId: text(data.campaign_arc_id) };
}

export async function updateCampaignEncounter(args: {
    campaignEncounterId: string;
    name: string;
    kind: ShelfEncounterKind;
    summary?: string | null;
}): Promise<void> {
    await call("update_campaign_encounter", {
        p_campaign_encounter_id: args.campaignEncounterId,
        p_name: args.name,
        p_kind: args.kind,
        p_summary: args.summary ?? null,
    });
}

export async function updateCampaignArc(args: {
    campaignArcId: string;
    name: string;
    summary?: string | null;
}): Promise<void> {
    await call("update_campaign_arc", {
        p_campaign_arc_id: args.campaignArcId,
        p_name: args.name,
        p_summary: args.summary ?? null,
    });
}

export async function setCampaignArcMembers(args: {
    campaignArcId: string;
    campaignEncounterIds: string[];
}): Promise<void> {
    await call("set_campaign_arc_members", {
        p_campaign_arc_id: args.campaignArcId,
        p_campaign_encounter_ids: args.campaignEncounterIds,
    });
}

export async function markCampaignArcMemberProgress(args: {
    campaignArcId: string;
    campaignEncounterId: string;
    progress: ShelfMemberProgress;
}): Promise<void> {
    await call("mark_campaign_arc_member_progress", {
        p_campaign_arc_id: args.campaignArcId,
        p_campaign_encounter_id: args.campaignEncounterId,
        p_progress: args.progress,
    });
}

export async function forkCampaignEncounter(
    campaignEncounterId: string
): Promise<{ campaignEncounterId: string; forkedFrom: string }> {
    const data = asRecord(
        await call("fork_campaign_encounter", {
            p_campaign_encounter_id: campaignEncounterId,
        })
    );
    return {
        campaignEncounterId: text(data.campaign_encounter_id),
        forkedFrom: text(data.forked_from),
    };
}

/** Fork the encounter and swap it into this arc only (desanexar). */
export async function detachArcMember(args: {
    campaignArcId: string;
    campaignEncounterId: string;
    orderedEncounterIds: string[];
}): Promise<{ campaignEncounterId: string }> {
    const forked = await forkCampaignEncounter(args.campaignEncounterId);
    const nextIds = args.orderedEncounterIds.map((id) =>
        id === args.campaignEncounterId ? forked.campaignEncounterId : id
    );
    await setCampaignArcMembers({
        campaignArcId: args.campaignArcId,
        campaignEncounterIds: nextIds,
    });
    return { campaignEncounterId: forked.campaignEncounterId };
}
