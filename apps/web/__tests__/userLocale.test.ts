/**
 * @jest-environment node
 */
import { getUserLocale, setUserLocale } from "../i18n/locale";

const mockCookieValues = new Map<string, string>();
let mockAcceptLanguage: string | null = null;

jest.mock("next/headers", () => ({
    cookies: async () => ({
        get: (name: string) => {
            const value = mockCookieValues.get(name);
            return value === undefined ? undefined : { name, value };
        },
        set: (name: string, value: string) => {
            mockCookieValues.set(name, value);
        },
    }),
    headers: async () => ({
        get: (name: string) =>
            name.toLowerCase() === "accept-language" ? mockAcceptLanguage : null,
    }),
}));

describe("getUserLocale", () => {
    beforeEach(() => {
        mockCookieValues.clear();
        mockAcceptLanguage = null;
    });

    it("prefers the saved cookie over the browser language", async () => {
        mockCookieValues.set("NEXT_LOCALE", "en");
        mockAcceptLanguage = "pt-BR,pt;q=0.9";

        await expect(getUserLocale()).resolves.toBe("en");
    });

    it("ignores an unsupported cookie value and falls back to the header", async () => {
        mockCookieValues.set("NEXT_LOCALE", "fr");
        mockAcceptLanguage = "pt-BR";

        await expect(getUserLocale()).resolves.toBe("pt-BR");
    });

    it.each([
        ["pt-BR,pt;q=0.9,en;q=0.8", "pt-BR"],
        ["pt-PT", "pt-BR"],
        ["pt", "pt-BR"],
        ["PT-br", "pt-BR"],
        ["en-US,en;q=0.9,pt;q=0.5", "en"],
        ["en-GB", "en"],
        ["fr-FR, pt;q=0.8, en;q=0.5", "pt-BR"],
        ["de-DE,fr;q=0.7", "en"],
        ["*", "en"],
        ["", "en"],
    ])("maps Accept-Language %p to %p", async (header, expected) => {
        mockAcceptLanguage = header;

        await expect(getUserLocale()).resolves.toBe(expected);
    });

    it("does not treat look-alike tags as Portuguese or English", async () => {
        mockAcceptLanguage = "ptx,eng,pl";

        await expect(getUserLocale()).resolves.toBe("en");

        mockAcceptLanguage = "ptx,pt-BR";

        await expect(getUserLocale()).resolves.toBe("pt-BR");
    });

    it("defaults when there is neither a cookie nor a header", async () => {
        await expect(getUserLocale()).resolves.toBe("en");
    });

    it("reads back a locale saved with setUserLocale", async () => {
        mockAcceptLanguage = "en-US";
        await setUserLocale("pt-BR");

        await expect(getUserLocale()).resolves.toBe("pt-BR");
    });
});
