/**
 * Unit tests for the Supabase sync layer (no network): `syncTransport`,
 * `bootstrapSoloWorkspace`, `realtimeSession` and `useAuthStore`.
 */
import "fake-indexeddb/auto";
import { waitFor } from "@testing-library/react";
import type { Session, User } from "@supabase/supabase-js";
import { buildStoredCharacter } from "../lib/character/buildCharacter";
import {
    GUEST_NAMESPACE,
    dehydrateStoredCharacter,
    deleteLocalDbForTests,
    getLocalDb,
    getOrCreateSyncMeta,
    replaceCharacterSnapshot,
    resetLocalDbRegistryForTests,
    updateSyncMeta,
} from "../lib/localDb";
import type { GameEvent, RollLogEntry } from "../lib/sync/events";
import { SyncTransportError } from "../lib/sync/engine";
import {
    FALLBACK_SYSTEM_KEY,
    SoloWorkspaceUnavailableError,
    bootstrapSoloWorkspace,
    createSupabaseSyncTransport,
    deriveDisplayNameFromUser,
    resolveDefaultSystemKey,
    startRealtimeSession,
    toSyncTransportError,
    type RealtimePeer,
    type SoloWorkspace,
} from "../lib/supabase";
import type { SupabaseBrowserClient } from "../lib/supabase/client";
import { getSupabaseBrowserClient } from "../lib/supabase/client";
import { isSupabaseConfigured } from "../lib/supabase/env";
import {
    getActiveNamespace,
    getActiveSyncEngine,
    resetCharacterSyncRuntimeForTests,
} from "../store/characterSyncRuntime";
import {
    resetAuthStoreForTests,
    setBeforeAuthenticatedActivateHook,
    setBeforeGuestHydrateHook,
    useAuthStore,
} from "../store/useAuthStore";
import { useCharacterStore } from "../store/useCharacterStore";

/* -------------------------------------------------------------------------- */
/* Module mocks: pass-through by default, overridden per store test            */
/* -------------------------------------------------------------------------- */

jest.mock("../lib/supabase/env", () => {
    const actual = jest.requireActual("../lib/supabase/env");
    return {
        ...actual,
        isSupabaseConfigured: jest.fn(actual.isSupabaseConfigured),
    };
});
jest.mock("../lib/supabase/client", () => {
    const actual = jest.requireActual("../lib/supabase/client");
    return {
        ...actual,
        getSupabaseBrowserClient: jest.fn(actual.getSupabaseBrowserClient),
    };
});
jest.mock("../lib/supabase/bootstrapSoloWorkspace", () => {
    const actual = jest.requireActual("../lib/supabase/bootstrapSoloWorkspace");
    return {
        ...actual,
        bootstrapSoloWorkspace: jest.fn(actual.bootstrapSoloWorkspace),
    };
});
jest.mock("../lib/supabase/realtimeSession", () => {
    const actual = jest.requireActual("../lib/supabase/realtimeSession");
    return {
        ...actual,
        startRealtimeSession: jest.fn(actual.startRealtimeSession),
    };
});
jest.mock("../lib/supabase/syncTransport", () => {
    const actual = jest.requireActual("../lib/supabase/syncTransport");
    return {
        ...actual,
        createSupabaseSyncTransport: jest.fn(
            actual.createSupabaseSyncTransport
        ),
    };
});

const actualEnv = jest.requireActual("../lib/supabase/env");
const actualClient = jest.requireActual("../lib/supabase/client");
const actualBootstrap = jest.requireActual(
    "../lib/supabase/bootstrapSoloWorkspace"
);
const actualRealtime = jest.requireActual("../lib/supabase/realtimeSession");
const actualTransport = jest.requireActual("../lib/supabase/syncTransport");

const isConfiguredMock = isSupabaseConfigured as jest.Mock;
const getClientMock = getSupabaseBrowserClient as jest.Mock;
const bootstrapMock = jest.requireMock(
    "../lib/supabase/bootstrapSoloWorkspace"
).bootstrapSoloWorkspace as jest.Mock;
const startRealtimeMock = jest.requireMock("../lib/supabase/realtimeSession")
    .startRealtimeSession as jest.Mock;
const createTransportMock = jest.requireMock("../lib/supabase/syncTransport")
    .createSupabaseSyncTransport as jest.Mock;

function restoreModuleMocks() {
    isConfiguredMock.mockReset().mockImplementation(actualEnv.isSupabaseConfigured);
    getClientMock.mockReset().mockImplementation(actualClient.getSupabaseBrowserClient);
    bootstrapMock.mockReset().mockImplementation(actualBootstrap.bootstrapSoloWorkspace);
    startRealtimeMock.mockReset().mockImplementation(actualRealtime.startRealtimeSession);
    createTransportMock
        .mockReset()
        .mockImplementation(actualTransport.createSupabaseSyncTransport);
}

/* -------------------------------------------------------------------------- */
/* Fake PostgREST client                                                       */
/* -------------------------------------------------------------------------- */

type Row = Record<string, unknown>;
type FilterKind = "eq" | "gt" | "in" | "is" | "not";
interface Filter {
    kind: FilterKind;
    column: string;
    value: unknown;
}
interface QueryCall {
    table: string;
    op: "select" | "insert" | "upsert" | "delete";
    payload?: unknown;
    options?: unknown;
    columns?: string;
    filters: Filter[];
    order: Array<{ column: string; ascending: boolean }>;
    limit?: number;
    range?: [number, number];
    single?: "single" | "maybe";
}
interface QueryResult {
    data: unknown;
    error: { message: string; code?: string } | null;
    status: number;
}

class FakeSupabase {
    tables: Record<string, Row[]> = {};
    calls: QueryCall[] = [];
    rpcCalls: Array<{ fn: string; args: Record<string, unknown> }> = [];
    rpcResult: QueryResult = { data: null, error: null, status: 200 };
    override: ((call: QueryCall) => QueryResult | undefined) | null = null;

    asClient(): SupabaseBrowserClient {
        return {
            rpc: (fn: string, args: Record<string, unknown>) => {
                this.rpcCalls.push({ fn, args });
                return Promise.resolve(this.rpcResult);
            },
            from: (table: string) => this.builder(table),
        } as unknown as SupabaseBrowserClient;
    }

    callsFor(table: string, op: QueryCall["op"] = "select"): QueryCall[] {
        return this.calls.filter((c) => c.table === table && c.op === op);
    }

    private builder(table: string) {
        const call: QueryCall = { table, op: "select", filters: [], order: [] };
        const chain: Record<string, unknown> = {};
        for (const kind of ["eq", "gt", "in", "is", "not"] as const) {
            chain[kind] = (column: string, ...rest: unknown[]) => {
                call.filters.push({
                    kind,
                    column,
                    value: kind === "not" ? rest : rest[0],
                });
                return chain;
            };
        }
        chain.order = (column: string, opts?: { ascending?: boolean }) => {
            call.order.push({ column, ascending: opts?.ascending !== false });
            return chain;
        };
        chain.limit = (n: number) => {
            call.limit = n;
            return chain;
        };
        chain.range = (from: number, to: number) => {
            call.range = [from, to];
            return chain;
        };
        chain.select = (columns?: string) => {
            call.columns = columns;
            return chain;
        };
        chain.insert = (payload: unknown) => {
            call.op = "insert";
            call.payload = payload;
            return chain;
        };
        chain.upsert = (payload: unknown, options?: unknown) => {
            call.op = "upsert";
            call.payload = payload;
            call.options = options;
            return chain;
        };
        chain.delete = () => {
            call.op = "delete";
            return chain;
        };
        chain.single = () => {
            call.single = "single";
            return chain;
        };
        chain.maybeSingle = () => {
            call.single = "maybe";
            return chain;
        };
        chain.then = (
            resolve: (value: QueryResult) => unknown,
            reject: (reason: unknown) => unknown
        ) => {
            this.calls.push(call);
            return Promise.resolve(this.run(call)).then(resolve, reject);
        };
        return chain;
    }

    private matches(row: Row, filter: Filter): boolean {
        const cell = row[filter.column];
        switch (filter.kind) {
            case "eq":
                return cell === filter.value;
            case "gt":
                return (cell as number) > (filter.value as number);
            case "in":
                return (filter.value as unknown[]).includes(cell);
            case "is":
                return (cell ?? null) === filter.value;
            case "not":
                return true;
        }
    }

    private run(call: QueryCall): QueryResult {
        const overridden = this.override?.(call);
        if (overridden) return overridden;

        const rows = this.tables[call.table] ?? [];
        if (call.op === "insert" || call.op === "upsert") {
            return { data: null, error: null, status: 201 };
        }
        if (call.op === "delete") {
            return { data: null, error: null, status: 204 };
        }

        let selected = rows.filter((row) =>
            call.filters.every((filter) => this.matches(row, filter))
        );
        for (const { column, ascending } of [...call.order].reverse()) {
            selected = [...selected].sort((a, b) => {
                const av = a[column] as number | string;
                const bv = b[column] as number | string;
                const cmp = av < bv ? -1 : av > bv ? 1 : 0;
                return ascending ? cmp : -cmp;
            });
        }
        if (call.range) {
            selected = selected.slice(call.range[0], call.range[1] + 1);
        }
        if (call.limit !== undefined) {
            selected = selected.slice(0, call.limit);
        }
        if (call.single) {
            const first = selected[0] ?? null;
            if (!first && call.single === "single") {
                return {
                    data: null,
                    error: { message: "no rows", code: "PGRST116" },
                    status: 406,
                };
            }
            return { data: first, error: null, status: 200 };
        }
        return { data: selected, error: null, status: 200 };
    }
}

/* -------------------------------------------------------------------------- */
/* Fixtures                                                                    */
/* -------------------------------------------------------------------------- */

const USER_ID = "11111111-1111-4111-8111-111111111111";
const CAMPAIGN_ID = "22222222-2222-4222-8222-222222222222";
const SESSION_ID = "33333333-3333-4333-8333-333333333333";
const T0 = "2026-01-01T00:00:00.000Z";

