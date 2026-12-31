/**
 * @jest-environment jsdom
 */
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import CampaignShelf from "../components/campaigns/CampaignShelf";
import enMessages from "../messages/en.json";
import type { CampaignShelfSnapshot } from "../lib/campaigns/shelfTypes";

jest.mock("../lib/campaigns/shelfApi", () => ({
    loadCampaignShelf: jest.fn(),
    createCampaignEncounter: jest.fn(),
    createCampaignArc: jest.fn(),
    updateCampaignEncounter: jest.fn(),
    updateCampaignArc: jest.fn(),
    setCampaignArcMembers: jest.fn(),
    markCampaignArcMemberProgress: jest.fn(),
    detachArcMember: jest.fn(),
    forkCampaignEncounter: jest.fn(),
}));

const api = jest.requireMock("../lib/campaigns/shelfApi") as {
    loadCampaignShelf: jest.Mock;
    createCampaignEncounter: jest.Mock;
    createCampaignArc: jest.Mock;
    markCampaignArcMemberProgress: jest.Mock;
    setCampaignArcMembers: jest.Mock;
};

function shelf(partial: Partial<CampaignShelfSnapshot>): CampaignShelfSnapshot {
    return {
        encounters: [],
        arcs: [],
        members: [],
        ...partial,
    };
}

function renderShelf() {
    return render(
        <NextIntlClientProvider locale="en" messages={enMessages}>
            <CampaignShelf campaignId="camp" systemKey="dnd" />
        </NextIntlClientProvider>
    );
}

