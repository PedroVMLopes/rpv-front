/**
 * Supabase adapter for the engine's `SyncRemoteTransport` contract.
 *
 * Rules (see AGENTS.md):
 * - System-agnostic: `system_key`, slugs, resource refs and condition slugs are
 *   opaque strings; nothing here knows about a concrete RPG system.
 * - Writes of game events always go through the `apply_game_event` RPC;
 *   rolls are inserted directly (idempotent by client UUID).
 * - Reads rely on RLS: whatever the signed-in user may read is what advances
 *   the pull watermarks.
 */
import type { PostgrestError } from "@supabase/supabase-js";
import type { BaseStats, CharacterInventory, CharacterType, ItemStack } from "@rpv/domain";
import type { SystemKey } from "@/presets";
import {
    GUEST_NAMESPACE,
    type DehydratedCharacterBundle,
    type LocalCharacterRow,
    type LocalRosterLink,
    type LocalCharacterSelections,
    type LocalConditionRow,
    type LocalInventoryRow,
    type LocalNoteRow,
    type LocalResourceRow,
    type LocalSessionStateRow,
} from "@/lib/localDb";
import type { GameEvent, RollLogEntry } from "@/lib/sync/events";
import {
    SyncTransportError,
    type PullChangesParams,
    type PullChangesResult,
    type PushEventResult,
    type PushRollResult,
    type RemotePulledEvent,
    type SyncRemoteTransport,
} from "@/lib/sync/engine/syncTransport.types";
import { getSupabaseBrowserClient, type SupabaseBrowserClient } from "./client";
import type { Database, Json } from "./database.types";

/* -------------------------------------------------------------------------- */
/* Options + row aliases                                                       */
/* -------------------------------------------------------------------------- */

/** PostgREST caps responses at `max_rows` (1000 by default). */
export const SUPABASE_MAX_PAGE_SIZE = 1000;
export const DEFAULT_PULL_PAGE_SIZE = 500;
export const DEFAULT_CHARACTER_CHUNK_SIZE = 100;

export interface SupabaseSyncTransportOptions {
    /** Defaults to the shared browser client. */
    client?: SupabaseBrowserClient;
    /** Keyset page size for events / rolls (clamped to 1..1000). */
    pageSize?: number;
    /** Characters per `in (...)` child-row query (clamped to 1..200). */
    chunkSize?: number;
}

type Tables = Database["public"]["Tables"];
type Row<T extends keyof Tables> = Tables[T]["Row"];

interface QueryResult<T> {
    data: T[] | null;
    error: PostgrestError | null;
    status: number;
}

/* -------------------------------------------------------------------------- */
/* Errors                                                                      */
/* -------------------------------------------------------------------------- */

interface ErrorLike {
    message?: string;
    code?: string;
}

/**
 * Maps a PostgREST / network error to `SyncTransportError`. Missing `code`
 * and `status` (network failures report `status: 0`) leave the error
 * retryable; SQLSTATE / HTTP classification lives in `SyncTransportError`.
 */
export function toSyncTransportError(
    error: ErrorLike,
    status?: number,
    context?: string
): SyncTransportError {
    const code =
        typeof error.code === "string" && error.code.length > 0
            ? error.code
            : undefined;
    const httpStatus =
        typeof status === "number" && status >= 100 ? status : undefined;
    const base =
        typeof error.message === "string" && error.message.length > 0
            ? error.message
            : "Supabase request failed";
    return new SyncTransportError(
        context ? `${context}: ${base}` : base,
        { code, status: httpStatus, cause: error }
    );
}

function unwrap<T>(
    result: { data: T; error: PostgrestError | null; status: number },
    context: string
): NonNullable<T> {
    if (result.error) {
        throw toSyncTransportError(result.error, result.status, context);
    }
    return result.data as NonNullable<T>;
}

/* -------------------------------------------------------------------------- */
/* Small helpers                                                               */
/* -------------------------------------------------------------------------- */

