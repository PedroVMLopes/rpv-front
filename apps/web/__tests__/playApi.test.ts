import { getSupabaseBrowserClient } from "../lib/supabase/client";
import {
    addEncounterCombatant,
    addEncounterParticipant,
    advanceEncounterTurn,
    closePlayEncounter,
    closePlaySession,
    defeatEncounterCombatant,
    isCharacterAlreadyInOpenEncounterError,
    loadPlayTable,
    moveEncounterParticipant,
    openPlayEncounter,
    openPlaySession,
    removeEncounterCombatant,
    removeEncounterParticipant,
    reopenPlayEncounter,
    reopenPlaySession,
    resolvePlayEncounterFocus,
    restoreEncounterCombatant,
    rewindEncounterTurn,
    setCombatantHp,
    setCombatantNote,
    setEncounterOrder,
    startEncounterTurns,
} from "../lib/play/api";
import type { PlayEncounter } from "../lib/play/types";

jest.mock("../lib/supabase/client", () => ({
    getSupabaseBrowserClient: jest.fn(),
}));

type QueryError = { message: string } | null;
type QueryResult = { data: unknown; error: QueryError };
type RecordedQuery = {
    table: string;
    filters: Array<{ column: string; value: unknown }>;
    order: { column: string; ascending: boolean } | null;
    limit: number | null;
};

const getClient = getSupabaseBrowserClient as jest.Mock;

function createClient(options: {
    tables?: Record<string, QueryResult[]>;
    rpcResult?: QueryResult;
    rpcResults?: QueryResult[];
}) {
    const queries: RecordedQuery[] = [];
    const rpcCalls: Array<{ name: string; args: Record<string, unknown> }> = [];
    const tables = options.tables ?? {};
    const rpcQueue = [...(options.rpcResults ?? [])];

    const client = {
        from(table: string) {
            const queue = tables[table] ?? [];
            const result = queue.shift() ?? {
                data: null,
                error: { message: `no stub for ${table}` },
            };
            const query: RecordedQuery = {
                table,
                filters: [],
                order: null,
                limit: null,
            };
            const chain: Record<string, unknown> = {};
            chain.select = () => chain;
            chain.eq = (column: string, value: unknown) => {
                query.filters.push({ column, value });
                return chain;
            };
            chain.in = (column: string, value: unknown) => {
                query.filters.push({ column, value });
                return chain;
            };
            chain.order = (column: string, opts?: { ascending?: boolean }) => {
                query.order = {
                    column,
                    ascending: opts?.ascending !== false,
                };
                return chain;
            };
            chain.limit = (n: number) => {
                query.limit = n;
                return chain;
            };
            chain.then = (
                resolve: (value: QueryResult) => unknown,
                reject?: (reason: unknown) => unknown
            ) => {
                queries.push(query);
                return Promise.resolve(result).then(resolve, reject);
            };
            return chain;
        },
        rpc(name: string, args: Record<string, unknown>) {
            rpcCalls.push({ name, args });
            const queued = rpcQueue.shift();
            return Promise.resolve(
                queued ?? options.rpcResult ?? { data: null, error: null }
            );
        },
    };

    getClient.mockReturnValue(client);
    return { queries, rpcCalls };
}

function sessionRow(overrides: Record<string, unknown> = {}) {
    return {
        id: "play-1",
        campaign_id: "camp",
        name: "Harbor night",
        played_on: "2026-12-08T00:00:00+00:00",
        status: "open",
        opened_at: "2026-12-08T20:00:00Z",
        closed_at: null,
        ...overrides,
    };
}

function emptyAgendaTables() {
    return {
        play_session_plan_items: [{ data: [], error: null }],
        play_session_run_log: [{ data: [], error: null }],
    };
}

function encounterRow(overrides: Record<string, unknown> = {}) {
    return {
        id: "enc-1",
        play_session_id: "play-1",
        campaign_id: "camp",
        name: "Gate",
        kind: "combat",
        status: "open",
        turn_state: "setup",
        turn_index: null,
        combatant_secrets: true,
        campaign_encounter_id: null,
        campaign_arc_id: null,
        opened_at: "2026-12-08T21:00:00Z",
        closed_at: null,
        ...overrides,
    };
}

