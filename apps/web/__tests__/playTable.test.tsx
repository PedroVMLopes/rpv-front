/**
 * @jest-environment jsdom
 */
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import PlayTable from "../components/campaigns/PlayTable";
import enMessages from "../messages/en.json";
import ptMessages from "../messages/pt-BR.json";
import { setActivePlayStamp } from "../lib/play/activePlay";
import { withCombatantSuffix } from "../lib/play/combatantName";
import type { PlayEncounter, PlayTableSnapshot } from "../lib/play/types";
import { useCharacterStore } from "../store/useCharacterStore";

jest.mock("../lib/play/api", () => ({
    loadPlayTable: jest.fn(),
    openPlaySession: jest.fn(),
    closePlaySession: jest.fn(),
    reopenPlaySession: jest.fn(),
    openPlayEncounter: jest.fn(),
    closePlayEncounter: jest.fn(),
    reopenPlayEncounter: jest.fn(),
    appendPlaySessionRunLog: jest.fn(),
    setPlaySessionPlan: jest.fn(),
    runPlanItem: jest.fn(),
    removeEncounterParticipant: jest.fn(),
    addEncounterParticipant: jest.fn(),
    moveEncounterParticipant: jest.fn(),
    isCharacterAlreadyInOpenEncounterError: jest.fn(
        (error: unknown) =>
            error instanceof Error &&
            error.message.includes("character is already in an open encounter")
    ),
    addEncounterCombatant: jest.fn(),
    setCombatantHp: jest.fn(),
    setCombatantNote: jest.fn(),
    defeatEncounterCombatant: jest.fn(),
    removeEncounterCombatant: jest.fn(),
    restoreEncounterCombatant: jest.fn(),
    setEncounterOrder: jest.fn(),
    setEncounterCombatantSecrets: jest.fn(),
    setEncounterInitiative: jest.fn(),
    startEncounterTurns: jest.fn(),
    advanceEncounterTurn: jest.fn(),
    rewindEncounterTurn: jest.fn(),
}));

jest.mock("../lib/campaigns/shelfApi", () => ({
    loadCampaignShelf: jest.fn().mockResolvedValue({
        encounters: [],
        arcs: [],
        members: [],
    }),
    createCampaignEncounter: jest.fn(),
    createCampaignArc: jest.fn(),
    updateCampaignEncounter: jest.fn(),
    updateCampaignArc: jest.fn(),
    setCampaignArcMembers: jest.fn(),
    markCampaignArcMemberProgress: jest.fn(),
    detachArcMember: jest.fn(),
    forkCampaignEncounter: jest.fn(),
}));

const shelfApi = jest.requireMock("../lib/campaigns/shelfApi") as {
    loadCampaignShelf: jest.Mock;
};

jest.mock("../lib/play/realtime", () => ({
    subscribePlayTable: jest.fn(() => ({ dispose: jest.fn() })),
}));

const subscribePlayTable = jest.requireMock("../lib/play/realtime")
    .subscribePlayTable as jest.Mock;

const api = jest.requireMock("../lib/play/api") as {
    loadPlayTable: jest.Mock;
    openPlaySession: jest.Mock;
    closePlaySession: jest.Mock;
    reopenPlaySession: jest.Mock;
    closePlayEncounter: jest.Mock;
    reopenPlayEncounter: jest.Mock;
    openPlayEncounter: jest.Mock;
    runPlanItem: jest.Mock;
    moveEncounterParticipant: jest.Mock;
    startEncounterTurns: jest.Mock;
    addEncounterCombatant: jest.Mock;
    restoreEncounterCombatant: jest.Mock;
};

type EncounterInput = Omit<
    PlayEncounter,
    "campaignEncounterId" | "campaignArcId"
> &
    Partial<Pick<PlayEncounter, "campaignEncounterId" | "campaignArcId">>;

type SnapshotInput = Omit<
    Partial<PlayTableSnapshot>,
    "encounters" | "openEncounters" | "openEncounter"
> & {
    encounters?: EncounterInput[];
    openEncounters?: EncounterInput[];
    openEncounter?: EncounterInput | null;
};

function bridgeEncounter(encounter: EncounterInput): PlayEncounter {
    return {
        campaignEncounterId: null,
        campaignArcId: null,
        ...encounter,
    };
}

function snapshot(partial: SnapshotInput): PlayTableSnapshot {
    const { encounters, openEncounters, openEncounter, ...rest } = partial;
    return {
        sessions: [],
        openSession: null,
        participants: [],
        combatants: [],
        turns: [],
        sessionRolls: [],
        planItems: [],
        runLog: [],
        ...rest,
        encounters: (encounters ?? []).map(bridgeEncounter),
        openEncounters: (openEncounters ?? []).map(bridgeEncounter),
        openEncounter:
            openEncounter != null ? bridgeEncounter(openEncounter) : null,
    };
}

function renderTable(canRunTable: boolean, locale: "en" | "pt-BR" = "en") {
    const messages = locale === "pt-BR" ? ptMessages : enMessages;
    return render(
        <NextIntlClientProvider locale={locale} messages={messages}>
            <PlayTable
                campaignId="camp"
                systemKey="dnd"
                rosterSessionId="roster"
                canRunTable={canRunTable}
                selfUserId="user"
                selfCharacterIds={["hero"]}
                rosterSeats={[{ characterId: "hero", label: "Hero" }]}
            />
        </NextIntlClientProvider>
    );
}

describe("combatant names", () => {
    it("adds a suffix only when the name is already in the encounter", () => {
        expect(withCombatantSuffix("Goblin", [])).toBe("Goblin");
        expect(withCombatantSuffix(" Goblin ", ["Goblin"])).toBe("Goblin 2");
        expect(withCombatantSuffix("Goblin", ["Goblin", "Goblin 2"])).toBe(
            "Goblin 3"
        );
    });

    it("uses the first free suffix and leaves a blank name blank", () => {
        expect(withCombatantSuffix("   ", ["Goblin"])).toBe("");
        expect(withCombatantSuffix("Goblin", ["Goblin", "Goblin 3"])).toBe(
            "Goblin 2"
        );
    });
});

