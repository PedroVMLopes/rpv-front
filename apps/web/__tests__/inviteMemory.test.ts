/**
 * @jest-environment jsdom
 */
import {
    buildJoinUrl,
    clearInviteCode,
    readInviteCode,
    rememberInviteCode,
} from "../lib/campaigns/inviteMemory";

describe("inviteMemory", () => {
    beforeEach(() => {
        localStorage.clear();
        sessionStorage.clear();
    });

    it("stores and reads the plaintext code in localStorage", () => {
        rememberInviteCode("camp-1", "ABC123");
        expect(localStorage.getItem("rpv:campaign-invite:camp-1")).toBe("ABC123");
        expect(readInviteCode("camp-1")).toBe("ABC123");
        expect(sessionStorage.getItem("rpv:campaign-invite:camp-1")).toBeNull();
    });

    it("survives a fresh read after the value was written", () => {
        rememberInviteCode("camp-2", "JOINME");
        expect(readInviteCode("camp-2")).toBe("JOINME");
        clearInviteCode("camp-2");
        expect(readInviteCode("camp-2")).toBeNull();
    });

    it("builds an absolute join URL from the origin and code", () => {
        expect(buildJoinUrl("https://play.example/", "XyZ9")).toBe(
            "https://play.example/join/XyZ9"
        );
    });
});