function makeUser(overrides: Partial<User> = {}): User {
    return {
        id: USER_ID,
        email: "hero.player@example.com",
        user_metadata: {},
        app_metadata: {},
        aud: "authenticated",
        created_at: T0,
        ...overrides,
    } as User;
}

function makeSession(user: User = makeUser(), token = "token-1"): Session {
    return {
        access_token: token,
        refresh_token: "refresh",
        expires_in: 3600,
        token_type: "bearer",
        user,
    } as Session;
}

const ATTRIBUTES = [
    "strength",
    "dexterity",
    "constitution",
    "intelligence",
    "wisdom",
    "charisma",
].map((name) => ({ name, value: 10 }));

function makeCharacter(id: string, name = "Lyra") {
    return buildStoredCharacter({
        id,
        type: "player",
        system: "dnd",
        locale: "en",
        formData: {
            name,
            ac: 12,
            attributes: ATTRIBUTES,
            characterClass: "wizard",
            race: "human",
            level: 1,
            language: "en",
        },
    });
}

function characterDbRow(id: string, overrides: Row = {}): Row {
    return {
        id,
        owner_id: USER_ID,
        campaign_id: CAMPAIGN_ID,
        schema_version: 1,
        character_type: "player",
        system_key: "dnd",
        language: "en",
        name: `Char ${id}`,
        base_stats: {},
        selections: {},
        system_data: {},
        version: 2,
        created_at: "2026-01-01T00:00:00+00:00",
        updated_at: "2026-01-01T00:00:00+00:00",
        deleted_at: null,
        ...overrides,
    };
}

function childRowsFor(db: FakeSupabase, id: string, hp = 7) {
    (db.tables.character_inventory ??= []).push({
        character_id: id,
        bag: [],
        equipped: {},
        equipped_multi: {},
        attuned: [],
        currency: null,
        version: 1,
        updated_at: T0,
    });
    (db.tables.character_session_state ??= []).push({
        character_id: id,
        session_id: SESSION_ID,
        hp,
        temp_hp: 0,
        exhaustion: 0,
        concentrating_on: null,
        death_saves: null,
        meta_points: {},
        version: 3,
        last_seq: 9,
        updated_at: T0,
    });
}

function eventRow(seq: number, characterId: string, overrides: Row = {}): Row {
    return {
        seq,
        id: `00000000-0000-4000-8000-${String(seq).padStart(12, "0")}`,
        campaign_id: CAMPAIGN_ID,
        session_id: SESSION_ID,
        character_id: characterId,
        actor_id: USER_ID,
        device_id: "dev-1",
        event_type: "VITALITY_DAMAGE",
        payload: { amount: 1 },
        inverse_patch: null,
        base_version: 1,
        client_created_at: "2026-01-01T00:00:01+00:00",
        server_created_at: "2026-01-01T00:00:02+00:00",
        ...overrides,
    };
}

function sampleEvent(overrides: Partial<GameEvent> = {}): GameEvent {
    return {
        id: "00000000-0000-4000-8000-0000000000aa",
        campaignId: CAMPAIGN_ID,
        sessionId: SESSION_ID,
        characterId: "char-1",
        actorId: USER_ID,
        deviceId: "dev-1",
        baseVersion: 4,
        clientCreatedAt: T0,
        type: "VITALITY_DAMAGE",
        payload: { amount: 2 },
        inversePatch: { kind: "vitality", hp: 9 },
        ...overrides,
    } as GameEvent;
}

function sampleRoll(overrides: Partial<RollLogEntry> = {}): RollLogEntry {
    return {
        id: "00000000-0000-4000-8000-0000000000bb",
        campaignId: CAMPAIGN_ID,
        sessionId: SESSION_ID,
        characterId: "char-1",
        actorId: USER_ID,
        deviceId: "dev-1",
        rollKind: "check",
        label: "Perception",
        payload: { dice: [{ sides: 20, result: 10 }], total: 10 },
        rolledOffline: false,
        visibility: "party",
        clientCreatedAt: T0,
        ...overrides,
    };
}

/* -------------------------------------------------------------------------- */
/* syncTransport                                                               */
/* -------------------------------------------------------------------------- */