describe("play table", () => {
    beforeEach(() => {
        setActivePlayStamp(null);
        api.loadPlayTable.mockReset();
        api.openPlaySession.mockReset();
        api.closePlaySession.mockReset();
        api.closePlayEncounter.mockReset();
        api.reopenPlayEncounter.mockReset();
        api.reopenPlaySession.mockReset();
        api.addEncounterCombatant.mockReset();
        api.restoreEncounterCombatant.mockReset();
        api.startEncounterTurns.mockReset();
        api.openPlayEncounter.mockReset();
        shelfApi.loadCampaignShelf.mockReset();
        shelfApi.loadCampaignShelf.mockResolvedValue({
            encounters: [],
            arcs: [],
            members: [],
        });
        subscribePlayTable.mockReset();
        window.confirm = jest.fn(() => true);
        subscribePlayTable.mockImplementation(
            (opts: { onStatusChange?: (status: string) => void }) => {
                opts.onStatusChange?.("connected");
                return { dispose: jest.fn() };
            }
        );
    });

    it("lets the guide open a session and shows the history to a player", async () => {
        api.loadPlayTable.mockResolvedValue(
            snapshot({
                sessions: [
                    {
                        id: "past",
                        campaignId: "camp",
                        name: "Last week",
                        playedOn: "2026-12-01",
                        status: "closed",
                        openedAt: "2026-12-01T20:00:00Z",
                        closedAt: "2026-12-01T23:00:00Z",
                    },
                ],
            })
        );
        const user = userEvent.setup();
        renderTable(true);
        await user.click(
            await screen.findByRole("button", { name: "Earlier sessions" })
        );
        expect(await screen.findByText(/Last week/)).toBeTruthy();
        await user.type(
            screen.getByPlaceholderText("Saturday at the harbor"),
            "Harbor night"
        );
        api.openPlaySession.mockResolvedValue("play-1");
        api.loadPlayTable.mockResolvedValue(
            snapshot({
                openSession: {
                    id: "play-1",
                    campaignId: "camp",
                    name: "Harbor night",
                    playedOn: "2026-12-08",
                    status: "open",
                    openedAt: "2026-12-08T20:00:00Z",
                    closedAt: null,
                },
                sessions: [
                    {
                        id: "play-1",
                        campaignId: "camp",
                        name: "Harbor night",
                        playedOn: "2026-12-08",
                        status: "open",
                        openedAt: "2026-12-08T20:00:00Z",
                        closedAt: null,
                    },
                ],
            })
        );
        await user.click(screen.getByRole("button", { name: "Open session" }));
        expect(api.openPlaySession).toHaveBeenCalledWith(
            "camp",
            "Harbor night",
            expect.any(String)
        );
        expect(await screen.findByText(/Harbor night/)).toBeTruthy();
    });

    it("hides the order from a player until it is running, then shows whose turn it is", async () => {
        api.loadPlayTable.mockResolvedValue(
            snapshot({
                openSession: {
                    id: "play-1",
                    campaignId: "camp",
                    name: "Harbor night",
                    playedOn: "2026-12-08",
                    status: "open",
                    openedAt: "2026-12-08T20:00:00Z",
                    closedAt: null,
                },
                sessions: [],
                openEncounter: {
                    id: "enc-1",
                    playSessionId: "play-1",
                    campaignId: "camp",
                    name: "Gate",
                    kind: "combat",
                    status: "open",
                    turnState: "setup",
                    turnIndex: null,
                    combatantSecrets: false,
                    openedAt: "2026-12-08T21:00:00Z",
                    closedAt: null,
                },
                openEncounters: [
                    {
                        id: "enc-1",
                        playSessionId: "play-1",
                        campaignId: "camp",
                        name: "Gate",
                        kind: "combat",
                        status: "open",
                        turnState: "setup",
                        turnIndex: null,
                        combatantSecrets: false,
                        openedAt: "2026-12-08T21:00:00Z",
                        closedAt: null,
                    },
                ],
                participants: [{ characterId: "hero", initiative: null }],
                combatants: [
                    {
                        id: "gob",
                        name: "Goblin",
                        hp: 7,
                        maxHp: 7,
                        note: "hides a knife",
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
            })
        );
        const view = renderTable(false);
        expect(await screen.findByText("hides a knife")).toBeTruthy();
        expect(screen.getByText("7 / 7")).toBeTruthy();
        expect(screen.queryByRole("button", { name: "Start order" })).toBeNull();
        expect(screen.queryByText("Now")).toBeNull();
        expect(screen.getByText("The order has not started.")).toBeTruthy();

        api.loadPlayTable.mockResolvedValue(
            snapshot({
                openSession: {
                    id: "play-1",
                    campaignId: "camp",
                    name: "Harbor night",
                    playedOn: "2026-12-08",
                    status: "open",
                    openedAt: "2026-12-08T20:00:00Z",
                    closedAt: null,
                },
                openEncounter: {
                    id: "enc-1",
                    playSessionId: "play-1",
                    campaignId: "camp",
                    name: "Gate",
                    kind: "combat",
                    status: "open",
                    turnState: "running",
                    turnIndex: 0,
                    combatantSecrets: false,
                    openedAt: "2026-12-08T21:00:00Z",
                    closedAt: null,
                },
                openEncounters: [
                    {
                        id: "enc-1",
                        playSessionId: "play-1",
                        campaignId: "camp",
                        name: "Gate",
                        kind: "combat",
                        status: "open",
                        turnState: "running",
                        turnIndex: 0,
                        combatantSecrets: false,
                        openedAt: "2026-12-08T21:00:00Z",
                        closedAt: null,
                    },
                ],
                participants: [{ characterId: "hero", initiative: null }],
                combatants: [
                    {
                        id: "gob",
                        name: "Goblin",
                        hp: 7,
                        maxHp: 7,
                        note: "hides a knife",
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
                    {
                        position: 1,
                        subjectKind: "character",
                        characterId: "hero",
                        combatantId: null,
                    },
                ],
                sessionRolls: [
                    {
                        id: "roll-1",
                        label: "Perception",
                        total: 14,
                        visibility: "party",
                        actorId: "user",
                        characterId: "hero",
                        playEncounterId: "enc-1",
                        clientCreatedAt: "2026-12-08T21:02:00Z",
                    },
                ],
            })
        );
        view.rerender(
            <NextIntlClientProvider locale="en" messages={enMessages}>
                <PlayTable
                    campaignId="camp-2"
                    systemKey="dnd"
                    rosterSessionId="roster"
                    canRunTable={false}
                    selfUserId="user"
                    selfCharacterIds={["other"]}
                    rosterSeats={[{ characterId: "other", label: "Other" }]}
                />
            </NextIntlClientProvider>
        );
        expect(await screen.findByText("Now")).toBeTruthy();
        expect(screen.getAllByText("Goblin").length).toBeGreaterThan(0);
        expect(
            screen.getAllByText((_, node) => node?.textContent === " · Perception")
                .length
        ).toBeGreaterThan(0);
        expect(screen.getAllByText("14").length).toBeGreaterThan(0);
        expect(screen.getAllByText("Party").length).toBeGreaterThan(0);
        expect(screen.getByText("You are not in this encounter.")).toBeTruthy();
    });

    it("lets the guide open a second encounter and switch focus", async () => {
        const gate = {
            id: "enc-1",
            playSessionId: "play-1",
            campaignId: "camp",
            name: "Gate",
            kind: "combat" as const,
            status: "open" as const,
            turnState: "setup" as const,
            turnIndex: null,
            combatantSecrets: true,
            openedAt: "2026-12-08T21:00:00Z",
            closedAt: null,
        };
        const tower = {
            ...gate,
            id: "enc-2",
            name: "Tower",
            kind: "exploration" as const,
            combatantSecrets: false,
            openedAt: "2026-12-08T22:00:00Z",
        };
        const openSession = {
            id: "play-1",
            campaignId: "camp",
            name: "Harbor night",
            playedOn: "2026-12-08",
            status: "open" as const,
            openedAt: "2026-12-08T20:00:00Z",
            closedAt: null,
        };
        api.loadPlayTable.mockResolvedValue(
            snapshot({
                openSession,
                sessions: [openSession],
                openEncounter: gate,
                openEncounters: [gate],
                encounters: [gate],
                participants: [{ characterId: "hero", initiative: null }],
            })
        );
        api.openPlayEncounter.mockResolvedValue("enc-2");
        const user = userEvent.setup();
        renderTable(true);
        expect((await screen.findAllByText("Gate")).length).toBeGreaterThan(0);
        expect(
            screen.getByRole("button", { name: "Open another encounter" })
        ).toBeTruthy();

        api.loadPlayTable.mockImplementation(
            async (
                _campaignId: string,
                opts?: { focusEncounterId?: string | null }
            ) =>
                snapshot({
                    openSession,
                    sessions: [openSession],
                    openEncounters: [tower, gate],
                    encounters: [tower, gate],
                    openEncounter:
                        opts?.focusEncounterId === "enc-1" ? gate : tower,
                    participants:
                        opts?.focusEncounterId === "enc-1"
                            ? [{ characterId: "hero", initiative: null }]
                            : [],
                })
        );

        const nameFields = screen.getAllByPlaceholderText("North gate");
        await user.type(nameFields[nameFields.length - 1]!, "Tower");
        await user.click(
            screen.getByRole("button", { name: "Open another encounter" })
        );
        expect(api.openPlayEncounter).toHaveBeenCalledWith(
            "play-1",
            "Tower",
            "combat"
        );
        expect(await screen.findByRole("tab", { name: /Tower/ })).toBeTruthy();
        expect(screen.getByRole("tab", { name: /Gate/ })).toBeTruthy();

        await user.click(screen.getByRole("tab", { name: /Gate/ }));
        await act(async () => {
            await Promise.resolve();
        });
        expect(api.loadPlayTable).toHaveBeenCalledWith("camp", {
            focusEncounterId: "enc-1",
        });
    });

    it("moves a participant to another open encounter after confirm", async () => {
        const gate = {
            id: "enc-1",
            playSessionId: "play-1",
            campaignId: "camp",
            name: "Gate",
            kind: "combat" as const,
            status: "open" as const,
            turnState: "setup" as const,
            turnIndex: null,
            combatantSecrets: true,
            openedAt: "2026-12-08T21:00:00Z",
            closedAt: null,
        };
        const tower = {
            ...gate,
            id: "enc-2",
            name: "Tower",
            kind: "exploration" as const,
            combatantSecrets: false,
            openedAt: "2026-12-08T22:00:00Z",
        };
        const openSession = {
            id: "play-1",
            campaignId: "camp",
            name: "Harbor night",
            playedOn: "2026-12-08",
            status: "open" as const,
            openedAt: "2026-12-08T20:00:00Z",
            closedAt: null,
        };
        api.loadPlayTable.mockResolvedValue(
            snapshot({
                openSession,
                sessions: [openSession],
                openEncounter: gate,
                openEncounters: [tower, gate],
                encounters: [tower, gate],
                participants: [{ characterId: "hero", initiative: null }],
            })
        );
        api.moveEncounterParticipant.mockResolvedValue(undefined);
        window.confirm = jest.fn(() => true);
        const user = userEvent.setup();
        renderTable(true);
        expect(await screen.findByRole("button", { name: "Move" })).toBeTruthy();
        await user.click(screen.getByRole("button", { name: "Move" }));
        expect(api.moveEncounterParticipant).toHaveBeenCalledWith(
            "enc-2",
            "hero"
        );
    });

    it("closes an open session without open encounters", async () => {
        const user = userEvent.setup();
        const openSession = {
            id: "play-1",
            campaignId: "camp",
            name: "Harbor night",
            playedOn: "2026-12-08",
            status: "open" as const,
            openedAt: "2026-12-08T20:00:00Z",
            closedAt: null,
        };
        api.loadPlayTable.mockResolvedValue(
            snapshot({
                openSession,
                sessions: [openSession],
            })
        );
        api.closePlaySession.mockResolvedValue(undefined);
        api.loadPlayTable
            .mockResolvedValueOnce(
                snapshot({
                    openSession,
                    sessions: [openSession],
                })
            )
            .mockResolvedValueOnce(
                snapshot({
                    sessions: [
                        {
                            ...openSession,
                            status: "closed",
                            closedAt: "2026-12-08T23:00:00Z",
                        },
                    ],
                })
            );

        renderTable(true);
        expect(await screen.findByText(/Harbor night/)).toBeTruthy();
        await user.click(screen.getByRole("button", { name: "Close session" }));
        await waitFor(() => {
            expect(api.closePlaySession).toHaveBeenCalledWith("play-1");
        });
    });

    it("closes the focused encounter and adds a combatant", async () => {
        const user = userEvent.setup();
        const openSession = {
            id: "play-1",
            campaignId: "camp",
            name: "Harbor night",
            playedOn: "2026-12-08",
            status: "open" as const,
            openedAt: "2026-12-08T20:00:00Z",
            closedAt: null,
        };
        const openEncounter = {
            id: "enc-1",
            playSessionId: "play-1",
            campaignId: "camp",
            name: "Gate",
            kind: "combat" as const,
            status: "open" as const,
            turnState: "setup" as const,
            turnIndex: null,
            combatantSecrets: false,
            openedAt: "2026-12-08T21:00:00Z",
            closedAt: null,
        };
        api.loadPlayTable.mockResolvedValue(
            snapshot({
                openSession,
                sessions: [openSession],
                openEncounter,
                openEncounters: [openEncounter],
                encounters: [openEncounter],
                participants: [{ characterId: "hero", initiative: null }],
            })
        );
        api.closePlayEncounter.mockResolvedValue(undefined);
        api.addEncounterCombatant.mockResolvedValue(undefined);

        renderTable(true);
        expect(
            await screen.findByRole("button", { name: "Close encounter" })
        ).toBeTruthy();

        await user.type(screen.getByLabelText("Name"), "Goblin");
        await user.click(screen.getByRole("button", { name: "Add enemy" }));
        await waitFor(() => {
            expect(api.addEncounterCombatant).toHaveBeenCalledWith(
                "enc-1",
                "Goblin",
                10,
                ""
            );
        });

        await user.click(screen.getByRole("button", { name: "Close encounter" }));
        await waitFor(() => {
            expect(api.closePlayEncounter).toHaveBeenCalledWith("enc-1");
        });
    });

    it("lets the guide apply a long rest to selected seats", async () => {
        const user = userEvent.setup();
        const openSession = {
            id: "play-1",
            campaignId: "camp",
            name: "Harbor night",
            playedOn: "2026-12-08",
            status: "open" as const,
            openedAt: "2026-12-08T20:00:00Z",
            closedAt: null,
        };
        api.loadPlayTable.mockResolvedValue(
            snapshot({
                openSession,
                sessions: [openSession],
            })
        );

        const applyRest = jest.fn();
        const realApplyRest = useCharacterStore.getState().applyRest;
        act(() => {
            useCharacterStore.getState().addCharacter(
                {
                    name: "Hero",
                    ac: 12,
                    attributes: [
                        { name: "strength", value: 10 },
                        { name: "dexterity", value: 10 },
                        { name: "constitution", value: 14 },
                        { name: "intelligence", value: 10 },
                        { name: "wisdom", value: 10 },
                        { name: "charisma", value: 10 },
                    ],
                    characterClass: "fighter",
                    level: 1,
                },
                "player",
                "dnd"
            );
        });
        const hero = useCharacterStore
            .getState()
            .characters.find((character) => character.name === "Hero");
        if (!hero) throw new Error("missing hero");
        act(() => {
            useCharacterStore.setState({
                characters: [],
                tableCharacters: [hero],
                characterOwners: { [hero.id]: "other-user" },
                characterEventHistory: {},
                applyRest: ((id, kind) => {
                    applyRest(id, kind);
                    realApplyRest(id, kind);
                }) as typeof realApplyRest,
            });
            // Damage first so long rest is not a no-op projection.
            useCharacterStore.getState().applyVitalityChange(hero.id, {
                type: "damage",
                amount: 3,
            });
        });

        try {
            render(
                <NextIntlClientProvider locale="en" messages={enMessages}>
                    <PlayTable
                        campaignId="camp"
                        systemKey="dnd"
                        rosterSessionId="roster"
                        canRunTable={true}
                        selfUserId="user"
                        selfCharacterIds={[]}
                        rosterSeats={[
                            { characterId: hero.id, label: "Hero seat" },
                        ]}
                    />
                </NextIntlClientProvider>
            );
            expect(await screen.findByText("Party rest")).toBeTruthy();
            await user.click(
                screen.getByRole("button", { name: "Select all" })
            );
            await user.click(screen.getByRole("button", { name: "Long rest" }));

            await waitFor(() => {
                expect(applyRest).toHaveBeenCalledWith(hero.id, "long_rest");
            });
            expect(
                (
                    useCharacterStore.getState().characterEventHistory[
                        hero.id
                    ] ?? []
                ).some((event) => event.type === "REST_APPLIED")
            ).toBe(true);
        } finally {
            act(() => {
                useCharacterStore.setState({ applyRest: realApplyRest });
            });
        }
    });

    it("hides the party rest panel from players", async () => {
        const openSession = {
            id: "play-1",
            campaignId: "camp",
            name: "Harbor night",
            playedOn: "2026-12-08",
            status: "open" as const,
            openedAt: "2026-12-08T20:00:00Z",
            closedAt: null,
        };
        api.loadPlayTable.mockResolvedValue(
            snapshot({
                openSession,
                sessions: [openSession],
            })
        );

        renderTable(false);
        expect(await screen.findByText(/Harbor night/)).toBeTruthy();
        expect(screen.queryByText("Party rest")).toBeNull();
    });

    it("shows presence, connection status, and refreshes on demand", async () => {
        const user = userEvent.setup();
        api.loadPlayTable.mockResolvedValue(snapshot({}));
        render(
            <NextIntlClientProvider locale="en" messages={enMessages}>
                <PlayTable
                    campaignId="camp"
                    systemKey="dnd"
                    rosterSessionId="roster"
                    canRunTable={true}
                    selfUserId="guide"
                    selfCharacterIds={[]}
                    rosterSeats={[
                        {
                            characterId: "hero",
                            label: "Aria",
                            userId: "player-1",
                        },
                    ]}
                    presentUserIds={["player-1"]}
                />
            </NextIntlClientProvider>
        );

        expect(await screen.findByText("Live table connected")).toBeTruthy();
        expect(screen.getByLabelText("Here")).toBeTruthy();
        expect(screen.getByText("Aria")).toBeTruthy();

        api.loadPlayTable.mockClear();
        api.loadPlayTable.mockResolvedValue(snapshot({}));
        await user.click(screen.getByRole("button", { name: "Refresh table" }));
        await waitFor(() => {
            expect(api.loadPlayTable).toHaveBeenCalled();
        });
    });

    it("surfaces a connection error status from the play channel", async () => {
        subscribePlayTable.mockImplementation(
            (opts: { onStatusChange?: (status: string) => void }) => {
                opts.onStatusChange?.("error");
                return { dispose: jest.fn() };
            }
        );
        api.loadPlayTable.mockResolvedValue(snapshot({}));
        renderTable(true);
        expect(
            await screen.findByText(/Table connection error/i)
        ).toBeTruthy();
    });

    it("reopens a closed session and restores a removed combatant", async () => {
        const user = userEvent.setup();
        const closedSession = {
            id: "play-1",
            campaignId: "camp",
            name: "Harbor night",
            playedOn: "2026-12-08",
            status: "closed" as const,
            openedAt: "2026-12-08T20:00:00Z",
            closedAt: "2026-12-08T23:00:00Z",
        };
        api.loadPlayTable.mockResolvedValue(
            snapshot({
                sessions: [closedSession],
            })
        );
        api.reopenPlaySession.mockResolvedValue(undefined);

        renderTable(true);
        await user.click(
            await screen.findByRole("button", { name: "Earlier sessions" })
        );
        expect(await screen.findByText(/Harbor night/)).toBeTruthy();
        await user.click(
            screen.getByRole("button", { name: "Reopen session" })
        );
        await waitFor(() => {
            expect(api.reopenPlaySession).toHaveBeenCalledWith("play-1");
        });

        const openSession = {
            ...closedSession,
            status: "open" as const,
            closedAt: null,
        };
        const openEncounter = {
            id: "enc-1",
            playSessionId: "play-1",
            campaignId: "camp",
            name: "Gate",
            kind: "combat" as const,
            status: "open" as const,
            turnState: "setup" as const,
            turnIndex: null,
            combatantSecrets: false,
            openedAt: "2026-12-08T21:00:00Z",
            closedAt: null,
        };
        api.loadPlayTable.mockResolvedValue(
            snapshot({
                openSession,
                sessions: [openSession],
                openEncounter,
                openEncounters: [openEncounter],
                encounters: [openEncounter],
                combatants: [
                    {
                        id: "foe-1",
                        name: "Goblin",
                        hp: 7,
                        maxHp: 7,
                        note: null,
                        status: "removed",
                        initiative: null,
                        createdAt: "2026-12-08T21:05:00Z",
                    },
                ],
            })
        );
        api.restoreEncounterCombatant.mockResolvedValue(undefined);

        renderTable(true);
        expect(await screen.findByText("Removed enemies")).toBeTruthy();
        await user.click(screen.getByRole("button", { name: "Restore" }));
        await waitFor(() => {
            expect(api.restoreEncounterCombatant).toHaveBeenCalledWith("foe-1");
        });
    });

    it("loads a player table with that character so party-split focus can follow them", async () => {
        api.loadPlayTable.mockResolvedValue(snapshot({}));
        renderTable(false);
        await waitFor(() => {
            expect(api.loadPlayTable).toHaveBeenCalledWith("camp", {
                focusEncounterId: null,
                viewerCharacterId: "hero",
            });
        });
        expect(
            screen.queryByRole("heading", { name: "Campaign shelf" })
        ).toBeNull();
        expect(screen.queryByText("Session queue")).toBeNull();
    });

    it("keeps shelf preparation off the play index", async () => {
        api.loadPlayTable.mockResolvedValue(snapshot({}));
        renderTable(true);
        expect(await screen.findByTestId("campaign-index")).toBeTruthy();
        expect(
            screen.queryByRole("heading", { name: "Campaign shelf" })
        ).toBeNull();
        expect(screen.queryByRole("button", { name: "Preview" })).toBeNull();
        expect(screen.getByRole("heading", { name: "Live" })).toBeTruthy();
        expect(screen.getByRole("heading", { name: "Shelf" })).toBeTruthy();
        expect(screen.getByRole("heading", { name: "NPCs" })).toBeTruthy();
        expect(screen.getByText("No NPCs yet.")).toBeTruthy();
        expect(screen.getByLabelText("Search the index")).toBeTruthy();
    });

    it("hides unrevealed shelf content from a player and shows the run log", async () => {
        const openSession = {
            id: "play-1",
            campaignId: "camp",
            name: "Harbor night",
            playedOn: "2026-12-08",
            status: "open" as const,
            openedAt: "2026-12-08T20:00:00Z",
            closedAt: null,
        };
        api.loadPlayTable.mockResolvedValue(
            snapshot({
                openSession,
                sessions: [openSession],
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
            })
        );

        renderTable(false);
        const revealed = await screen.findByTestId("campaign-index-revealed");
        expect(within(revealed).getByText("Gate")).toBeTruthy();
        expect(
            screen.queryByRole("heading", { name: "Campaign shelf" })
        ).toBeNull();
        expect(screen.queryByText("Session queue")).toBeNull();
        expect(screen.queryByTestId("campaign-index-shelf")).toBeNull();
        expect(screen.getByRole("link", { name: "Your sheet" })).toBeTruthy();
        expect(screen.getByTestId("campaign-index-npcs-empty")).toBeTruthy();
        expect(screen.getByRole("heading", { name: "NPCs" })).toBeTruthy();
        expect(screen.getByText("No NPCs yet.")).toBeTruthy();
        expect(screen.queryByRole("heading", { name: "Shelf" })).toBeNull();
        expect(
            screen.queryByRole("button", { name: "Run for the table" })
        ).toBeNull();
    });

    it("lets the guide preview a shelf encounter without opening it for the table", async () => {
        const user = userEvent.setup();
        const openSession = {
            id: "play-1",
            campaignId: "camp",
            name: "Harbor night",
            playedOn: "2026-12-08",
            status: "open" as const,
            openedAt: "2026-12-08T20:00:00Z",
            closedAt: null,
        };
        shelfApi.loadCampaignShelf.mockResolvedValue({
            encounters: [
                {
                    id: "shelf-1",
                    campaignId: "camp",
                    name: "Ambush",
                    kind: "combat",
                    summary: "Hidden path",
                    systemKey: "dnd",
                },
            ],
            arcs: [],
            members: [],
        });
        api.loadPlayTable.mockResolvedValue(
            snapshot({
                openSession,
                sessions: [openSession],
            })
        );

        renderTable(true);
        await user.click(
            within(await screen.findByTestId("campaign-index-shelf")).getByRole(
                "button",
                { name: "Ambush" }
            )
        );

        const reader = await screen.findByTestId("campaign-reader");
        expect(reader).toBeTruthy();
        expect(screen.getByTestId("play-encounter-card")).toBeTruthy();
        expect(
            screen.getByText(
                "Only you can see this. The table stays on the live encounter until you run it."
            )
        ).toBeTruthy();
        expect(api.openPlayEncounter).not.toHaveBeenCalled();
        expect(api.runPlanItem).not.toHaveBeenCalled();

        await user.click(
            screen.getByRole("button", { name: "Back to the live table" })
        );
        expect(screen.queryByTestId("campaign-reader")).toBeNull();
        expect(screen.getByTestId("play-encounter-card")).toBeTruthy();
        expect(api.openPlayEncounter).not.toHaveBeenCalled();
    });

    it("opens reading from the index without changing the stage or opening the encounter", async () => {
        const user = userEvent.setup();
        const openSession = {
            id: "play-1",
            campaignId: "camp",
            name: "Harbor night",
            playedOn: "2026-12-08",
            status: "open" as const,
            openedAt: "2026-12-08T20:00:00Z",
            closedAt: null,
        };
        const live = {
            id: "enc-1",
            playSessionId: "play-1",
            campaignId: "camp",
            name: "Gate",
            kind: "combat" as const,
            status: "open" as const,
            turnState: "setup" as const,
            turnIndex: null,
            combatantSecrets: false,
            openedAt: "2026-12-08T21:00:00Z",
            closedAt: null,
        };
        shelfApi.loadCampaignShelf.mockResolvedValue({
            encounters: [
                {
                    id: "shelf-1",
                    campaignId: "camp",
                    name: "Ambush",
                    kind: "combat",
                    summary: "Hidden path",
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
        });
        api.loadPlayTable.mockResolvedValue(
            snapshot({
                openSession,
                sessions: [openSession],
                openEncounter: live,
                openEncounters: [live],
                encounters: [live],
                participants: [{ characterId: "hero", initiative: null }],
                planItems: [
                    {
                        id: "plan-1",
                        playSessionId: "play-1",
                        campaignEncounterId: "shelf-1",
                        campaignArcId: "arc-1",
                        position: 0,
                        name: "Ambush",
                        kind: "combat",
                    },
                ],
            })
        );

        renderTable(true);
        const index = await screen.findByTestId("campaign-index");
        expect(screen.getByTestId("campaign-index-live")).toBeTruthy();
        expect(screen.getByTestId("campaign-index-shelf")).toBeTruthy();
        expect(screen.getByTestId("campaign-index-npcs-empty")).toBeTruthy();
        expect(within(index).getByText("Into the castle")).toBeTruthy();

        await user.click(
            within(screen.getByTestId("campaign-index-shelf")).getByRole(
                "button",
                { name: "Ambush" }
            )
        );
        const reading = await screen.findByTestId("campaign-open-reading");
        expect(reading.getAttribute("data-name")).toBe("Ambush");
        const reader = await screen.findByTestId("campaign-reader");
        expect(within(reader).getByText("Ambush")).toBeTruthy();
        expect(within(reader).getByText("Combat")).toBeTruthy();
        expect(within(reader).getByText("Hidden path")).toBeTruthy();
        expect(screen.getByTestId("play-encounter-card")).toBeTruthy();
        expect(api.openPlayEncounter).not.toHaveBeenCalled();
        expect(api.runPlanItem).not.toHaveBeenCalled();

        await user.click(
            screen.getByRole("button", { name: "Back to the live table" })
        );
        expect(screen.queryByTestId("campaign-reader")).toBeNull();
        expect(screen.getByRole("tab", { name: /Gate/ })).toHaveAttribute(
            "aria-selected",
            "true"
        );

        await user.click(
            within(screen.getByTestId("campaign-index-queue")).getByRole(
                "button",
                { name: "Ambush" }
            )
        );
        expect(
            screen.getByTestId("campaign-open-reading").getAttribute("data-section")
        ).toBe("queue");
        expect(await screen.findByTestId("campaign-reader")).toBeTruthy();
        expect(api.openPlayEncounter).not.toHaveBeenCalled();
        expect(api.runPlanItem).not.toHaveBeenCalled();

        await user.click(
            screen.getByRole("button", { name: "Back to the live table" })
        );
        await user.click(
            within(screen.getByTestId("campaign-index-live")).getByRole(
                "button",
                { name: "Gate" }
            )
        );
        expect(
            screen.getByTestId("campaign-open-reading").getAttribute("data-kind")
        ).toBe("live");
        expect(api.openPlayEncounter).not.toHaveBeenCalled();
        expect(
            within(screen.getByTestId("campaign-reader")).queryByRole("button", {
                name: "Run for the table",
            })
        ).toBeNull();
        await user.click(
            screen.getByRole("button", { name: "Back to the live table" })
        );
        expect(screen.getByRole("tab", { name: /Gate/ })).toHaveAttribute(
            "aria-selected",
            "true"
        );
    });

    it("closes the reading modal and keeps the live encounter", async () => {
        const user = userEvent.setup();
        const openSession = {
            id: "play-1",
            campaignId: "camp",
            name: "Harbor night",
            playedOn: "2026-12-08",
            status: "open" as const,
            openedAt: "2026-12-08T20:00:00Z",
            closedAt: null,
        };
        const live = {
            id: "enc-1",
            playSessionId: "play-1",
            campaignId: "camp",
            name: "Gate",
            kind: "combat" as const,
            status: "open" as const,
            turnState: "setup" as const,
            turnIndex: null,
            combatantSecrets: false,
            openedAt: "2026-12-08T21:00:00Z",
            closedAt: null,
        };
        shelfApi.loadCampaignShelf.mockResolvedValue({
            encounters: [
                {
                    id: "shelf-1",
                    campaignId: "camp",
                    name: "Ambush",
                    kind: "combat",
                    summary: "Hidden path",
                    systemKey: "dnd",
                },
            ],
            arcs: [],
            members: [],
        });
        api.loadPlayTable.mockResolvedValue(
            snapshot({
                openSession,
                sessions: [openSession],
                openEncounter: live,
                openEncounters: [live],
                encounters: [live],
            })
        );

        renderTable(true);
        await user.click(
            within(await screen.findByTestId("campaign-index-shelf")).getByRole(
                "button",
                { name: "Ambush" }
            )
        );
        expect(await screen.findByTestId("campaign-reader")).toBeTruthy();
        await user.click(
            screen.getByRole("button", { name: "Back to the live table" })
        );
        expect(screen.queryByTestId("campaign-reader")).toBeNull();
        expect(screen.getByTestId("play-encounter-card")).toBeTruthy();
        expect(screen.getByRole("tab", { name: /Gate/ })).toBeTruthy();
        expect(api.openPlayEncounter).not.toHaveBeenCalled();
        expect(api.runPlanItem).not.toHaveBeenCalled();
    });

    it("runs an encounter from the guide reading modal", async () => {
        const user = userEvent.setup();
        const openSession = {
            id: "play-1",
            campaignId: "camp",
            name: "Harbor night",
            playedOn: "2026-12-08",
            status: "open" as const,
            openedAt: "2026-12-08T20:00:00Z",
            closedAt: null,
        };
        const live = {
            id: "enc-1",
            playSessionId: "play-1",
            campaignId: "camp",
            name: "Gate",
            kind: "combat" as const,
            status: "open" as const,
            turnState: "setup" as const,
            turnIndex: null,
            combatantSecrets: false,
            openedAt: "2026-12-08T21:00:00Z",
            closedAt: null,
        };
        shelfApi.loadCampaignShelf.mockResolvedValue({
            encounters: [
                {
                    id: "shelf-1",
                    campaignId: "camp",
                    name: "Ambush",
                    kind: "combat",
                    summary: "Hidden path",
                    systemKey: "dnd",
                },
            ],
            arcs: [],
            members: [],
        });
        api.loadPlayTable.mockResolvedValue(
            snapshot({
                openSession,
                sessions: [openSession],
                openEncounter: live,
                openEncounters: [live],
                encounters: [live],
            })
        );
        api.openPlayEncounter.mockResolvedValue("enc-2");

        renderTable(true);
        await user.click(
            within(await screen.findByTestId("campaign-index-shelf")).getByRole(
                "button",
                { name: "Ambush" }
            )
        );
        await user.click(
            await screen.findByRole("button", { name: "Run for the table" })
        );
        await waitFor(() => {
            expect(api.openPlayEncounter).toHaveBeenCalledWith(
                "play-1",
                "Ambush",
                "combat",
                {
                    campaignEncounterId: "shelf-1",
                    campaignArcId: null,
                }
            );
        });
        expect(api.runPlanItem).not.toHaveBeenCalled();
    });

    it("opens an arc reading modal and then that arc's encounter", async () => {
        const user = userEvent.setup();
        shelfApi.loadCampaignShelf.mockResolvedValue({
            encounters: [
                {
                    id: "shelf-1",
                    campaignId: "camp",
                    name: "Ambush",
                    kind: "combat",
                    summary: "Hidden path",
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
            members: [
                {
                    campaignArcId: "arc-1",
                    campaignEncounterId: "shelf-1",
                    position: 0,
                    progress: "pending",
                },
            ],
        });
        api.loadPlayTable.mockResolvedValue(snapshot({}));

        renderTable(true);
        await user.click(
            within(await screen.findByTestId("campaign-index-shelf")).getByRole(
                "button",
                { name: "Into the castle" }
            )
        );
        const reader = await screen.findByTestId("campaign-reader");
        expect(within(reader).getByText("Into the castle")).toBeTruthy();
        expect(within(reader).getByText("Arc")).toBeTruthy();
        expect(within(reader).getByText("The keep")).toBeTruthy();
        expect(
            within(reader).queryByRole("button", { name: "Run for the table" })
        ).toBeNull();

        await user.click(
            within(reader).getByTestId("campaign-reader-arc-encounter")
        );
        const encounterReader = await screen.findByTestId("campaign-reader");
        expect(encounterReader.getAttribute("data-kind")).toBe("encounter");
        expect(within(encounterReader).getByText("Ambush")).toBeTruthy();
        expect(api.openPlayEncounter).not.toHaveBeenCalled();
    });

    it("filters the index by name and says when nothing matches", async () => {
        const user = userEvent.setup();
        shelfApi.loadCampaignShelf.mockResolvedValue({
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
            arcs: [],
            members: [],
        });
        api.loadPlayTable.mockResolvedValue(snapshot({}));

        renderTable(true);
        const index = await screen.findByTestId("campaign-index");
        expect(within(index).getByText("Ambush")).toBeTruthy();
        expect(within(index).getByText("Harbor talk")).toBeTruthy();

        await user.type(
            screen.getByTestId("campaign-index-search"),
            "ambush"
        );
        expect(within(index).getByText("Ambush")).toBeTruthy();
        expect(within(index).queryByText("Harbor talk")).toBeNull();

        await user.clear(screen.getByTestId("campaign-index-search"));
        await user.type(
            screen.getByTestId("campaign-index-search"),
            "dragon"
        );
        expect(
            screen.getByTestId("campaign-index-empty-search")
        ).toHaveTextContent("Nothing matches that name.");
    });

    it("lets a player open a revealed encounter from the index", async () => {
        const user = userEvent.setup();
        const openSession = {
            id: "play-1",
            campaignId: "camp",
            name: "Harbor night",
            playedOn: "2026-12-08",
            status: "open" as const,
            openedAt: "2026-12-08T20:00:00Z",
            closedAt: null,
        };
        api.loadPlayTable.mockResolvedValue(
            snapshot({
                openSession,
                sessions: [openSession],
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
            })
        );

        renderTable(false);
        const revealed = await screen.findByTestId("campaign-index-revealed");
        expect(
            within(revealed).getByRole("button", { name: "Gate" })
        ).toBeTruthy();
        expect(screen.queryByText("Session queue")).toBeNull();
        expect(screen.queryByTestId("campaign-index-shelf")).toBeNull();
        expect(screen.getByTestId("campaign-index-npcs-empty")).toBeTruthy();

        await user.click(
            within(revealed).getByRole("button", { name: "Gate" })
        );
        expect(
            screen.getByTestId("campaign-open-reading").getAttribute("data-name")
        ).toBe("Gate");
        const reader = await screen.findByTestId("campaign-reader");
        expect(within(reader).getByText("Gate")).toBeTruthy();
        expect(within(reader).getByText("Combat")).toBeTruthy();
        expect(
            within(reader).queryByRole("button", { name: "Run for the table" })
        ).toBeNull();
        expect(
            within(reader).queryByText(
                "Only you can see this. The table stays on the live encounter until you run it."
            )
        ).toBeNull();
        expect(
            within(reader).getAllByRole("button", { name: "Close" }).length
        ).toBeGreaterThan(0);
        expect(api.openPlayEncounter).not.toHaveBeenCalled();
        expect(screen.queryByTestId("campaign-index-shelf")).toBeNull();
        expect(screen.queryByText("Session queue")).toBeNull();
    });

    it("shows Portuguese search, section, empty NPC, and reader copy", async () => {
        const user = userEvent.setup();
        const openSession = {
            id: "play-1",
            campaignId: "camp",
            name: "Harbor night",
            playedOn: "2026-12-08",
            status: "open" as const,
            openedAt: "2026-12-08T20:00:00Z",
            closedAt: null,
        };
        shelfApi.loadCampaignShelf.mockResolvedValue({
            encounters: [
                {
                    id: "shelf-1",
                    campaignId: "camp",
                    name: "Ambush",
                    kind: "combat",
                    summary: "Hidden path",
                    systemKey: "dnd",
                },
            ],
            arcs: [],
            members: [],
        });
        api.loadPlayTable.mockResolvedValue(
            snapshot({
                openSession,
                sessions: [openSession],
            })
        );

        renderTable(true, "pt-BR");
        expect(
            await screen.findByPlaceholderText("Pesquisar pelo nome")
        ).toBeTruthy();
        expect(
            await within(
                await screen.findByTestId("campaign-index-shelf")
            ).findByRole("button", { name: "Ambush" })
        ).toBeTruthy();
        expect(screen.getByRole("heading", { name: "Ao vivo" })).toBeTruthy();
        expect(screen.getByRole("heading", { name: "Estante" })).toBeTruthy();
        expect(screen.getByRole("heading", { name: "NPCs" })).toBeTruthy();
        expect(screen.getByText("Nenhum NPC ainda.")).toBeTruthy();
        expect(
            screen.getByRole("heading", { name: "Fila da sessão" })
        ).toBeTruthy();

        await user.click(
            within(screen.getByTestId("campaign-index-shelf")).getByRole(
                "button",
                { name: "Ambush" }
            )
        );
        const reader = await screen.findByTestId("campaign-reader");
        expect(
            within(reader).getByText(
                "Só você vê isto. A mesa continua no encontro ao vivo até você rodar."
            )
        ).toBeTruthy();
        expect(
            within(reader).getByRole("button", { name: "Rodar para a mesa" })
        ).toBeTruthy();
        expect(
            within(reader).getByRole("button", { name: "Voltar à mesa ao vivo" })
        ).toBeTruthy();
        expect(api.openPlayEncounter).not.toHaveBeenCalled();
    });
});

describe("roll stamp", () => {
    afterEach(() => {
        setActivePlayStamp(null);
    });

    it("stamps an open sitting onto a roll and leaves solo rolls alone", () => {
        act(() => {
            const plain = useCharacterStore.getState().recordRollLog({
                characterId: null,
                rollKind: "check",
                label: "Plain",
                payload: { dice: [], total: 3 },
            });
            expect(plain.playSessionId ?? null).toBeNull();
        });

        setActivePlayStamp({
            campaignId: "camp",
            rosterSessionId: "roster",
            playSessionId: "play-1",
            playEncounterId: "enc-1",
        });
        const stamped = useCharacterStore.getState().recordRollLog({
            characterId: null,
            rollKind: "check",
            label: "Stamped",
            payload: { dice: [], total: 9 },
        });
        expect(stamped.campaignId).toBe("camp");
        expect(stamped.sessionId).toBe("roster");
        expect(stamped.playSessionId).toBe("play-1");
        expect(stamped.playEncounterId).toBe("enc-1");
    });

    it("lets an explicit null beat the open sitting, and still stamps omitted fields", () => {
        setActivePlayStamp({
            campaignId: "camp",
            rosterSessionId: "roster",
            playSessionId: "play-1",
            playEncounterId: "enc-1",
        });

        const cleared = useCharacterStore.getState().recordRollLog({
            characterId: null,
            rollKind: "check",
            label: "Cleared",
            payload: { dice: [], total: 1 },
            campaignId: null,
            sessionId: null,
            playSessionId: null,
            playEncounterId: null,
        });
        expect(cleared.campaignId).toBeNull();
        expect(cleared.sessionId).toBeNull();
        expect(cleared.playSessionId).toBeNull();
        expect(cleared.playEncounterId).toBeNull();

        const mixed = useCharacterStore.getState().recordRollLog({
            characterId: null,
            rollKind: "check",
            label: "Mixed",
            payload: { dice: [], total: 2 },
            playSessionId: "play-explicit",
        });
        expect(mixed.campaignId).toBe("camp");
        expect(mixed.sessionId).toBe("roster");
        expect(mixed.playSessionId).toBe("play-explicit");
        expect(mixed.playEncounterId).toBe("enc-1");
    });
});
