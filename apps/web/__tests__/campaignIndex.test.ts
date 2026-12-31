import {
    buildGuideIndex,
    buildPlayerIndex,
    canOpenCampaignReading,
    filterCampaignIndex,
    resolveCampaignReading,
} from "../lib/play/campaignIndex";
import type { CampaignShelfSnapshot } from "../lib/campaigns/shelfTypes";
import type { PlayEncounter } from "../lib/play/types";

const labels = {
    untitledEncounter: "Untitled encounter",
    untitledArc: "Untitled arc",
};

function encounter(
    partial: Partial<PlayEncounter> & Pick<PlayEncounter, "id" | "name">
): PlayEncounter {
    return {
        playSessionId: "play-1",
        campaignId: "camp",
        kind: "combat",
        status: "open",
        turnState: "setup",
        turnIndex: null,
        combatantSecrets: false,
        openedAt: "2026-12-08T21:00:00Z",
        closedAt: null,
        campaignEncounterId: null,
        campaignArcId: null,
        ...partial,
    };
}

const shelf: CampaignShelfSnapshot = {
    encounters: [
        {
            id: "shelf-1",
            campaignId: "camp",
            name: "Ambush",
            kind: "combat",
            summary: "Hidden path",
            systemKey: "dnd",
        },
        {
            id: "shelf-2",
            campaignId: "camp",
            name: "Harbor talk",
            kind: "social",
            summary: null,
            systemKey: "dnd",
        },
    ],
    arcs: [
        {
            id: "arc-1",
            campaignId: "camp",
            name: "Into the castle",
            summary: "The keep",
            systemKey: "dnd",
        },
    ],
    members: [],
};

describe("campaign index model", () => {
    it("gives the guide live, queue, and shelf rows", () => {
        const items = buildGuideIndex({
            openEncounters: [
                encounter({
                    id: "enc-1",
                    name: "Gate",
                    campaignEncounterId: "shelf-1",
                }),
            ],
            planItems: [
                {
                    id: "plan-1",
                    playSessionId: "play-1",
                    campaignEncounterId: "shelf-2",
                    campaignArcId: null,
                    position: 0,
                    name: "Harbor talk",
                    kind: "social",
                },
            ],
            shelf,
            labels,
        });

        expect(items.map((item) => item.section)).toEqual([
            "live",
            "queue",
            "shelf",
            "shelf",
            "shelf",
        ]);
        expect(items[0]).toMatchObject({
            kind: "live",
            id: "enc-1",
            name: "Gate",
            summary: "Hidden path",
            visibility: "revealed",
        });
        expect(items[1]).toMatchObject({
            kind: "encounter",
            section: "queue",
            visibility: "guide",
            name: "Harbor talk",
        });
        expect(items.filter((item) => item.kind === "arc")).toHaveLength(1);
        expect(items.every((item) => item.visibility !== undefined)).toBe(true);
    });

    it("shows a player only revealed scenes, log, and closed encounters", () => {
        const current = encounter({
            id: "enc-1",
            name: "Gate",
            campaignArcId: "arc-1",
        });
        const items = buildPlayerIndex({
            openEncounter: current,
            playerInFocusedEncounter: true,
            encounters: [
                current,
                encounter({
                    id: "enc-closed",
                    name: "Cellar",
                    status: "closed",
                    closedAt: "2026-12-08T22:00:00Z",
                    campaignArcId: "arc-secret",
                }),
            ],
            runLog: [
                {
                    id: "log-1",
                    playSessionId: "play-1",
                    name: "Bridge",
                    kind: "exploration",
                    loggedAt: "2026-12-08T21:30:00Z",
                    playEncounterId: "enc-log",
                    campaignEncounterId: "shelf-9",
                    campaignArcId: null,
                },
            ],
            arcNames: { "arc-1": "Into the castle" },
            labels,
        });

        expect(items.map((item) => item.name)).toEqual([
            "Gate",
            "Bridge",
            "Cellar",
            "Into the castle",
        ]);
        expect(items.every((item) => item.visibility === "revealed")).toBe(
            true
        );
        expect(items.some((item) => item.section === "shelf")).toBe(false);
        expect(items.some((item) => item.section === "queue")).toBe(false);
        expect(items.find((item) => item.kind === "arc")?.id).toBe("arc-1");
    });

    it("hides a player current scene when the character is not in it", () => {
        const items = buildPlayerIndex({
            openEncounter: encounter({ id: "enc-1", name: "Gate" }),
            playerInFocusedEncounter: false,
            encounters: [],
            runLog: [],
            arcNames: {},
            labels,
        });
        expect(items).toEqual([]);
    });

    it("filters by name without caring about case", () => {
        const items = buildGuideIndex({
            openEncounters: [encounter({ id: "enc-1", name: "North Gate" })],
            planItems: [],
            shelf,
            labels,
        });
        expect(
            filterCampaignIndex(items, "gate").map((item) => item.name)
        ).toEqual(["North Gate"]);
        expect(filterCampaignIndex(items, "AMBUSH").map((item) => item.name)).toEqual(
            ["Ambush"]
        );
        expect(filterCampaignIndex(items, "dragon")).toEqual([]);
    });

    it("resolves encounter, arc, and live reading without opening NPCs", () => {
        const live = encounter({
            id: "enc-1",
            name: "Gate",
            campaignEncounterId: "shelf-1",
            campaignArcId: "arc-1",
        });
        const withMembers = {
            ...shelf,
            members: [
                {
                    campaignArcId: "arc-1",
                    campaignEncounterId: "shelf-1",
                    position: 0,
                    progress: "pending" as const,
                },
            ],
        };
        const guideItems = buildGuideIndex({
            openEncounters: [live],
            planItems: [],
            shelf: withMembers,
            labels,
        });

        const arc = resolveCampaignReading({
            item: guideItems.find((item) => item.kind === "arc")!,
            shelf: withMembers,
            encounters: [live],
            openEncounters: [live],
            planItems: [],
            runLog: [],
            visibleItems: guideItems,
            canRunTable: true,
            playerInFocusedEncounter: false,
            labels,
        });
        expect(arc.item.summary).toBe("The keep");
        expect(arc.arcEncounters.map((item) => item.name)).toEqual(["Ambush"]);

        const shelfEncounter = resolveCampaignReading({
            item: guideItems.find(
                (item) => item.kind === "encounter" && item.id === "shelf-1"
            )!,
            shelf: withMembers,
            encounters: [live],
            openEncounters: [live],
            planItems: [],
            runLog: [],
            visibleItems: guideItems,
            canRunTable: true,
            playerInFocusedEncounter: false,
            labels,
        });
        expect(shelfEncounter.encounterKind).toBe("combat");
        expect(shelfEncounter.campaignEncounterId).toBe("shelf-1");
        expect(shelfEncounter.campaignArcId).toBe("arc-1");

        expect(
            canOpenCampaignReading({
                kind: "npc",
                id: "npc-1",
                name: "Innkeep",
                summary: null,
                section: "npc",
                visibility: "guide",
            })
        ).toBe(false);
    });
});