function clampInt(value: number | undefined, fallback: number, max: number): number {
    if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
    return Math.min(max, Math.max(1, Math.floor(value)));
}

function toIso(value: string): string {
    const time = Date.parse(value);
    return Number.isNaN(time) ? value : new Date(time).toISOString();
}

function toIsoOrNull(value: string | null): string | null {
    return value === null ? null : toIso(value);
}

function chunk<T>(items: readonly T[], size: number): T[][] {
    const out: T[][] = [];
    for (let i = 0; i < items.length; i += size) {
        out.push(items.slice(i, i + size));
    }
    return out;
}

function asJson(value: unknown): NonNullable<Json> {
    return value as NonNullable<Json>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isUuid(value: string | null | undefined): value is string {
    return (
        typeof value === "string" &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
            value
        )
    );
}

/* -------------------------------------------------------------------------- */
/* Row mappers (snake_case <-> camelCase)                                      */
/* -------------------------------------------------------------------------- */

export function mapNoteRow(row: Row<"character_notes">): LocalNoteRow {
    return {
        characterId: row.character_id,
        id: row.id,
        authorId: row.author_id,
        body: row.body,
        visibility: row.visibility as LocalNoteRow["visibility"],
        color: (row.color ?? null) as LocalNoteRow["color"],
        version: row.version,
        createdAt: toIso(row.created_at),
        updatedAt: toIso(row.updated_at),
        deletedAt: toIsoOrNull(row.deleted_at ?? null),
    };
}

/** Maps the `conflict_row` (`to_jsonb(character_notes)`) of a note conflict. */
export function mapConflictRow(raw: unknown): LocalNoteRow {
    if (!isRecord(raw)) {
        throw new SyncTransportError(
            "apply_game_event returned a conflict without conflict_row",
            { retryable: false }
        );
    }
    return mapNoteRow({
        character_id: String(raw.character_id),
        id: String(raw.id),
        author_id: String(raw.author_id),
        body: String(raw.body ?? ""),
        visibility: String(raw.visibility ?? "private"),
        color: typeof raw.color === "string" ? raw.color : null,
        version: Number(raw.version ?? 1),
        created_at: String(raw.created_at),
        updated_at: String(raw.updated_at),
        deleted_at:
            typeof raw.deleted_at === "string" ? raw.deleted_at : null,
    });
}

export function mapCharacterRow(row: Row<"characters">): LocalCharacterRow {
    return {
        id: row.id,
        ownerId: row.owner_id,
        campaignId: row.campaign_id,
        schemaVersion: row.schema_version,
        type: row.character_type as CharacterType,
        system: row.system_key as SystemKey,
        language: row.language,
        name: row.name,
        baseStats: row.base_stats as unknown as BaseStats,
        selections: row.selections as unknown as LocalCharacterSelections,
        systemData: (row.system_data ?? {}) as Record<string, unknown>,
        version: row.version,
        createdAt: toIso(row.created_at),
        updatedAt: toIso(row.updated_at),
        deletedAt: toIsoOrNull(row.deleted_at),
    };
}

function mapInventoryRow(row: Row<"character_inventory">): LocalInventoryRow {
    return {
        characterId: row.character_id,
        bag: row.bag as unknown as ItemStack[],
        equipped: row.equipped as unknown as CharacterInventory["equipped"],
        equippedMulti:
            row.equipped_multi as unknown as CharacterInventory["equippedMulti"],
        attuned: row.attuned as unknown as string[],
        currency: (row.currency ?? null) as Record<string, number> | null,
        version: row.version,
        updatedAt: toIso(row.updated_at),
    };
}

function mapSessionStateRow(
    row: Row<"character_session_state">
): LocalSessionStateRow {
    return {
        characterId: row.character_id,
        sessionId: row.session_id,
        hp: row.hp,
        tempHp: row.temp_hp,
        exhaustion: row.exhaustion,
        concentratingOn:
            (row.concentrating_on as unknown as LocalSessionStateRow["concentratingOn"]) ??
            null,
        deathSaves:
            (row.death_saves as unknown as LocalSessionStateRow["deathSaves"]) ??
            null,
        metaPoints: (row.meta_points ?? {}) as Record<string, number>,
        version: row.version,
        lastSeq: Number(row.last_seq),
        updatedAt: toIso(row.updated_at),
    };
}

