import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import type { Json } from "@/lib/supabase/database.types";
import type {
    LibraryArcDef,
    LibraryArcMember,
    LibraryEncounterDef,
    LibraryEncounterKind,
    PersonalLibrarySnapshot,
} from "./libraryTypes";

function asRecord(value: Json | null): Record<string, Json | undefined> {
    if (value && typeof value === "object" && !Array.isArray(value)) {
        return value as Record<string, Json | undefined>;
    }
    throw new Error("Unexpected library response");
}

function text(value: Json | undefined): string {
    return typeof value === "string" ? value : "";
}

function kindOf(value: string): LibraryEncounterKind {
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

async function call(name: string, args: Record<string, Json>): Promise<Json> {
    const client = getSupabaseBrowserClient();
    const { data, error } = await client.rpc(
        name as "open_play_session",
        args as { p_campaign_id: string; p_name: string; p_played_on: string }
    );
    if (error) throw new Error(error.message);
    return data as Json;
}

export async function loadPersonalLibrary(): Promise<PersonalLibrarySnapshot> {
    const client = getSupabaseBrowserClient();

    const encountersQuery = await client
        .from("encounter_defs")
        .select("id, name, kind, summary, system_key")
        .is("deleted_at", null)
        .order("created_at", { ascending: true });
    if (encountersQuery.error) throw new Error(encountersQuery.error.message);

    const arcsQuery = await client
        .from("arc_defs")
        .select("id, name, summary, system_key")
        .is("deleted_at", null)
        .order("created_at", { ascending: true });
    if (arcsQuery.error) throw new Error(arcsQuery.error.message);

    const arcs = (arcsQuery.data ?? []).map(
        (row): LibraryArcDef => ({
            id: row.id,
            name: row.name,
            summary: row.summary,
            systemKey: row.system_key,
        })
    );
    const arcIds = arcs.map((arc) => arc.id);

    let members: LibraryArcMember[] = [];
    if (arcIds.length > 0) {
        const membersQuery = await client
            .from("arc_def_members")
            .select("arc_def_id, encounter_def_id, position")
            .in("arc_def_id", arcIds)
            .order("position", { ascending: true });
        if (membersQuery.error) throw new Error(membersQuery.error.message);
        members = (membersQuery.data ?? []).map((row) => ({
            arcDefId: row.arc_def_id,
            encounterDefId: row.encounter_def_id,
            position: row.position,
        }));
    }

    const encounters: LibraryEncounterDef[] = (encountersQuery.data ?? []).map(
        (row) => ({
            id: row.id,
            name: row.name,
            kind: kindOf(row.kind),
            summary: row.summary,
            systemKey: row.system_key,
        })
    );

    return { encounters, arcs, members };
}

export async function createEncounterDef(args: {
    name: string;
    kind: LibraryEncounterKind;
    systemKey: string;
    summary?: string | null;
}): Promise<{ encounterDefId: string }> {
    const data = asRecord(
        await call("create_encounter_def", {
            p_name: args.name,
            p_kind: args.kind,
            p_system_key: args.systemKey,
            p_summary: args.summary ?? null,
        })
    );
    return { encounterDefId: text(data.encounter_def_id) };
}

export async function createArcDef(args: {
    name: string;
    systemKey: string;
    summary?: string | null;
}): Promise<{ arcDefId: string }> {
    const data = asRecord(
        await call("create_arc_def", {
            p_name: args.name,
            p_system_key: args.systemKey,
            p_summary: args.summary ?? null,
        })
    );
    return { arcDefId: text(data.arc_def_id) };
}

export async function updateEncounterDef(args: {
    encounterDefId: string;
    name: string;
    kind: LibraryEncounterKind;
    summary?: string | null;
}): Promise<void> {
    await call("update_encounter_def", {
        p_encounter_def_id: args.encounterDefId,
        p_name: args.name,
        p_kind: args.kind,
        p_summary: args.summary ?? null,
    });
}

export async function updateArcDef(args: {
    arcDefId: string;
    name: string;
    summary?: string | null;
}): Promise<void> {
    await call("update_arc_def", {
        p_arc_def_id: args.arcDefId,
        p_name: args.name,
        p_summary: args.summary ?? null,
    });
}

export async function setArcDefMembers(args: {
    arcDefId: string;
    encounterDefIds: string[];
}): Promise<void> {
    await call("set_arc_def_members", {
        p_arc_def_id: args.arcDefId,
        p_encounter_def_ids: args.encounterDefIds,
    });
}

export async function softDeleteEncounterDef(
    encounterDefId: string
): Promise<void> {
    await call("soft_delete_encounter_def", {
        p_encounter_def_id: encounterDefId,
    });
}

export async function softDeleteArcDef(arcDefId: string): Promise<void> {
    await call("soft_delete_arc_def", { p_arc_def_id: arcDefId });
}

export async function forkEncounterDefToCampaign(args: {
    campaignId: string;
    encounterDefId: string;
}): Promise<{ campaignEncounterId: string }> {
    const data = asRecord(
        await call("fork_encounter_def_to_campaign", {
            p_campaign_id: args.campaignId,
            p_encounter_def_id: args.encounterDefId,
        })
    );
    return { campaignEncounterId: text(data.campaign_encounter_id) };
}

export async function forkArcDefToCampaign(args: {
    campaignId: string;
    arcDefId: string;
}): Promise<{ campaignArcId: string }> {
    const data = asRecord(
        await call("fork_arc_def_to_campaign", {
            p_campaign_id: args.campaignId,
            p_arc_def_id: args.arcDefId,
        })
    );
    return { campaignArcId: text(data.campaign_arc_id) };
}
