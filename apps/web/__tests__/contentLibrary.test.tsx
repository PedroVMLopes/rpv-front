/**
 * @jest-environment jsdom
 */
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import ContentLibrary from "../components/campaigns/ContentLibrary";
import enMessages from "../messages/en.json";
import { useAuthStore } from "../store/useAuthStore";

jest.mock("../lib/campaigns/libraryApi", () => ({
    loadPersonalLibrary: jest.fn(),
    createEncounterDef: jest.fn(),
    createArcDef: jest.fn(),
    updateEncounterDef: jest.fn(),
    updateArcDef: jest.fn(),
    setArcDefMembers: jest.fn(),
    softDeleteEncounterDef: jest.fn(),
    softDeleteArcDef: jest.fn(),
    forkEncounterDefToCampaign: jest.fn(),
    forkArcDefToCampaign: jest.fn(),
}));

jest.mock("../lib/campaigns/api", () => ({
    listCampaigns: jest.fn(),
    campaignErrorMessage: (error: unknown) =>
        error instanceof Error ? error.message : "error",
}));

const libraryApi = jest.requireMock("../lib/campaigns/libraryApi") as {
    loadPersonalLibrary: jest.Mock;
    createEncounterDef: jest.Mock;
    forkEncounterDefToCampaign: jest.Mock;
};

const campaignsApi = jest.requireMock("../lib/campaigns/api") as {
    listCampaigns: jest.Mock;
};

function renderLibrary() {
    return render(
        <NextIntlClientProvider locale="en" messages={enMessages}>
            <ContentLibrary />
        </NextIntlClientProvider>
    );
}

describe("content library", () => {
    beforeEach(() => {
        useAuthStore.setState({
            status: "authenticated",
            user: { id: "user-1" } as never,
            session: null,
        });
        libraryApi.loadPersonalLibrary.mockReset();
        libraryApi.createEncounterDef.mockReset();
        libraryApi.forkEncounterDefToCampaign.mockReset();
        campaignsApi.listCampaigns.mockReset();
        campaignsApi.listCampaigns.mockResolvedValue([
            {
                id: "camp-1",
                name: "Harbor",
                systemKey: "dnd",
                ownerId: "user-1",
            },
        ]);
    });

    it("creates an encounter in the personal library", async () => {
        const user = userEvent.setup();
        libraryApi.createEncounterDef.mockResolvedValue({
            encounterDefId: "e1",
        });
        libraryApi.loadPersonalLibrary
            .mockResolvedValueOnce({
                encounters: [],
                arcs: [],
                members: [],
            })
            .mockResolvedValueOnce({
                encounters: [
                    {
                        id: "e1",
                        name: "North gate",
                        kind: "combat",
                        summary: null,
                        systemKey: "dnd",
                    },
                ],
                arcs: [],
                members: [],
            });

        renderLibrary();
        await screen.findByRole("heading", { name: "Content library" });

        await user.type(
            screen.getByLabelText("Encounter name"),
            "North gate"
        );
        await user.click(screen.getByRole("button", { name: "Add encounter" }));

        await waitFor(() => {
            expect(libraryApi.createEncounterDef).toHaveBeenCalledWith(
                expect.objectContaining({
                    name: "North gate",
                    kind: "combat",
                })
            );
        });
        expect(await screen.findByText("North gate")).toBeTruthy();
    });

    it("forks an encounter onto a campaign shelf", async () => {
        const user = userEvent.setup();
        libraryApi.loadPersonalLibrary.mockResolvedValue({
            encounters: [
                {
                    id: "e1",
                    name: "Gate",
                    kind: "combat",
                    summary: null,
                    systemKey: "dnd",
                },
            ],
            arcs: [],
            members: [],
        });
        libraryApi.forkEncounterDefToCampaign.mockResolvedValue({
            campaignEncounterId: "ce1",
        });

        renderLibrary();
        expect(await screen.findByText("Gate")).toBeTruthy();

        await user.selectOptions(
            screen.getByLabelText("Add to campaign shelf"),
            "camp-1"
        );
        await user.click(screen.getByRole("button", { name: "Add copy" }));

        await waitFor(() => {
            expect(libraryApi.forkEncounterDefToCampaign).toHaveBeenCalledWith({
                campaignId: "camp-1",
                encounterDefId: "e1",
            });
        });
        expect(
            await screen.findByText('Added “Gate” to Harbor.')
        ).toBeTruthy();
    });
});