function mapResourceRow(row: Row<"character_resources">): LocalResourceRow {
    return {
        characterId: row.character_id,
        resourceRef: row.resource_ref,
        currentValue: row.current_value,
        updatedAt: toIso(row.updated_at),
    };
}

function mapConditionRow(row: Row<"character_conditions">): LocalConditionRow {
    return {
        characterId: row.character_id,
        conditionSlug: row.condition_slug,
        appliedBy: row.applied_by,
        createdAt: toIso(row.created_at),
    };
}

function mapEventRow(row: Row<"game_events">): RemotePulledEvent {
    const event = {
        id: row.id,
        campaignId: row.campaign_id,
        sessionId: row.session_id,
        characterId: row.character_id,
        actorId: row.actor_id,
        deviceId: row.device_id,
        baseVersion: row.base_version,
        clientCreatedAt: toIso(row.client_created_at),
        serverSeq: Number(row.seq),
        ...(row.inverse_patch !== null
            ? { inversePatch: row.inverse_patch }
            : {}),
        type: row.event_type,
        payload: row.payload,
    } as unknown as GameEvent;
    return {
        seq: Number(row.seq),
        event,
        serverCreatedAt: toIso(row.server_created_at),
    };
}

function mapRollRow(row: Row<"roll_log">): RollLogEntry {
    return {
        id: row.id,
        campaignId: row.campaign_id,
        sessionId: row.session_id,
        playSessionId: row.play_session_id ?? null,
        playEncounterId: row.play_encounter_id ?? null,
        characterId: row.character_id,
        actorId: row.actor_id,
        deviceId: row.device_id,
        rollKind: row.roll_kind as RollLogEntry["rollKind"],
        label: row.label,
        payload: row.payload as unknown as RollLogEntry["payload"],
        rolledOffline: row.rolled_offline,
        visibility: row.visibility as RollLogEntry["visibility"],
        clientCreatedAt: toIso(row.client_created_at),
        serverSeq: Number(row.seq),
    };
}

/* -------------------------------------------------------------------------- */
/* Transport                                                                   */
/* -------------------------------------------------------------------------- */