describe("loadPlayTable", () => {
    it("returns history and skips encounter reads when nothing is open", async () => {
        const { queries } = createClient({
            tables: {
                play_sessions: [
                    {
                        data: [
                            sessionRow({
                                id: "past",
                                name: "Last week",
                                status: "closed",
                                played_on: "2026-12-01",
                                closed_at: "2026-12-01T23:00:00Z",
                            }),
                        ],
                        error: null,
                    },
                ],
            },
        });

        await expect(loadPlayTable("camp")).resolves.toEqual({
            sessions: [
                {
                    id: "past",
                    campaignId: "camp",
                    name: "Last week",
                    playedOn: "2026-12-01",
                    status: "closed",
                    openedAt: "2026-12-08T20:00:00Z",
                    closedAt: "2026-12-01T23:00:00Z",
                },
            ],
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
        });
        expect(queries.map((query) => query.table)).toEqual(["play_sessions"]);
        expect(queries[0]).toMatchObject({
            filters: [{ column: "campaign_id", value: "camp" }],
            order: { column: "opened_at", ascending: false },
        });
    });

    it("treats a null session list as empty history", async () => {
        createClient({
            tables: {
                play_sessions: [{ data: null, error: null }],
            },
        });

        const table = await loadPlayTable("camp");
        expect(table.sessions).toEqual([]);
        expect(table.openSession).toBeNull();
    });

    it("loads rolls for an open session whose encounters are all closed", async () => {
        const { queries } = createClient({
            tables: {
                play_sessions: [
                    {
                        data: [
                            sessionRow({
                                id: "past",
                                status: "closed",
                                opened_at: "2026-12-09T20:00:00Z",
                            }),
                            sessionRow(),
                        ],
                        error: null,
                    },
                ],
                play_encounters: [
                    {
                        data: [
                            encounterRow({
                                id: "enc-closed",
                                status: "closed",
                                kind: "skirmish",
                                turn_state: "paused",
                            }),
                        ],
                        error: null,
                    },
                ],
                ...emptyAgendaTables(),
                roll_log: [
                    {
                        data: [
                            {
                                id: "roll-1",
                                label: "Perception",
                                payload: { total: 0 },
                                visibility: "party",
                                actor_id: "user-1",
                                character_id: "hero",
                                play_encounter_id: null,
                                client_created_at: "2026-12-08T21:02:00Z",
                            },
                        ],
                        error: null,
                    },
                ],
            },
        });

        const table = await loadPlayTable("camp");

        expect(table.openSession?.id).toBe("play-1");
        expect(table.openSession?.playedOn).toBe("2026-12-08");
        expect(table.openEncounter).toBeNull();
        expect(table.openEncounters).toEqual([]);
        expect(table.encounters).toEqual([
            expect.objectContaining({
                id: "enc-closed",
                kind: "other",
                status: "closed",
                turnState: "setup",
            }),
        ]);
        expect(table.sessionRolls).toEqual([
            {
                id: "roll-1",
                label: "Perception",
                total: 0,
                visibility: "party",
                actorId: "user-1",
                characterId: "hero",
                playEncounterId: null,
                clientCreatedAt: "2026-12-08T21:02:00Z",
            },
        ]);
        expect(queries.map((query) => query.table)).toEqual([
            "play_sessions",
            "play_encounters",
            "roll_log",
            "play_session_plan_items",
            "play_session_run_log",
        ]);
        expect(queries[1]).toMatchObject({
            filters: [{ column: "play_session_id", value: "play-1" }],
            order: { column: "opened_at", ascending: false },
        });
        expect(queries[2]).toMatchObject({
            filters: [{ column: "play_session_id", value: "play-1" }],
            order: { column: "seq", ascending: false },
            limit: 40,
        });
    });

    it("normalizes encounter, combatant, turn, and roll rows", async () => {
        const { queries, rpcCalls } = createClient({
            tables: {
                play_sessions: [
                    {
                        data: [sessionRow({ status: "paused" })],
                        error: null,
                    },
                ],
                play_encounters: [
                    {
                        data: [
                            encounterRow({
                                kind: "social",
                                status: "open",
                                turn_state: "running",
                                turn_index: 1,
                                combatant_secrets: false,
                            }),
                            encounterRow({
                                id: "enc-explore",
                                kind: "exploration",
                                status: "closed",
                                combatant_secrets: false,
                            }),
                            encounterRow({
                                id: "enc-combat",
                                kind: "combat",
                                status: "closed",
                            }),
                        ],
                        error: null,
                    },
                ],
                play_encounter_participants: [
                    {
                        data: [{ character_id: "hero", initiative: 12 }],
                        error: null,
                    },
                ],
                play_encounter_turns: [
                    {
                        data: [
                            {
                                position: 0,
                                subject_kind: "npc",
                                character_id: "hero",
                                combatant_id: null,
                            },
                            {
                                position: 1,
                                subject_kind: "combatant",
                                character_id: null,
                                combatant_id: "gob",
                            },
                        ],
                        error: null,
                    },
                ],
                roll_log: [
                    {
                        data: [
                            {
                                id: "roll-num",
                                label: "Attack",
                                payload: { total: 14 },
                                visibility: "gm",
                                actor_id: "user-1",
                                character_id: null,
                                play_encounter_id: "enc-1",
                                client_created_at: "2026-12-08T21:03:00Z",
                            },
                            {
                                id: "roll-text",
                                label: "Save",
                                payload: { total: "14" },
                                visibility: "private",
                                actor_id: "user-2",
                                character_id: "hero",
                                play_encounter_id: "enc-1",
                                client_created_at: "2026-12-08T21:04:00Z",
                            },
                            {
                                id: "roll-bad",
                                label: "Weird",
                                payload: ["nope"],
                                visibility: "secret",
                                actor_id: null,
                                character_id: null,
                                play_encounter_id: null,
                                client_created_at: "2026-12-08T21:05:00Z",
                            },
                            {
                                id: "roll-empty",
                                label: "Empty",
                                payload: null,
                                visibility: "party",
                                actor_id: null,
                                character_id: null,
                                play_encounter_id: null,
                                client_created_at: "2026-12-08T21:06:00Z",
                            },
                        ],
                        error: null,
                    },
                ],
                ...emptyAgendaTables(),
            },
            rpcResults: [
                {
                    data: [
                        {
                            id: "gob",
                            name: "Goblin",
                            hp: 0,
                            max_hp: 7,
                            note: "",
                            status: "asleep",
                            initiative: 15,
                            created_at: "2026-12-08T21:01:00Z",
                        },
                        {
                            id: "wolf",
                            name: "Wolf",
                            hp: 1,
                            max_hp: 8,
                            note: "down",
                            status: "defeated",
                            initiative: null,
                            created_at: "2026-12-08T21:02:00Z",
                        },
                    ],
                    error: null,
                },
            ],
        });

        const table = await loadPlayTable("camp");

        expect(table.openSession?.status).toBe("open");
        expect(table.openEncounter).toMatchObject({
            id: "enc-1",
            kind: "social",
            turnState: "running",
            turnIndex: 1,
            combatantSecrets: false,
        });
        expect(table.openEncounters).toEqual([
            expect.objectContaining({ id: "enc-1", status: "open" }),
        ]);
        expect(table.encounters.map((encounter) => encounter.kind)).toEqual([
            "social",
            "exploration",
            "combat",
        ]);
        expect(table.participants).toEqual([
            { characterId: "hero", initiative: 12 },
        ]);
        expect(table.combatants.map((foe) => foe.status)).toEqual([
            "up",
            "defeated",
        ]);
        expect(table.combatants[0]).toMatchObject({
            hp: 0,
            maxHp: 7,
            note: "",
            initiative: 15,
        });
        expect(table.turns).toEqual([
            {
                position: 0,
                subjectKind: "character",
                characterId: "hero",
                combatantId: null,
            },
            {
                position: 1,
                subjectKind: "combatant",
                characterId: null,
                combatantId: "gob",
            },
        ]);
        expect(table.sessionRolls.map((roll) => [roll.id, roll.total, roll.visibility])).toEqual([
            ["roll-num", 14, "gm"],
            ["roll-text", null, "private"],
            ["roll-bad", null, "party"],
            ["roll-empty", null, "party"],
        ]);
        expect(rpcCalls).toContainEqual({
            name: "list_play_encounter_combatants",
            args: { p_encounter_id: "enc-1" },
        });
        expect(
            queries.find((query) => query.table === "play_encounter_combatants")
        ).toBeUndefined();
        expect(queries.find((query) => query.table === "play_encounter_turns")).toMatchObject({
            order: { column: "position", ascending: true },
        });
    });

    it("surfaces the database error and stops before nested reads", async () => {
        const { queries } = createClient({
            tables: {
                play_sessions: [
                    { data: null, error: { message: "permission denied" } },
                ],
                play_encounters: [{ data: [], error: null }],
            },
        });

        await expect(loadPlayTable("camp")).rejects.toThrow("permission denied");
        expect(queries.map((query) => query.table)).toEqual(["play_sessions"]);
    });

    it("surfaces a combatant read failure after the session is open", async () => {
        createClient({
            tables: {
                play_sessions: [{ data: [sessionRow()], error: null }],
                play_encounters: [{ data: [encounterRow()], error: null }],
                play_encounter_participants: [{ data: [], error: null }],
                play_encounter_turns: [{ data: [], error: null }],
                roll_log: [{ data: [], error: null }],
                ...emptyAgendaTables(),
            },
            rpcResults: [
                { data: null, error: { message: "combatants unavailable" } },
            ],
        });

        await expect(loadPlayTable("camp")).rejects.toThrow(
            "combatants unavailable"
        );
    });
});