describe("createSupabaseSyncTransport", () => {
    let fake: FakeSupabase;

    beforeEach(() => {
        fake = new FakeSupabase();
    });

    describe("pushEvent", () => {
        it("maps the event to apply_game_event args and returns applied", async () => {
            fake.rpcResult = {
                data: { status: "applied", seq: 12, version: 5, conflict_row: null },
                error: null,
                status: 200,
            };
            const transport = createSupabaseSyncTransport({
                client: fake.asClient(),
            });

            const result = await transport.pushEvent(sampleEvent());

            expect(result).toEqual({ status: "applied", seq: 12, version: 5 });
            expect(fake.rpcCalls).toEqual([
                {
                    fn: "apply_game_event",
                    args: {
                        p_id: "00000000-0000-4000-8000-0000000000aa",
                        p_event_type: "VITALITY_DAMAGE",
                        p_character_id: "char-1",
                        p_payload: { amount: 2 },
                        p_campaign_id: CAMPAIGN_ID,
                        p_session_id: SESSION_ID,
                        p_device_id: "dev-1",
                        p_base_version: 4,
                        p_client_created_at: T0,
                        p_inverse_patch: { kind: "vitality", hp: 9 },
                    },
                },
            ]);
        });

        it("omits null campaign / session / inverse patch and maps duplicate", async () => {
            fake.rpcResult = {
                data: { status: "duplicate", seq: 3, version: 1, conflict_row: null },
                error: null,
                status: 200,
            };
            const transport = createSupabaseSyncTransport({
                client: fake.asClient(),
            });

            const result = await transport.pushEvent(
                sampleEvent({
                    campaignId: null,
                    sessionId: null,
                    inversePatch: undefined,
                })
            );

            expect(result).toEqual({ status: "duplicate", seq: 3, version: 1 });
            const args = fake.rpcCalls[0].args;
            expect(args).not.toHaveProperty("p_campaign_id");
            expect(args).not.toHaveProperty("p_session_id");
            expect(args).not.toHaveProperty("p_inverse_patch");
        });

        it("converts a snake_case conflict_row into a LocalNoteRow", async () => {
            fake.rpcResult = {
                data: {
                    status: "conflict",
                    seq: null,
                    version: 7,
                    conflict_row: {
                        character_id: "char-1",
                        id: "note-1",
                        author_id: USER_ID,
                        body: "Server body",
                        visibility: "party",
                        color: "chart-2",
                        version: 7,
                        created_at: "2026-01-01T00:00:00+00:00",
                        updated_at: "2026-01-02T10:00:00.123456+00:00",
                        deleted_at: null,
                    },
                },
                error: null,
                status: 200,
            };
            const transport = createSupabaseSyncTransport({
                client: fake.asClient(),
            });

            const result = await transport.pushEvent(sampleEvent());

            expect(result).toEqual({
                status: "conflict",
                version: 7,
                conflictRow: {
                    characterId: "char-1",
                    id: "note-1",
                    authorId: USER_ID,
                    body: "Server body",
                    visibility: "party",
                    color: "chart-2",
                    version: 7,
                    createdAt: "2026-01-01T00:00:00.000Z",
                    updatedAt: "2026-01-02T10:00:00.123Z",
                    deletedAt: null,
                },
            });
        });

        it("classifies RPC errors: permanent codes, transient network failures", async () => {
            const transport = createSupabaseSyncTransport({
                client: fake.asClient(),
            });

            fake.rpcResult = {
                data: null,
                error: { message: "not authorized", code: "42501" },
                status: 403,
            };
            const permanent = await transport.pushEvent(sampleEvent()).catch((e) => e);
            expect(permanent).toBeInstanceOf(SyncTransportError);
            expect(permanent).toMatchObject({
                code: "42501",
                status: 403,
                retryable: false,
            });
            expect(permanent.message).toContain("apply_game_event");

            fake.rpcResult = {
                data: null,
                error: { message: "TypeError: Failed to fetch", code: "" },
                status: 0,
            };
            const network = await transport.pushEvent(sampleEvent()).catch((e) => e);
            expect(network).toBeInstanceOf(SyncTransportError);
            expect(network.code).toBeUndefined();
            expect(network.status).toBeUndefined();
            expect(network.retryable).toBe(true);

            fake.rpcResult = {
                data: null,
                error: { message: "JWT expired", code: "PGRST301" },
                status: 401,
            };
            const expired = await transport.pushEvent(sampleEvent()).catch((e) => e);
            expect(expired.retryable).toBe(true);

            fake.rpcResult = {
                data: { status: "wat" },
                error: null,
                status: 200,
            };
            await expect(transport.pushEvent(sampleEvent())).rejects.toMatchObject({
                retryable: false,
            });
        });

        it("toSyncTransportError keeps context and ignores empty codes", () => {
            const error = toSyncTransportError({ message: "boom", code: "" }, 0, "ctx");
            expect(error.message).toBe("ctx: boom");
            expect(error.code).toBeUndefined();
            expect(error.retryable).toBe(true);
        });
    });

    describe("pushRoll", () => {
        it("inserts into roll_log and returns the seq", async () => {
            fake.override = (call) =>
                call.op === "insert"
                    ? { data: { seq: 41 }, error: null, status: 201 }
                    : undefined;
            const transport = createSupabaseSyncTransport({
                client: fake.asClient(),
            });

            const result = await transport.pushRoll(sampleRoll());

            expect(result).toEqual({ status: "applied", seq: 41 });
            const [insert] = fake.callsFor("roll_log", "insert");
            expect(insert.payload).toMatchObject({
                id: "00000000-0000-4000-8000-0000000000bb",
                actor_id: USER_ID,
                roll_kind: "check",
                rolled_offline: false,
                visibility: "party",
                client_created_at: T0,
            });
            expect(insert.columns).toBe("seq");
        });

        it("writes the play sitting onto the roll and sends null when it is unstamped", async () => {
            fake.override = (call) =>
                call.op === "insert"
                    ? { data: { seq: 41 }, error: null, status: 201 }
                    : undefined;
            const transport = createSupabaseSyncTransport({
                client: fake.asClient(),
            });

            await transport.pushRoll(
                sampleRoll({
                    playSessionId: "play-1",
                    playEncounterId: "enc-1",
                })
            );
            await transport.pushRoll(
                sampleRoll({
                    playSessionId: null,
                    playEncounterId: null,
                })
            );

            const inserts = fake.callsFor("roll_log", "insert");
            expect(inserts[0]?.payload).toMatchObject({
                play_session_id: "play-1",
                play_encounter_id: "enc-1",
            });
            expect(inserts[1]?.payload).toMatchObject({
                play_session_id: null,
                play_encounter_id: null,
            });
        });

        it("keeps a roll whose encounter closed before the push by dropping the encounter stamp", async () => {
            fake.override = (call) => {
                if (call.op !== "insert") return undefined;
                const payload = call.payload as Row;
                return payload.play_encounter_id !== null
                    ? {
                          data: null,
                          error: {
                              message: "encounter is not in this play session",
                              code: "22023",
                          },
                          status: 400,
                      }
                    : { data: { seq: 42 }, error: null, status: 201 };
            };
            const transport = createSupabaseSyncTransport({
                client: fake.asClient(),
            });

            await expect(
                transport.pushRoll(
                    sampleRoll({ playSessionId: "play-1", playEncounterId: "enc-1" })
                )
            ).resolves.toEqual({ status: "applied", seq: 42 });
            const inserts = fake.callsFor("roll_log", "insert");
            expect(inserts).toHaveLength(2);
            expect(inserts[1]?.payload).toMatchObject({
                play_session_id: "play-1",
                play_encounter_id: null,
            });
        });

        it("keeps a roll whose sitting closed before the push by dropping both stamps", async () => {
            fake.override = (call) => {
                if (call.op !== "insert") return undefined;
                const payload = call.payload as Row;
                return payload.play_session_id !== null
                    ? {
                          data: null,
                          error: { message: "play session is not open", code: "22023" },
                          status: 400,
                      }
                    : { data: { seq: 43 }, error: null, status: 201 };
            };
            const transport = createSupabaseSyncTransport({
                client: fake.asClient(),
            });

            await expect(
                transport.pushRoll(
                    sampleRoll({ playSessionId: "play-1", playEncounterId: "enc-1" })
                )
            ).resolves.toEqual({ status: "applied", seq: 43 });
            const inserts = fake.callsFor("roll_log", "insert");
            expect(inserts).toHaveLength(3);
            expect(inserts[2]?.payload).toMatchObject({
                play_session_id: null,
                play_encounter_id: null,
            });
        });

        it("still detects a duplicate after the stamp fallback", async () => {
            fake.tables.roll_log = [{ id: sampleRoll().id, seq: 18 }];
            fake.override = (call) => {
                if (call.op !== "insert") return undefined;
                const payload = call.payload as Row;
                return payload.play_session_id !== null
                    ? {
                          data: null,
                          error: { message: "play session is not open", code: "22023" },
                          status: 400,
                      }
                    : {
                          data: null,
                          error: { message: "duplicate key", code: "23505" },
                          status: 409,
                      };
            };
            const transport = createSupabaseSyncTransport({
                client: fake.asClient(),
            });

            await expect(
                transport.pushRoll(sampleRoll({ playSessionId: "play-1" }))
            ).resolves.toEqual({ status: "duplicate", seq: 18 });
        });

        it("does not retry an unstamped roll rejected with 22023", async () => {
            fake.override = (call) =>
                call.op === "insert"
                    ? {
                          data: null,
                          error: { message: "bad input", code: "22023" },
                          status: 400,
                      }
                    : undefined;
            const transport = createSupabaseSyncTransport({
                client: fake.asClient(),
            });

            await expect(transport.pushRoll(sampleRoll())).rejects.toMatchObject({
                code: "22023",
                retryable: false,
            });
            expect(fake.callsFor("roll_log", "insert")).toHaveLength(1);
        });

        it("keeps a roll whose sitting was deleted (P0002) by dropping the stamp", async () => {
            fake.override = (call) => {
                if (call.op !== "insert") return undefined;
                const payload = call.payload as Row;
                return payload.play_session_id !== null
                    ? {
                          data: null,
                          error: { message: "play session not found", code: "P0002" },
                          status: 404,
                      }
                    : { data: { seq: 44 }, error: null, status: 201 };
            };
            const transport = createSupabaseSyncTransport({
                client: fake.asClient(),
            });

            await expect(
                transport.pushRoll(sampleRoll({ playSessionId: "play-gone" }))
            ).resolves.toEqual({ status: "applied", seq: 44 });
            const inserts = fake.callsFor("roll_log", "insert");
            expect(inserts).toHaveLength(2);
            expect(inserts[1]?.payload).toMatchObject({
                play_session_id: null,
                play_encounter_id: null,
            });
        });

        it("retries an encounter-only stamp once, without any stamp", async () => {
            fake.override = (call) => {
                if (call.op !== "insert") return undefined;
                const payload = call.payload as Row;
                return payload.play_encounter_id !== null
                    ? {
                          data: null,
                          error: {
                              message: "roll campaign does not match the play session",
                              code: "22023",
                          },
                          status: 400,
                      }
                    : { data: { seq: 45 }, error: null, status: 201 };
            };
            const transport = createSupabaseSyncTransport({
                client: fake.asClient(),
            });

            await expect(
                transport.pushRoll(sampleRoll({ playEncounterId: "enc-1" }))
            ).resolves.toEqual({ status: "applied", seq: 45 });
            const inserts = fake.callsFor("roll_log", "insert");
            expect(inserts.map((c) => c.payload)).toEqual([
                expect.objectContaining({
                    play_session_id: null,
                    play_encounter_id: "enc-1",
                }),
                expect.objectContaining({
                    play_session_id: null,
                    play_encounter_id: null,
                }),
            ]);
        });

        it("does not strip stamps when the guard rejects membership (42501)", async () => {
            fake.override = (call) =>
                call.op === "insert"
                    ? {
                          data: null,
                          error: {
                              message: "not a member of this campaign",
                              code: "42501",
                          },
                          status: 403,
                      }
                    : undefined;
            const transport = createSupabaseSyncTransport({
                client: fake.asClient(),
            });

            await expect(
                transport.pushRoll(
                    sampleRoll({ playSessionId: "play-1", playEncounterId: "enc-1" })
                )
            ).rejects.toMatchObject({ code: "42501", retryable: false });
            expect(fake.callsFor("roll_log", "insert")).toHaveLength(1);
        });

        it("keeps stamps on a transient failure so the engine retries the stamped roll", async () => {
            fake.override = (call) =>
                call.op === "insert"
                    ? {
                          data: null,
                          error: { message: "Failed to fetch", code: "" },
                          status: 0,
                      }
                    : undefined;
            const transport = createSupabaseSyncTransport({
                client: fake.asClient(),
            });

            await expect(
                transport.pushRoll(
                    sampleRoll({ playSessionId: "play-1", playEncounterId: "enc-1" })
                )
            ).rejects.toMatchObject({ retryable: true });
            const inserts = fake.callsFor("roll_log", "insert");
            expect(inserts).toHaveLength(1);
            expect(inserts[0]?.payload).toMatchObject({
                play_session_id: "play-1",
                play_encounter_id: "enc-1",
            });
        });

        it("stops the fallback at a transient failure mid-chain", async () => {
            fake.override = (call) => {
                if (call.op !== "insert") return undefined;
                const payload = call.payload as Row;
                return payload.play_encounter_id !== null
                    ? {
                          data: null,
                          error: {
                              message: "encounter is not in this play session",
                              code: "22023",
                          },
                          status: 400,
                      }
                    : {
                          data: null,
                          error: { message: "upstream timeout", code: "" },
                          status: 503,
                      };
            };
            const transport = createSupabaseSyncTransport({
                client: fake.asClient(),
            });

            await expect(
                transport.pushRoll(
                    sampleRoll({ playSessionId: "play-1", playEncounterId: "enc-1" })
                )
            ).rejects.toMatchObject({ status: 503, retryable: true });
            const inserts = fake.callsFor("roll_log", "insert");
            expect(inserts).toHaveLength(2);
            expect(inserts[1]?.payload).toMatchObject({
                play_session_id: "play-1",
                play_encounter_id: null,
            });
        });

        it("throws the last guard error when every stamp fallback is rejected", async () => {
            let attempt = 0;
            fake.override = (call) => {
                if (call.op !== "insert") return undefined;
                attempt += 1;
                return {
                    data: null,
                    error: { message: `rejected #${attempt}`, code: "22023" },
                    status: 400,
                };
            };
            const transport = createSupabaseSyncTransport({
                client: fake.asClient(),
            });

            await expect(
                transport.pushRoll(
                    sampleRoll({ playSessionId: "play-1", playEncounterId: "enc-1" })
                )
            ).rejects.toMatchObject({
                code: "22023",
                retryable: false,
                message: expect.stringContaining("rejected #3"),
            });
            expect(fake.callsFor("roll_log", "insert")).toHaveLength(3);
        });

        it("treats 23505 as duplicate and reads the existing seq", async () => {
            fake.tables.roll_log = [{ id: sampleRoll().id, seq: 17 }];
            fake.override = (call) =>
                call.op === "insert"
                    ? {
                          data: null,
                          error: { message: "duplicate key", code: "23505" },
                          status: 409,
                      }
                    : undefined;
            const transport = createSupabaseSyncTransport({
                client: fake.asClient(),
            });

            await expect(transport.pushRoll(sampleRoll())).resolves.toEqual({
                status: "duplicate",
                seq: 17,
            });
            const [lookup] = fake.callsFor("roll_log", "select");
            expect(lookup.filters).toEqual([
                { kind: "eq", column: "id", value: sampleRoll().id },
            ]);
        });

        it("rethrows other insert errors as classified transport errors", async () => {
            fake.override = () => ({
                data: null,
                error: { message: "new row violates RLS", code: "42501" },
                status: 403,
            });
            const transport = createSupabaseSyncTransport({
                client: fake.asClient(),
            });

            await expect(transport.pushRoll(sampleRoll())).rejects.toMatchObject({
                name: "SyncTransportError",
                code: "42501",
                retryable: false,
            });
        });
    });

    describe("pullChangesSince", () => {
        it("keyset-paginates events and rolls by seq", async () => {
            fake.tables.characters = [characterDbRow("c1")];
            childRowsFor(fake, "c1");
            fake.tables.game_events = [1, 2, 3, 4, 5].map((seq) =>
                eventRow(seq, "c1")
            );
            fake.tables.roll_log = [10, 11, 12].map((seq) => ({
                seq,
                id: `00000000-0000-4000-8000-0000000001${seq}`,
                campaign_id: CAMPAIGN_ID,
                session_id: SESSION_ID,
                character_id: "c1",
                actor_id: USER_ID,
                device_id: "dev-1",
                roll_kind: "check",
                label: "x",
                payload: { dice: [], total: 1 },
                rolled_offline: seq === 11,
                visibility: "party",
                client_created_at: "2026-01-01T00:00:00+00:00",
                server_created_at: "2026-01-01T00:00:00+00:00",
            }));
            const transport = createSupabaseSyncTransport({
                client: fake.asClient(),
                pageSize: 2,
            });

            const result = await transport.pullChangesSince({
                afterEventSeq: 0,
                afterRollSeq: 10,
            });

            expect(result.events.map((e) => e.seq)).toEqual([1, 2, 3, 4, 5]);
            expect(result.maxEventSeq).toBe(5);
            expect(result.rolls.map((r) => r.serverSeq)).toEqual([11, 12]);
            expect(result.rolls[0].rolledOffline).toBe(true);
            expect(result.maxRollSeq).toBe(12);

            const eventCursors = fake
                .callsFor("game_events")
                .map((c) => c.filters.find((f) => f.kind === "gt")?.value);
            expect(eventCursors).toEqual([0, 2, 4]);
            expect(
                fake.callsFor("game_events").every((c) => c.limit === 2)
            ).toBe(true);
            expect(fake.callsFor("game_events")[0].order).toEqual([
                { column: "seq", ascending: true },
            ]);
            const rollCursors = fake
                .callsFor("roll_log")
                .map((c) => c.filters.find((f) => f.kind === "gt")?.value);
            // A full last page needs one more (empty) round trip.
            expect(rollCursors).toEqual([10, 12]);
        });

        it("keeps play session and encounter ids when pulling rolls", async () => {
            fake.tables.roll_log = [
                {
                    seq: 4,
                    id: "00000000-0000-4000-8000-000000000044",
                    campaign_id: CAMPAIGN_ID,
                    session_id: SESSION_ID,
                    play_session_id: "play-1",
                    play_encounter_id: "enc-1",
                    character_id: "c1",
                    actor_id: USER_ID,
                    device_id: "dev-1",
                    roll_kind: "check",
                    label: "Perception",
                    payload: { dice: [], total: 0 },
                    rolled_offline: false,
                    visibility: "gm",
                    client_created_at: "2026-01-01T00:00:00+00:00",
                    server_created_at: "2026-01-01T00:00:00+00:00",
                },
                {
                    seq: 5,
                    id: "00000000-0000-4000-8000-000000000055",
                    campaign_id: CAMPAIGN_ID,
                    session_id: SESSION_ID,
                    play_session_id: null,
                    play_encounter_id: null,
                    character_id: null,
                    actor_id: USER_ID,
                    device_id: "dev-1",
                    roll_kind: "check",
                    label: "Stealth",
                    payload: { dice: [], total: 8 },
                    rolled_offline: false,
                    visibility: "private",
                    client_created_at: "2026-01-01T00:00:01+00:00",
                    server_created_at: "2026-01-01T00:00:01+00:00",
                },
            ];
            const transport = createSupabaseSyncTransport({
                client: fake.asClient(),
            });

            const result = await transport.pullChangesSince({
                afterEventSeq: 9,
                afterRollSeq: 3,
            });

            expect(result.rolls.map((roll) => ({
                label: roll.label,
                playSessionId: roll.playSessionId,
                playEncounterId: roll.playEncounterId,
            }))).toEqual([
                {
                    label: "Perception",
                    playSessionId: "play-1",
                    playEncounterId: "enc-1",
                },
                {
                    label: "Stealth",
                    playSessionId: null,
                    playEncounterId: null,
                },
            ]);
        });

        it("maps event rows back to GameEvents with serverSeq", async () => {
            fake.tables.characters = [characterDbRow("c1")];
            childRowsFor(fake, "c1");
            fake.tables.game_events = [
                eventRow(7, "c1", {
                    inverse_patch: { kind: "vitality", hp: 4 },
                    payload: { amount: 3 },
                }),
            ];
            const transport = createSupabaseSyncTransport({
                client: fake.asClient(),
            });

            const { events } = await transport.pullChangesSince({
                afterEventSeq: 6,
                afterRollSeq: 0,
            });

            expect(events).toHaveLength(1);
            expect(events[0]).toMatchObject({
                seq: 7,
                serverCreatedAt: "2026-01-01T00:00:02.000Z",
                event: {
                    type: "VITALITY_DAMAGE",
                    characterId: "c1",
                    actorId: USER_ID,
                    deviceId: "dev-1",
                    baseVersion: 1,
                    clientCreatedAt: "2026-01-01T00:00:01.000Z",
                    serverSeq: 7,
                    payload: { amount: 3 },
                    inversePatch: { kind: "vitality", hp: 4 },
                },
            });
        });

        it("initial pull returns every readable active character plus deleted ids referenced by events", async () => {
            fake.tables.characters = [
                characterDbRow("a"),
                characterDbRow("b"),
                characterDbRow("gone", { deleted_at: "2026-01-02T00:00:00+00:00" }),
                characterDbRow("never-referenced-deleted", {
                    deleted_at: "2026-01-02T00:00:00+00:00",
                }),
            ];
            for (const id of ["a", "b"]) childRowsFor(fake, id);
            fake.tables.game_events = [eventRow(1, "gone")];
            const transport = createSupabaseSyncTransport({
                client: fake.asClient(),
            });

            const result = await transport.pullChangesSince({
                afterEventSeq: 0,
                afterRollSeq: 0,
            });

            expect(result.snapshots.map((s) => s.characterRow.id).sort()).toEqual([
                "a",
                "b",
            ]);
            expect(result.deletedCharacterIds).toEqual(["gone"]);
            const activeQuery = fake
                .callsFor("characters")
                .find((c) => c.filters.some((f) => f.kind === "is"));
            expect(activeQuery?.filters).toContainEqual({
                kind: "is",
                column: "deleted_at",
                value: null,
            });
        });

        it("incremental pull only fetches characters referenced by events and partitions deleted", async () => {
            fake.tables.characters = [
                characterDbRow("a"),
                characterDbRow("b"),
                characterDbRow("gone", { deleted_at: "2026-01-02T00:00:00+00:00" }),
            ];
            for (const id of ["a", "b"]) childRowsFor(fake, id);
            fake.tables.game_events = [
                eventRow(8, "a"),
                eventRow(9, "gone"),
                eventRow(10, "a"),
            ];
            const transport = createSupabaseSyncTransport({
                client: fake.asClient(),
            });

            const result = await transport.pullChangesSince({
                afterEventSeq: 7,
                afterRollSeq: 0,
            });

            expect(result.snapshots.map((s) => s.characterRow.id)).toEqual(["a"]);
            expect(result.deletedCharacterIds).toEqual(["gone"]);
            expect(result.maxEventSeq).toBe(10);
            // No "all active characters" scan on incremental pulls.
            expect(
                fake
                    .callsFor("characters")
                    .some((c) => c.filters.some((f) => f.kind === "is"))
            ).toBe(false);
        });

        it("does not scan characters when nothing changed and keeps the watermarks", async () => {
            const transport = createSupabaseSyncTransport({
                client: fake.asClient(),
            });

            const result = await transport.pullChangesSince({
                afterEventSeq: 42,
                afterRollSeq: 9,
            });

            expect(result).toEqual({
                events: [],
                rolls: [],
                snapshots: [],
                deletedCharacterIds: [],
                maxEventSeq: 42,
                maxRollSeq: 9,
                rosterLinks: [],
                rosterQuerySucceeded: true,
            });
            expect(fake.callsFor("characters")).toEqual([]);
        });

        it("builds bundles from normalized child rows, keeping note tombstones", async () => {
            fake.tables.characters = [
                characterDbRow("c1", { selections: { race: "r" } }),
                characterDbRow("c2"),
            ];
            childRowsFor(fake, "c1", 11);
            childRowsFor(fake, "c2", 5);
            fake.tables.character_resources = [
                {
                    character_id: "c1",
                    resource_ref: "pool-a",
                    current_value: 2,
                    updated_at: T0,
                },
            ];
            fake.tables.character_conditions = [
                {
                    character_id: "c1",
                    condition_slug: "slug-a",
                    applied_by: USER_ID,
                    created_at: T0,
                },
            ];
            fake.tables.character_notes = [
                {
                    character_id: "c1",
                    id: "live",
                    author_id: USER_ID,
                    body: "alive",
                    visibility: "private",
                    color: null,
                    version: 2,
                    created_at: T0,
                    updated_at: T0,
                    deleted_at: null,
                },
                {
                    character_id: "c1",
                    id: "dead",
                    author_id: USER_ID,
                    body: "dead",
                    visibility: "private",
                    color: "chart-1",
                    version: 4,
                    created_at: T0,
                    updated_at: T0,
                    deleted_at: "2026-01-03T00:00:00+00:00",
                },
            ];
            const transport = createSupabaseSyncTransport({
                client: fake.asClient(),
                chunkSize: 1,
            });

            const result = await transport.pullChangesSince({
                afterEventSeq: 0,
                afterRollSeq: 0,
            });

            const c1 = result.snapshots.find((s) => s.characterRow.id === "c1");
            expect(c1?.characterRow).toMatchObject({
                ownerId: USER_ID,
                campaignId: CAMPAIGN_ID,
                system: "dnd",
                type: "player",
                selections: { race: "r" },
                version: 2,
                deletedAt: null,
            });
            expect(c1?.sessionStateRow).toMatchObject({
                hp: 11,
                sessionId: SESSION_ID,
                lastSeq: 9,
                version: 3,
            });
            expect(c1?.resourceRows).toEqual([
                {
                    characterId: "c1",
                    resourceRef: "pool-a",
                    currentValue: 2,
                    updatedAt: T0,
                },
            ]);
            expect(c1?.conditionRows[0]).toMatchObject({
                conditionSlug: "slug-a",
                appliedBy: USER_ID,
            });
            expect(c1?.noteRows.map((n) => [n.id, n.deletedAt !== null])).toEqual([
                ["dead", true],
                ["live", false],
            ]);

            // Notes are never filtered by deleted_at on the wire.
            for (const call of fake.callsFor("character_notes")) {
                expect(call.filters.some((f) => f.column === "deleted_at")).toBe(
                    false
                );
            }
            // chunkSize 1 => one `in (...)` query per character and table.
            expect(fake.callsFor("character_notes")).toHaveLength(2);
            const c2 = result.snapshots.find((s) => s.characterRow.id === "c2");
            expect(c2?.noteRows).toEqual([]);
        });

        it("propagates read errors as SyncTransportError", async () => {
            fake.override = (call) =>
                call.table === "game_events"
                    ? {
                          data: null,
                          error: { message: "permission denied", code: "42501" },
                          status: 403,
                      }
                    : undefined;
            const transport = createSupabaseSyncTransport({
                client: fake.asClient(),
            });

            await expect(
                transport.pullChangesSince({ afterEventSeq: 0, afterRollSeq: 0 })
            ).rejects.toMatchObject({
                name: "SyncTransportError",
                code: "42501",
                retryable: false,
            });
        });
    });

    describe("upsertCharacterBuild", () => {
        it("uploads aggregates, strips inventory/currency, skips hp and maps guest authors", async () => {
            fake.override = (call) => {
                if (call.table === "characters" && call.op === "upsert") {
                    return { data: { version: 3 }, error: null, status: 201 };
                }
                return undefined;
            };
            fake.tables.character_resources = [
                { character_id: "up-1", resource_ref: "stale-pool" },
                { character_id: "up-1", resource_ref: "pool-a" },
            ];
            fake.tables.character_conditions = [
                { character_id: "up-1", condition_slug: "old" },
            ];
            const transport = createSupabaseSyncTransport({
                client: fake.asClient(),
            });
            const bundle = dehydrateStoredCharacter(makeCharacter("up-1"), {
                ownerId: USER_ID,
                actorId: GUEST_NAMESPACE,
                now: T0,
                campaignId: CAMPAIGN_ID,
                sessionId: SESSION_ID,
            });
            bundle.characterRow.selections = {
                ...bundle.characterRow.selections,
                inventory: { bag: [] },
                currency: { gold: 1 },
            } as never;
            bundle.resourceRows = [
                { characterId: "up-1", resourceRef: "hp", currentValue: 5, updatedAt: T0 },
                { characterId: "up-1", resourceRef: "pool-a", currentValue: 2, updatedAt: T0 },
            ];
            bundle.conditionRows = [
                { characterId: "up-1", conditionSlug: "blessed", appliedBy: "guest", createdAt: T0 },
                { characterId: "up-1", conditionSlug: "other", appliedBy: "99999999-9999-4999-8999-999999999999", createdAt: T0 },
            ];
            bundle.noteRows = [
                {
                    characterId: "up-1",
                    id: "n1",
                    authorId: "guest",
                    body: "mine",
                    visibility: "private",
                    color: null,
                    version: 1,
                    createdAt: T0,
                    updatedAt: T0,
                    deletedAt: null,
                },
                {
                    characterId: "up-1",
                    id: "n2",
                    authorId: "99999999-9999-4999-8999-999999999999",
                    body: "someone else",
                    visibility: "party",
                    color: null,
                    version: 1,
                    createdAt: T0,
                    updatedAt: T0,
                    deletedAt: null,
                },
            ];

            const result = await transport.upsertCharacterBuild(bundle);

            expect(result).toEqual({ version: 3 });

            const [character] = fake.callsFor("characters", "upsert");
            expect(character.options).toEqual({ onConflict: "id" });
            const payload = character.payload as Row;
            expect(payload).toMatchObject({
                id: "up-1",
                owner_id: USER_ID,
                campaign_id: CAMPAIGN_ID,
                system_key: "dnd",
                character_type: "player",
            });
            expect(payload.selections).not.toHaveProperty("inventory");
            expect(payload.selections).not.toHaveProperty("currency");
            expect(payload).not.toHaveProperty("version");

            const [state] = fake.callsFor("character_session_state", "upsert");
            expect(state.payload).not.toHaveProperty("last_seq");
            expect(state.payload).not.toHaveProperty("version");

            const [resources] = fake.callsFor("character_resources", "upsert");
            expect(resources.payload).toEqual([
                { character_id: "up-1", resource_ref: "pool-a", current_value: 2 },
            ]);
            const resourceDelete = fake.callsFor("character_resources", "delete");
            expect(resourceDelete).toHaveLength(1);
            expect(resourceDelete[0].filters).toContainEqual({
                kind: "in",
                column: "resource_ref",
                value: ["stale-pool"],
            });

            const [conditions] = fake.callsFor("character_conditions", "upsert");
            expect(
                (conditions.payload as Row[]).map((c) => [c.condition_slug, c.applied_by])
            ).toEqual([
                ["blessed", USER_ID],
                ["other", null],
            ]);
            expect(fake.callsFor("character_conditions", "delete")[0].filters).toContainEqual({
                kind: "in",
                column: "condition_slug",
                value: ["old"],
            });

            const [notes] = fake.callsFor("character_notes", "upsert");
            expect(
                (notes.payload as Row[]).map((n) => [n.id, n.author_id])
            ).toEqual([["n1", USER_ID]]);
        });

        it("surfaces upload errors as SyncTransportError", async () => {
            fake.override = (call) =>
                call.table === "characters"
                    ? {
                          data: null,
                          error: { message: "rls", code: "42501" },
                          status: 403,
                      }
                    : undefined;
            const transport = createSupabaseSyncTransport({
                client: fake.asClient(),
            });
            const bundle = dehydrateStoredCharacter(makeCharacter("up-2"), {
                ownerId: USER_ID,
                actorId: USER_ID,
                now: T0,
            });

            await expect(transport.upsertCharacterBuild(bundle)).rejects.toMatchObject({
                code: "42501",
                retryable: false,
            });
        });
    });
});

