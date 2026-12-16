import { defineConfig, devices } from "@playwright/test";
import { resolveE2eSupabase } from "./e2e/support/env";

/**
 * Two-user E2E against the LOCAL Supabase stack (`npx supabase start`).
 * Never pointed at a hosted project: the app is started with the local URL and
 * key injected through process env, which wins over `.env.local`.
 */
const PORT = Number(process.env.E2E_PORT ?? 3100);
const baseURL = `http://127.0.0.1:${PORT}`;
const supabase = resolveE2eSupabase();

export default defineConfig({
    testDir: "./e2e",
    testMatch: "**/*.spec.ts",
    timeout: 120_000,
    expect: { timeout: 20_000 },
    fullyParallel: false,
    workers: 1,
    retries: process.env.CI ? 1 : 0,
    reporter: process.env.CI
        ? [["list"], ["html", { open: "never" }]]
        : [["list"]],
    use: {
        baseURL,
        trace: "retain-on-failure",
        screenshot: "only-on-failure",
        video: process.env.E2E_VIDEO === "1" ? "on" : "off",
        actionTimeout: 20_000,
        navigationTimeout: 60_000,
    },
    projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
    webServer: {
        command: `npx next dev --turbopack -p ${PORT} -H 127.0.0.1`,
        url: baseURL,
        reuseExistingServer: !process.env.CI,
        timeout: 180_000,
        env: {
            NEXT_PUBLIC_SUPABASE_URL: supabase.url,
            NEXT_PUBLIC_SUPABASE_ANON_KEY: supabase.key,
            NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: supabase.key,
            NEXT_PUBLIC_ENABLE_PLAY_FEATURES: "1",
            NEXT_TELEMETRY_DISABLED: "1",
        },
    },
});
