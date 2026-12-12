import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "./database.types";
import { getSupabaseEnv } from "./env";

export type SupabaseBrowserClient = SupabaseClient<Database>;

let cached: SupabaseBrowserClient | null = null;

/**
 * Browser Supabase client (Etapa -1 scaffold).
 *
 * - Uses only the publishable/anon key. The service_role / secret key
 *   must never reach browser code.
 * - Creates the client lazily and caches a single instance per page.
 * - Throws a descriptive error when Supabase is not configured, so
 *   callers can gate on `isSupabaseConfigured()` instead and keep the
 *   local-only flow working.
 *
 * Server-side (SSR) clients come later with `@supabase/ssr`
 * (P0 Etapa 5). Do not import this module from Server Components
 * expecting cookie-based sessions.
 */
export function getSupabaseBrowserClient(): SupabaseBrowserClient {
    if (cached) {
        return cached;
    }

    const env = getSupabaseEnv();
    if (!env) {
        throw new Error(
            "Supabase is not configured: set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY (or NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY) in apps/web/.env.local (see apps/web/.env.example) and restart the dev server."
        );
    }

    cached = createClient<Database>(env.url, env.anonKey);
    return cached;
}

/** Test hook: forget the cached instance (e.g. after env changes). */
export function __resetSupabaseBrowserClientForTests(): void {
    cached = null;
}