/* -------------------------------------------------------------------------- */
/* bootstrapSoloWorkspace                                                      */
/* -------------------------------------------------------------------------- */

describe("deriveDisplayNameFromUser", () => {
    it("prefers the override, then metadata, then the email local part", () => {
        const user = makeUser({
            user_metadata: { display_name: "  Meta Name  ", full_name: "Full" },
        });
        expect(deriveDisplayNameFromUser(user, "  Typed  ")).toBe("Typed");
        expect(deriveDisplayNameFromUser(user, "   ")).toBe("Meta Name");
        expect(
            deriveDisplayNameFromUser(makeUser({ user_metadata: { full_name: "Full Name" } }))
        ).toBe("Full Name");
        expect(
            deriveDisplayNameFromUser(makeUser({ user_metadata: { name: "Just Name" } }))
        ).toBe("Just Name");
        expect(deriveDisplayNameFromUser(makeUser())).toBe("hero.player");
        expect(
            deriveDisplayNameFromUser(makeUser({ email: undefined, user_metadata: {} }))
        ).toBe("");
        expect(deriveDisplayNameFromUser(null)).toBe("");
    });
});

describe("resolveDefaultSystemKey", () => {
    it("uses the explicit key, then the first registered preset, then the fallback", () => {
        expect(resolveDefaultSystemKey("  custom-system ")).toBe("custom-system");
        expect(resolveDefaultSystemKey()).toEqual(expect.any(String));
        expect(resolveDefaultSystemKey("").length).toBeGreaterThan(0);
        expect(FALLBACK_SYSTEM_KEY.length).toBeGreaterThan(0);
    });
});

