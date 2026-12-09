import { getSupabaseBrowserClient } from "../lib/supabase/client";
import {
    createArcDef,
    createEncounterDef,
    forkArcDefToCampaign,
    forkEncounterDefToCampaign,
    loadPersonalLibrary,
    setArcDefMembers,
    softDeleteArcDef,
    softDeleteEncounterDef,
    updateArcDef,
    updateEncounterDef,
} from "../lib/campaigns/libraryApi";

jest.mock("../lib/supabase/client", () => ({
    getSupabaseBrowserClient: jest.fn(),
}));

type QueryError = { message: string } | null;
type QueryResult = { data: unknown; error: QueryError };
type RecordedQuery = {
    table: string;
    filters: Array<{ column: string; value: unknown }>;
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
            chain.order = () => chain;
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

    getClient.mockReturnValue(client);
    return { queries, rpcCalls };
}

describe("libraryApi", () => {
    beforeEach(() => {
        getClient.mockReset();
    });

    it("loads owned defs and members", async () => {
        const { queries } = createClient({
            tables: {
                encounter_defs: [
                    {
                        data: [
                            {
                                id: "e1",
                                name: "Gate",
                                kind: "combat",
                                summary: null,
                                system_key: "dnd",
                            },
                        ],
                        error: null,
                    },
                ],
                arc_defs: [
                    {
                        data: [
                            {
                                id: "a1",
                                name: "Act I",
                                summary: null,
                                system_key: "dnd",
                            },
                        ],
                        error: null,
                    },
                ],
                arc_def_members: [
                    {
                        data: [
                            {
                                arc_def_id: "a1",
                                encounter_def_id: "e1",
                                position: 0,
                            },
                        ],
                        error: null,
                    },
                ],
            },
        });

        const library = await loadPersonalLibrary();
        expect(library.encounters[0]?.name).toBe("Gate");
        expect(library.arcs[0]?.name).toBe("Act I");
        expect(library.members[0]?.encounterDefId).toBe("e1");
        expect(queries[0]?.nullFilters).toEqual([{ column: "deleted_at" }]);
    });

    it("calls create, update, delete, and fork RPCs", async () => {
        const { rpcCalls } = createClient({
            rpcResults: [
                {
                    data: { encounter_def_id: "e1", name: "Gate" },
                    error: null,
                },
                { data: { arc_def_id: "a1", name: "Act" }, error: null },
                { data: { encounter_def_id: "e1", name: "North" }, error: null },
                { data: { arc_def_id: "a1", name: "Act One" }, error: null },
                { data: { arc_def_id: "a1", member_count: 1 }, error: null },
                { data: { encounter_def_id: "e1", deleted: true }, error: null },
                { data: { arc_def_id: "a1", deleted: true }, error: null },
                {
                    data: { campaign_encounter_id: "ce1" },
                    error: null,
                },
                { data: { campaign_arc_id: "ca1" }, error: null },
            ],
        });

        await createEncounterDef({
            name: "Gate",
            kind: "combat",
            systemKey: "dnd",
        });
        await createArcDef({ name: "Act", systemKey: "dnd" });
        await updateEncounterDef({
            encounterDefId: "e1",
            name: "North",
            kind: "social",
        });
        await updateArcDef({ arcDefId: "a1", name: "Act One" });
        await setArcDefMembers({
            arcDefId: "a1",
            encounterDefIds: ["e1"],
        });
        await softDeleteEncounterDef("e1");
        await softDeleteArcDef("a1");
        await forkEncounterDefToCampaign({
            campaignId: "c1",
            encounterDefId: "e1",
        });
        await forkArcDefToCampaign({ campaignId: "c1", arcDefId: "a1" });

        expect(rpcCalls.map((call) => call.name)).toEqual([
            "create_encounter_def",
            "create_arc_def",
            "update_encounter_def",
            "update_arc_def",
            "set_arc_def_members",
            "soft_delete_encounter_def",
            "soft_delete_arc_def",
            "fork_encounter_def_to_campaign",
            "fork_arc_def_to_campaign",
        ]);
        expect(rpcCalls[7]?.args).toEqual({
            p_campaign_id: "c1",
            p_encounter_def_id: "e1",
        });
    });
});
