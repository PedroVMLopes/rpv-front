/**
 * @jest-environment node
 */
import { NextRequest } from "next/server";
import { middleware } from "../middleware";

function run(path: string) {
    return middleware(new NextRequest(`http://localhost${path}`));
}

describe("beta route gating middleware", () => {
    const original = process.env.NEXT_PUBLIC_ENABLE_PLAY_FEATURES;

    afterEach(() => {
        process.env.NEXT_PUBLIC_ENABLE_PLAY_FEATURES = original;
        jest.resetModules();
    });

    it.each([
        "/campaigns",
        "/campaigns/abc",
        "/join/XYZ",
        "/encounters",
        "/encounters/encounter/create",
        "/Iniciatives",
        "/characters/enemy",
        "/characters/npc/create",
    ])("redirects %s to the character hub", async (path) => {
        process.env.NEXT_PUBLIC_ENABLE_PLAY_FEATURES = "0";
        jest.resetModules();
        const { middleware: gated } = await import("../middleware");
        const response = gated(new NextRequest(`http://localhost${path}`));

        expect(response.status).toBe(307);
        expect(new URL(response.headers.get("location")!).pathname).toBe(
            "/characters"
        );
    });

    async function gatedMiddleware() {
        process.env.NEXT_PUBLIC_ENABLE_PLAY_FEATURES = "0";
        jest.resetModules();
        return (await import("../middleware")).middleware;
    }

    it.each([
        "/characters",
        "/characters/player/create",
        "/characters/enemyish",
        "/campaignsx",
        "/joinery",
        "/",
    ])("keeps beta route %s reachable while gated", async (path) => {
        const gated = await gatedMiddleware();
        const response = gated(new NextRequest(`http://localhost${path}`));

        expect(response.headers.get("location")).toBeNull();
        expect(response.status).toBe(200);
    });

    it("drops the query string of a hidden route on redirect", async () => {
        const gated = await gatedMiddleware();
        const response = gated(
            new NextRequest("http://localhost/join/XYZ?code=secret&next=/campaigns")
        );

        const location = new URL(response.headers.get("location")!);
        expect(location.pathname).toBe("/characters");
        expect(location.search).toBe("");
    });

    it("gates only when the flag is exactly '1'", async () => {
        for (const value of ["true", "yes", ""]) {
            process.env.NEXT_PUBLIC_ENABLE_PLAY_FEATURES = value;
            jest.resetModules();
            const { middleware: gated } = await import("../middleware");
            const response = gated(new NextRequest("http://localhost/campaigns"));
            expect(response.status).toBe(307);
        }
    });

    it("runs on every hidden route prefix (matcher stays in sync)", async () => {
        const { config } = await import("../middleware");
        const { PLAY_FEATURE_ROUTE_PREFIXES } = await import(
            "../lib/layout/featureFlags"
        );

        expect([...config.matcher].sort()).toEqual(
            PLAY_FEATURE_ROUTE_PREFIXES.map((prefix) => `${prefix}/:path*`).sort()
        );
    });

    it("lets everything through when play features are enabled", () => {
        const response = run("/campaigns");

        expect(response.headers.get("location")).toBeNull();
        expect(response.status).toBe(200);
    });
});
