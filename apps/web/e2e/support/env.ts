import { execFileSync } from "node:child_process";
import path from "node:path";

export interface E2eSupabase {
    url: string;
    key: string;
}

let cached: E2eSupabase | null = null;

function isLoopback(url: string): boolean {
    try {
        const { hostname } = new URL(url);
        return (
            hostname === "127.0.0.1" ||
            hostname === "localhost" ||
            hostname === "[::1]"
        );
    } catch {
        return false;
    }
}

/**
 * Local stack URL + publishable key. Override with E2E_SUPABASE_URL /
 * E2E_SUPABASE_KEY; otherwise read them from `supabase status`. Refuses
 * non-loopback URLs: these tests create users and campaigns.
 */
export function resolveE2eSupabase(): E2eSupabase {
    if (cached) return cached;

    let url = process.env.E2E_SUPABASE_URL;
    let key = process.env.E2E_SUPABASE_KEY;

    if (!url || !key) {
        const repoRoot = path.resolve(__dirname, "../../../..");
        let raw: string;
        try {
            raw = execFileSync(
                "npx",
                ["supabase", "status", "-o", "env"],
                { cwd: repoRoot, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }
            );
        } catch {
            throw new Error(
                "Local Supabase is not running. Start it with `npx supabase start` (see docs/E2E.md), or set E2E_SUPABASE_URL and E2E_SUPABASE_KEY."
            );
        }
        const values = new Map<string, string>();
        for (const line of raw.split(/\r?\n/)) {
            const match = /^([A-Z_]+)="?(.*?)"?$/.exec(line.trim());
            if (match) values.set(match[1], match[2]);
        }
        url = url ?? values.get("API_URL");
        key = key ?? values.get("PUBLISHABLE_KEY") ?? values.get("ANON_KEY");
    }

    if (!url || !key) {
        throw new Error("Could not resolve the local Supabase URL and key.");
    }
    if (!isLoopback(url)) {
        throw new Error(
            `Refusing to run E2E against a non-local Supabase URL (${url}).`
        );
    }
    cached = { url, key };
    return cached;
}
