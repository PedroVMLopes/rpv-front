import type { RealtimeChannel } from "@supabase/supabase-js";
import {
    getSupabaseBrowserClient,
    type SupabaseBrowserClient,
} from "@/lib/supabase/client";
import type { RealtimeConnectionStatus } from "@/lib/supabase/realtimeSession";

export type { RealtimeConnectionStatus };

export type PlaySubscription = {
    campaignId: string;
    playSessionId: string | null;
    encounterId: string | null;
    onChange: () => void;
    onStatusChange?: (status: RealtimeConnectionStatus) => void;
    client?: SupabaseBrowserClient;
    /** Coalesce bursty postgres_changes into one refresh. Default 150ms. */
    debounceMs?: number;
};

/**
 * Refetch hint for the play tables. Payloads are not applied; RLS still
 * filters the following select.
 */
export function subscribePlayTable(options: PlaySubscription): {
    dispose: () => void;
} {
    const supabase = options.client ?? getSupabaseBrowserClient();
    const debounceMs = options.debounceMs ?? 150;
    let disposed = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let channel: RealtimeChannel = supabase.channel(
        `rpv:play:${options.campaignId}:${options.playSessionId ?? "none"}:${options.encounterId ?? "none"}`
    );

    const emitStatus = (status: RealtimeConnectionStatus) => {
        if (!disposed) options.onStatusChange?.(status);
    };

    const notify = () => {
        if (disposed) return;
        if (debounceMs <= 0) {
            options.onChange();
            return;
        }
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => {
            timer = null;
            if (!disposed) options.onChange();
        }, debounceMs);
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
        // Combatants intentionally omit SELECT for non-guides (HP secrecy).
        // Mutations bump play_encounters.table_rev so the existing
        // play_encounters subscription above still triggers a refetch.
        for (const table of [
            "play_encounter_participants",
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

    emitStatus("connecting");
    channel.subscribe((status) => {
        if (disposed) return;
        if (status === "SUBSCRIBED") {
            emitStatus("connected");
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
            emitStatus("error");
        } else if (status === "CLOSED") {
            emitStatus("closed");
        }
    });

    return {
        dispose: () => {
            if (disposed) return;
            disposed = true;
            if (timer) {
                clearTimeout(timer);
                timer = null;
            }
            void Promise.resolve(supabase.removeChannel(channel)).catch(
                () => undefined
            );
        },
    };
}