export function createSupabaseSyncTransport(
    options: SupabaseSyncTransportOptions = {}
): SyncRemoteTransport &
    Required<Pick<SyncRemoteTransport, "upsertCharacterBuild">> {
    const client = options.client ?? getSupabaseBrowserClient();
    const pageSize = clampInt(
        options.pageSize,
        DEFAULT_PULL_PAGE_SIZE,
        SUPABASE_MAX_PAGE_SIZE
    );
    const chunkSize = clampInt(
        options.chunkSize,
        DEFAULT_CHARACTER_CHUNK_SIZE,
        200
    );

    /** Offset-paginates a query with a stable `order` until a short page. */
    async function selectAllPages<T>(
        run: (from: number, to: number) => PromiseLike<QueryResult<T>>,
        context: string
    ): Promise<T[]> {
        const rows: T[] = [];
        for (let from = 0; ; from += SUPABASE_MAX_PAGE_SIZE) {
            const page = unwrap(
                await run(from, from + SUPABASE_MAX_PAGE_SIZE - 1),
                context
            );
            rows.push(...page);
            if (page.length < SUPABASE_MAX_PAGE_SIZE) break;
        }
        return rows;
    }

    /* ---------------------------------------------------------------------- */
    /* Push                                                                    */
    /* ---------------------------------------------------------------------- */

    async function pushEvent(event: GameEvent): Promise<PushEventResult> {
        const response = await client.rpc("apply_game_event", {
            p_id: event.id,
            p_event_type: event.type,
            p_character_id: event.characterId,
            p_payload: asJson(event.payload),
            ...(event.campaignId ? { p_campaign_id: event.campaignId } : {}),
            ...(event.sessionId ? { p_session_id: event.sessionId } : {}),
            p_device_id: event.deviceId,
            p_base_version: event.baseVersion,
            p_client_created_at: event.clientCreatedAt,
            ...(event.inversePatch
                ? { p_inverse_patch: asJson(event.inversePatch) }
                : {}),
        });

        if (response.error) {
            throw toSyncTransportError(
                response.error,
                response.status,
                "apply_game_event"
            );
        }

        const data = response.data;
        if (!isRecord(data) || typeof data.status !== "string") {
            throw new SyncTransportError(
                "apply_game_event returned an unexpected payload",
                { retryable: false }
            );
        }

        const version = Number(data.version ?? 0);

        if (data.status === "conflict") {
            return {
                status: "conflict",
                version,
                conflictRow: mapConflictRow(data.conflict_row),
            };
        }

        if (data.status === "applied" || data.status === "duplicate") {
            const seq = Number(data.seq);
            if (!Number.isFinite(seq)) {
                throw new SyncTransportError(
                    "apply_game_event returned no seq",
                    { retryable: false }
                );
            }
            return { status: data.status, seq, version };
        }

        throw new SyncTransportError(
            `apply_game_event returned unknown status "${data.status}"`,
            { retryable: false }
        );
    }

    // The stamp guard rejects a sitting or encounter that closed before the
    // roll reached the server (offline or queued rolls). Those codes are
    // permanent, so the roll would be dropped: fall back to looser stamps.
    function rollStampAttempts(
        entry: RollLogEntry
    ): Array<{ playSessionId: string | null; playEncounterId: string | null }> {
        const playSessionId = entry.playSessionId ?? null;
        const playEncounterId = entry.playEncounterId ?? null;
        const attempts = [{ playSessionId, playEncounterId }];
        if (playEncounterId !== null && playSessionId !== null) {
            attempts.push({ playSessionId, playEncounterId: null });
        }
        if (playEncounterId !== null || playSessionId !== null) {
            attempts.push({ playSessionId: null, playEncounterId: null });
        }
        return attempts;
    }

    async function pushRoll(entry: RollLogEntry): Promise<PushRollResult> {
        const attempts = rollStampAttempts(entry);
        let inserted = await insertRoll(entry, attempts[0]);
        for (let i = 1; i < attempts.length; i += 1) {
            const code = inserted.error?.code;
            if (code !== "22023" && code !== "P0002") break;
            inserted = await insertRoll(entry, attempts[i]);
        }

        if (!inserted.error) {
            return { status: "applied", seq: Number(inserted.data.seq) };
        }

        if (inserted.error.code === "23505") {
            const existing = await client
                .from("roll_log")
                .select("seq")
                .eq("id", entry.id)
                .maybeSingle();
            if (existing.error) {
                throw toSyncTransportError(
                    existing.error,
                    existing.status,
                    "roll_log"
                );
            }
            if (existing.data) {
                return { status: "duplicate", seq: Number(existing.data.seq) };
            }
        }

        throw toSyncTransportError(inserted.error, inserted.status, "roll_log");
    }

    function insertRoll(
        entry: RollLogEntry,
        stamp: { playSessionId: string | null; playEncounterId: string | null }
    ) {
        return client
            .from("roll_log")
            .insert({
                id: entry.id,
                campaign_id: entry.campaignId,
                session_id: entry.sessionId,
                play_session_id: stamp.playSessionId,
                play_encounter_id: stamp.playEncounterId,
                character_id: entry.characterId,
                actor_id: entry.actorId,
                device_id: entry.deviceId,
                roll_kind: entry.rollKind,
                label: entry.label,
                payload: asJson(entry.payload),
                rolled_offline: entry.rolledOffline,
                visibility: entry.visibility,
                client_created_at: entry.clientCreatedAt,
            })
            .select("seq")
            .single();
    }

    /* ---------------------------------------------------------------------- */
    /* Pull                                                                    */
    /* ---------------------------------------------------------------------- */

    async function pullEvents(afterSeq: number): Promise<RemotePulledEvent[]> {
        const events: RemotePulledEvent[] = [];
        let cursor = afterSeq;
        for (;;) {
            const page = unwrap(
                await client
                    .from("game_events")
                    .select("*")
                    .gt("seq", cursor)
                    .order("seq", { ascending: true })
                    .limit(pageSize),
                "game_events"
            );
            for (const row of page) events.push(mapEventRow(row));
            if (page.length < pageSize) break;
            cursor = Number(page[page.length - 1].seq);
        }
        return events;
    }

    async function pullRolls(afterSeq: number): Promise<RollLogEntry[]> {
        const rolls: RollLogEntry[] = [];
        let cursor = afterSeq;
        for (;;) {
            const page = unwrap(
                await client
                    .from("roll_log")
                    .select("*")
                    .gt("seq", cursor)
                    .order("seq", { ascending: true })
                    .limit(pageSize),
                "roll_log"
            );
            for (const row of page) rolls.push(mapRollRow(row));
            if (page.length < pageSize) break;
            cursor = Number(page[page.length - 1].seq);
        }
        return rolls;
    }

    /** Every readable, non-deleted character (keyset-paginated by id). */
    async function pullAllActiveCharacters(): Promise<Row<"characters">[]> {
        const rows: Row<"characters">[] = [];
        let cursor: string | null = null;
        for (;;) {
            let query = client
                .from("characters")
                .select("*")
                .is("deleted_at", null)
                .order("id", { ascending: true })
                .limit(pageSize);
            if (cursor !== null) query = query.gt("id", cursor);
            const page = unwrap(await query, "characters");
            rows.push(...page);
            if (page.length < pageSize) break;
            cursor = page[page.length - 1].id;
        }
        return rows;
    }

    async function pullCharactersByIds(
        ids: readonly string[]
    ): Promise<Row<"characters">[]> {
        if (ids.length === 0) return [];
        const pages = await Promise.all(
            chunk(ids, chunkSize).map((part) =>
                selectAllPages<Row<"characters">>(
                    async (from, to) =>
                        await client
                            .from("characters")
                            .select("*")
                            .in("id", part)
                            .order("id", { ascending: true })
                            .range(from, to),
                    "characters"
                )
            )
        );
        return pages.flat();
    }

    /** Child rows (tombstoned notes included) for a set of characters. */
    async function pullChildRows(characterIds: readonly string[]) {
        const parts = chunk(characterIds, chunkSize);
        const fetchChunk = (part: string[]) =>
            Promise.all([
                selectAllPages<Row<"character_inventory">>(
                    async (from, to) =>
                        await client
                            .from("character_inventory")
                            .select("*")
                            .in("character_id", part)
                            .order("character_id", { ascending: true })
                            .range(from, to),
                    "character_inventory"
                ),
                selectAllPages<Row<"character_session_state">>(
                    async (from, to) =>
                        await client
                            .from("character_session_state")
                            .select("*")
                            .in("character_id", part)
                            .order("character_id", { ascending: true })
                            .range(from, to),
                    "character_session_state"
                ),
                selectAllPages<Row<"character_resources">>(
                    async (from, to) =>
                        await client
                            .from("character_resources")
                            .select("*")
                            .in("character_id", part)
                            .order("character_id", { ascending: true })
                            .order("resource_ref", { ascending: true })
                            .range(from, to),
                    "character_resources"
                ),
                selectAllPages<Row<"character_conditions">>(
                    async (from, to) =>
                        await client
                            .from("character_conditions")
                            .select("*")
                            .in("character_id", part)
                            .order("character_id", { ascending: true })
                            .order("condition_slug", { ascending: true })
                            .range(from, to),
                    "character_conditions"
                ),
                // No `deleted_at` filter: tombstones must reach the client.
                selectAllPages<Row<"character_notes">>(
                    async (from, to) =>
                        await client
                            .from("character_notes")
                            .select("*")
                            .in("character_id", part)
                            .order("character_id", { ascending: true })
                            .order("id", { ascending: true })
                            .range(from, to),
                    "character_notes"
                ),
            ]);

        const results = await Promise.all(parts.map(fetchChunk));
        return {
            inventories: results.flatMap((r) => r[0]),
            sessionStates: results.flatMap((r) => r[1]),
            resources: results.flatMap((r) => r[2]),
            conditions: results.flatMap((r) => r[3]),
            notes: results.flatMap((r) => r[4]),
        };
    }

    async function buildBundles(
        characters: readonly Row<"characters">[]
    ): Promise<DehydratedCharacterBundle[]> {
        if (characters.length === 0) return [];
        const child = await pullChildRows(characters.map((c) => c.id));

        const group = <T extends { character_id: string }>(rows: T[]) => {
            const map = new Map<string, T[]>();
            for (const row of rows) {
                const list = map.get(row.character_id);
                if (list) list.push(row);
                else map.set(row.character_id, [row]);
            }
            return map;
        };
        const inventories = new Map(
            child.inventories.map((row) => [row.character_id, row])
        );
        const sessionStates = new Map(
            child.sessionStates.map((row) => [row.character_id, row])
        );
        const resources = group(child.resources);
        const conditions = group(child.conditions);
        const notes = group(child.notes);

        const bundles: DehydratedCharacterBundle[] = [];
        for (const character of characters) {
            const inventory = inventories.get(character.id);
            const sessionState = sessionStates.get(character.id);
            // Without both aggregates the character cannot be hydrated.
            if (!inventory || !sessionState) continue;
            bundles.push({
                characterRow: mapCharacterRow(character),
                inventoryRow: mapInventoryRow(inventory),
                sessionStateRow: mapSessionStateRow(sessionState),
                resourceRows: (resources.get(character.id) ?? []).map(
                    mapResourceRow
                ),
                conditionRows: (conditions.get(character.id) ?? []).map(
                    mapConditionRow
                ),
                noteRows: (notes.get(character.id) ?? []).map(mapNoteRow),
            });
        }
        return bundles;
    }

    async function pullRosterLinks(): Promise<LocalRosterLink[]> {
        const [members, sessions, campaigns] = await Promise.all([
            unwrap(
                await client
                    .from("session_members")
                    .select("character_id, user_id, session_id"),
                "session_members"
            ),
            unwrap(
                await client
                    .from("sessions")
                    .select("id, campaign_id, status, deleted_at")
                    .is("deleted_at", null),
                "sessions"
            ),
            unwrap(
                await client
                    .from("campaigns")
                    .select("id, is_solo, deleted_at")
                    .eq("is_solo", false)
                    .is("deleted_at", null),
                "campaigns"
            ),
        ]);

        const sessionById = new Map(sessions.map((session) => [session.id, session]));
        const campaignIds = new Set(campaigns.map((campaign) => campaign.id));
        const links: LocalRosterLink[] = [];
        for (const member of members) {
            if (!member.character_id) continue;
            const session = sessionById.get(member.session_id);
            if (!session || session.status !== "active" || session.deleted_at) {
                continue;
            }
            if (!campaignIds.has(session.campaign_id)) continue;
            links.push({
                characterId: member.character_id,
                campaignId: session.campaign_id,
                sessionId: session.id,
                userId: member.user_id,
            });
        }
        return links;
    }

    async function pullChangesSince(
        params: PullChangesParams
    ): Promise<PullChangesResult> {
        const [events, rolls] = await Promise.all([
            pullEvents(params.afterEventSeq),
            pullRolls(params.afterRollSeq),
        ]);

        let rosterLinks: LocalRosterLink[] = [];
        let rosterQuerySucceeded = false;
        try {
            rosterLinks = await pullRosterLinks();
            rosterQuerySucceeded = true;
        } catch {
            rosterLinks = [];
            rosterQuerySucceeded = false;
        }

        const referencedIds = [
            ...new Set([
                ...events.map((remote) => remote.event.characterId),
                ...(rosterQuerySucceeded
                    ? rosterLinks.map((link) => link.characterId)
                    : []),
            ]),
        ];
        const isInitialPull = params.afterEventSeq === 0;

        const [referenced, allActive] = await Promise.all([
            pullCharactersByIds(referencedIds),
            isInitialPull
                ? pullAllActiveCharacters()
                : Promise.resolve<Row<"characters">[]>([]),
        ]);

        const deletedCharacterIds: string[] = [];
        const activeById = new Map<string, Row<"characters">>();
        for (const row of allActive) activeById.set(row.id, row);
        for (const row of referenced) {
            if (row.deleted_at !== null) {
                deletedCharacterIds.push(row.id);
            } else {
                activeById.set(row.id, row);
            }
        }

        const snapshots = await buildBundles([...activeById.values()]);

        const maxEventSeq = events.reduce(
            (max, remote) => Math.max(max, remote.seq),
            params.afterEventSeq
        );
        const maxRollSeq = rolls.reduce(
            (max, roll) => Math.max(max, roll.serverSeq ?? 0),
            params.afterRollSeq
        );

        return {
            events,
            rolls,
            snapshots,
            deletedCharacterIds,
            maxEventSeq,
            maxRollSeq,
            rosterLinks,
            rosterQuerySucceeded,
        };
    }

    /* ---------------------------------------------------------------------- */
    /* Character build upload                                                  */
    /* ---------------------------------------------------------------------- */

    async function upsertCharacterBuild(
        bundle: DehydratedCharacterBundle
    ): Promise<{ version: number }> {
        const { characterRow, inventoryRow, sessionStateRow } = bundle;
        const characterId = characterRow.id;
        const ownerId = characterRow.ownerId;
        const ownerOrNull = isUuid(ownerId) ? ownerId : null;

        // Server-owned counters (`version`, `last_seq`) are never uploaded.
        const selections: Record<string, unknown> = {
            ...characterRow.selections,
        };
        delete selections.inventory;
        delete selections.currency;

        const upsertedCharacter = unwrap(
            await client
                .from("characters")
                .upsert(
                    {
                        id: characterId,
                        owner_id: ownerId,
                        campaign_id: characterRow.campaignId,
                        schema_version: characterRow.schemaVersion,
                        character_type: characterRow.type,
                        system_key: characterRow.system,
                        language: characterRow.language,
                        name: characterRow.name,
                        base_stats: asJson(characterRow.baseStats),
                        selections: asJson(selections),
                        system_data: asJson(characterRow.systemData),
                        created_at: characterRow.createdAt,
                        updated_at: characterRow.updatedAt,
                        deleted_at: characterRow.deletedAt,
                    },
                    { onConflict: "id" }
                )
                .select("version")
                .single(),
            "characters"
        );

        const writeInventory = async () =>
            unwrap(
                await client.from("character_inventory").upsert(
                    {
                        character_id: characterId,
                        bag: asJson(inventoryRow.bag),
                        equipped: asJson(inventoryRow.equipped),
                        equipped_multi: asJson(inventoryRow.equippedMulti),
                        attuned: asJson(inventoryRow.attuned),
                        currency:
                            inventoryRow.currency === null
                                ? null
                                : asJson(inventoryRow.currency),
                    },
                    { onConflict: "character_id" }
                ),
                "character_inventory"
            );

        const writeSessionState = async () =>
            unwrap(
                await client.from("character_session_state").upsert(
                    {
                        character_id: characterId,
                        session_id: sessionStateRow.sessionId,
                        hp: sessionStateRow.hp,
                        temp_hp: sessionStateRow.tempHp,
                        exhaustion: sessionStateRow.exhaustion,
                        concentrating_on:
                            sessionStateRow.concentratingOn === null
                                ? null
                                : asJson(sessionStateRow.concentratingOn),
                        death_saves:
                            sessionStateRow.deathSaves === null
                                ? null
                                : asJson(sessionStateRow.deathSaves),
                        meta_points: asJson(sessionStateRow.metaPoints),
                    },
                    { onConflict: "character_id" }
                ),
                "character_session_state"
            );

        const writeResources = async () => {
            const rows = bundle.resourceRows.filter(
                (row) => row.resourceRef !== "hp"
            );
            if (rows.length > 0) {
                unwrap(
                    await client.from("character_resources").upsert(
                        rows.map((row) => ({
                            character_id: characterId,
                            resource_ref: row.resourceRef,
                            current_value: row.currentValue,
                        })),
                        { onConflict: "character_id,resource_ref" }
                    ),
                    "character_resources"
                );
            }
            const existing = unwrap(
                await client
                    .from("character_resources")
                    .select("resource_ref")
                    .eq("character_id", characterId),
                "character_resources"
            );
            const keep = new Set(rows.map((row) => row.resourceRef));
            const stale = existing
                .map((row) => row.resource_ref)
                .filter((ref) => !keep.has(ref));
            if (stale.length > 0) {
                unwrap(
                    await client
                        .from("character_resources")
                        .delete()
                        .eq("character_id", characterId)
                        .in("resource_ref", stale),
                    "character_resources"
                );
            }
        };

        const writeConditions = async () => {
            const rows = bundle.conditionRows;
            if (rows.length > 0) {
                unwrap(
                    await client.from("character_conditions").upsert(
                        rows.map((row) => ({
                            character_id: characterId,
                            condition_slug: row.conditionSlug,
                            // RLS only accepts `null` or the caller; guest /
                            // unknown authors collapse to the owner.
                            applied_by:
                                row.appliedBy === null ||
                                row.appliedBy === GUEST_NAMESPACE ||
                                !isUuid(row.appliedBy)
                                    ? ownerOrNull
                                    : row.appliedBy === ownerOrNull
                                      ? row.appliedBy
                                      : null,
                            created_at: row.createdAt,
                        })),
                        { onConflict: "character_id,condition_slug" }
                    ),
                    "character_conditions"
                );
            }
            const existing = unwrap(
                await client
                    .from("character_conditions")
                    .select("condition_slug")
                    .eq("character_id", characterId),
                "character_conditions"
            );
            const keep = new Set(rows.map((row) => row.conditionSlug));
            const stale = existing
                .map((row) => row.condition_slug)
                .filter((slug) => !keep.has(slug));
            if (stale.length > 0) {
                unwrap(
                    await client
                        .from("character_conditions")
                        .delete()
                        .eq("character_id", characterId)
                        .in("condition_slug", stale),
                    "character_conditions"
                );
            }
        };

        const writeNotes = async () => {
            // Only the owner's own notes are uploaded (RLS requires
            // `author_id = caller`); guest authors collapse to the owner.
            const rows = bundle.noteRows
                .map((row) => ({
                    row,
                    authorId:
                        row.authorId === GUEST_NAMESPACE || !isUuid(row.authorId)
                            ? ownerId
                            : row.authorId,
                }))
                .filter((entry) => entry.authorId === ownerId);
            if (rows.length === 0) return;
            unwrap(
                await client.from("character_notes").upsert(
                    rows.map(({ row, authorId }) => ({
                        character_id: characterId,
                        id: row.id,
                        author_id: authorId,
                        body: row.body,
                        visibility: row.visibility,
                        color: row.color,
                        created_at: row.createdAt,
                        updated_at: row.updatedAt,
                        deleted_at: row.deletedAt,
                    })),
                    { onConflict: "character_id,id" }
                ),
                "character_notes"
            );
        };

        await Promise.all([
            writeInventory(),
            writeSessionState(),
            writeResources(),
            writeConditions(),
            writeNotes(),
        ]);

        return { version: upsertedCharacter.version };
    }

    return {
        pushEvent,
        pushRoll,
        pullChangesSince,
        upsertCharacterBuild,
    };
}