describe("campaign shelf", () => {
    beforeEach(() => {
        api.loadCampaignShelf.mockReset();
        api.createCampaignEncounter.mockReset();
        api.createCampaignArc.mockReset();
        api.markCampaignArcMemberProgress.mockReset();
        api.setCampaignArcMembers.mockReset();
    });

    it("shows empty shelf actions and creates an encounter on the go", async () => {
        const user = userEvent.setup();
        api.createCampaignEncounter.mockResolvedValue({
            campaignEncounterId: "e1",
        });
        api.loadCampaignShelf
            .mockResolvedValueOnce(shelf({}))
            .mockResolvedValueOnce(
                shelf({
                    encounters: [
                        {
                            id: "e1",
                            campaignId: "camp",
                            name: "North gate",
                            kind: "combat",
                            summary: null,
                            systemKey: "dnd",
                        },
                    ],
                })
            );

        renderShelf();

        await screen.findByRole("heading", { name: "Campaign shelf" });
        expect(screen.getByText("No arcs yet. Add one above.")).toBeTruthy();

        await user.type(
            screen.getByLabelText("Encounter name"),
            "North gate"
        );
        await user.click(screen.getByRole("button", { name: "Add encounter" }));

        await waitFor(() => {
            expect(api.createCampaignEncounter).toHaveBeenCalledWith({
                campaignId: "camp",
                name: "North gate",
                kind: "combat",
                systemKey: "dnd",
                summary: null,
            });
        });
        expect(await screen.findByText("North gate")).toBeTruthy();
    });

    it("marks arc member progress manually", async () => {
        const user = userEvent.setup();
        const pending = shelf({
            encounters: [
                {
                    id: "e1",
                    campaignId: "camp",
                    name: "Gate",
                    kind: "combat",
                    summary: null,
                    systemKey: "dnd",
                },
            ],
            arcs: [
                {
                    id: "a1",
                    campaignId: "camp",
                    name: "Act I",
                    summary: null,
                    systemKey: "dnd",
                },
            ],
            members: [
                {
                    campaignArcId: "a1",
                    campaignEncounterId: "e1",
                    position: 0,
                    progress: "pending",
                },
            ],
        });
        const done = {
            ...pending,
            members: [
                {
                    campaignArcId: "a1",
                    campaignEncounterId: "e1",
                    position: 0,
                    progress: "done" as const,
                },
            ],
        };
        api.markCampaignArcMemberProgress.mockResolvedValue(undefined);
        api.loadCampaignShelf
            .mockResolvedValueOnce(pending)
            .mockResolvedValueOnce(done);

        renderShelf();
        expect(await screen.findByText("Act I")).toBeTruthy();
        expect(screen.getByText("Pending")).toBeTruthy();

        await user.click(screen.getByRole("button", { name: "Mark done" }));

        await waitFor(() => {
            expect(api.markCampaignArcMemberProgress).toHaveBeenCalledWith({
                campaignArcId: "a1",
                campaignEncounterId: "e1",
                progress: "done",
            });
        });
        expect(await screen.findByText("Done")).toBeTruthy();
    });

    it("reorders arc members with up/down", async () => {
        const user = userEvent.setup();
        const base = shelf({
            encounters: [
                {
                    id: "e1",
                    campaignId: "camp",
                    name: "First",
                    kind: "combat",
                    summary: null,
                    systemKey: "dnd",
                },
                {
                    id: "e2",
                    campaignId: "camp",
                    name: "Second",
                    kind: "social",
                    summary: null,
                    systemKey: "dnd",
                },
            ],
            arcs: [
                {
                    id: "a1",
                    campaignId: "camp",
                    name: "Act I",
                    summary: null,
                    systemKey: "dnd",
                },
            ],
            members: [
                {
                    campaignArcId: "a1",
                    campaignEncounterId: "e1",
                    position: 0,
                    progress: "pending",
                },
                {
                    campaignArcId: "a1",
                    campaignEncounterId: "e2",
                    position: 1,
                    progress: "pending",
                },
            ],
        });
        api.loadCampaignShelf.mockResolvedValue(base);
        api.setCampaignArcMembers.mockResolvedValue(undefined);

        renderShelf();
        await screen.findByRole("heading", { name: "Arcs" });
        expect(screen.getAllByText("First").length).toBeGreaterThan(0);

        const downs = screen.getAllByRole("button", { name: "Down" });
        await user.click(downs[0]!);

        await waitFor(() => {
            expect(api.setCampaignArcMembers).toHaveBeenCalledWith({
                campaignArcId: "a1",
                campaignEncounterIds: ["e2", "e1"],
            });
        });
    });

    it("creates an arc from the shelf form", async () => {
        const user = userEvent.setup();
        api.createCampaignArc.mockResolvedValue({ campaignArcId: "a1" });
        api.loadCampaignShelf
            .mockResolvedValueOnce(shelf({}))
            .mockResolvedValueOnce(
                shelf({
                    arcs: [
                        {
                            id: "a1",
                            campaignId: "camp",
                            name: "Into the castle",
                            summary: null,
                            systemKey: "dnd",
                        },
                    ],
                })
            );

        renderShelf();
        await screen.findByRole("heading", { name: "Campaign shelf" });

        await user.type(screen.getByLabelText("Arc name"), "Into the castle");
        await user.click(screen.getByRole("button", { name: "Add arc" }));

        await waitFor(() => {
            expect(api.createCampaignArc).toHaveBeenCalledWith({
                campaignId: "camp",
                name: "Into the castle",
                systemKey: "dnd",
                summary: null,
            });
        });
        expect(await screen.findByText("Into the castle")).toBeTruthy();
    });

    it("keeps shelf preparation as create, rename, and progress without a Preview button", async () => {
        api.loadCampaignShelf.mockResolvedValue(
            shelf({
                encounters: [
                    {
                        id: "e1",
                        campaignId: "camp",
                        name: "Ambush",
                        kind: "combat",
                        summary: null,
                        systemKey: "dnd",
                    },
                ],
                arcs: [
                    {
                        id: "a1",
                        campaignId: "camp",
                        name: "Into the castle",
                        summary: null,
                        systemKey: "dnd",
                    },
                ],
                members: [
                    {
                        campaignArcId: "a1",
                        campaignEncounterId: "e1",
                        position: 0,
                        progress: "pending",
                    },
                ],
            })
        );

        renderShelf();

        expect(
            await screen.findByRole("heading", { name: "Campaign shelf" })
        ).toBeTruthy();
        expect(screen.getAllByText("Ambush").length).toBeGreaterThan(0);
        expect(screen.getByText("Into the castle")).toBeTruthy();
        expect(
            screen.getByRole("button", { name: "Add encounter" })
        ).toBeTruthy();
        expect(screen.getByRole("button", { name: "Add arc" })).toBeTruthy();
        expect(
            screen.getAllByRole("button", { name: "Rename" }).length
        ).toBeGreaterThan(0);
        expect(screen.getByRole("button", { name: "Mark done" })).toBeTruthy();
        expect(screen.queryByRole("button", { name: "Preview" })).toBeNull();
    });
});
