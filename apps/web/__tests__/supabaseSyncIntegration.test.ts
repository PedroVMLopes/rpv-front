/**
 * @jest-environment node
 */
/**
 * Real-Supabase integration tests (local Docker stack only): Auth, Postgres,
 * RLS, `apply_game_event`, the Supabase `SyncRemoteTransport` and the solo
 * workspace bootstrap, driven through the real `SyncEngine` + Dexie.
 *
 * Skipped gracefully when the local stack is unreachable (restricted
 * sandboxes) unless `RPV_REQUIRE_LOCAL_SUPABASE=1`, which forces the suite to
 * run (and fail loudly if the stack is down). It only targets loopback URLs
 * unless `RPV_ALLOW_REMOTE_SUPABASE_TESTS=1`, so a hosted project in
 * `.env.local` is never written to by `npm test`.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import {
    createClient,
    type SupabaseClient,
    type User,
} from "@supabase/supabase-js";
import { buildStoredCharacter } from "../lib/character/buildCharacter";
import type { StoredCharacter } from "../lib/character/storedCharacter";
import {
    commitLocalGameEvent,
    commitLocalRollLog,
    dehydrateStoredCharacter,
    getLocalDb,
    getOrCreateSyncMeta,
    loadHydratedCharacter,
    resetLocalDbRegistryForTests,
    updateSyncMeta,
    type RpvLocalDb,
} from "../lib/localDb";
import {
    createSyncEngine,
    createSyncStatusStore,
    type SyncEngine,
} from "../lib/sync/engine";
import type {
    GameEvent,
    GameEventOf,
    GameEventPayloadMap,
    GameEventType,
    RollLogEntry,
} from "../lib/sync/events";
import {
    bootstrapSoloWorkspace,
    createSupabaseSyncTransport,
    type SoloWorkspace,
} from "../lib/supabase";
import type { Database } from "../lib/supabase/database.types";

/* -------------------------------------------------------------------------- */
/* Environment + availability probe                                            */
/* -------------------------------------------------------------------------- */

