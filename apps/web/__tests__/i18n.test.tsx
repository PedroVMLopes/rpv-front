/**
 * @jest-environment jsdom
 */
import { render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { useTranslations } from "next-intl";
import enMessages from "../messages/en.json";
import ptMessages from "../messages/pt-BR.json";

function Sample() {
    const t = useTranslations("nav");
    return <span>{t("players")}</span>;
}

function renderWithLocale(locale: "en" | "pt-BR", messages: typeof enMessages) {
    return render(
        <NextIntlClientProvider locale={locale} messages={messages}>
            <Sample />
        </NextIntlClientProvider>
    );
}

describe("i18n UI foundation", () => {
    it("renders English copy for the en locale", () => {
        renderWithLocale("en", enMessages);
        expect(screen.getByText("Players")).toBeInTheDocument();
    });

    it("renders Portuguese copy for the pt-BR locale", () => {
        renderWithLocale("pt-BR", ptMessages);
        expect(screen.getByText("Jogadores")).toBeInTheDocument();
    });

    it("keeps campaign index, search, NPC, and reading-modal strings in both locales", () => {
        const keys = [
            "play.indexSearch",
            "play.indexSearchPlaceholder",
            "play.indexSearchEmpty",
            "play.indexLive",
            "play.indexLiveEmpty",
            "play.indexShelf",
            "play.indexShelfEmpty",
            "play.indexNpcs",
            "play.indexNpcsEmpty",
            "play.indexPartyEmpty",
            "play.revealedTitle",
            "play.planTitle",
            "play.partyTitle",
            "play.readingGuideOnly",
            "play.readingClose",
            "play.readingKindArc",
            "play.readingKindEncounter",
            "play.readingArcEncounters",
            "play.readingArcEncountersEmpty",
            "play.previewRun",
            "play.previewClose",
            "play.previewNeedSession",
        ] as const;

        const read = (messages: typeof enMessages, path: string): unknown =>
            path.split(".").reduce<unknown>((value, key) => {
                if (!value || typeof value !== "object") return undefined;
                return (value as Record<string, unknown>)[key];
            }, messages);

        for (const key of keys) {
            expect(typeof read(enMessages, key)).toBe("string");
            expect(String(read(enMessages, key)).length).toBeGreaterThan(0);
            expect(typeof read(ptMessages, key)).toBe("string");
            expect(String(read(ptMessages, key)).length).toBeGreaterThan(0);
        }

        expect(enMessages.play.indexSearchEmpty).toBe(
            "Nothing matches that name."
        );
        expect(ptMessages.play.indexSearchEmpty).toBe(
            "Nada corresponde a esse nome."
        );
        expect(enMessages.play.indexNpcsEmpty).toBe("No NPCs yet.");
        expect(ptMessages.play.indexNpcsEmpty).toBe("Nenhum NPC ainda.");
        expect(enMessages.play.previewRun).toBe("Run for the table");
        expect(ptMessages.play.previewRun).toBe("Rodar para a mesa");
    });

    it("keeps en and pt-BR message files structurally in sync", () => {
        const flatten = (obj: Record<string, unknown>, prefix = ""): string[] =>
            Object.entries(obj).flatMap(([key, val]) => {
                const path = prefix ? `${prefix}.${key}` : key;
                return val && typeof val === "object"
                    ? flatten(val as Record<string, unknown>, path)
                    : [path];
            });

        expect(flatten(ptMessages).sort()).toEqual(flatten(enMessages).sort());
    });
});
