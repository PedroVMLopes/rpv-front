/**
 * @jest-environment jsdom
 */
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { PlayStatusBar } from "../components/characters/PlayerSheet/PlayStatusBar";
import enMessages from "../messages/en.json";
import { getActivePlayStamp, setActivePlayStamp } from "../lib/play/activePlay";
import type { PlayTableSnapshot } from "../lib/play/types";
import { getSupabaseBrowserClient } from "../lib/supabase/client";
import { useCharacterStore } from "../store/useCharacterStore";
import type { StoredCharacter } from "../lib/character/storedCharacter";

jest.mock("../lib/play/api", () => ({
    loadPlayTable: jest.fn(),
}));

jest.mock("../lib/play/realtime", () => ({
    subscribePlayTable: jest.fn(),
}));

jest.mock("../lib/supabase/client", () => ({
    getSupabaseBrowserClient: jest.fn(),
}));

const loadPlayTable = jest.requireMock("../lib/play/api").loadPlayTable as jest.Mock;
const subscribePlayTable = jest.requireMock("../lib/play/realtime")
    .subscribePlayTable as jest.Mock;
const getClient = getSupabaseBrowserClient as jest.Mock;

function snapshot(partial: Partial<PlayTableSnapshot>): PlayTableSnapshot {
    return {
        sessions: [],
        openSession: null,
        encounters: [],
        openEncounters: [],
        openEncounter: null,
        participants: [],
        combatants: [],
        turns: [],
        sessionRolls: [],
        planItems: [],
        runLog: [],
        ...partial,
    };
}

const openSession = {
    id: "play-1",
    campaignId: "camp",
    name: "Harbor night",
    playedOn: "2026-12-08",
    status: "open" as const,
    openedAt: "2026-12-08T20:00:00Z",
    closedAt: null,
};

function openTable(): PlayTableSnapshot {
    const openEncounter = {
        id: "enc-1",
        playSessionId: "play-1",
        campaignId: "camp",
        name: "Gate",
        kind: "combat" as const,
        status: "open" as const,
        turnState: "running" as const,
        turnIndex: 0,
        combatantSecrets: true,
        openedAt: "2026-12-08T21:00:00Z",
        closedAt: null,
        campaignEncounterId: null,
        campaignArcId: null,
    };
    return snapshot({
        openSession,
        sessions: [openSession],
        openEncounter,
        openEncounters: [openEncounter],
        combatants: [
            {
                id: "gob",
                name: "Goblin",
                hp: 7,
                maxHp: 7,
                note: "",
                status: "up",
                initiative: null,
                createdAt: "2026-12-08T21:01:00Z",
            },
        ],
        turns: [
            {
                position: 0,
                subjectKind: "combatant",
                characterId: null,
                combatantId: "gob",
            },
        ],
    });
}

function renderBar(
    rosterSessionId: string | null = "roster",
    characterId = "hero"
) {
    return render(
        <NextIntlClientProvider locale="en" messages={enMessages}>
            <PlayStatusBar
                campaignId="camp"
                rosterSessionId={rosterSessionId}
                characterId={characterId}
            />
        </NextIntlClientProvider>
    );
}

