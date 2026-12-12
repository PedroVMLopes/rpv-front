/**
 * Supabase environment access.
 *
 * NEXT_PUBLIC_* variables are inlined into the browser bundle at build
 * time. Changing them requires restarting `next dev` / rebuilding.
 *
 * The app must keep working without Supabase configured (local-only
 * mode): callers check {@link isSupabaseConfigured} before touching the
 * client. Real secrets (service_role / secret keys) must NEVER be
 * prefixed with NEXT_PUBLIC_ — they belong to server-only code.
 */

export type SupabaseEnv = {
    url: string;
    anonKey: string;
};

export function getSupabaseEnv(): SupabaseEnv | null {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    // Supabase's dashboard now labels this key "Publishable". Accept both
    // names, referenced statically so Next can inline them at build time.
    const anonKey =
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
        process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

    if (!url || !anonKey) {
        return null;
    }

    return { url, anonKey };
}

export function isSupabaseConfigured(): boolean {
    return getSupabaseEnv() !== null;
}
