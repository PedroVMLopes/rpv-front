/**
 * Supabase Realtime session: change hints + lightweight presence.
 *
 * Rules (see AGENTS.md):
 * - System-agnostic: only table names of the generic game schema appear here.
 * - `postgres_changes` payloads are NEVER applied locally. They are only a
 *   hint that something changed, debounced into one `onRemoteChange()` call
 *   (the app wires it to `syncEngine.requestPull()`), so RLS and the pull
 *   path stay the single source of truth.
 * - Presence is informational (who is online); it never gates sync.
 */
import type { RealtimeChannel } from "@supabase/supabase-js";
import { getSupabaseBrowserClient, type SupabaseBrowserClient } from "./client";

export const DEFAULT_REALTIME_DEBOUNCE_MS = 150;

export type RealtimeConnectionStatus =
    | "connecting"
    | "connected"
    | "error"
    | "closed";

export interface RealtimePeer {
    userId: string;
    displayName: string;
    /** ISO-8601 */
    onlineAt: string;
}

export interface RealtimeSessionOptions {
    /** The signed-in user (presence identity). */
    userId: string;
    displayName?: string;
    /** Scopes the presence channel; defaults to the user's own topic. */
    campaignId?: string | null;
    /** Debounce window for `onRemoteChange` (default 150 ms). */
    debounceMs?: number;
    onRemoteChange: () => void;
    /** Other connected users (the caller itself is excluded). */
    onPeersChange?: (peers: RealtimePeer[]) => void;
    onStatusChange?: (status: RealtimeConnectionStatus) => void;
    client?: SupabaseBrowserClient;
    now?: () => string;
}

export interface RealtimeSessionHandle {
    /** Idempotent: clears the debounce timer, untracks and removes the channel. */
    dispose: () => void;
}

type PresencePayload = Partial<RealtimePeer> & { presence_ref?: string };

function collectPeers(
    state: Record<string, PresencePayload[]>,
    selfUserId: string
): RealtimePeer[] {
    const peers = new Map<string, RealtimePeer>();
    for (const [key, entries] of Object.entries(state)) {
        for (const entry of entries) {
            const userId =
                typeof entry.userId === "string" && entry.userId.length > 0
                    ? entry.userId
                    : key;
            if (userId === selfUserId) continue;
            const candidate: RealtimePeer = {
                userId,
                displayName:
                    typeof entry.displayName === "string"
                        ? entry.displayName
                        : "",
                onlineAt:
                    typeof entry.onlineAt === "string" ? entry.onlineAt : "",
            };
            const existing = peers.get(userId);
            if (!existing || candidate.onlineAt > existing.onlineAt) {
                peers.set(userId, candidate);
            }
        }
    }
    return [...peers.values()].sort(
        (a, b) =>
            a.onlineAt.localeCompare(b.onlineAt) ||
            a.userId.localeCompare(b.userId)
    );
}

export function startRealtimeSession(
    options: RealtimeSessionOptions
): RealtimeSessionHandle {
    const client = options.client ?? getSupabaseBrowserClient();
    const debounceMs = Math.max(
        0,
        options.debounceMs ?? DEFAULT_REALTIME_DEBOUNCE_MS
    );
    const now = options.now ?? (() => new Date().toISOString());
    const topic = `rpv:workspace:${options.campaignId ?? options.userId}`;

    let disposed = false;
    let hasBeenSubscribed = false;
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;

    const emitStatus = (status: RealtimeConnectionStatus): void => {
        if (!disposed) options.onStatusChange?.(status);
    };

    const scheduleRemoteChange = (): void => {
        if (disposed) return;
        if (debounceTimer !== null) clearTimeout(debounceTimer);
        debounceTimer = setTimeout(() => {
            debounceTimer = null;
            if (!disposed) options.onRemoteChange();
        }, debounceMs);
    };

    const channel: RealtimeChannel = client.channel(topic, {
        config: { presence: { key: options.userId } },
    });

    const watch = (
        event: "INSERT" | "*",
        table: "game_events" | "roll_log" | "characters" | "character_notes"
    ): void => {
        channel.on(
            "postgres_changes",
            { event, schema: "public", table },
            scheduleRemoteChange
        );
    };

    watch("INSERT", "game_events");
    watch("INSERT", "roll_log");
    watch("*", "characters");
    watch("*", "character_notes");

    channel.on("presence", { event: "sync" }, () => {
        if (disposed) return;
        options.onPeersChange?.(
            collectPeers(
                channel.presenceState() as unknown as Record<
                    string,
                    PresencePayload[]
                >,
                options.userId
            )
        );
    });

    emitStatus("connecting");

    channel.subscribe((status) => {
        if (disposed) return;
        if (status === "SUBSCRIBED") {
            emitStatus("connected");
            void channel
                .track({
                    userId: options.userId,
                    displayName: options.displayName ?? "",
                    onlineAt: now(),
                })
                .catch(() => undefined);
            // Changes made while the socket was down are only discoverable by
            // pulling again after a *re*-subscription.
            if (hasBeenSubscribed) scheduleRemoteChange();
            hasBeenSubscribed = true;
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
            if (debounceTimer !== null) {
                clearTimeout(debounceTimer);
                debounceTimer = null;
            }
            void Promise.resolve(channel.untrack()).catch(() => undefined);
            void Promise.resolve(client.removeChannel(channel)).catch(
                () => undefined
            );
        },
    };
}

export interface CampaignPresenceOptions {
    campaignId: string;
    userId: string;
    displayName?: string;
    onPeersChange?: (peers: RealtimePeer[]) => void;
    client?: SupabaseBrowserClient;
    now?: () => string;
}

/**
 * Presence for one shared campaign. Does not listen to postgres changes:
 * the solo workspace channel remains the pull hint.
 */
export function startCampaignPresence(
    options: CampaignPresenceOptions
): RealtimeSessionHandle {
    const client = options.client ?? getSupabaseBrowserClient();
    const now = options.now ?? (() => new Date().toISOString());
    const topic = `rpv:campaign:${options.campaignId}`;
    let disposed = false;

    const channel: RealtimeChannel = client.channel(topic, {
        config: { presence: { key: options.userId } },
    });

    channel.on("presence", { event: "sync" }, () => {
        if (disposed) return;
        options.onPeersChange?.(
            collectPeers(
                channel.presenceState() as unknown as Record<
                    string,
                    PresencePayload[]
                >,
                options.userId
            )
        );
    });

    channel.subscribe((status) => {
        if (disposed || status !== "SUBSCRIBED") return;
        void channel
            .track({
                userId: options.userId,
                displayName: options.displayName ?? "",
                onlineAt: now(),
            })
            .catch(() => undefined);
    });

    return {
        dispose: () => {
            if (disposed) return;
            disposed = true;
            void Promise.resolve(channel.untrack()).catch(() => undefined);
            void Promise.resolve(client.removeChannel(channel)).catch(
                () => undefined
            );
        },
    };
}

/** Refetch hint when the roster of one session changes. RLS still applies. */
export function subscribeSessionRoster(
    sessionId: string,
    onChange: () => void,
    client?: SupabaseBrowserClient
): RealtimeSessionHandle {
    const supabase = client ?? getSupabaseBrowserClient();
    let disposed = false;
    const channel = supabase
        .channel(`rpv:roster:${sessionId}`)
        .on(
            "postgres_changes",
            {
                event: "*",
                schema: "public",
                table: "session_members",
                filter: `session_id=eq.${sessionId}`,
            },
            () => {
                if (!disposed) onChange();
            }
        )
        .subscribe();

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
