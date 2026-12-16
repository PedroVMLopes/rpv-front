import {
    createClient,
    type SupabaseClient,
    type User,
} from "@supabase/supabase-js";
import { buildStoredCharacter } from "@/lib/character/buildCharacter";
import { dehydrateStoredCharacter } from "@/lib/localDb/characterHydration";
import { createSupabaseSyncTransport } from "@/lib/supabase/syncTransport";
import type { Database } from "@/lib/supabase/database.types";
import { resolveE2eSupabase } from "./env";

export type E2eClient = SupabaseClient<Database>;

export const E2E_PASSWORD = "e2e-pass-123456";

export interface E2eUser {
    label: string;
    email: string;
    password: string;
    displayName: string;
    client: E2eClient;
    user: User;
    soloCampaignId: string;
    soloSessionId: string;
}

const RUN_ID = Math.random().toString(36).slice(2, 8);

function newClient(): E2eClient {
    const { url, key } = resolveE2eSupabase();
    return createClient<Database>(url, key, {
        auth: {
            persistSession: false,
            autoRefreshToken: false,
            detectSessionInUrl: false,
        },
    });
}

/**
 * Creates a confirmed user on the local stack (email confirmations are off in
 * `supabase/config.jsonc`) and bootstraps its solo workspace, mirroring what
 * the app does right after sign-up.
 */
export async function createE2eUser(label: string): Promise<E2eUser> {
    const client = newClient();
    const email = `e2e-${label}-${RUN_ID}-${Date.now()}@example.test`;
    const displayName = `E2E ${label}`;
    const { data, error } = await client.auth.signUp({
        email,
        password: E2E_PASSWORD,
        options: { data: { display_name: displayName } },
    });
    if (error || !data.user || !data.session) {
        throw new Error(
            `signUp failed for ${label}: ${error?.message ?? "no session (are email confirmations on?)"}`
        );
    }
    const bootstrap = await client.rpc("bootstrap_solo_workspace", {
        p_system_key: "dnd",
        p_display_name: displayName,
    });
    if (bootstrap.error) {
        throw new Error(`bootstrap failed: ${bootstrap.error.message}`);
    }
    const record = bootstrap.data as {
        campaign_id: string;
        session_id: string;
    };
    return {
        label,
        email,
        password: E2E_PASSWORD,
        displayName,
        client,
        user: data.user,
        soloCampaignId: record.campaign_id,
        soloSessionId: record.session_id,
    };
}

const ATTRIBUTES = [
    "strength",
    "dexterity",
    "constitution",
    "intelligence",
    "wisdom",
    "charisma",
].map((name) => ({ name, value: 10 }));

/**
 * Writes a minimal player character for `owner` straight into Supabase. The
 * app pulls it into IndexedDB after sign-in, which also exercises the sync
 * pull path instead of the long creation wizard.
 */
export async function seedPlayerCharacter(
    owner: E2eUser,
    name: string
): Promise<{ id: string; name: string }> {
    const id = crypto.randomUUID();
    const character = buildStoredCharacter({
        id,
        type: "player",
        system: "dnd",
        locale: "en",
        formData: {
            name,
            ac: 14,
            attributes: ATTRIBUTES,
            characterClass: "fighter",
            race: "human",
            level: 1,
            language: "en",
        },
    });
    const bundle = dehydrateStoredCharacter(character, {
        ownerId: owner.user.id,
        actorId: owner.user.id,
        now: new Date().toISOString(),
        campaignId: owner.soloCampaignId,
        sessionId: owner.soloSessionId,
    });
    const transport = createSupabaseSyncTransport({ client: owner.client });
    await transport.upsertCharacterBuild(bundle);
    return { id, name };
}

export async function createCampaignViaApi(
    owner: E2eUser,
    name: string
): Promise<{ campaignId: string; inviteCode: string }> {
    const { data, error } = await owner.client.rpc("create_campaign", {
        p_name: name,
        p_system_key: "dnd",
    });
    if (error) throw new Error(`create_campaign failed: ${error.message}`);
    const row = data as { campaign_id: string; invite_code: string };
    return { campaignId: row.campaign_id, inviteCode: row.invite_code };
}

export async function joinCampaignViaApi(
    player: E2eUser,
    inviteCode: string,
    characterId: string
): Promise<void> {
    const { error } = await player.client.rpc("join_campaign", {
        p_code: inviteCode,
        p_character_id: characterId,
    });
    if (error) throw new Error(`join_campaign failed: ${error.message}`);
}
