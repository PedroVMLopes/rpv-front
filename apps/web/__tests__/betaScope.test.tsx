/**
 * @jest-environment jsdom
 */
import { render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import enMessages from "../messages/en.json";

const mockUsePathname = jest.fn();

jest.mock("next/navigation", () => ({
    usePathname: () => mockUsePathname(),
}));

jest.mock("../lib/layout/featureFlags", () => ({
    ...jest.requireActual("../lib/layout/featureFlags"),
    PLAY_FEATURES_ENABLED: false,
}));

function withIntl(node: React.ReactElement) {
    return (
        <NextIntlClientProvider locale="en" messages={enMessages}>
            {node}
        </NextIntlClientProvider>
    );
}

describe("closed beta scope (play features disabled)", () => {
    beforeEach(() => {
        mockUsePathname.mockReturnValue("/");
    });

    it("keeps campaigns and the library out of the navbar", async () => {
        const { default: Navbar } = await import("../components/layout/Navbar");
        render(withIntl(<Navbar />));

        expect(
            screen.getByRole("link", { name: "Characters" })
        ).toBeInTheDocument();
        expect(
            screen.queryByRole("link", { name: "Campaigns" })
        ).not.toBeInTheDocument();
        expect(
            screen.queryByRole("link", { name: "Library" })
        ).not.toBeInTheDocument();
    });

    it("only offers player characters in the hub", async () => {
        const { default: CharactersPage } = await import(
            "../app/characters/page"
        );
        render(withIntl(<CharactersPage />));

        expect(
            screen.getByText(enMessages.characterHub.player.title)
        ).toBeInTheDocument();
        expect(
            screen.queryByText(enMessages.characterHub.enemy.title)
        ).not.toBeInTheDocument();
        expect(
            screen.queryByText(enMessages.characterHub.npc.title)
        ).not.toBeInTheDocument();
    });
});
