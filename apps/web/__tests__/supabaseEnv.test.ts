import { getSupabaseEnv, isSupabaseConfigured } from "@/lib/supabase/env";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";

const ORIGINAL_ENV = { ...process.env };

afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    delete process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
});

describe("supabase env", () => {
    it("reports unconfigured when env vars are missing", () => {
        delete process.env.NEXT_PUBLIC_SUPABASE_URL;
        delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

        expect(getSupabaseEnv()).toBeNull();
        expect(isSupabaseConfigured()).toBe(false);
    });

    it("reports unconfigured when only one var is set", () => {
        process.env.NEXT_PUBLIC_SUPABASE_URL = "http://127.0.0.1:54321";
        delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

        expect(getSupabaseEnv()).toBeNull();
        expect(isSupabaseConfigured()).toBe(false);
    });

    it("returns env when both vars are set", () => {
        process.env.NEXT_PUBLIC_SUPABASE_URL = "http://127.0.0.1:54321";
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "test-anon-key";

        expect(getSupabaseEnv()).toEqual({
            url: "http://127.0.0.1:54321",
            anonKey: "test-anon-key",
        });
        expect(isSupabaseConfigured()).toBe(true);
    });

    it("accepts the publishable key name used by the Supabase dashboard", () => {
        process.env.NEXT_PUBLIC_SUPABASE_URL = "http://127.0.0.1:54321";
        delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
        process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "test-publishable";

        expect(getSupabaseEnv()).toEqual({
            url: "http://127.0.0.1:54321",
            anonKey: "test-publishable",
        });
    });

    it("prefers the anon key when both names are set", () => {
        process.env.NEXT_PUBLIC_SUPABASE_URL = "http://127.0.0.1:54321";
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "test-anon-key";
        process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "test-publishable";

        expect(getSupabaseEnv()?.anonKey).toBe("test-anon-key");
    });

    it("browser client throws a helpful error when unconfigured", () => {
        delete process.env.NEXT_PUBLIC_SUPABASE_URL;
        delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

        expect(() => getSupabaseBrowserClient()).toThrow(
            /NEXT_PUBLIC_SUPABASE_URL/
        );
    });

    it("browser client is created and cached when configured", () => {
        process.env.NEXT_PUBLIC_SUPABASE_URL = "http://127.0.0.1:54321";
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "test-anon-key";

        const first = getSupabaseBrowserClient();
        const second = getSupabaseBrowserClient();
        expect(second).toBe(first);
    });
});
