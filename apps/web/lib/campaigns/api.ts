import { resolveDefaultSystemKey } from "@/lib/supabase/bootstrapSoloWorkspace";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import type { Json } from "@/lib/supabase/database.types";

export interface CampaignSummary {
    id: string;
    name: string;
    systemKey: string;
    ownerId: string;
}

export interface CampaignSeat {
    userId: string;
    role: "gm" | "player" | "observer";
    characterId: string | null;
    displayName: string;
}

export interface CampaignDetail {
    campaign: CampaignSummary;
    sessionId: string;
    seats: CampaignSeat[];
}

export interface CreatedCampaign {
    campaignId: string;
    sessionId: string;
    name: string;
    systemKey: string;
    inviteCode: string;
}

function asRecord(value: Json | null): Record<string, Json | undefined> {
    if (value && typeof value === "object" && !Array.isArray(value)) {
        return value as Record<string, Json | undefined>;
    }
    throw new Error("Unexpected campaign response");
}

function text(value: Json | undefined): string {
    return typeof value === "string" ? value : "";
}

function roleOf(value: string): CampaignSeat["role"] {
    if (value === "gm" || value === "observer") return value;
    return "player";
}

export function campaignErrorMessage(error: unknown): string {
    if (error instanceof Error && error.message) return error.message;
    if (
        error &&
        typeof error === "object" &&
        "message" in error &&
        typeof (error as { message?: unknown }).message === "string"
    ) {
        return (error as { message: string }).message;
    }
    // Stable English fallback for non-UI call sites / tests. UI should prefer
    // localizeUserFacingError(..., t) from userFacingError.ts.
    return "Campaign request failed";
}

export async function listCampaigns(): Promise<CampaignSummary[]> {
    const client = getSupabaseBrowserClient();
    const { data, error } = await client
        .from("campaigns")
        .select("id, name, system_key, owner_id")
        .eq("is_solo", false)
        .is("deleted_at", null)
        .order("created_at", { ascending: true });
    if (error) throw new Error(error.message);
    return (data ?? []).map((row) => ({
        id: row.id,
        name: row.name,
        systemKey: row.system_key,
        ownerId: row.owner_id,
    }));
}

export async function loadCampaign(campaignId: string): Promise<CampaignDetail | null> {
    const client = getSupabaseBrowserClient();
    const { data: campaign, error: campaignError } = await client
        .from("campaigns")
        .select("id, name, system_key, owner_id, is_solo, deleted_at")
        .eq("id", campaignId)
        .maybeSingle();
    if (campaignError) throw new Error(campaignError.message);
    if (!campaign || campaign.deleted_at || campaign.is_solo) return null;

    const { data: sessions, error: sessionError } = await client
        .from("sessions")
        .select("id, status, deleted_at, created_at")
        .eq("campaign_id", campaignId)
        .eq("status", "active")
        .is("deleted_at", null)
        .order("created_at", { ascending: true })
        .limit(1);
    if (sessionError) throw new Error(sessionError.message);
    const session = sessions?.[0];
    if (!session) return null;

    const { data: members, error: memberError } = await client
        .from("session_members")
        .select("user_id, role, character_id")
        .eq("session_id", session.id);
    if (memberError) throw new Error(memberError.message);

    const userIds = (members ?? []).map((member) => member.user_id);
    const names = new Map<string, string>();
    if (userIds.length > 0) {
        const { data: profiles, error: profileError } = await client
            .from("profiles")
            .select("id, display_name")
            .in("id", userIds);
        if (profileError) throw new Error(profileError.message);
        for (const profile of profiles ?? []) {
            names.set(profile.id, profile.display_name);
        }
    }

    return {
        campaign: {
            id: campaign.id,
            name: campaign.name,
            systemKey: campaign.system_key,
            ownerId: campaign.owner_id,
        },
        sessionId: session.id,
        seats: (members ?? []).map((member) => ({
            userId: member.user_id,
            role: roleOf(member.role),
            characterId: member.character_id,
            displayName: names.get(member.user_id) ?? "",
        })),
    };
}

export async function createCampaign(name: string): Promise<CreatedCampaign> {
    const client = getSupabaseBrowserClient();
    const { data, error } = await client.rpc("create_campaign", {
        p_name: name,
        p_system_key: resolveDefaultSystemKey(),
    });
    if (error) throw new Error(error.message);
    const row = asRecord(data);
    return {
        campaignId: text(row.campaign_id),
        sessionId: text(row.session_id),
        name: text(row.name),
        systemKey: text(row.system_key),
        inviteCode: text(row.invite_code),
    };
}

export async function regenerateInvite(campaignId: string): Promise<string> {
    const client = getSupabaseBrowserClient();
    const { data, error } = await client.rpc("regenerate_campaign_invite", {
        p_campaign_id: campaignId,
    });
    if (error) throw new Error(error.message);
    return text(asRecord(data).invite_code);
}

export async function lookupInvite(code: string): Promise<{
    campaignId: string;
    name: string;
    systemKey: string;
}> {
    const client = getSupabaseBrowserClient();
    const { data, error } = await client.rpc("lookup_campaign_invite", {
        p_code: code,
    });
    if (error) throw new Error(error.message);
    const row = asRecord(data);
    return {
        campaignId: text(row.campaign_id),
        name: text(row.name),
        systemKey: text(row.system_key),
    };
}

export async function joinCampaign(
    code: string,
    characterId: string
): Promise<{ campaignId: string; characterId: string; swapped: boolean }> {
    const client = getSupabaseBrowserClient();
    const { data, error } = await client.rpc("join_campaign", {
        p_code: code,
        p_character_id: characterId,
    });
    if (error) throw new Error(error.message);
    const row = asRecord(data);
    return {
        campaignId: text(row.campaign_id),
        characterId: text(row.character_id),
        swapped: row.swapped === true,
    };
}

export async function setMyCampaignCharacter(
    campaignId: string,
    characterId: string
): Promise<void> {
    const client = getSupabaseBrowserClient();
    const { error } = await client.rpc("set_my_campaign_character", {
        p_campaign_id: campaignId,
        p_character_id: characterId,
    });
    if (error) throw new Error(error.message);
}

export async function leaveCampaign(campaignId: string): Promise<void> {
    const client = getSupabaseBrowserClient();
    const { error } = await client.rpc("leave_campaign", {
        p_campaign_id: campaignId,
    });
    if (error) throw new Error(error.message);
}

export async function removeCampaignMember(
    campaignId: string,
    userId: string
): Promise<void> {
    const client = getSupabaseBrowserClient();
    const { error } = await client.rpc("remove_campaign_member", {
        p_campaign_id: campaignId,
        p_user_id: userId,
    });
    if (error) throw new Error(error.message);
}

export async function setCampaignMemberRole(
    campaignId: string,
    userId: string,
    role: "gm" | "player"
): Promise<void> {
    const client = getSupabaseBrowserClient();
    const { error } = await client.rpc("set_campaign_member_role", {
        p_campaign_id: campaignId,
        p_user_id: userId,
        p_role: role,
    });
    if (error) throw new Error(error.message);
}
