import { getSupabaseBrowserClient } from "../lib/supabase/client";
import {
    createCampaignArc,
    createCampaignEncounter,
    detachArcMember,
    forkCampaignEncounter,
    loadCampaignShelf,
    markCampaignArcMemberProgress,
    setCampaignArcMembers,
    updateCampaignArc,
    updateCampaignEncounter,
} from "../lib/campaigns/shelfApi";

jest.mock("../lib/supabase/client", () => ({
    getSupabaseBrowserClient: jest.fn(),
}));

type QueryError = { message: string } | null;
type QueryResult = { data: unknown; error: QueryError };
type RecordedQuery = {
    table: string;
    filters: Array<{ column: string; value: unknown }>;
    order: { column: string; ascending: boolean } | null;
    nullFilters: Array<{ column: string }>;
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
                nullFilters: [],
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
            chain.is = (column: string, value: unknown) => {
                if (value === null) query.nullFilters.push({ column });
                else query.filters.push({ column, value });
                return chain;
            };
            chain.order = (column: string, opts?: { ascending?: boolean }) => {
                query.order = {
                    column,
                    ascending: opts?.ascending !== false,
                };
                return chain;
            };
            chain.then = (
                resolve: (value: QueryResult) => unknown,
                reject?: (reason: unknown) => unknown
            ) => Promise.resolve(result).then(resolve, reject);
            queries.push(query);
            return chain;
        },
        rpc(name: string, args: Record<string, unknown>) {
            rpcCalls.push({ name, args });
            const next = rpcQueue.shift() ??
                options.rpcResult ?? {
                    data: null,
                    error: { message: `no stub for rpc ${name}` },
                };
            return Promise.resolve(next);
        },
    };

    return { client, queries, rpcCalls };
}

describe("shelfApi", () => {
    beforeEach(() => {
        getClient.mockReset();
    });

    it("loads encounters, arcs, and ordered members", async () => {
        const { client, queries } = createClient({
            tables: {
                campaign_encounters: [
                    {
                        data: [
                            {
                                id: "e1",
                                campaign_id: "c1",
                                name: "Gate",
                                kind: "combat",
                                summary: null,
                                system_key: "dnd",
                            },
                        ],
                        error: null,
                    },
                ],
                campaign_arcs: [
                    {
                        data: [
                            {
                                id: "a1",
                                campaign_id: "c1",
                                name: "Act I",
                                summary: null,
                                system_key: "dnd",
                            },
                        ],
                        error: null,
                    },
                ],
                campaign_arc_members: [
                    {
                        data: [
                            {
                                campaign_arc_id: "a1",
                                campaign_encounter_id: "e1",
                                position: 0,
                                progress: "pending",
                            },
                        ],
                        error: null,
                    },
                ],
            },
        });
        getClient.mockReturnValue(client);

        const shelf = await loadCampaignShelf("c1");
        expect(shelf.encounters).toEqual([
            {
                id: "e1",
                campaignId: "c1",
                name: "Gate",
                kind: "combat",
                summary: null,
                systemKey: "dnd",
            },
        ]);
        expect(shelf.arcs[0]?.name).toBe("Act I");
        expect(shelf.members[0]?.progress).toBe("pending");
        expect(queries.map((q) => q.table)).toEqual([
            "campaign_encounters",
            "campaign_arcs",
            "campaign_arc_members",
        ]);
        expect(queries[0]?.nullFilters).toEqual([{ column: "deleted_at" }]);
    });

    it("calls create and update shelf RPCs with p_ args", async () => {
        const { client, rpcCalls } = createClient({
            rpcResults: [
                {
                    data: {
                        campaign_encounter_id: "e1",
                        campaign_id: "c1",
                        name: "Gate",
                        kind: "combat",
                    },
                    error: null,
                },
                {
                    data: {
                        campaign_arc_id: "a1",
                        campaign_id: "c1",
                        name: "Act",
                    },
                    error: null,
                },
                {
                    data: {
                        campaign_encounter_id: "e1",
                        name: "North",
                        kind: "social",
                    },
                    error: null,
                },
                {
                    data: { campaign_arc_id: "a1", name: "Act One" },
                    error: null,
                },
            ],
        });
        getClient.mockReturnValue(client);

        await createCampaignEncounter({
            campaignId: "c1",
            name: "Gate",
            kind: "combat",
            systemKey: "dnd",
        });
        await createCampaignArc({
            campaignId: "c1",
            name: "Act",
            systemKey: "dnd",
        });
        await updateCampaignEncounter({
            campaignEncounterId: "e1",
            name: "North",
            kind: "social",
            summary: "note",
        });
        await updateCampaignArc({
            campaignArcId: "a1",
            name: "Act One",
            summary: null,
        });

        expect(rpcCalls.map((call) => call.name)).toEqual([
            "create_campaign_encounter",
            "create_campaign_arc",
            "update_campaign_encounter",
            "update_campaign_arc",
        ]);
        expect(rpcCalls[2]?.args).toEqual({
            p_campaign_encounter_id: "e1",
            p_name: "North",
            p_kind: "social",
            p_summary: "note",
        });
    });

    it("reorders members, marks progress, and detaches via fork + set", async () => {
        const { client, rpcCalls } = createClient({
            rpcResults: [
                { data: { campaign_arc_id: "a1", member_count: 2 }, error: null },
                {
                    data: {
                        campaign_arc_id: "a1",
                        campaign_encounter_id: "e1",
                        progress: "done",
                    },
                    error: null,
                },
                {
                    data: {
                        campaign_encounter_id: "e2",
                        forked_from: "e1",
                        campaign_id: "c1",
                    },
                    error: null,
                },
                { data: { campaign_arc_id: "a1", member_count: 1 }, error: null },
            ],
        });
        getClient.mockReturnValue(client);

        await setCampaignArcMembers({
            campaignArcId: "a1",
            campaignEncounterIds: ["e1", "e2"],
        });
        await markCampaignArcMemberProgress({
            campaignArcId: "a1",
            campaignEncounterId: "e1",
            progress: "done",
        });
        const detached = await detachArcMember({
            campaignArcId: "a1",
            campaignEncounterId: "e1",
            orderedEncounterIds: ["e1"],
        });

        expect(detached.campaignEncounterId).toBe("e2");
        expect(rpcCalls[0]?.name).toBe("set_campaign_arc_members");
        expect(rpcCalls[1]?.args.p_progress).toBe("done");
        expect(rpcCalls[2]?.name).toBe("fork_campaign_encounter");
        expect(rpcCalls[3]?.args).toEqual({
            p_campaign_arc_id: "a1",
            p_campaign_encounter_ids: ["e2"],
        });
    });

    it("forks a shelf encounter alone", async () => {
        const { client, rpcCalls } = createClient({
            rpcResult: {
                data: {
                    campaign_encounter_id: "e2",
                    forked_from: "e1",
                    campaign_id: "c1",
                },
                error: null,
            },
        });
        getClient.mockReturnValue(client);

        const forked = await forkCampaignEncounter("e1");
        expect(forked).toEqual({
            campaignEncounterId: "e2",
            forkedFrom: "e1",
        });
        expect(rpcCalls[0]?.args).toEqual({
            p_campaign_encounter_id: "e1",
        });
    });
});