describe("bootstrapSoloWorkspace", () => {
    const namespace = USER_ID;
    const user = makeUser({ user_metadata: { display_name: "Hero" } });

    beforeEach(async () => {
        restoreModuleMocks();
        resetLocalDbRegistryForTests();
        await deleteLocalDbForTests(namespace);
    });

    afterEach(async () => {
        await deleteLocalDbForTests(namespace);
    });

    function clientWithRpc(result: QueryResult | (() => never)) {
        const rpc = jest.fn(() =>
            typeof result === "function" ? result() : Promise.resolve(result)
        );
        return { rpc, client: { rpc } as unknown as SupabaseBrowserClient };
    }

    it("calls the RPC with opaque args and persists the ids in syncMeta", async () => {
        const { rpc, client } = clientWithRpc({
            data: {
                profile_id: USER_ID,
                display_name: "Hero",
                campaign_id: CAMPAIGN_ID,
                session_id: SESSION_ID,
                created: true,
            },
            error: null,
            status: 200,
        });
        const db = getLocalDb(namespace);

        const workspace = await bootstrapSoloWorkspace({
            user,
            client,
            db,
            defaultSystemKey: " my-system ",
            isOnline: () => true,
        });

        expect(workspace).toEqual({
            profileId: USER_ID,
            displayName: "Hero",
            campaignId: CAMPAIGN_ID,
            sessionId: SESSION_ID,
            created: true,
            fromCache: false,
        });
        expect(rpc).toHaveBeenCalledWith("bootstrap_solo_workspace", {
            p_system_key: "my-system",
            p_display_name: "Hero",
        });
        const meta = await getOrCreateSyncMeta(db);
        expect(meta.defaultCampaignId).toBe(CAMPAIGN_ID);
        expect(meta.defaultSessionId).toBe(SESSION_ID);
    });

    it("returns the cached workspace offline without calling Supabase", async () => {
        const { rpc, client } = clientWithRpc({ data: null, error: null, status: 200 });
        const db = getLocalDb(namespace);
        await updateSyncMeta(db, {
            defaultCampaignId: CAMPAIGN_ID,
            defaultSessionId: SESSION_ID,
        });

        const workspace = await bootstrapSoloWorkspace({
            user,
            client,
            db,
            isOnline: () => false,
        });

        expect(rpc).not.toHaveBeenCalled();
        expect(workspace).toMatchObject({
            campaignId: CAMPAIGN_ID,
            sessionId: SESSION_ID,
            profileId: USER_ID,
            displayName: "Hero",
            created: false,
            fromCache: true,
        });
    });

    it("throws a retryable error offline when nothing is cached", async () => {
        const { client } = clientWithRpc({ data: null, error: null, status: 200 });

        const error = await bootstrapSoloWorkspace({
            user,
            client,
            db: getLocalDb(namespace),
            isOnline: () => false,
        }).catch((e) => e);

        expect(error).toBeInstanceOf(SoloWorkspaceUnavailableError);
        expect(error.retryable).toBe(true);
    });

    it("falls back to the cache on transient failures (HTTP 5xx and fetch rejection)", async () => {
        const db = getLocalDb(namespace);
        await updateSyncMeta(db, {
            defaultCampaignId: CAMPAIGN_ID,
            defaultSessionId: SESSION_ID,
        });

        const server = clientWithRpc({
            data: null,
            error: { message: "upstream unavailable", code: "" },
            status: 503,
        });
        await expect(
            bootstrapSoloWorkspace({ user, client: server.client, db, isOnline: () => true })
        ).resolves.toMatchObject({ fromCache: true, campaignId: CAMPAIGN_ID });

        const throwing = clientWithRpc(() => {
            throw new TypeError("Failed to fetch");
        });
        await expect(
            bootstrapSoloWorkspace({ user, client: throwing.client, db, isOnline: () => true })
        ).resolves.toMatchObject({ fromCache: true, sessionId: SESSION_ID });
    });

    it("surfaces a retryable error when the RPC fails transiently with an empty cache", async () => {
        const { client } = clientWithRpc({
            data: null,
            error: { message: "timeout", code: "" },
            status: 504,
        });

        const error = await bootstrapSoloWorkspace({
            user,
            client,
            db: getLocalDb(namespace),
            isOnline: () => true,
        }).catch((e) => e);

        expect(error).toBeInstanceOf(SoloWorkspaceUnavailableError);
        expect(error.retryable).toBe(true);
    });

    it("never masks permanent failures with the cache", async () => {
        const db = getLocalDb(namespace);
        await updateSyncMeta(db, {
            defaultCampaignId: CAMPAIGN_ID,
            defaultSessionId: SESSION_ID,
        });
        const { client } = clientWithRpc({
            data: null,
            error: { message: "invalid input: system key is required", code: "22023" },
            status: 400,
        });

        const error = await bootstrapSoloWorkspace({
            user,
            client,
            db,
            isOnline: () => true,
        }).catch((e) => e);

        expect(error).toBeInstanceOf(SoloWorkspaceUnavailableError);
        expect(error).toMatchObject({ retryable: false, code: "22023" });
    });

    it("rejects malformed RPC payloads", async () => {
        const { client } = clientWithRpc({
            data: { profile_id: USER_ID },
            error: null,
            status: 200,
        });

        await expect(
            bootstrapSoloWorkspace({
                user,
                client,
                db: getLocalDb(namespace),
                isOnline: () => true,
            })
        ).rejects.toMatchObject({ retryable: false });
    });
});