describe("PlayStatusBar", () => {
    beforeEach(() => {
        setActivePlayStamp(null);
        loadPlayTable.mockReset();
        subscribePlayTable.mockReset();
        subscribePlayTable.mockImplementation(() => ({ dispose: jest.fn() }));
        getClient.mockReset();
        useCharacterStore.setState({
            characters: [{ id: "hero", name: "Aria" } as StoredCharacter],
            tableCharacters: [],
        });
    });

    afterEach(() => {
        cleanup();
        setActivePlayStamp(null);
        useCharacterStore.setState({ characters: [], tableCharacters: [] });
    });

    it("stamps the open sitting and resubscribes once the ids are known", async () => {
        loadPlayTable.mockResolvedValue(openTable());
        renderBar();

        expect(await screen.findByText("Session Harbor night")).toBeTruthy();
        expect(screen.getByText("Encounter Gate")).toBeTruthy();
        expect(screen.getByText("Goblin's turn")).toBeTruthy();
        expect(screen.getByRole("link", { name: "Back to the table" })).toHaveAttribute(
            "href",
            "/campaigns/camp"
        );

        await waitFor(() => {
            expect(subscribePlayTable).toHaveBeenCalledTimes(2);
            expect(getActivePlayStamp()).toEqual({
                campaignId: "camp",
                rosterSessionId: "roster",
                playSessionId: "play-1",
                playEncounterId: "enc-1",
            });
        });
        expect(subscribePlayTable.mock.calls[0][0]).toMatchObject({
            campaignId: "camp",
            playSessionId: null,
            encounterId: null,
        });
        expect(subscribePlayTable.mock.calls[1][0]).toMatchObject({
            campaignId: "camp",
            playSessionId: "play-1",
            encounterId: "enc-1",
        });
        const firstDispose = subscribePlayTable.mock.results[0]?.value.dispose as jest.Mock;
        expect(firstDispose).toHaveBeenCalled();
    });

    it("names a character turn from the sheet", async () => {
        const table = openTable();
        table.turns = [
            {
                position: 0,
                subjectKind: "character",
                characterId: "hero",
                combatantId: null,
            },
        ];
        loadPlayTable.mockResolvedValue(table);
        renderBar();

        expect(await screen.findByText("Aria's turn")).toBeTruthy();
    });

    it("clears the stamp when the sitting closes and when the bar unmounts", async () => {
        loadPlayTable.mockResolvedValue(openTable());
        const view = renderBar();
        await waitFor(() => {
            expect(getActivePlayStamp()?.playSessionId).toBe("play-1");
        });

        loadPlayTable.mockResolvedValue(snapshot({ sessions: [] }));
        const onChange = subscribePlayTable.mock.calls.at(-1)?.[0].onChange as () => void;
        await act(async () => {
            onChange();
        });

        await waitFor(() => {
            expect(getActivePlayStamp()).toBeNull();
        });
        expect(screen.queryByText("Session Harbor night")).toBeNull();
        expect(subscribePlayTable.mock.calls.at(-1)?.[0]).toMatchObject({
            playSessionId: null,
            encounterId: null,
        });

        const dispose = subscribePlayTable.mock.results.at(-1)?.value.dispose as jest.Mock;
        view.unmount();
        expect(dispose).toHaveBeenCalled();
        expect(getActivePlayStamp()).toBeNull();
    });

    it("does not stamp a sitting until the roster session is known", async () => {
        const lookups: Array<(value: { data: Array<{ id: string }> }) => void> = [];
        const limit = jest.fn(
            () =>
                new Promise((resolve) => {
                    lookups.push(resolve);
                })
        );
        const eqStatus = jest.fn(() => ({ limit }));
        const eqCampaign = jest.fn(() => ({ eq: eqStatus }));
        getClient.mockReturnValue({
            from: () => ({
                select: () => ({ eq: eqCampaign }),
            }),
        });
        loadPlayTable.mockResolvedValue(openTable());

        const view = renderBar(null);
        expect(await screen.findByText("Session Harbor night")).toBeTruthy();
        expect(getActivePlayStamp()).toBeNull();
        expect(eqCampaign).toHaveBeenCalledWith("campaign_id", "camp");
        expect(eqStatus).toHaveBeenCalledWith("status", "active");

        view.unmount();
        await act(async () => {
            for (const finishLookup of lookups) {
                finishLookup({ data: [{ id: "looked-up" }] });
            }
        });
        expect(getActivePlayStamp()).toBeNull();
    });

    it("leaves the stamp empty when the roster lookup fails", async () => {
        getClient.mockReturnValue({
            from: () => ({
                select: () => ({
                    eq: () => ({
                        eq: () => ({
                            limit: () => Promise.reject(new Error("offline")),
                        }),
                    }),
                }),
            }),
        });
        loadPlayTable.mockResolvedValue(openTable());
        renderBar(null);

        expect(await screen.findByText("Session Harbor night")).toBeTruthy();
        await waitFor(() => {
            expect(loadPlayTable).toHaveBeenCalled();
        });
        expect(getActivePlayStamp()).toBeNull();
    });

    it("swallows a failed table load", async () => {
        loadPlayTable.mockRejectedValue(new Error("permission denied"));
        renderBar();

        await waitFor(() => {
            expect(loadPlayTable).toHaveBeenCalledWith("camp", {
                viewerCharacterId: "hero",
            });
        });
        await act(async () => {
            await loadPlayTable.mock.results[0]?.value.catch(() => undefined);
        });
        expect(screen.queryByText(/Session/)).toBeNull();
        expect(getActivePlayStamp()).toBeNull();
    });

    it("stamps the open encounter that includes this character when several are open", async () => {
        const tower = {
            id: "enc-2",
            playSessionId: "play-1",
            campaignId: "camp",
            name: "Tower",
            kind: "exploration" as const,
            status: "open" as const,
            turnState: "setup" as const,
            turnIndex: null,
            combatantSecrets: false,
            openedAt: "2026-12-08T22:00:00Z",
            closedAt: null,
            campaignEncounterId: null,
            campaignArcId: null,
        };
        const gate = openTable().openEncounter!;
        loadPlayTable.mockResolvedValue(
            snapshot({
                openSession,
                sessions: [openSession],
                openEncounters: [tower, gate],
                openEncounter: gate,
                encounters: [tower, gate],
                participants: [{ characterId: "hero", initiative: null }],
            })
        );
        renderBar("roster", "hero");

        expect(await screen.findByText("Encounter Gate")).toBeTruthy();
        await waitFor(() => {
            expect(loadPlayTable).toHaveBeenCalledWith("camp", {
                viewerCharacterId: "hero",
            });
            expect(getActivePlayStamp()?.playEncounterId).toBe("enc-1");
        });
    });
});
