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

    it("lets everything through when play features are enabled", () => {
        const response = run("/campaigns");

        expect(response.headers.get("location")).toBeNull();
        expect(response.status).toBe(200);
    });
});