/* -------------------------------------------------------------------------- */
/* realtimeSession                                                             */
/* -------------------------------------------------------------------------- */

describe("startRealtimeSession", () => {
    type PgHandler = () => void;
    interface FakeChannel {
        topic: string;
        config: unknown;
        pgHandlers: Array<{ filter: Record<string, string>; cb: PgHandler }>;
        presenceHandler: (() => void) | null;
        presence: Record<string, Array<Record<string, unknown>>>;
        statusCb: ((status: string) => void) | null;
        track: jest.Mock;
        untrack: jest.Mock;
        on: jest.Mock;
        subscribe: jest.Mock;
        presenceState: jest.Mock;
    }

    function createFakeRealtimeClient() {
        const channels: FakeChannel[] = [];
        const removeChannel = jest.fn(() => Promise.resolve("ok"));
        const client = {
            channel: jest.fn((topic: string, config: unknown) => {
                const channel: FakeChannel = {
                    topic,
                    config,
                    pgHandlers: [],
                    presenceHandler: null,
                    presence: {},
                    statusCb: null,
                    track: jest.fn(() => Promise.resolve("ok")),
                    untrack: jest.fn(() => Promise.resolve("ok")),
                    on: jest.fn(),
                    subscribe: jest.fn(),
                    presenceState: jest.fn(() => channel.presence),
                };
                channel.on.mockImplementation(
                    (type: string, filter: Record<string, string>, cb: PgHandler) => {
                        if (type === "postgres_changes") {
                            channel.pgHandlers.push({ filter, cb });
                        } else if (type === "presence") {
                            channel.presenceHandler = cb;
                        }
                        return channel;
                    }
                );
                channel.subscribe.mockImplementation(
                    (cb: (status: string) => void) => {
                        channel.statusCb = cb;
                        return channel;
                    }
                );
                channels.push(channel);
                return channel;
            }),
            removeChannel,
        } as unknown as SupabaseBrowserClient;
        return { client, channels, removeChannel };
    }

    beforeEach(() => {
        jest.useFakeTimers();
    });
    afterEach(() => {
        jest.useRealTimers();
    });

    it("subscribes to the four tables with the right events and presence key", () => {
        const { client, channels } = createFakeRealtimeClient();

        startRealtimeSession({
            client,
            userId: USER_ID,
            campaignId: CAMPAIGN_ID,
            onRemoteChange: jest.fn(),
        });

        expect(channels).toHaveLength(1);
        expect(channels[0].topic).toBe(`rpv:workspace:${CAMPAIGN_ID}`);
        expect(channels[0].config).toEqual({
            config: { presence: { key: USER_ID } },
        });
        expect(channels[0].pgHandlers.map((h) => h.filter)).toEqual([
            { event: "INSERT", schema: "public", table: "game_events" },
            { event: "INSERT", schema: "public", table: "roll_log" },
            { event: "*", schema: "public", table: "characters" },
            { event: "*", schema: "public", table: "character_notes" },
        ]);
        expect(channels[0].presenceHandler).toEqual(expect.any(Function));
    });

    it("debounces a burst of changes into a single onRemoteChange (150 ms default)", () => {
        const { client, channels } = createFakeRealtimeClient();
        const onRemoteChange = jest.fn();
        startRealtimeSession({ client, userId: USER_ID, onRemoteChange });

        for (const handler of channels[0].pgHandlers) handler.cb();
        channels[0].pgHandlers[0].cb();
        jest.advanceTimersByTime(149);
        expect(onRemoteChange).not.toHaveBeenCalled();

        channels[0].pgHandlers[1].cb(); // restarts the window
        jest.advanceTimersByTime(149);
        expect(onRemoteChange).not.toHaveBeenCalled();
        jest.advanceTimersByTime(1);
        expect(onRemoteChange).toHaveBeenCalledTimes(1);

        channels[0].pgHandlers[2].cb();
        jest.advanceTimersByTime(150);
        expect(onRemoteChange).toHaveBeenCalledTimes(2);
    });

    it("honours a custom debounce", () => {
        const { client, channels } = createFakeRealtimeClient();
        const onRemoteChange = jest.fn();
        startRealtimeSession({
            client,
            userId: USER_ID,
            debounceMs: 20,
            onRemoteChange,
        });

        channels[0].pgHandlers[3].cb();
        jest.advanceTimersByTime(20);
        expect(onRemoteChange).toHaveBeenCalledTimes(1);
    });

    it("tracks presence on SUBSCRIBED, reports status and excludes the caller from peers", () => {
        const { client, channels } = createFakeRealtimeClient();
        const onStatusChange = jest.fn();
        const onPeersChange = jest.fn();
        startRealtimeSession({
            client,
            userId: USER_ID,
            displayName: "Me",
            now: () => T0,
            onRemoteChange: jest.fn(),
            onStatusChange,
            onPeersChange,
        });
        const channel = channels[0];

        expect(onStatusChange).toHaveBeenLastCalledWith("connecting");
        channel.statusCb?.("SUBSCRIBED");
        expect(onStatusChange).toHaveBeenLastCalledWith("connected");
        expect(channel.track).toHaveBeenCalledWith({
            userId: USER_ID,
            displayName: "Me",
            onlineAt: T0,
        });

        channel.presence = {
            [USER_ID]: [{ userId: USER_ID, displayName: "Me", onlineAt: T0 }],
            peerB: [
                { userId: "peer-b", displayName: "Bea", onlineAt: "2026-01-01T00:00:05.000Z" },
                { userId: "peer-b", displayName: "Bea", onlineAt: "2026-01-01T00:00:09.000Z" },
            ],
            peerA: [{ userId: "peer-a", displayName: "Al", onlineAt: "2026-01-01T00:00:01.000Z" }],
        };
        channel.presenceHandler?.();
        const peers = onPeersChange.mock.calls[0][0] as RealtimePeer[];
        expect(peers.map((p) => p.userId)).toEqual(["peer-a", "peer-b"]);
        expect(peers[1].onlineAt).toBe("2026-01-01T00:00:09.000Z");

        channel.statusCb?.("CHANNEL_ERROR");
        expect(onStatusChange).toHaveBeenLastCalledWith("error");
        channel.statusCb?.("TIMED_OUT");
        expect(onStatusChange).toHaveBeenLastCalledWith("error");
        channel.statusCb?.("CLOSED");
        expect(onStatusChange).toHaveBeenLastCalledWith("closed");
    });

    it("requests a pull after a re-subscription (changes missed while disconnected)", () => {
        const { client, channels } = createFakeRealtimeClient();
        const onRemoteChange = jest.fn();
        startRealtimeSession({ client, userId: USER_ID, onRemoteChange });

        channels[0].statusCb?.("SUBSCRIBED");
        jest.advanceTimersByTime(500);
        expect(onRemoteChange).not.toHaveBeenCalled();

        channels[0].statusCb?.("CLOSED");
        channels[0].statusCb?.("SUBSCRIBED");
        jest.advanceTimersByTime(150);
        expect(onRemoteChange).toHaveBeenCalledTimes(1);
    });

    it("dispose is idempotent and cancels pending work", async () => {
        const { client, channels, removeChannel } = createFakeRealtimeClient();
        const onRemoteChange = jest.fn();
        const onStatusChange = jest.fn();
        const onPeersChange = jest.fn();
        const handle = startRealtimeSession({
            client,
            userId: USER_ID,
            onRemoteChange,
            onStatusChange,
            onPeersChange,
        });
        const channel = channels[0];

        channel.pgHandlers[0].cb();
        handle.dispose();
        handle.dispose();

        expect(channel.untrack).toHaveBeenCalledTimes(1);
        expect(removeChannel).toHaveBeenCalledTimes(1);
        expect(removeChannel).toHaveBeenCalledWith(channel);

        jest.advanceTimersByTime(1000);
        expect(onRemoteChange).not.toHaveBeenCalled();

        // Late callbacks after dispose are ignored.
        const callsBefore = onStatusChange.mock.calls.length;
        channel.statusCb?.("SUBSCRIBED");
        channel.presenceHandler?.();
        channel.pgHandlers[1].cb();
        jest.advanceTimersByTime(1000);
        expect(onStatusChange.mock.calls.length).toBe(callsBefore);
        expect(onPeersChange).not.toHaveBeenCalled();
        expect(onRemoteChange).not.toHaveBeenCalled();
        expect(channel.track).not.toHaveBeenCalled();
    });
});

