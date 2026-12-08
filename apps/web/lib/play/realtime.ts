import type { RealtimeChannel } from "@supabase/supabase-js";
import {
    getSupabaseBrowserClient,
    type SupabaseBrowserClient,
} from "@/lib/supabase/client";

export type PlaySubscription = {
    campaignId: string;
    playSessionId: string | null;
    encounterId: string | null;
    onChange: () => void;
    client?: SupabaseBrowserClient;
};

/**
 * Refetch hint for the play tables. Payloads are not applied; RLS still
 * filters the following select.
 */
export function subscribePlayTable(options: PlaySubscription): {
    dispose: () => void;
} {
    const supabase = options.client ?? getSupabaseBrowserClient();
    let disposed = false;
    let channel: RealtimeChannel = supabase.channel(
        `rpv:play:${options.campaignId}:${options.playSessionId ?? "none"}:${options.encounterId ?? "none"}`
    );

    const notify = () => {
        if (!disposed) options.onChange();
    };

    channel = channel.on(
        "postgres_changes",
        {
            event: "*",
            schema: "public",
            table: "play_sessions",
            filter: `campaign_id=eq.${options.campaignId}`,
        },
        notify
    );
    channel = channel.on(
        "postgres_changes",
        {
            event: "*",
            schema: "public",
            table: "play_encounters",
            filter: `campaign_id=eq.${options.campaignId}`,
        },
        notify
    );

    if (options.encounterId) {
        const encounterFilter = `play_encounter_id=eq.${options.encounterId}`;
        for (const table of [
            "play_encounter_participants",
            "play_encounter_combatants",
            "play_encounter_turns",
        ] as const) {
            channel = channel.on(
                "postgres_changes",
                {
                    event: "*",
                    schema: "public",
                    table,
                    filter: encounterFilter,
                },
                notify
            );
        }
    }

    if (options.playSessionId) {
        channel = channel.on(
            "postgres_changes",
            {
                event: "*",
                schema: "public",
                table: "roll_log",
                filter: `play_session_id=eq.${options.playSessionId}`,
            },
            notify
        );
    }

    channel.subscribe();

    return {
        dispose: () => {
            if (disposed) return;
            disposed = true;
            void Promise.resolve(supabase.removeChannel(channel)).catch(
                () => undefined
            );
        },
    };
}
