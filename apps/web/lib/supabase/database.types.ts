/**
 * Minimal hand-written Database types for the Etapa -1 skeleton
 * (profiles / campaigns / sessions / session_members).
 *
 * This file is a scaffold: regenerate it from the real schema with
 *   npx supabase gen types typescript --local > apps/web/lib/supabase/database.types.ts
 * once the local stack is running, and extend it as P0 migrations land
 * (characters, character_session_state, game_events, roll_log, ...).
 *
 * Field shapes mirror supabase/migrations/*_initial_schema.sql exactly.
 * Do not add RPG-system specifics here: `system_key` stays opaque.
 */

export type SessionStatus = "scheduled" | "active" | "completed" | "cancelled";
export type SessionMemberRole = "gm" | "player" | "observer";

export type Database = {
    public: {
        Tables: {
            profiles: {
                Row: {
                    id: string;
                    display_name: string;
                    avatar_url: string | null;
                    created_at: string;
                    updated_at: string;
                };
                Insert: {
                    id: string;
                    display_name?: string;
                    avatar_url?: string | null;
                    created_at?: string;
                    updated_at?: string;
                };
                Update: {
                    id?: string;
                    display_name?: string;
                    avatar_url?: string | null;
                    created_at?: string;
                    updated_at?: string;
                };
                Relationships: [];
            };
            campaigns: {
                Row: {
                    id: string;
                    name: string;
                    owner_id: string;
                    system_key: string;
                    created_at: string;
                    updated_at: string;
                    deleted_at: string | null;
                };
                Insert: {
                    id?: string;
                    name: string;
                    owner_id: string;
                    system_key: string;
                    created_at?: string;
                    updated_at?: string;
                    deleted_at?: string | null;
                };
                Update: {
                    id?: string;
                    name?: string;
                    owner_id?: string;
                    system_key?: string;
                    created_at?: string;
                    updated_at?: string;
                    deleted_at?: string | null;
                };
                Relationships: [];
            };
            sessions: {
                Row: {
                    id: string;
                    campaign_id: string;
                    name: string;
                    status: SessionStatus;
                    created_at: string;
                    updated_at: string;
                    deleted_at: string | null;
                };
                Insert: {
                    id?: string;
                    campaign_id: string;
                    name: string;
                    status?: SessionStatus;
                    created_at?: string;
                    updated_at?: string;
                    deleted_at?: string | null;
                };
                Update: {
                    id?: string;
                    campaign_id?: string;
                    name?: string;
                    status?: SessionStatus;
                    created_at?: string;
                    updated_at?: string;
                    deleted_at?: string | null;
                };
                Relationships: [];
            };
            session_members: {
                Row: {
                    id: string;
                    session_id: string;
                    user_id: string;
                    role: SessionMemberRole;
                    created_at: string;
                    updated_at: string;
                };
                Insert: {
                    id?: string;
                    session_id: string;
                    user_id: string;
                    role: SessionMemberRole;
                    created_at?: string;
                    updated_at?: string;
                };
                Update: {
                    id?: string;
                    session_id?: string;
                    user_id?: string;
                    role?: SessionMemberRole;
                    created_at?: string;
                    updated_at?: string;
                };
                Relationships: [];
            };
        };
        Views: Record<string, never>;
        Functions: Record<string, never>;
        Enums: Record<string, never>;
        CompositeTypes: Record<string, never>;
    };
};