describe("play session commands", () => {
    it("returns the session id and rejects a payload that is not an object", async () => {
        const opened = createClient({
            rpcResult: {
                data: { play_session_id: "play-9" },
                error: null,
            },
        });
        await expect(
            openPlaySession("camp", "Harbor night", "2026-12-08")
        ).resolves.toBe("play-9");
        expect(opened.rpcCalls).toEqual([
            {
                name: "open_play_session",
                args: {
                    p_campaign_id: "camp",
                    p_name: "Harbor night",
                    p_played_on: "2026-12-08",
                },
            },
        ]);

        createClient({ rpcResult: { data: null, error: null } });
        await expect(openPlaySession("camp", "Harbor", "2026-12-08")).rejects.toThrow(
            "Unexpected play response"
        );
        createClient({ rpcResult: { data: [], error: null } });
        await expect(openPlayEncounter("play-1", "Gate", "combat")).rejects.toThrow(
            "Unexpected play response"
        );
        createClient({
            rpcResult: {
                data: null,
                error: { message: "a session is already open" },
            },
        });
        await expect(openPlaySession("camp", "Harbor", "2026-12-08")).rejects.toThrow(
            "a session is already open"
        );
    });

    it("returns the encounter id from the command payload", async () => {
        const { rpcCalls } = createClient({
            rpcResult: {
                data: { play_encounter_id: "enc-9" },
                error: null,
            },
        });

        await expect(openPlayEncounter("play-1", "Gate", "exploration")).resolves.toBe(
            "enc-9"
        );
        expect(rpcCalls).toEqual([
            {
                name: "open_play_encounter",
                args: {
                    p_play_session_id: "play-1",
                    p_name: "Gate",
                    p_kind: "exploration",
                    p_campaign_encounter_id: null,
                    p_campaign_arc_id: null,
                },
            },
        ]);
    });

    it("forwards shelf bridges when opening from the plan", async () => {
        const { rpcCalls } = createClient({
            rpcResult: {
                data: { play_encounter_id: "enc-9" },
                error: null,
            },
        });

        await expect(
            openPlayEncounter("play-1", "Gate", "combat", {
                campaignEncounterId: "shelf-1",
                campaignArcId: "arc-1",
            })
        ).resolves.toBe("enc-9");
        expect(rpcCalls[0]?.args).toEqual({
            p_play_session_id: "play-1",
            p_name: "Gate",
            p_kind: "combat",
            p_campaign_encounter_id: "shelf-1",
            p_campaign_arc_id: "arc-1",
        });
    });

    it("forwards command arguments, including empty and zero values", async () => {
        const cases: Array<{
            run: () => Promise<unknown>;
            name: string;
            args: Record<string, unknown>;
        }> = [
            {
                run: () => closePlaySession("play-1"),
                name: "close_play_session",
                args: { p_play_session_id: "play-1" },
            },
            {
                run: () => closePlayEncounter("enc-1"),
                name: "close_play_encounter",
                args: { p_encounter_id: "enc-1" },
            },
            {
                run: () => reopenPlaySession("play-1"),
                name: "reopen_play_session",
                args: { p_play_session_id: "play-1" },
            },
            {
                run: () => reopenPlayEncounter("enc-1"),
                name: "reopen_play_encounter",
                args: { p_encounter_id: "enc-1" },
            },
            {
                run: () => removeEncounterParticipant("enc-1", "hero"),
                name: "remove_encounter_participant",
                args: { p_encounter_id: "enc-1", p_character_id: "hero" },
            },
            {
                run: () => addEncounterParticipant("enc-1", "hero"),
                name: "add_encounter_participant",
                args: { p_encounter_id: "enc-1", p_character_id: "hero" },
            },
            {
                run: () => moveEncounterParticipant("enc-2", "hero"),
                name: "move_encounter_participant",
                args: { p_encounter_id: "enc-2", p_character_id: "hero" },
            },
            {
                run: () => addEncounterCombatant("enc-1", "Goblin", 0, ""),
                name: "add_encounter_combatant",
                args: {
                    p_encounter_id: "enc-1",
                    p_name: "Goblin",
                    p_max_hp: 0,
                    p_note: "",
                },
            },
            {
                run: () => setCombatantHp("gob", 0),
                name: "set_combatant_hp",
                args: { p_combatant_id: "gob", p_hp: 0 },
            },
            {
                run: () => setCombatantNote("gob", ""),
                name: "set_combatant_note",
                args: { p_combatant_id: "gob", p_note: "" },
            },
            {
                run: () => defeatEncounterCombatant("gob"),
                name: "defeat_encounter_combatant",
                args: { p_combatant_id: "gob" },
            },
            {
                run: () => removeEncounterCombatant("gob"),
                name: "remove_encounter_combatant",
                args: { p_combatant_id: "gob" },
            },
            {
                run: () => restoreEncounterCombatant("gob"),
                name: "restore_encounter_combatant",
                args: { p_combatant_id: "gob" },
            },
            {
                run: () =>
                    setEncounterOrder("enc-1", [
                        { kind: "combatant", id: "gob" },
                        { kind: "character", id: "hero" },
                    ]),
                name: "set_encounter_order",
                args: {
                    p_encounter_id: "enc-1",
                    p_entries: [
                        { kind: "combatant", id: "gob" },
                        { kind: "character", id: "hero" },
                    ],
                },
            },
            {
                run: () => setEncounterOrder("enc-1", []),
                name: "set_encounter_order",
                args: { p_encounter_id: "enc-1", p_entries: [] },
            },
            {
                run: () => startEncounterTurns("enc-1"),
                name: "start_encounter_turns",
                args: { p_encounter_id: "enc-1" },
            },
            {
                run: () => advanceEncounterTurn("enc-1"),
                name: "advance_encounter_turn",
                args: { p_encounter_id: "enc-1" },
            },
            {
                run: () => rewindEncounterTurn("enc-1"),
                name: "rewind_encounter_turn",
                args: { p_encounter_id: "enc-1" },
            },
        ];

        for (const entry of cases) {
            const { rpcCalls } = createClient({
                rpcResult: { data: null, error: null },
            });
            await entry.run();
            expect(rpcCalls).toEqual([{ name: entry.name, args: entry.args }]);
        }
    });

    it("rejects reopen and restore with the database message", async () => {
        const runs = [
            () => reopenPlaySession("play-1"),
            () => reopenPlayEncounter("enc-1"),
            () => restoreEncounterCombatant("gob"),
        ];

        for (const run of runs) {
            createClient({
                rpcResult: { data: null, error: { message: "not a guide" } },
            });
            await expect(run()).rejects.toThrow("not a guide");
        }
    });
});

