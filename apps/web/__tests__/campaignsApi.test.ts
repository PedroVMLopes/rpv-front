import {
    campaignErrorMessage,
    createCampaign,
    joinCampaign,
    leaveCampaign,
    listCampaigns,
    loadCampaign,
    lookupInvite,
    regenerateInvite,
    removeCampaignMember,
    setCampaignMemberRole,
    setMyCampaignCharacter,
} from "../lib/campaigns/api";
import { resolveDefaultSystemKey } from "../lib/supabase/bootstrapSoloWorkspace";
import { getSupabaseBrowserClient } from "../lib/supabase/client";

jest.mock("../lib/supabase/client", () => ({
    getSupabaseBrowserClient: jest.fn(),
}));

type QueryError = { message: string } | null;
type QueryResult = { data: unknown; error: QueryError };
type RecordedQuery = {
    table: string;
    filters: Array<{ op: "eq" | "is" | "in"; column: string; value: unknown }>;
};

const getClient = getSupabaseBrowserClient as jest.Mock;

function createClient(options: {
    tables?: Record<string, QueryResult[]>;
    rpcResult?: QueryResult;
}) {
    const queries: RecordedQuery[] = [];
    const rpcCalls: Array<{ name: string; args: Record<string, unknown> }> = [];
    const tables = options.tables ?? {};

    const client = {
        from(table: string) {
            const queue = tables[table] ?? [];
            const result = queue.shift() ?? {
                data: null,
                error: { message: `no stub for ${table}` },
            };
            const query: RecordedQuery = { table, filters: [] };
            const settle = () => {
                queries.push(query);
                return Promise.resolve(result);
            };
            const chain: Record<string, unknown> = {};
            const filter =
                (op: RecordedQuery["filters"][number]["op"]) =>
                (column: string, value: unknown) => {
                    query.filters.push({ op, column, value });
                    return chain;
                };
            chain.select = () => chain;
            chain.eq = filter("eq");
            chain.is = filter("is");
            chain.in = filter("in");
            chain.order = () => chain;
            chain.limit = () => chain;
            chain.maybeSingle = settle;
            chain.then = (
                resolve: (value: QueryResult) => unknown,
                reject?: (reason: unknown) => unknown
            ) => settle().then(resolve, reject);
            return chain;
        },
        rpc(name: string, args: Record<string, unknown>) {
            rpcCalls.push({ name, args });
            return Promise.resolve(
                options.rpcResult ?? { data: null, error: null }
            );
        },
    };

    getClient.mockReturnValue(client);
    return { queries, rpcCalls };
}

function campaignRow(overrides: Record<string, unknown> = {}) {
    return {
        id: "camp",
        name: "Harbor",
        system_key: "dnd",
        owner_id: "gm-user",
        is_solo: false,
        deleted_at: null,
        ...overrides,
    };
}

const activeSession = {
    data: [{ id: "sess", status: "active", deleted_at: null, created_at: "t" }],
    error: null,
};

afterEach(() => {
    getClient.mockReset();
});

describe("listCampaigns", () => {
    it("excludes solo and deleted campaigns and maps rows", async () => {
        const { queries } = createClient({
            tables: {
                campaigns: [
                    {
                        data: [
                            {
                                id: "a",
                                name: "Alpha",
                                system_key: "dnd",
                                owner_id: "u1",
                            },
                        ],
                        error: null,
                    },
                ],
            },
        });

        await expect(listCampaigns()).resolves.toEqual([
            { id: "a", name: "Alpha", systemKey: "dnd", ownerId: "u1" },
        ]);
        expect(queries[0]?.filters).toEqual([
            { op: "eq", column: "is_solo", value: false },
            { op: "is", column: "deleted_at", value: null },
        ]);
    });

    it("throws the database message on error", async () => {
        createClient({
            tables: { campaigns: [{ data: null, error: { message: "denied" } }] },
        });
        await expect(listCampaigns()).rejects.toThrow("denied");
    });
});

