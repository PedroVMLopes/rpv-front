/**
 * @jest-environment jsdom
 */
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import SessionAgenda from "../components/campaigns/SessionAgenda";
import enMessages from "../messages/en.json";
import type {
    PlaySessionPlanItem,
    PlaySessionRunLogEntry,
} from "../lib/play/types";

jest.mock("../lib/play/api", () => ({
    setPlaySessionPlan: jest.fn(),
    runPlanItem: jest.fn(),
    openPlayEncounter: jest.fn(),
}));

jest.mock("../lib/campaigns/shelfApi", () => ({
    loadCampaignShelf: jest.fn(),
    createCampaignEncounter: jest.fn(),
}));

const playApi = jest.requireMock("../lib/play/api") as {
    setPlaySessionPlan: jest.Mock;
    runPlanItem: jest.Mock;
    openPlayEncounter: jest.Mock;
};

const shelfApi = jest.requireMock("../lib/campaigns/shelfApi") as {
    loadCampaignShelf: jest.Mock;
    createCampaignEncounter: jest.Mock;
};

function planItem(
    partial: Partial<PlaySessionPlanItem> &
        Pick<PlaySessionPlanItem, "id" | "campaignEncounterId" | "name">
): PlaySessionPlanItem {
    return {
        playSessionId: "play-1",
        campaignArcId: null,
        position: 0,
        kind: "combat",
        ...partial,
    };
}

function renderAgenda(args: {
    canRunTable?: boolean;
    planItems?: PlaySessionPlanItem[];
    runLog?: PlaySessionRunLogEntry[];
    onRanEncounter?: jest.Mock;
    onRefresh?: jest.Mock;
}) {
    const onBusy = jest.fn();
    const onError = jest.fn();
    const onRefresh = args.onRefresh ?? jest.fn().mockResolvedValue(undefined);
    const onRanEncounter = args.onRanEncounter ?? jest.fn();
    render(
        <NextIntlClientProvider locale="en" messages={enMessages}>
            <SessionAgenda
                campaignId="camp"
                systemKey="dnd"
                playSessionId="play-1"
                canRunTable={args.canRunTable ?? true}
                planItems={args.planItems ?? []}
                runLog={args.runLog ?? []}
                busy={null}
                onBusy={onBusy}
                onError={onError}
                onRefresh={onRefresh}
                onRanEncounter={onRanEncounter}
            />
        </NextIntlClientProvider>
    );
    return { onBusy, onError, onRefresh, onRanEncounter };
}

describe("session agenda", () => {
    beforeEach(() => {
        playApi.setPlaySessionPlan.mockReset();
        playApi.runPlanItem.mockReset();
        playApi.openPlayEncounter.mockReset();
        shelfApi.loadCampaignShelf.mockReset();
        shelfApi.createCampaignEncounter.mockReset();
        shelfApi.loadCampaignShelf.mockResolvedValue({
            encounters: [
                {
                    id: "shelf-1",
                    campaignId: "camp",
                    name: "Gate",
                    kind: "combat",
                    summary: null,
                    systemKey: "dnd",
                },
            ],
            arcs: [],
            members: [],
        });
    });

    it("hides the queue from players but still shows the run log", async () => {
        renderAgenda({
            canRunTable: false,
            runLog: [
                {
                    id: "log-1",
                    playSessionId: "play-1",
                    name: "Gate",
                    kind: "combat",
                    loggedAt: "2026-12-08T22:00:00Z",
                    playEncounterId: "enc-1",
                    campaignEncounterId: "shelf-1",
                    campaignArcId: null,
                },
            ],
        });

        expect(screen.queryByText("Session queue")).toBeNull();
        expect(screen.getByText("Played tonight")).toBeTruthy();
        expect(screen.getByText("Gate")).toBeTruthy();
    });

    it("runs a queued shelf encounter", async () => {
        const user = userEvent.setup();
        playApi.runPlanItem.mockResolvedValue("enc-9");
        const { onRanEncounter, onRefresh } = renderAgenda({
            planItems: [
                planItem({
                    id: "plan-1",
                    campaignEncounterId: "shelf-1",
                    name: "Gate",
                }),
            ],
        });

        await user.click(screen.getByRole("button", { name: "Run" }));

        await waitFor(() => {
            expect(playApi.runPlanItem).toHaveBeenCalled();
            expect(onRanEncounter).toHaveBeenCalledWith("enc-9");
            expect(onRefresh).toHaveBeenCalled();
        });
    });

    it("creates and runs an encounter now", async () => {
        const user = userEvent.setup();
        shelfApi.createCampaignEncounter.mockResolvedValue({
            campaignEncounterId: "shelf-new",
        });
        playApi.openPlayEncounter.mockResolvedValue("enc-new");
        const { onRanEncounter } = renderAgenda({});

        await user.type(
            screen.getByLabelText("Encounter name"),
            "Ambush"
        );
        await user.click(
            screen.getByRole("button", { name: "Create and run" })
        );

        await waitFor(() => {
            expect(shelfApi.createCampaignEncounter).toHaveBeenCalledWith({
                campaignId: "camp",
                name: "Ambush",
                kind: "combat",
                systemKey: "dnd",
            });
            expect(playApi.openPlayEncounter).toHaveBeenCalledWith(
                "play-1",
                "Ambush",
                "combat",
                {
                    campaignEncounterId: "shelf-new",
                    campaignArcId: null,
                }
            );
            expect(onRanEncounter).toHaveBeenCalledWith("enc-new");
        });
    });
});