describe("resolvePlayEncounterFocus", () => {
    const older: PlayEncounter = {
        id: "enc-old",
        playSessionId: "play-1",
        campaignId: "camp",
        name: "Gate",
        kind: "combat",
        status: "open",
        turnState: "setup",
        turnIndex: null,
        combatantSecrets: true,
        openedAt: "2026-12-08T21:00:00Z",
        closedAt: null,
        campaignEncounterId: null,
        campaignArcId: null,
    };
    const newer: PlayEncounter = {
        ...older,
        id: "enc-new",
        name: "Tower",
        kind: "exploration",
        openedAt: "2026-12-08T22:00:00Z",
    };

    it("prefers the requested id, then the viewer membership, then newest", () => {
        expect(
            resolvePlayEncounterFocus({
                openEncounters: [newer, older],
                preferredId: "enc-old",
            })?.id
        ).toBe("enc-old");
        expect(
            resolvePlayEncounterFocus({
                openEncounters: [newer, older],
                preferredId: "missing",
                viewerEncounterIds: ["enc-old"],
            })?.id
        ).toBe("enc-old");
        expect(
            resolvePlayEncounterFocus({
                openEncounters: [newer, older],
            })?.id
        ).toBe("enc-new");
        expect(
            resolvePlayEncounterFocus({ openEncounters: [] })
        ).toBeNull();
    });
});