describe("loadCampaign", () => {
    it.each([
        ["missing", null],
        ["soft-deleted", campaignRow({ deleted_at: "2026-12-01T00:00:00Z" })],
        ["solo", campaignRow({ is_solo: true })],
    ])("returns null for a %s campaign without reading its sessions", async (_label, row) => {
        const { queries } = createClient({
            tables: { campaigns: [{ data: row, error: null }] },
        });

        await expect(loadCampaign("camp")).resolves.toBeNull();
        expect(queries.map((query) => query.table)).toEqual(["campaigns"]);
    });

    it("returns null when the campaign has no active session", async () => {
        createClient({
            tables: {
                campaigns: [{ data: campaignRow(), error: null }],
                sessions: [{ data: [], error: null }],
            },
        });
        await expect(loadCampaign("camp")).resolves.toBeNull();
    });

    it("maps seats, falls back unknown roles to player, and blanks missing profiles", async () => {
        const { queries } = createClient({
            tables: {
                campaigns: [{ data: campaignRow(), error: null }],
                sessions: [activeSession],
                session_members: [
                    {
                        data: [
                            { user_id: "gm-user", role: "gm", character_id: null },
                            { user_id: "p1", role: "player", character_id: "c1" },
                            { user_id: "watcher", role: "observer", character_id: null },
                            { user_id: "odd", role: "owner", character_id: "c2" },
                        ],
                        error: null,
                    },
                ],
                profiles: [
                    {
                        data: [
                            { id: "gm-user", display_name: "Game Master" },
                            { id: "p1", display_name: "Pia" },
                        ],
                        error: null,
                    },
                ],
            },
        });

        const detail = await loadCampaign("camp");

        expect(detail).toEqual({
            campaign: {
                id: "camp",
                name: "Harbor",
                systemKey: "dnd",
                ownerId: "gm-user",
            },
            sessionId: "sess",
            seats: [
                { userId: "gm-user", role: "gm", characterId: null, displayName: "Game Master" },
                { userId: "p1", role: "player", characterId: "c1", displayName: "Pia" },
                { userId: "watcher", role: "observer", characterId: null, displayName: "" },
                { userId: "odd", role: "player", characterId: "c2", displayName: "" },
            ],
        });
        expect(queries.find((query) => query.table === "sessions")?.filters).toEqual([
            { op: "eq", column: "campaign_id", value: "camp" },
            { op: "eq", column: "status", value: "active" },
            { op: "is", column: "deleted_at", value: null },
        ]);
        expect(queries.find((query) => query.table === "profiles")?.filters).toEqual([
            { op: "in", column: "id", value: ["gm-user", "p1", "watcher", "odd"] },
        ]);
    });

    it("skips the profile read when the session has no members", async () => {
        const { queries } = createClient({
            tables: {
                campaigns: [{ data: campaignRow(), error: null }],
                sessions: [activeSession],
                session_members: [{ data: null, error: null }],
            },
        });

        const detail = await loadCampaign("camp");

        expect(detail?.seats).toEqual([]);
        expect(queries.map((query) => query.table)).not.toContain("profiles");
    });

    it.each(["campaigns", "sessions", "session_members", "profiles"])(
        "throws when the %s read fails",
        async (failing) => {
            const ok: Record<string, QueryResult> = {
                campaigns: { data: campaignRow(), error: null },
                sessions: activeSession,
                session_members: {
                    data: [{ user_id: "p1", role: "player", character_id: null }],
                    error: null,
                },
                profiles: { data: [], error: null },
            };
            const tables: Record<string, QueryResult[]> = {};
            for (const [table, result] of Object.entries(ok)) {
                tables[table] = [
                    table === failing
                        ? { data: null, error: { message: `${table} failed` } }
                        : result,
                ];
            }
            createClient({ tables });

            await expect(loadCampaign("camp")).rejects.toThrow(`${failing} failed`);
        }
    );
});