/* -------------------------------------------------------------------------- */
/* useAuthStore                                                                */
/* -------------------------------------------------------------------------- */

describe("useAuthStore", () => {
    const GUEST_CHAR_ID = "guest-char";
    const USER_CHAR_ID = "user-char";
    let online = true;

    function setOnline(value: boolean) {
        online = value;
    }

    function createFakeAuthClient() {
        let listener: ((event: string, session: Session | null) => void) | null =
            null;
        const unsubscribe = jest.fn();
        const auth = {
            getSession: jest.fn(
                (): Promise<{ data: { session: Session | null }; error: null }> =>
                    Promise.resolve({ data: { session: null }, error: null })
            ),
            onAuthStateChange: jest.fn(
                (cb: (event: string, session: Session | null) => void) => {
                    listener = cb;
                    return { data: { subscription: { unsubscribe } } };
                }
            ),
            signInWithPassword: jest.fn(),
            signUp: jest.fn(),
            signOut: jest.fn(() => Promise.resolve({ error: null })),
        };
        return {
            auth,
            client: { auth } as unknown as SupabaseBrowserClient,
            emit: (event: string, session: Session | null) =>
                listener?.(event, session),
            unsubscribe,
        };
    }

    function emptyPull() {
        return {
            events: [],
            rolls: [],
            snapshots: [],
            deletedCharacterIds: [],
            maxEventSeq: 0,
            maxRollSeq: 0,
        };
    }

    function workspace(overrides: Partial<SoloWorkspace> = {}): SoloWorkspace {
        return {
            profileId: USER_ID,
            displayName: "Hero",
            campaignId: CAMPAIGN_ID,
            sessionId: SESSION_ID,
            created: false,
            fromCache: false,
            ...overrides,
        };
    }

    let fakeAuth: ReturnType<typeof createFakeAuthClient>;
    let pullChangesSince: jest.Mock;
    let realtimeDispose: jest.Mock;

    async function seedNamespace(ns: string, id: string, name: string) {
        const db = getLocalDb(ns);
        await db.open();
        await replaceCharacterSnapshot(
            db,
            dehydrateStoredCharacter(makeCharacter(id, name), {
                ownerId: ns,
                actorId: ns,
                now: T0,
            })
        );
    }

    function configureSupabase() {
        isConfiguredMock.mockReturnValue(true);
        getClientMock.mockReturnValue(fakeAuth.client);
        pullChangesSince = jest.fn(() => Promise.resolve(emptyPull()));
        createTransportMock.mockImplementation(() => ({
            pushEvent: jest.fn(),
            pushRoll: jest.fn(),
            pullChangesSince,
        }));
        realtimeDispose = jest.fn();
        startRealtimeMock.mockImplementation(() => ({ dispose: realtimeDispose }));
        bootstrapMock.mockImplementation(async () => workspace());
    }

    beforeEach(async () => {
        restoreModuleMocks();
        setOnline(true);
        Object.defineProperty(window.navigator, "onLine", {
            configurable: true,
            get: () => online,
        });
        resetAuthStoreForTests();
        await resetCharacterSyncRuntimeForTests();
        resetLocalDbRegistryForTests();
        await deleteLocalDbForTests(GUEST_NAMESPACE);
        await deleteLocalDbForTests(USER_ID);
        fakeAuth = createFakeAuthClient();
        useCharacterStore.setState({ characters: [] });
    });

    afterEach(async () => {
        resetAuthStoreForTests();
        await resetCharacterSyncRuntimeForTests();
        resetLocalDbRegistryForTests();
        await deleteLocalDbForTests(GUEST_NAMESPACE);
        await deleteLocalDbForTests(USER_ID);
    });

    it("falls back to guest mode without touching Supabase when unconfigured, keeping pre-seeded characters", async () => {
        isConfiguredMock.mockReturnValue(false);
        const seeded = makeCharacter("preseeded", "Seeded");
        useCharacterStore.setState({ characters: [seeded] });

        await useAuthStore.getState().initialize();

        const state = useAuthStore.getState();
        expect(state.status).toBe("guest");
        expect(state.isConfigured).toBe(false);
        expect(state.hasInitialized).toBe(true);
        expect(state.user).toBeNull();
        expect(getClientMock).not.toHaveBeenCalled();
        expect(fakeAuth.auth.getSession).not.toHaveBeenCalled();
        expect(getActiveNamespace()).toBe(GUEST_NAMESPACE);
        expect(useCharacterStore.getState().characters.map((c) => c.id)).toEqual([
            "preseeded",
        ]);
        expect(useCharacterStore.getState().hasHydratedFromDb).toBe(true);
    });

    it("rejects auth actions when unconfigured", async () => {
        isConfiguredMock.mockReturnValue(false);

        const result = await useAuthStore
            .getState()
            .signInWithPassword({ email: "a@b.co", password: "secret1" });

        expect(result.ok).toBe(false);
        expect(useAuthStore.getState().authError).toMatch(/not configured/i);
        expect(getClientMock).not.toHaveBeenCalled();
    });

    it("initialize is idempotent", async () => {
        configureSupabase();

        await Promise.all([
            useAuthStore.getState().initialize(),
            useAuthStore.getState().initialize(),
        ]);
        await useAuthStore.getState().initialize();

        expect(fakeAuth.auth.getSession).toHaveBeenCalledTimes(1);
        expect(fakeAuth.auth.onAuthStateChange).toHaveBeenCalledTimes(1);
        expect(useAuthStore.getState().status).toBe("guest");
    });

    it("boots a cached session while offline using the cached workspace and no realtime", async () => {
        configureSupabase();
        setOnline(false);
        await seedNamespace(USER_ID, USER_CHAR_ID, "Cached Hero");
        const session = makeSession();
        fakeAuth.auth.getSession.mockResolvedValue({
            data: { session },
            error: null,
        });
        bootstrapMock.mockResolvedValue(workspace({ fromCache: true }));

        await useAuthStore.getState().initialize();

        const state = useAuthStore.getState();
        expect(state.status).toBe("authenticated");
        expect(state.user?.id).toBe(USER_ID);
        expect(state.soloWorkspace?.fromCache).toBe(true);
        expect(state.profile).toMatchObject({ id: USER_ID, displayName: "Hero" });
        expect(getActiveNamespace()).toBe(USER_ID);
        expect(getLocalDb(USER_ID).name).toBe(`rpv-local-v1:${USER_ID}`);
        expect(useCharacterStore.getState().characters.map((c) => c.name)).toEqual([
            "Cached Hero",
        ]);
        expect(startRealtimeMock).not.toHaveBeenCalled();
        expect(pullChangesSince).not.toHaveBeenCalled();
    });

    it("recovers online: refreshes the workspace, starts realtime and syncs", async () => {
        configureSupabase();
        setOnline(false);
        fakeAuth.auth.getSession.mockResolvedValue({
            data: { session: makeSession() },
            error: null,
        });
        bootstrapMock.mockResolvedValueOnce(workspace({ fromCache: true }));
        await useAuthStore.getState().initialize();
        expect(startRealtimeMock).not.toHaveBeenCalled();

        bootstrapMock.mockResolvedValue(workspace({ fromCache: false, created: false }));
        setOnline(true);
        window.dispatchEvent(new Event("online"));

        await waitFor(() => {
            expect(useAuthStore.getState().soloWorkspace?.fromCache).toBe(false);
        });
        await waitFor(() => expect(startRealtimeMock).toHaveBeenCalledTimes(1));
        await waitFor(() => expect(pullChangesSince).toHaveBeenCalled());
    });

    it("runs the Etapa 6 activation hook after bootstrap and before bind + first sync", async () => {
        configureSupabase();
        const order: string[] = [];
        const seen: Array<{ namespace: string; hookNamespace: string; ws: unknown }> = [];
        bootstrapMock.mockImplementation(async () => {
            order.push("bootstrap");
            return workspace();
        });
        pullChangesSince.mockImplementation(() => {
            order.push("pull");
            return Promise.resolve(emptyPull());
        });
        createTransportMock.mockImplementation(() => {
            order.push("transport");
            return { pushEvent: jest.fn(), pushRoll: jest.fn(), pullChangesSince };
        });
        setBeforeAuthenticatedActivateHook(async (ctx) => {
            order.push("hook");
            seen.push({
                namespace: getActiveNamespace(),
                hookNamespace: ctx.namespace,
                ws: ctx.soloWorkspace,
            });
        });
        fakeAuth.auth.getSession.mockResolvedValue({
            data: { session: makeSession() },
            error: null,
        });

        await useAuthStore.getState().initialize();

        expect(order).toEqual(["bootstrap", "hook", "transport", "pull"]);
        expect(seen).toEqual([
            {
                namespace: GUEST_NAMESPACE,
                hookNamespace: USER_ID,
                ws: workspace(),
            },
        ]);
        expect(getActiveNamespace()).toBe(USER_ID);
        expect(getActiveSyncEngine()?.isGuestMode).toBe(false);
    });

    it("signs in once even when GoTrue emits SIGNED_IN before the call resolves", async () => {
        configureSupabase();
        await useAuthStore.getState().initialize();
        const session = makeSession();
        fakeAuth.auth.signInWithPassword.mockImplementation(async () => {
            fakeAuth.emit("SIGNED_IN", session);
            return { data: { session, user: session.user }, error: null };
        });

        const result = await useAuthStore
            .getState()
            .signInWithPassword({ email: " hero@example.com ", password: "secret12" });

        expect(result).toEqual({ ok: true });
        expect(fakeAuth.auth.signInWithPassword).toHaveBeenCalledWith({
            email: "hero@example.com",
            password: "secret12",
        });
        await waitFor(() =>
            expect(useAuthStore.getState().status).toBe("authenticated")
        );
        expect(bootstrapMock).toHaveBeenCalledTimes(1);
        expect(startRealtimeMock).toHaveBeenCalledTimes(1);
        expect(useAuthStore.getState().isSubmitting).toBe(false);
        expect(useAuthStore.getState().authError).toBeNull();
    });

    it("exposes server sign-in errors and stays a guest", async () => {
        configureSupabase();
        await useAuthStore.getState().initialize();
        fakeAuth.auth.signInWithPassword.mockResolvedValue({
            data: { session: null, user: null },
            error: { message: "Invalid login credentials" },
        });

        const result = await useAuthStore
            .getState()
            .signInWithPassword({ email: "a@b.co", password: "nope" });

        expect(result).toEqual({ ok: false, error: "Invalid login credentials" });
        expect(useAuthStore.getState()).toMatchObject({
            status: "guest",
            authError: "Invalid login credentials",
            isSubmitting: false,
        });
        expect(bootstrapMock).not.toHaveBeenCalled();
    });

    it("signs up with the display name as metadata and handles e-mail confirmation", async () => {
        configureSupabase();
        await useAuthStore.getState().initialize();
        fakeAuth.auth.signUp.mockResolvedValueOnce({
            data: { session: null, user: makeUser() },
            error: null,
        });

        const pending = await useAuthStore.getState().signUpWithPassword({
            email: "new@example.com",
            password: "secret12",
            displayName: "  Newbie ",
        });

        expect(pending).toEqual({ ok: true, needsEmailConfirmation: true });
        expect(fakeAuth.auth.signUp).toHaveBeenCalledWith({
            email: "new@example.com",
            password: "secret12",
            options: { data: { display_name: "Newbie" } },
        });
        expect(useAuthStore.getState().status).toBe("guest");

        const session = makeSession();
        fakeAuth.auth.signUp.mockResolvedValueOnce({
            data: { session, user: session.user },
            error: null,
        });
        const done = await useAuthStore
            .getState()
            .signUpWithPassword({ email: "new@example.com", password: "secret12" });
        expect(done).toEqual({ ok: true });
        expect(useAuthStore.getState().status).toBe("authenticated");
        expect(fakeAuth.auth.signUp).toHaveBeenLastCalledWith({
            email: "new@example.com",
            password: "secret12",
        });

        fakeAuth.auth.signUp.mockResolvedValueOnce({
            data: { session: null, user: null },
            error: { message: "User already registered" },
        });
        const failed = await useAuthStore
            .getState()
            .signUpWithPassword({ email: "x@y.co", password: "secret12" });
        expect(failed.ok).toBe(false);
        expect(useAuthStore.getState().authError).toBe("User already registered");
    });

    it("applies token refreshes in place (deferred) without tearing down realtime or the engine", async () => {
        configureSupabase();
        fakeAuth.auth.getSession.mockResolvedValue({
            data: { session: makeSession(makeUser(), "token-1") },
            error: null,
        });
        await useAuthStore.getState().initialize();
        const engineBefore = getActiveSyncEngine();
        expect(startRealtimeMock).toHaveBeenCalledTimes(1);

        const refreshed = makeSession(makeUser({ email: "new.mail@example.com" }), "token-2");
        fakeAuth.emit("TOKEN_REFRESHED", refreshed);

        // Deferred: nothing happens synchronously inside the GoTrue callback.
        expect(useAuthStore.getState().session?.access_token).toBe("token-1");

        await waitFor(() =>
            expect(useAuthStore.getState().session?.access_token).toBe("token-2")
        );
        expect(useAuthStore.getState().profile?.email).toBe("new.mail@example.com");
        expect(getActiveSyncEngine()).toBe(engineBefore);
        expect(realtimeDispose).not.toHaveBeenCalled();
        expect(startRealtimeMock).toHaveBeenCalledTimes(1);
        expect(bootstrapMock).toHaveBeenCalledTimes(1);
        expect(useAuthStore.getState().status).toBe("authenticated");
    });

    it("signs out: flushes, disposes realtime, switches to guest and leaves the user DB intact", async () => {
        configureSupabase();
        await seedNamespace(GUEST_NAMESPACE, GUEST_CHAR_ID, "Guest Hero");
        await seedNamespace(USER_ID, USER_CHAR_ID, "Cloud Hero");
        fakeAuth.auth.getSession.mockResolvedValue({
            data: { session: makeSession() },
            error: null,
        });
        const guestHookSeen: string[][] = [];
        setBeforeGuestHydrateHook(() => {
            guestHookSeen.push(
                useCharacterStore.getState().characters.map((c) => c.name)
            );
        });

        await useAuthStore.getState().initialize();
        expect(useCharacterStore.getState().characters.map((c) => c.name)).toEqual([
            "Cloud Hero",
        ]);
        guestHookSeen.length = 0;

        await useAuthStore.getState().signOut();

        expect(fakeAuth.auth.signOut).toHaveBeenCalledWith();
        expect(realtimeDispose).toHaveBeenCalledTimes(1);
        expect(useAuthStore.getState()).toMatchObject({
            status: "guest",
            user: null,
            session: null,
            profile: null,
            soloWorkspace: null,
            connectedPeers: [],
            realtimeStatus: "idle",
            isSubmitting: false,
        });
        expect(getActiveNamespace()).toBe(GUEST_NAMESPACE);
        expect(getActiveSyncEngine()?.isGuestMode).toBe(true);

        // Etapa 6 guest hook ran BEFORE the guest namespace was hydrated.
        expect(guestHookSeen).toEqual([["Cloud Hero"]]);
        expect(useCharacterStore.getState().characters.map((c) => c.name)).toEqual([
            "Guest Hero",
        ]);

        // The signed-in user's local data is untouched on disk.
        const userDb = getLocalDb(USER_ID);
        expect(await userDb.characters.count()).toBe(1);
        expect((await userDb.characters.toArray())[0].name).toBe("Cloud Hero");
        const guestDb = getLocalDb(GUEST_NAMESPACE);
        expect((await guestDb.characters.toArray()).map((c) => c.name)).toEqual([
            "Guest Hero",
        ]);

        // A late SIGNED_OUT from GoTrue is a no-op once we are a guest.
        fakeAuth.emit("SIGNED_OUT", null);
        await Promise.resolve();
        expect(useAuthStore.getState().status).toBe("guest");
    });

    it("falls back to a local-scope sign-out when offline or when global sign-out fails", async () => {
        configureSupabase();
        fakeAuth.auth.getSession.mockResolvedValue({
            data: { session: makeSession() },
            error: null,
        });
        await useAuthStore.getState().initialize();

        setOnline(false);
        fakeAuth.auth.signOut.mockRejectedValueOnce(new TypeError("Failed to fetch"));
        await useAuthStore.getState().signOut();

        expect(fakeAuth.auth.signOut).toHaveBeenNthCalledWith(1);
        expect(fakeAuth.auth.signOut).toHaveBeenNthCalledWith(2, { scope: "local" });
        expect(useAuthStore.getState().status).toBe("guest");
        expect(getActiveNamespace()).toBe(GUEST_NAMESPACE);
    });

    it("never lets a failing Etapa 6 hook block sign-in", async () => {
        configureSupabase();
        setBeforeAuthenticatedActivateHook(() => {
            throw new Error("migration failed");
        });
        fakeAuth.auth.getSession.mockResolvedValue({
            data: { session: makeSession() },
            error: null,
        });

        await useAuthStore.getState().initialize();

        expect(useAuthStore.getState().status).toBe("authenticated");
        expect(getActiveNamespace()).toBe(USER_ID);
    });

    it("surfaces permanent bootstrap failures but keeps the session usable", async () => {
        configureSupabase();
        bootstrapMock.mockRejectedValue(
            new SoloWorkspaceUnavailableError("not allowed", { retryable: false })
        );
        fakeAuth.auth.getSession.mockResolvedValue({
            data: { session: makeSession() },
            error: null,
        });

        await useAuthStore.getState().initialize();

        const state = useAuthStore.getState();
        expect(state.status).toBe("authenticated");
        expect(state.soloWorkspace).toBeNull();
        expect(state.authError).toBe("not allowed");
    });

    it("re-hydrates the guest namespace if the character store was reset while auth stayed initialized", async () => {
        isConfiguredMock.mockReturnValue(false);
        await useAuthStore.getState().initialize();
        expect(useCharacterStore.getState().hasHydratedFromDb).toBe(true);

        useCharacterStore.setState({
            characters: [makeCharacter("again", "Again")],
            hasHydratedFromDb: false,
        });
        await useAuthStore.getState().initialize();

        expect(useCharacterStore.getState().hasHydratedFromDb).toBe(true);
        expect(useCharacterStore.getState().characters.map((c) => c.id)).toEqual([
            "again",
        ]);
    });
});