describe("isCharacterAlreadyInOpenEncounterError", () => {
    it("detects the RPC message", () => {
        expect(
            isCharacterAlreadyInOpenEncounterError(
                new Error("character is already in an open encounter")
            )
        ).toBe(true);
        expect(isCharacterAlreadyInOpenEncounterError(new Error("nope"))).toBe(
            false
        );
    });
});

describe("loadPlayTable focus", () => {
    it("focuses the preferred open encounter among several", async () => {
        createClient({
            tables: {
                play_sessions: [{ data: [sessionRow()], error: null }],
                play_encounters: [
                    {
                        data: [
                            encounterRow({
                                id: "enc-new",
                                name: "Tower",
                                kind: "exploration",
                                opened_at: "2026-12-08T22:00:00Z",
                            }),
                            encounterRow({
                                id: "enc-old",
                                name: "Gate",
                                opened_at: "2026-12-08T21:00:00Z",
                            }),
                        ],
                        error: null,
                    },
                ],
                play_encounter_participants: [
                    {
                        data: [{ character_id: "hero", initiative: null }],
                        error: null,
                    },
                ],
                play_encounter_turns: [{ data: [], error: null }],
                roll_log: [{ data: [], error: null }],
                ...emptyAgendaTables(),
            },
            rpcResult: { data: [], error: null },
        });

        const table = await loadPlayTable("camp", {
            focusEncounterId: "enc-old",
        });
        expect(table.openEncounters.map((row) => row.id)).toEqual([
            "enc-new",
            "enc-old",
        ]);
        expect(table.openEncounter?.id).toBe("enc-old");
    });

    it("focuses the open encounter that includes the viewer character", async () => {
        createClient({
            tables: {
                play_sessions: [{ data: [sessionRow()], error: null }],
                play_encounters: [
                    {
                        data: [
                            encounterRow({
                                id: "enc-new",
                                name: "Tower",
                                kind: "exploration",
                                opened_at: "2026-12-08T22:00:00Z",
                            }),
                            encounterRow({
                                id: "enc-old",
                                name: "Gate",
                                opened_at: "2026-12-08T21:00:00Z",
                            }),
                        ],
                        error: null,
                    },
                ],
                play_encounter_participants: [
                    {
                        data: [{ play_encounter_id: "enc-old" }],
                        error: null,
                    },
                    {
                        data: [{ character_id: "hero", initiative: 3 }],
                        error: null,
                    },
                ],
                play_encounter_turns: [{ data: [], error: null }],
                roll_log: [{ data: [], error: null }],
                ...emptyAgendaTables(),
            },
            rpcResult: { data: [], error: null },
        });

        const table = await loadPlayTable("camp", {
            viewerCharacterId: "hero",
        });
        expect(table.openEncounter?.id).toBe("enc-old");
        expect(table.participants).toEqual([
            { characterId: "hero", initiative: 3 },
        ]);
    });
});