describe("campaign RPCs", () => {
    it("creates a campaign with the default system and maps the response", async () => {
        const { rpcCalls } = createClient({
            rpcResult: {
                data: {
                    campaign_id: "camp",
                    session_id: "sess",
                    name: "Harbor",
                    system_key: "dnd",
                    invite_code: "ABC123",
                },
                error: null,
            },
        });

        await expect(createCampaign("Harbor")).resolves.toEqual({
            campaignId: "camp",
            sessionId: "sess",
            name: "Harbor",
            systemKey: "dnd",
            inviteCode: "ABC123",
        });
        expect(rpcCalls).toEqual([
            {
                name: "create_campaign",
                args: { p_name: "Harbor", p_system_key: resolveDefaultSystemKey() },
            },
        ]);
    });

    it("blanks non-string fields instead of passing them through", async () => {
        createClient({
            rpcResult: {
                data: { campaign_id: 42, name: null, system_key: "dnd" },
                error: null,
            },
        });

        await expect(lookupInvite("CODE")).resolves.toEqual({
            campaignId: "",
            name: "",
            systemKey: "dnd",
        });
    });

    it.each([
        ["null", null],
        ["an array", [{ invite_code: "X" }]],
        ["a string", "ABC123"],
    ])("rejects %s RPC payloads", async (_label, data) => {
        createClient({ rpcResult: { data, error: null } });
        await expect(regenerateInvite("camp")).rejects.toThrow(
            "Unexpected campaign response"
        );
    });

    it("only reports a seat swap when the server says true", async () => {
        const { rpcCalls } = createClient({
            rpcResult: {
                data: { campaign_id: "camp", character_id: "c1", swapped: "true" },
                error: null,
            },
        });

        await expect(joinCampaign("CODE", "c1")).resolves.toEqual({
            campaignId: "camp",
            characterId: "c1",
            swapped: false,
        });
        expect(rpcCalls[0]).toEqual({
            name: "join_campaign",
            args: { p_code: "CODE", p_character_id: "c1" },
        });

        createClient({
            rpcResult: {
                data: { campaign_id: "camp", character_id: "c1", swapped: true },
                error: null,
            },
        });
        await expect(joinCampaign("CODE", "c1")).resolves.toMatchObject({
            swapped: true,
        });
    });

    it("sends the expected argument names for seat management RPCs", async () => {
        const { rpcCalls } = createClient({});

        await regenerateInvite("camp").catch(() => undefined);
        await setMyCampaignCharacter("camp", "c1");
        await leaveCampaign("camp");
        await removeCampaignMember("camp", "p1");
        await setCampaignMemberRole("camp", "p1", "gm");

        expect(rpcCalls).toEqual([
            { name: "regenerate_campaign_invite", args: { p_campaign_id: "camp" } },
            {
                name: "set_my_campaign_character",
                args: { p_campaign_id: "camp", p_character_id: "c1" },
            },
            { name: "leave_campaign", args: { p_campaign_id: "camp" } },
            {
                name: "remove_campaign_member",
                args: { p_campaign_id: "camp", p_user_id: "p1" },
            },
            {
                name: "set_campaign_member_role",
                args: {
                    p_campaign_id: "camp",
                    p_user_id: "p1",
                    p_role: "gm",
                },
            },
        ]);
    });

    it.each([
        ["setMyCampaignCharacter", () => setMyCampaignCharacter("camp", "c1")],
        ["leaveCampaign", () => leaveCampaign("camp")],
        ["removeCampaignMember", () => removeCampaignMember("camp", "p1")],
        ["joinCampaign", () => joinCampaign("CODE", "c1")],
    ])("%s surfaces RPC errors", async (_label, call) => {
        createClient({ rpcResult: { data: null, error: { message: "not a member" } } });
        await expect(call()).rejects.toThrow("not a member");
    });
});

describe("campaignErrorMessage", () => {
    it("prefers Error messages, then message fields, then a fallback", () => {
        expect(campaignErrorMessage(new Error("boom"))).toBe("boom");
        expect(campaignErrorMessage({ message: "invite expired", code: "P0001" })).toBe(
            "invite expired"
        );
        expect(campaignErrorMessage({ message: 7 })).toBe("Campaign request failed");
        expect(campaignErrorMessage(null)).toBe("Campaign request failed");
        expect(campaignErrorMessage("oops")).toBe("Campaign request failed");
    });
});