function readEnvLocal(): Record<string, string> {
    const file = path.resolve(__dirname, "../.env.local");
    if (!existsSync(file)) return {};
    const values: Record<string, string> = {};
    for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
        const match = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
        if (!match || line.trimStart().startsWith("#")) continue;
        values[match[1]] = match[2].replace(/^['"]|['"]$/g, "");
    }
    return values;
}

const envLocal = readEnvLocal();
const SUPABASE_URL =
    process.env.NEXT_PUBLIC_SUPABASE_URL ??
    envLocal.NEXT_PUBLIC_SUPABASE_URL ??
    "http://127.0.0.1:54321";
const SUPABASE_KEY =
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??
    envLocal.NEXT_PUBLIC_SUPABASE_ANON_KEY ??
    "";

function isLoopbackUrl(url: string): boolean {
    try {
        const { hostname } = new URL(url);
        return (
            hostname === "localhost" ||
            hostname === "127.0.0.1" ||
            hostname === "[::1]" ||
            hostname === "::1"
        );
    } catch {
        return false;
    }
}

/**
 * This suite signs up real users and writes rows, so it must never run against
 * a hosted project just because `.env.local` points at one for manual testing.
 */
const REMOTE_ALLOWED = process.env.RPV_ALLOW_REMOTE_SUPABASE_TESTS === "1";

/** Synchronous probe so the suite can be `describe.skip`ped up front. */
function isLocalSupabaseReachable(): boolean {
    if (!SUPABASE_KEY) return false;
    if (!REMOTE_ALLOWED && !isLoopbackUrl(SUPABASE_URL)) return false;
    const script = `fetch(${JSON.stringify(
        `${SUPABASE_URL}/auth/v1/health`
    )}, { headers: { apikey: ${JSON.stringify(
        SUPABASE_KEY
    )} }, signal: AbortSignal.timeout(1500) })
        .then((r) => process.exit(r.ok ? 0 : 1))
        .catch(() => process.exit(1));`;
    const result = spawnSync(process.execPath, ["-e", script], {
        timeout: 5000,
    });
    return result.status === 0;
}

const REQUIRED =
    process.env.RPV_REQUIRE_LOCAL_SUPABASE === "1" &&
    (REMOTE_ALLOWED || isLoopbackUrl(SUPABASE_URL));
const REACHABLE = isLocalSupabaseReachable();
const describeLocal = REQUIRED || REACHABLE ? describe : describe.skip;

if (!REQUIRED && !REACHABLE) {
    console.warn(
        "[supabaseSyncIntegration] Local Supabase unreachable or not a loopback URL; skipping (set RPV_REQUIRE_LOCAL_SUPABASE=1 to require it)."
    );
}

/* -------------------------------------------------------------------------- */
/* Helpers                                                                     */
/* -------------------------------------------------------------------------- */

const RUN_ID = Math.random().toString(36).slice(2, 10);

type TestClient = SupabaseClient<Database>;

function newClient(): TestClient {
    return createClient<Database>(SUPABASE_URL, SUPABASE_KEY, {
        auth: {
            persistSession: false,
            autoRefreshToken: false,
            detectSessionInUrl: false,
        },
    });
}

interface TestUser {
    client: TestClient;
    user: User;
    workspace: SoloWorkspace;
}

async function signUpUser(label: string): Promise<{
    client: TestClient;
    user: User;
}> {
    const client = newClient();
    const { data, error } = await client.auth.signUp({
        email: `it-${label}-${RUN_ID}@example.test`,
        password: "integration-pass-123",
        options: { data: { display_name: `Tester ${label}` } },
    });
    if (error || !data.user || !data.session) {
        throw new Error(
            `signUp failed for ${label}: ${error?.message ?? "no session (email confirmations enabled?)"}`
        );
    }
    return { client, user: data.user };
}

async function createBootstrappedUser(label: string): Promise<TestUser> {
    const { client, user } = await signUpUser(label);
    const workspace = await bootstrapSoloWorkspace({
        user,
        client,
        db: getLocalDb(`${user.id}:bootstrap`),
        isOnline: () => true,
    });
    return { client, user, workspace };
}

const ATTRIBUTES = [
    "strength",
    "dexterity",
    "constitution",
    "intelligence",
    "wisdom",
    "charisma",
].map((name) => ({ name, value: name === "constitution" ? 14 : 10 }));

function makeCharacter(id: string, name = "Lyra"): StoredCharacter {
    return buildStoredCharacter({
        id,
        type: "player",
        system: "dnd",
        locale: "en",
        formData: {
            name,
            ac: 14,
            attributes: ATTRIBUTES,
            characterClass: "wizard",
            race: "human",
            level: 3,
            language: "en",
        },
    });
}

interface Device {
    name: string;
    db: RpvLocalDb;
    engine: SyncEngine;
    statusStore: ReturnType<typeof createSyncStatusStore>;
    ctx: TestUser;
}

async function createDevice(ctx: TestUser, name: string): Promise<Device> {
    const db = getLocalDb(`${ctx.user.id}:${name}`);
    await db.open();
    await getOrCreateSyncMeta(db);
    await updateSyncMeta(db, {
        defaultCampaignId: ctx.workspace.campaignId,
        defaultSessionId: ctx.workspace.sessionId,
    });
    const statusStore = createSyncStatusStore("online");
    const engine = createSyncEngine({
        db,
        transport: createSupabaseSyncTransport({ client: ctx.client }),
        statusStore,
        isOnline: () => true,
        scheduleTimer: () => setTimeout(() => undefined, 0),
        clearTimer: (handle) => clearTimeout(handle),
    });
    return { name, db, engine, statusStore, ctx };
}

function makeEvent<T extends GameEventType>(
    device: Device,
    characterId: string,
    type: T,
    payload: GameEventPayloadMap[T],
    overrides: Partial<Omit<GameEventOf<T>, "type" | "payload">> = {}
): GameEventOf<T> {
    return {
        id: crypto.randomUUID(),
        campaignId: device.ctx.workspace.campaignId,
        sessionId: device.ctx.workspace.sessionId,
        characterId,
        actorId: device.ctx.user.id,
        deviceId: `device-${device.name}`,
        baseVersion: 1,
        clientCreatedAt: new Date().toISOString(),
        type,
        payload,
        ...overrides,
    };
}

async function commit<T extends GameEventType>(
    device: Device,
    characterId: string,
    type: T,
    payload: GameEventPayloadMap[T],
    overrides: Partial<Omit<GameEventOf<T>, "type" | "payload">> = {}
) {
    const event = makeEvent(device, characterId, type, payload, overrides);
    const result = await commitLocalGameEvent(device.db, {
        event: event as unknown as GameEvent,
    });
    expect(result.status).toBe("applied");
    return result;
}

function createCharacterPayload(
    character: StoredCharacter
): GameEventPayloadMap["CHARACTER_CREATED"] {
    return {
        characterType: character.type,
        system: character.system,
        locale: character.language,
        formData: {},
        snapshot: character,
    };
}

/* -------------------------------------------------------------------------- */
/* Suite                                                                       */
/* -------------------------------------------------------------------------- */

describeLocal("Supabase sync (real local Auth + Postgres)", () => {
    jest.setTimeout(60_000);

    let alice: TestUser;
    let bob: TestUser;
    let characterId: string;
    let noteId: string;
    let device1: Device;
    let device2: Device;
    const clients: TestClient[] = [];

    beforeAll(async () => {
        alice = await createBootstrappedUser("alice");
        bob = await createBootstrappedUser("bob");
        clients.push(alice.client, bob.client);
    });

    afterAll(async () => {
        device1?.engine.dispose();
        device2?.engine.dispose();
        await Promise.all(
            clients.map(async (client) => {
                await client.removeAllChannels();
                await client.auth.signOut({ scope: "local" });
            })
        );
        resetLocalDbRegistryForTests();
    });

    it("signs up through GoTrue and bootstraps a solo workspace", async () => {
        expect(alice.workspace.created).toBe(true);
        expect(alice.workspace.fromCache).toBe(false);
        expect(alice.workspace.profileId).toBe(alice.user.id);
        expect(alice.workspace.displayName).toBe("Tester alice");

        const cached = await getOrCreateSyncMeta(
            getLocalDb(`${alice.user.id}:bootstrap`)
        );
        expect(cached.defaultCampaignId).toBe(alice.workspace.campaignId);
        expect(cached.defaultSessionId).toBe(alice.workspace.sessionId);
    });

    it("keeps concurrent bootstraps idempotent (single solo campaign/session)", async () => {
        const db = getLocalDb(`${alice.user.id}:concurrent`);
        const results = await Promise.all(
            Array.from({ length: 6 }, () =>
                bootstrapSoloWorkspace({
                    user: alice.user,
                    client: alice.client,
                    db,
                    displayName: "",
                    isOnline: () => true,
                })
            )
        );

        for (const result of results) {
            expect(result.campaignId).toBe(alice.workspace.campaignId);
            expect(result.sessionId).toBe(alice.workspace.sessionId);
            expect(result.created).toBe(false);
            expect(result.displayName).toBe("Tester alice");
        }

        const campaigns = await alice.client
            .from("campaigns")
            .select("id")
            .eq("is_solo", true)
            .is("deleted_at", null);
        expect(campaigns.error).toBeNull();
        expect(campaigns.data).toHaveLength(1);

        const members = await alice.client
            .from("session_members")
            .select("role")
            .eq("session_id", alice.workspace.sessionId)
            .eq("user_id", alice.user.id);
        expect(members.data).toEqual([{ role: "gm" }]);
    });

    it("converges Device 1 -> Postgres -> Device 2 (character, vitality, resource, condition, note, roll)", async () => {
        characterId = `it-char-${RUN_ID}`;
        noteId = `it-note-${RUN_ID}`;
        device1 = await createDevice(alice, "d1");
        device2 = await createDevice(alice, "d2");

        const character = makeCharacter(characterId);
        await commit(
            device1,
            characterId,
            "CHARACTER_CREATED",
            createCharacterPayload(character)
        );
        await commit(device1, characterId, "VITALITY_DAMAGE", { amount: 3 });
        await commit(device1, characterId, "RESOURCE_DELTA", {
            ref: "spell-slots-1",
            delta: -1,
        });
        await commit(device1, characterId, "CONDITION_ADDED", {
            slug: "poisoned",
        });
        const now = new Date().toISOString();
        await commit(device1, characterId, "NOTE_UPSERTED", {
            note: {
                id: noteId,
                body: "Remember the key",
                createdAt: now,
                updatedAt: now,
                visibility: "private",
            },
        });

        const roll: RollLogEntry = {
            id: crypto.randomUUID(),
            campaignId: alice.workspace.campaignId,
            sessionId: alice.workspace.sessionId,
            characterId,
            actorId: alice.user.id,
            deviceId: "device-d1",
            rollKind: "check",
            label: "Perception",
            payload: {
                notation: "1d20+3",
                dice: [{ sides: 20, result: 14, kept: true }],
                total: 17,
            },
            rolledOffline: false,
            visibility: "party",
            clientCreatedAt: new Date().toISOString(),
        };
        await commitLocalRollLog(device1.db, roll);

        const cycle1 = await device1.engine.syncNow({ ignoreBackoff: true });
        expect(cycle1.push?.pushedEvents).toBe(5);
        expect(cycle1.push?.pushedRolls).toBe(1);
        expect(cycle1.push?.failedPermanent).toBe(0);
        expect(await device1.db.outbox.count()).toBe(0);

        const cycle2 = await device2.engine.syncNow({ ignoreBackoff: true });
        expect(cycle2.pull?.stoppedByError).toBe(false);
        expect(cycle2.pull?.appliedSnapshots).toBeGreaterThanOrEqual(1);

        const onDevice1 = await loadHydratedCharacter(device1.db, characterId);
        const onDevice2 = await loadHydratedCharacter(device2.db, characterId);
        expect(onDevice1).not.toBeNull();
        expect(onDevice2).not.toBeNull();

        expect(onDevice2?.name).toBe("Lyra");
        expect(onDevice2?.resources.hp).toBe(onDevice1?.resources.hp);
        expect(onDevice2?.resources.hp).toBe(
            (character.resources.hp as number) - 3
        );
        expect(onDevice2?.resources["spell-slots-1"]).toBe(
            onDevice1?.resources["spell-slots-1"]
        );
        expect(onDevice2?.resources["spell-slots-1"]).toBe(
            (character.resources["spell-slots-1"] as number) - 1
        );
        expect(onDevice2?.session?.activeConditions).toEqual(["poisoned"]);
        expect(onDevice2?.notes?.map((n) => n.id)).toEqual([noteId]);
        expect(onDevice2?.notes?.[0].body).toBe("Remember the key");
        expect(onDevice2?.notes?.[0].visibility).toBe("private");

        const rolls = await device2.db.rollLogs.toArray();
        expect(rolls.map((r) => r.id)).toContain(roll.id);
        expect(rolls.find((r) => r.id === roll.id)?.seq).toEqual(
            expect.any(Number)
        );

        const meta = await getOrCreateSyncMeta(device2.db);
        expect(meta.lastPulledEventSeq).toBeGreaterThan(0);
        expect(meta.lastPulledRollSeq).toBeGreaterThan(0);

        // Duplicate delivery is idempotent on the server.
        const transport = createSupabaseSyncTransport({ client: alice.client });
        const [createdEvent] = await device1.db.localEvents
            .where("characterId")
            .equals(characterId)
            .toArray();
        const duplicate = await transport.pushEvent({
            ...createdEvent,
        });
        expect(duplicate.status).toBe("duplicate");
        const duplicateRoll = await transport.pushRoll(roll);
        expect(duplicateRoll.status).toBe("duplicate");
    });

    it("detects a real Postgres optimistic note conflict and keeps a private copy", async () => {
        // Both devices know note v1. Device 1 edits it first (-> v2).
        await commit(
            device1,
            characterId,
            "NOTE_UPSERTED",
            {
                note: {
                    id: noteId,
                    body: "Device 1 edit",
                    createdAt: new Date().toISOString(),
                    updatedAt: new Date().toISOString(),
                    visibility: "private",
                },
                baseVersion: 1,
            },
            { baseVersion: 1 }
        );
        await device1.engine.syncNow({ ignoreBackoff: true });

        // Device 2 edits the stale v1 note and pushes -> Postgres conflict.
        await commit(
            device2,
            characterId,
            "NOTE_UPSERTED",
            {
                note: {
                    id: noteId,
                    body: "Device 2 stale edit",
                    createdAt: new Date().toISOString(),
                    updatedAt: new Date().toISOString(),
                    visibility: "private",
                },
                baseVersion: 1,
            },
            { baseVersion: 1 }
        );
        const cycle = await device2.engine.push({ ignoreBackoff: true });
        expect(cycle.push?.conflicts).toBe(1);

        const conflicts = device2.statusStore.getState().conflicts;
        expect(conflicts).toHaveLength(1);
        expect(conflicts[0]).toMatchObject({
            kind: "note_conflict",
            noteId,
            localBody: "Device 2 stale edit",
            serverBody: "Device 1 edit",
        });

        const adopted = await device2.db.notes.get([characterId, noteId]);
        expect(adopted?.body).toBe("Device 1 edit");
        expect(adopted?.version).toBe(conflicts[0].serverVersion);
        const copy = await device2.db.notes.get([
            characterId,
            conflicts[0].conflictCopyNoteId,
        ]);
        expect(copy?.body).toBe("Device 2 stale edit");
        expect(copy?.visibility).toBe("private");

        // The private copy syncs and stays private to its author.
        await device2.engine.syncNow({ ignoreBackoff: true });
        const stored = await alice.client
            .from("character_notes")
            .select("id, visibility, version")
            .eq("character_id", characterId)
            .eq("id", conflicts[0].conflictCopyNoteId);
        expect(stored.data).toEqual([
            expect.objectContaining({ visibility: "private" }),
        ]);
    });

    it("isolates user B (RLS): no reads, no pulls, permanent push rejection", async () => {
        const campaigns = await bob.client
            .from("campaigns")
            .select("id")
            .eq("id", alice.workspace.campaignId);
        expect(campaigns.data).toEqual([]);

        const aliceChars = await bob.client
            .from("characters")
            .select("id")
            .eq("id", characterId);
        expect(aliceChars.data).toEqual([]);

        const transportB = createSupabaseSyncTransport({ client: bob.client });
        const pulled = await transportB.pullChangesSince({
            afterEventSeq: 0,
            afterRollSeq: 0,
        });
        expect(pulled.snapshots).toEqual([]);
        expect(pulled.events).toEqual([]);
        expect(pulled.rolls).toEqual([]);
        expect(pulled.maxEventSeq).toBe(0);

        const device = await createDevice(bob, "d1");
        const foreign = makeEvent(device, characterId, "VITALITY_DAMAGE", {
            amount: 1,
        });
        await expect(transportB.pushEvent(foreign)).rejects.toMatchObject({
            name: "SyncTransportError",
            code: "42501",
            retryable: false,
        });
        device.engine.dispose();

        expect(bob.workspace.campaignId).not.toBe(alice.workspace.campaignId);
        expect(bob.workspace.sessionId).not.toBe(alice.workspace.sessionId);
    });

    it("pulls incrementally with keyset pagination (page size 2) and tombstoned notes", async () => {
        const transport = createSupabaseSyncTransport({
            client: alice.client,
            pageSize: 2,
            chunkSize: 1,
        });

        const full = await transport.pullChangesSince({
            afterEventSeq: 0,
            afterRollSeq: 0,
        });
        expect(full.events.length).toBeGreaterThan(2);
        const seqs = full.events.map((e) => e.seq);
        expect([...seqs].sort((a, b) => a - b)).toEqual(seqs);
        expect(new Set(seqs).size).toBe(seqs.length);
        expect(full.maxEventSeq).toBe(seqs[seqs.length - 1]);
        expect(
            full.snapshots.some((s) => s.characterRow.id === characterId)
        ).toBe(true);

        // Incremental pull after the second event only returns the tail.
        const tail = await transport.pullChangesSince({
            afterEventSeq: seqs[1],
            afterRollSeq: full.maxRollSeq,
        });
        expect(tail.events.map((e) => e.seq)).toEqual(seqs.slice(2));
        expect(tail.rolls).toEqual([]);

        // Tombstone a note through the RPC and read it back.
        const device = device1;
        await commit(device, characterId, "NOTE_DELETED", {
            noteId,
            deletedAt: new Date().toISOString(),
        });
        await device.engine.syncNow({ ignoreBackoff: true });

        const afterDelete = await transport.pullChangesSince({
            afterEventSeq: full.maxEventSeq,
            afterRollSeq: full.maxRollSeq,
        });
        const snapshot = afterDelete.snapshots.find(
            (s) => s.characterRow.id === characterId
        );
        const tombstone = snapshot?.noteRows.find((n) => n.id === noteId);
        expect(tombstone?.deletedAt).not.toBeNull();
        expect(afterDelete.deletedCharacterIds).toEqual([]);
    });

    it("upserts a character build directly (upsertCharacterBuild) and prunes stale child rows", async () => {
        const transport = createSupabaseSyncTransport({ client: alice.client });
        const buildId = `it-build-${RUN_ID}`;
        const now = new Date().toISOString();
        const character = makeCharacter(buildId, "Upserted");

        const first = dehydrateStoredCharacter(character, {
            ownerId: alice.user.id,
            actorId: alice.user.id,
            now,
            campaignId: alice.workspace.campaignId,
            sessionId: alice.workspace.sessionId,
        });
        first.resourceRows.push({
            characterId: buildId,
            resourceRef: "custom-pool",
            currentValue: 2,
            updatedAt: now,
        });
        first.conditionRows.push({
            characterId: buildId,
            conditionSlug: "blessed",
            appliedBy: "guest",
            createdAt: now,
        });
        first.noteRows.push({
            characterId: buildId,
            id: "note-1",
            authorId: "guest",
            body: "From guest",
            visibility: "private",
            color: null,
            version: 1,
            createdAt: now,
            updatedAt: now,
            deletedAt: null,
        });

        const result = await transport.upsertCharacterBuild(first);
        expect(result.version).toBeGreaterThanOrEqual(1);

        const pulled = await transport.pullChangesSince({
            afterEventSeq: 0,
            afterRollSeq: 0,
        });
        const bundle = pulled.snapshots.find(
            (s) => s.characterRow.id === buildId
        );
        expect(bundle).toBeDefined();
        expect(bundle?.characterRow.name).toBe("Upserted");
        expect(bundle?.characterRow.ownerId).toBe(alice.user.id);
        expect(bundle?.characterRow.campaignId).toBe(
            alice.workspace.campaignId
        );
        expect(
            bundle?.characterRow.selections as Record<string, unknown>
        ).not.toHaveProperty("inventory");
        expect(bundle?.resourceRows.map((r) => r.resourceRef)).toContain(
            "custom-pool"
        );
        expect(bundle?.resourceRows.map((r) => r.resourceRef)).not.toContain(
            "hp"
        );
        expect(bundle?.conditionRows).toEqual([
            expect.objectContaining({
                conditionSlug: "blessed",
                appliedBy: alice.user.id,
            }),
        ]);
        expect(bundle?.noteRows).toEqual([
            expect.objectContaining({
                id: "note-1",
                authorId: alice.user.id,
                body: "From guest",
            }),
        ]);
        expect(bundle?.sessionStateRow.hp).toBe(first.sessionStateRow.hp);

        // Second upload drops the custom resource + condition and renames.
        const second = {
            ...first,
            characterRow: { ...first.characterRow, name: "Renamed" },
            resourceRows: first.resourceRows.filter(
                (r) => r.resourceRef !== "custom-pool"
            ),
            conditionRows: [],
        };
        await transport.upsertCharacterBuild(second);
        const repulled = await transport.pullChangesSince({
            afterEventSeq: 0,
            afterRollSeq: 0,
        });
        const updated = repulled.snapshots.find(
            (s) => s.characterRow.id === buildId
        );
        expect(updated?.characterRow.name).toBe("Renamed");
        expect(updated?.resourceRows.map((r) => r.resourceRef)).not.toContain(
            "custom-pool"
        );
        expect(updated?.conditionRows).toEqual([]);

        // Bob still cannot see it.
        const bobPull = await createSupabaseSyncTransport({
            client: bob.client,
        }).pullChangesSince({ afterEventSeq: 0, afterRollSeq: 0 });
        expect(
            bobPull.snapshots.some((s) => s.characterRow.id === buildId)
        ).toBe(false);
    });
});
