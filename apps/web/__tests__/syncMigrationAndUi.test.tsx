/**
 * @jest-environment jsdom
 *
 * Etapa 6 — legacy `localStorage` backfill, guest → account adoption,
 * persistent storage request and the minimal P0 sync UI (SyncStatusBadge,
 * Undo button + descriptive toast).
 */
import "fake-indexeddb/auto";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import type { Session, User } from "@supabase/supabase-js";
import { PlayerSheetHeader } from "../components/characters/PlayerSheet/PlayerSheetHeader";
import { SyncStatusBadge } from "../components/sync/SyncStatusBadge";
import Navbar from "../components/layout/Navbar";
import { buildStoredCharacter } from "../lib/character/buildCharacter";
import type { StoredCharacter } from "../lib/character/storedCharacter";
import { contentRepo } from "../lib/content/contentRepository";
import {
    GUEST_NAMESPACE,
    commitLocalRollLog,
    dehydrateStoredCharacter,
    deleteLocalDbForTests,
    getLocalDb,
    getPendingOutboxItems,
    loadAllHydratedCharacters,
    replaceCharacterSnapshot,
    requestPersistentBrowserStorage,
    resetLocalDbRegistryForTests,
    resetStoragePersistenceForTests,
    type RpvLocalDb,
} from "../lib/localDb";
import {
    SyncTransportError,
    createSyncEngine,
    createSyncStatusStore,
    type PullChangesResult,
    type PushEventResult,
    type PushRollResult,
    type SyncRemoteTransport,
} from "../lib/sync/engine";
import {
    UNDOABLE_EVENT_TYPES,
    describeUndoEvent,
    projectGameEvent,
    type GameEvent,
    type RollLogEntry,
} from "../lib/sync/events";
import {
    LEGACY_LOCAL_STORAGE_KEY,
    LEGACY_MIGRATION_MARKER_KEY,
    adoptGuestCharactersOnSignIn,
    migrateLegacyLocalStorage,
} from "../lib/sync/migration";
import type { SupabaseBrowserClient } from "../lib/supabase/client";
import { getSupabaseBrowserClient } from "../lib/supabase/client";
import { isSupabaseConfigured } from "../lib/supabase/env";
import {
    resetCharacterSyncRuntimeForTests,
    useCharacterStore,
} from "../store/useCharacterStore";
import {
    installDefaultAuthMigrationHooks,
    resetAuthStoreForTests,
    useAuthStore,
} from "../store/useAuthStore";
import { useContentLocale } from "../store/useContentLocale";
import { useSyncStatusStore } from "../store/useSyncStatusStore";
import enMessages from "../messages/en.json";
import ptBrMessages from "../messages/pt-BR.json";

/* -------------------------------------------------------------------------- */
/* Module mocks                                                                */
/* -------------------------------------------------------------------------- */

const toastSuccessMock = jest.fn();
jest.mock("sonner", () => ({
    toast: Object.assign(jest.fn(), {
        success: (...args: unknown[]) => toastSuccessMock(...args),
    }),
}));

jest.mock("next/navigation", () => ({
    usePathname: () => "/",
    useParams: () => ({}),
}));

jest.mock("../lib/supabase/env", () => {
    const actual = jest.requireActual("../lib/supabase/env");
    return { ...actual, isSupabaseConfigured: jest.fn(() => false) };
});
jest.mock("../lib/supabase/client", () => {
    const actual = jest.requireActual("../lib/supabase/client");
    return { ...actual, getSupabaseBrowserClient: jest.fn() };
});
jest.mock("../lib/supabase/bootstrapSoloWorkspace", () => {
    const actual = jest.requireActual("../lib/supabase/bootstrapSoloWorkspace");
    return { ...actual, bootstrapSoloWorkspace: jest.fn() };
});
jest.mock("../lib/supabase/realtimeSession", () => {
    const actual = jest.requireActual("../lib/supabase/realtimeSession");
    return { ...actual, startRealtimeSession: jest.fn() };
});
jest.mock("../lib/supabase/syncTransport", () => {
    const actual = jest.requireActual("../lib/supabase/syncTransport");
    return { ...actual, createSupabaseSyncTransport: jest.fn() };
});

const isConfiguredMock = isSupabaseConfigured as jest.Mock;
const getClientMock = getSupabaseBrowserClient as jest.Mock;
const bootstrapMock = jest.requireMock(
    "../lib/supabase/bootstrapSoloWorkspace"
).bootstrapSoloWorkspace as jest.Mock;
const startRealtimeMock = jest.requireMock("../lib/supabase/realtimeSession")
    .startRealtimeSession as jest.Mock;
const createTransportMock = jest.requireMock("../lib/supabase/syncTransport")
    .createSupabaseSyncTransport as jest.Mock;

/* -------------------------------------------------------------------------- */
/* Fixtures                                                                    */
/* -------------------------------------------------------------------------- */

const USER_ID = "44444444-4444-4444-8444-444444444444";
const CAMPAIGN_ID = "55555555-5555-4555-8555-555555555555";
const SESSION_ID = "66666666-6666-4666-8666-666666666666";
const T0 = "2026-02-01T00:00:00.000Z";

const ATTRIBUTES = [
    "strength",
    "dexterity",
    "constitution",
    "intelligence",
    "wisdom",
    "charisma",
].map((name) => ({ name, value: name === "constitution" ? 14 : 10 }));

const WIZARD_FORM = {
    name: "Lyra",
    ac: 12,
    race: "elf",
    characterClass: "wizard",
    background: "sage",
    level: 2,
    attributes: ATTRIBUTES,
};

function makeCharacter(id: string, name = "Lyra"): StoredCharacter {
    return buildStoredCharacter({
        id,
        type: "player",
        system: "dnd",
        locale: "en",
        formData: { ...WIZARD_FORM, name, language: "en" },
    });
}

/** A damaged pt-BR character with notes + session, as persisted pre-Dexie. */
function makeLegacyCharacter(id: string, name: string): StoredCharacter {
    const base = makeCharacter(id, name);
    return {
        ...base,
        language: "pt-BR",
        resources: { ...base.resources, hp: 0 },
        notes: [
            {
                id: `${id}-note`,
                body: "Nota do jogador",
                createdAt: "2026-01-02T10:00:00.000Z",
                updatedAt: "2026-01-02T10:00:00.000Z",
                visibility: "private",
            },
        ],
        session: { activeConditions: ["poisoned"], tempHp: 2 },
    };
}

function setLegacyStorage(payload: unknown): string {
    const raw = typeof payload === "string" ? payload : JSON.stringify(payload);
    localStorage.setItem(LEGACY_LOCAL_STORAGE_KEY, raw);
    return raw;
}

function makeRoll(
    id: string,
    characterId: string | null,
    overrides: Partial<RollLogEntry> = {}
): RollLogEntry {
    return {
        id,
        campaignId: null,
        sessionId: null,
        characterId,
        actorId: GUEST_NAMESPACE,
        deviceId: "guest-device",
        rollKind: "check",
        label: "Perception",
        payload: {
            notation: "1d20+3",
            dice: [{ sides: 20, result: 14, kept: true }],
            total: 17,
        },
        rolledOffline: true,
        visibility: "party",
        clientCreatedAt: T0,
        ...overrides,
    };
}

async function seedGuestCharacter(
    db: RpvLocalDb,
    character: StoredCharacter
): Promise<void> {
    await replaceCharacterSnapshot(
        db,
        dehydrateStoredCharacter(character, {
            ownerId: GUEST_NAMESPACE,
            actorId: GUEST_NAMESPACE,
            now: T0,
        })
    );
}

/** A guest character with notes, conditions, resources, bag and wallet. */
function makeRichGuestCharacter(id: string): StoredCharacter {
    const base = makeCharacter(id, "Rich Hero");
    return {
        ...base,
        resources: { ...base.resources, hp: 5, "spell-slots-1": 1 },
        notes: [
            {
                id: `${id}-note`,
                body: "Remember the key",
                createdAt: "2026-01-03T10:00:00.000Z",
                updatedAt: "2026-01-03T10:00:00.000Z",
                visibility: "private",
            },
        ],
        session: { activeConditions: ["poisoned"], tempHp: 3, exhaustion: 1 },
        selections: {
            ...base.selections,
            inventory: {
                ...base.selections.inventory,
                bag: [
                    ...base.selections.inventory.bag,
                    { slug: "srd_potion-of-healing", quantity: 2 },
                ],
            },
            currency: { gp: 77 },
        },
    };
}

/* -------------------------------------------------------------------------- */
/* Minimal in-memory MockRemoteServer                                          */
/* -------------------------------------------------------------------------- */

class MockRemoteServer implements SyncRemoteTransport {
    readonly events: GameEvent[] = [];
    readonly rolls: RollLogEntry[] = [];
    private readonly characters = new Map<string, StoredCharacter>();
    private readonly seen = new Map<string, number>();

    getCharacter(id: string): StoredCharacter | null {
        return this.characters.get(id) ?? null;
    }

    async pushEvent(event: GameEvent): Promise<PushEventResult> {
        const dup = this.seen.get(event.id);
        if (dup !== undefined) {
            return { status: "duplicate", seq: dup, version: 1 };
        }
        const projected = projectGameEvent(
            this.characters.get(event.characterId) ?? null,
            event
        );
        if (!projected.applied && projected.status === "rejected") {
            throw new SyncTransportError(projected.reason ?? "rejected", {
                code: "22023",
            });
        }
        if (projected.character) {
            this.characters.set(event.characterId, projected.character);
        }
        this.events.push(event);
        const seq = this.events.length;
        this.seen.set(event.id, seq);
        return { status: "applied", seq, version: 1 };
    }

    async pushRoll(entry: RollLogEntry): Promise<PushRollResult> {
        const dup = this.seen.get(entry.id);
        if (dup !== undefined) return { status: "duplicate", seq: dup };
        this.rolls.push(entry);
        const seq = this.rolls.length;
        this.seen.set(entry.id, seq);
        return { status: "applied", seq };
    }

    async pullChangesSince(): Promise<PullChangesResult> {
        return {
            events: [],
            rolls: [],
            snapshots: [],
            deletedCharacterIds: [],
            maxEventSeq: 0,
            maxRollSeq: 0,
        };
    }
}

/* -------------------------------------------------------------------------- */
/* Shared lifecycle                                                            */
/* -------------------------------------------------------------------------- */

async function cleanAll(): Promise<void> {
    resetAuthStoreForTests();
    await resetCharacterSyncRuntimeForTests();
    resetLocalDbRegistryForTests();
    await deleteLocalDbForTests(GUEST_NAMESPACE);
    await deleteLocalDbForTests(USER_ID);
    localStorage.clear();
    resetStoragePersistenceForTests();
    Object.defineProperty(window.navigator, "storage", {
        configurable: true,
        value: undefined,
    });
    useSyncStatusStore.getState().reset("guest");
    useContentLocale.setState({ contentLocale: "en" });
    toastSuccessMock.mockReset();
}

beforeEach(async () => {
    isConfiguredMock.mockReset().mockReturnValue(false);
    getClientMock.mockReset();
    bootstrapMock.mockReset();
    startRealtimeMock.mockReset();
    createTransportMock.mockReset();
    await cleanAll();
});

afterEach(async () => {
    await cleanAll();
});

/* -------------------------------------------------------------------------- */
/* 1. migrateLegacyLocalStorage                                                */
/* -------------------------------------------------------------------------- */

describe("migrateLegacyLocalStorage", () => {
    it("imports a Zustand envelope preserving language, 0 HP, notes, session and the raw payload", async () => {
        const raw = setLegacyStorage({
            state: {
                characters: [
                    makeLegacyCharacter("legacy-a", "Aria"),
                    makeLegacyCharacter("legacy-b", "Borin"),
                ],
            },
            version: 0,
        });
        const db = getLocalDb(GUEST_NAMESPACE);

        const result = await migrateLegacyLocalStorage(db, { now: T0 });

        expect(result).toEqual({
            status: "migrated",
            migratedCount: 2,
            skippedCount: 0,
            migratedIds: ["legacy-a", "legacy-b"],
        });

        const hydrated = await loadAllHydratedCharacters(db);
        expect(hydrated.map((c) => c.name)).toEqual(["Aria", "Borin"]);
        for (const character of hydrated) {
            expect(character.language).toBe("pt-BR");
            expect(character.resources.hp).toBe(0);
            expect(character.notes?.map((n) => n.body)).toEqual([
                "Nota do jogador",
            ]);
            expect(character.session?.activeConditions).toEqual(["poisoned"]);
            expect(character.session?.tempHp).toBe(2);
        }

        // Guest namespace: lifecycle barrier per character, never an outbox.
        const events = await db.localEvents.toArray();
        expect(events.map((e) => e.type)).toEqual([
            "CHARACTER_CREATED",
            "CHARACTER_CREATED",
        ]);
        expect(await db.outbox.count()).toBe(0);
        expect((await db.syncMeta.get("meta"))?.legacyMigratedAt).toBe(T0);

        // Rollback safety: legacy payload untouched, marker added separately.
        expect(localStorage.getItem(LEGACY_LOCAL_STORAGE_KEY)).toBe(raw);
        expect(localStorage.getItem(LEGACY_MIGRATION_MARKER_KEY)).toBe(T0);
    });

    it.each([
        ["raw array", (chars: StoredCharacter[]) => chars],
        ["{ characters } object", (chars: StoredCharacter[]) => ({ characters: chars })],
    ])("accepts the %s shape", async (_label, wrap) => {
        setLegacyStorage(wrap([makeCharacter("shape-1", "Shapely")]));
        const db = getLocalDb(GUEST_NAMESPACE);

        const result = await migrateLegacyLocalStorage(db);

        expect(result.status).toBe("migrated");
        expect(result.migratedIds).toEqual(["shape-1"]);
        expect((await loadAllHydratedCharacters(db))[0].name).toBe("Shapely");
    });

    it("is idempotent: markers, existing ids and tombstones are never re-imported", async () => {
        const raw = setLegacyStorage([makeLegacyCharacter("idem-1", "Idem")]);
        const db = getLocalDb(GUEST_NAMESPACE);

        await migrateLegacyLocalStorage(db, { now: T0 });
        const again = await migrateLegacyLocalStorage(db);
        expect(again).toEqual({
            status: "already_migrated",
            migratedCount: 0,
            skippedCount: 0,
            migratedIds: [],
        });
        expect(await db.characters.count()).toBe(1);

        // `force` re-reads the payload but skips the id that already exists.
        const forced = await migrateLegacyLocalStorage(db, { force: true });
        expect(forced).toMatchObject({
            status: "migrated",
            migratedCount: 0,
            skippedCount: 1,
        });
        expect(await db.localEvents.count()).toBe(1);

        // Even with every marker cleared and the character tombstoned.
        await db.characters.update("idem-1", { deletedAt: T0 });
        await db.syncMeta.clear();
        localStorage.removeItem(LEGACY_MIGRATION_MARKER_KEY);
        const afterWipe = await migrateLegacyLocalStorage(db);
        expect(afterWipe).toMatchObject({ migratedCount: 0, skippedCount: 1 });
        expect((await db.characters.get("idem-1"))?.deletedAt).toBe(T0);
        expect(await loadAllHydratedCharacters(db)).toHaveLength(0);
        expect(localStorage.getItem(LEGACY_LOCAL_STORAGE_KEY)).toBe(raw);
    });

    it("reports empty storage and stamps the guard", async () => {
        const db = getLocalDb(GUEST_NAMESPACE);

        const result = await migrateLegacyLocalStorage(db, { now: T0 });

        expect(result.status).toBe("empty");
        expect((await db.syncMeta.get("meta"))?.legacyMigratedAt).toBe(T0);
        expect(
            (await migrateLegacyLocalStorage(db)).status
        ).toBe("already_migrated");
    });

    it("survives corrupt JSON without throwing and never re-parses it", async () => {
        const raw = setLegacyStorage("{not valid json");
        const db = getLocalDb(GUEST_NAMESPACE);

        const result = await migrateLegacyLocalStorage(db, { now: T0 });

        expect(result).toEqual({
            status: "corrupt",
            migratedCount: 0,
            skippedCount: 0,
            migratedIds: [],
        });
        expect((await db.syncMeta.get("meta"))?.legacyMigratedAt).toBe(T0);
        expect(localStorage.getItem(LEGACY_MIGRATION_MARKER_KEY)).toBe(T0);
        expect(localStorage.getItem(LEGACY_LOCAL_STORAGE_KEY)).toBe(raw);
        expect((await migrateLegacyLocalStorage(db)).status).toBe(
            "already_migrated"
        );
        expect(await db.characters.count()).toBe(0);
    });

    it("skips invalid and unknown-system entries without aborting valid siblings", async () => {
        setLegacyStorage({
            state: {
                characters: [
                    null,
                    "nope",
                    { name: "No id", system: "dnd" },
                    { ...makeCharacter("alien-1", "Alien"), system: "not-a-system" },
                    makeCharacter("valid-1", "Valid"),
                ],
            },
        });
        const db = getLocalDb(GUEST_NAMESPACE);

        const result = await migrateLegacyLocalStorage(db);

        expect(result.status).toBe("migrated");
        expect(result.migratedIds).toEqual(["valid-1"]);
        expect(result.skippedCount).toBe(4);
        expect((await loadAllHydratedCharacters(db)).map((c) => c.name)).toEqual([
            "Valid",
        ]);
    });
});

/* -------------------------------------------------------------------------- */
/* 2. adoptGuestCharactersOnSignIn                                             */
/* -------------------------------------------------------------------------- */

describe("adoptGuestCharactersOnSignIn", () => {
    const baseOptions = () => ({
        guestDb: getLocalDb(GUEST_NAMESPACE),
        userDb: getLocalDb(USER_ID),
        userId: USER_ID,
        campaignId: CAMPAIGN_ID,
        sessionId: SESSION_ID,
        now: T0,
    });

    it("is a fast no-op without guest characters", async () => {
        const result = await adoptGuestCharactersOnSignIn(baseOptions());

        expect(result.adoptedIds).toEqual([]);
        expect(result.legacy.status).toBe("empty");
        expect(await getLocalDb(USER_ID).characters.count()).toBe(0);
    });

    it("migrates the legacy payload FIRST so signing in directly still adopts it", async () => {
        const raw = setLegacyStorage([makeLegacyCharacter("lg-1", "Legacy")]);
        const { userDb, guestDb } = baseOptions();

        const result = await adoptGuestCharactersOnSignIn(baseOptions());

        expect(result.legacy.status).toBe("migrated");
        expect(result.adoptedIds).toEqual(["lg-1"]);
        const adopted = await loadAllHydratedCharacters(userDb);
        expect(adopted.map((c) => c.name)).toEqual(["Legacy"]);
        expect(adopted[0].language).toBe("pt-BR");
        expect(adopted[0].resources.hp).toBe(0);
        expect(localStorage.getItem(LEGACY_LOCAL_STORAGE_KEY)).toBe(raw);
        expect(await guestDb.characters.count()).toBe(0);
        expect((await guestDb.syncMeta.get("meta"))?.legacyMigratedAt).toBe(T0);
    });

    it("adopts the full character into the user namespace bound to the campaign/session", async () => {
        const { userDb, guestDb } = baseOptions();
        const guest = makeRichGuestCharacter("rich-1");
        await seedGuestCharacter(guestDb, guest);
        await commitLocalRollLog(guestDb, makeRoll("roll-char", "rich-1"), {
            now: T0,
        });
        await commitLocalRollLog(guestDb, makeRoll("roll-free", null), {
            now: T0,
        });
        await commitLocalRollLog(guestDb, makeRoll("roll-alien", "someone-else"), {
            now: T0,
        });

        const result = await adoptGuestCharactersOnSignIn(baseOptions());

        expect(result.adoptedIds).toEqual(["rich-1"]);
        expect(result.skippedIds).toEqual([]);
        expect(result.adoptedRollLogIds.sort()).toEqual(["roll-char", "roll-free"]);

        // Re-owned rows.
        const row = await userDb.characters.get("rich-1");
        expect(row).toMatchObject({
            ownerId: USER_ID,
            campaignId: CAMPAIGN_ID,
            deletedAt: null,
        });
        expect((await userDb.sessionStates.get("rich-1"))?.sessionId).toBe(
            SESSION_ID
        );
        expect((await userDb.sessionStates.get("rich-1"))?.hp).toBe(5);
        const notes = await userDb.notes.where("characterId").equals("rich-1").toArray();
        expect(notes.map((n) => [n.body, n.authorId])).toEqual([
            ["Remember the key", USER_ID],
        ]);
        const conditions = await userDb.conditions
            .where("characterId")
            .equals("rich-1")
            .toArray();
        expect(conditions.map((c) => [c.conditionSlug, c.appliedBy])).toEqual([
            ["poisoned", USER_ID],
        ]);
        const resources = await userDb.resources
            .where("characterId")
            .equals("rich-1")
            .toArray();
        expect(
            resources.find((r) => r.resourceRef === "spell-slots-1")?.currentValue
        ).toBe(1);

        const hydrated = (await loadAllHydratedCharacters(userDb))[0];
        expect(hydrated.selections.currency).toEqual({ gp: 77 });
        expect(
            hydrated.selections.inventory.bag.find(
                (s) => s.slug === "srd_potion-of-healing"
            )?.quantity
        ).toBe(2);
        expect(hydrated.session?.tempHp).toBe(3);
        expect(hydrated.session?.exhaustion).toBe(1);

        // Undo barrier + outbox: CHARACTER_CREATED before any roll_log (FIFO).
        const events = await userDb.localEvents.toArray();
        expect(events).toHaveLength(1);
        expect(events[0]).toMatchObject({
            type: "CHARACTER_CREATED",
            actorId: USER_ID,
            campaignId: CAMPAIGN_ID,
            sessionId: SESSION_ID,
        });
        const outbox = await getPendingOutboxItems(userDb);
        expect(outbox.map((i) => i.kind)).toEqual([
            "game_event",
            "roll_log",
            "roll_log",
        ]);
        expect(outbox.map((i) => i.id)).toEqual([
            events[0].id,
            "roll-char",
            "roll-free",
        ]);
        const rolls = await userDb.rollLogs.toArray();
        expect(rolls.map((r) => r.id).sort()).toEqual(["roll-char", "roll-free"]);
        for (const roll of rolls) {
            expect(roll).toMatchObject({
                actorId: USER_ID,
                campaignId: CAMPAIGN_ID,
                sessionId: SESSION_ID,
            });
        }

        // Guest namespace is cleared only for what was adopted.
        expect(await guestDb.characters.count()).toBe(0);
        expect(await guestDb.inventories.count()).toBe(0);
        expect(await guestDb.sessionStates.count()).toBe(0);
        expect(await guestDb.resources.count()).toBe(0);
        expect(await guestDb.conditions.count()).toBe(0);
        expect(await guestDb.notes.count()).toBe(0);
        expect(await guestDb.localEvents.count()).toBe(0);
        expect((await guestDb.rollLogs.toArray()).map((r) => r.id)).toEqual([
            "roll-alien",
        ]);
        expect((await guestDb.syncMeta.get("meta"))?.legacyMigratedAt).toBe(T0);
    });

    it("rolls back everything when the user transaction fails (guest stays intact)", async () => {
        const { userDb, guestDb } = baseOptions();
        await seedGuestCharacter(guestDb, makeRichGuestCharacter("safe-1"));
        await commitLocalRollLog(guestDb, makeRoll("roll-safe", "safe-1"), {
            now: T0,
        });

        await expect(
            adoptGuestCharactersOnSignIn({
                ...baseOptions(),
                __beforeUserCommitForTests: () => {
                    throw new Error("boom");
                },
            })
        ).rejects.toThrow("boom");

        for (const table of [
            userDb.characters,
            userDb.inventories,
            userDb.sessionStates,
            userDb.resources,
            userDb.conditions,
            userDb.notes,
            userDb.localEvents,
            userDb.outbox,
            userDb.rollLogs,
        ]) {
            expect(await table.count()).toBe(0);
        }
        expect(await guestDb.characters.count()).toBe(1);
        expect(await guestDb.notes.count()).toBe(1);
        expect(await guestDb.rollLogs.count()).toBe(1);

        // A retry afterwards succeeds and adopts exactly once.
        const retry = await adoptGuestCharactersOnSignIn(baseOptions());
        expect(retry.adoptedIds).toEqual(["safe-1"]);
        expect(await userDb.characters.count()).toBe(1);
        expect(await guestDb.characters.count()).toBe(0);
    });

    it("skips ids that already exist in the user namespace and leaves the guest copy alone", async () => {
        const { userDb, guestDb } = baseOptions();
        await seedGuestCharacter(guestDb, makeCharacter("dup-1", "Guest Copy"));
        await seedGuestCharacter(guestDb, makeCharacter("new-1", "Brand New"));
        await userDb.open();
        await replaceCharacterSnapshot(
            userDb,
            dehydrateStoredCharacter(makeCharacter("dup-1", "Account Copy"), {
                ownerId: USER_ID,
                actorId: USER_ID,
                now: T0,
            })
        );

        const result = await adoptGuestCharactersOnSignIn(baseOptions());

        expect(result.adoptedIds).toEqual(["new-1"]);
        expect(result.skippedIds).toEqual(["dup-1"]);
        expect((await userDb.characters.get("dup-1"))?.name).toBe("Account Copy");
        expect((await guestDb.characters.toArray()).map((c) => c.id)).toEqual([
            "dup-1",
        ]);
    });

    it("syncs the adopted characters then rolls through SyncEngine in order", async () => {
        const { userDb, guestDb } = baseOptions();
        await seedGuestCharacter(guestDb, makeRichGuestCharacter("sync-1"));
        await commitLocalRollLog(guestDb, makeRoll("roll-sync", "sync-1"), {
            now: T0,
        });
        await adoptGuestCharactersOnSignIn(baseOptions());

        const server = new MockRemoteServer();
        const engine = createSyncEngine({
            db: userDb,
            transport: server,
            statusStore: createSyncStatusStore("online"),
            isOnline: () => true,
        });
        const cycle = await engine.syncNow({ ignoreBackoff: true });

        expect(cycle.push).toMatchObject({ pushedEvents: 1, pushedRolls: 1 });
        expect(server.events.map((e) => e.type)).toEqual(["CHARACTER_CREATED"]);
        expect(server.events[0]).toMatchObject({
            actorId: USER_ID,
            campaignId: CAMPAIGN_ID,
            sessionId: SESSION_ID,
        });
        expect(server.rolls.map((r) => r.id)).toEqual(["roll-sync"]);
        const remote = server.getCharacter("sync-1");
        expect(remote?.name).toBe("Rich Hero");
        expect(remote?.resources.hp).toBe(5);
        expect(remote?.notes?.[0].body).toBe("Remember the key");
        expect(await getPendingOutboxItems(userDb)).toHaveLength(0);
    });

    describe("through useAuthStore (signIn → signOut → signIn)", () => {
        function makeUser(): User {
            return {
                id: USER_ID,
                email: "hero@example.com",
                user_metadata: {},
                app_metadata: {},
                aud: "authenticated",
                created_at: T0,
            } as User;
        }
        function makeSession(): Session {
            return {
                access_token: "token",
                refresh_token: "refresh",
                expires_in: 3600,
                token_type: "bearer",
                user: makeUser(),
            } as Session;
        }

        it("adopts once, never duplicates and never re-imports character-storage", async () => {
            const raw = setLegacyStorage([
                makeLegacyCharacter("flow-legacy", "Legacy Flow"),
            ]);
            const server = new MockRemoteServer();
            const session = makeSession();
            const auth = {
                getSession: jest.fn(() =>
                    Promise.resolve({ data: { session: null }, error: null })
                ),
                onAuthStateChange: jest.fn(() => ({
                    data: { subscription: { unsubscribe: jest.fn() } },
                })),
                signInWithPassword: jest.fn(() =>
                    Promise.resolve({
                        data: { session, user: session.user },
                        error: null,
                    })
                ),
                signUp: jest.fn(),
                signOut: jest.fn(() => Promise.resolve({ error: null })),
            };
            isConfiguredMock.mockReturnValue(true);
            getClientMock.mockReturnValue({ auth } as unknown as SupabaseBrowserClient);
            bootstrapMock.mockImplementation(async () => ({
                profileId: USER_ID,
                displayName: "Hero",
                campaignId: CAMPAIGN_ID,
                sessionId: SESSION_ID,
                created: false,
                fromCache: false,
            }));
            startRealtimeMock.mockImplementation(() => ({ dispose: jest.fn() }));
            createTransportMock.mockImplementation(() => server);
            installDefaultAuthMigrationHooks();

            // Boot as guest: legacy payload is imported into the guest DB.
            await useAuthStore.getState().initialize();
            const guestDb = getLocalDb(GUEST_NAMESPACE);
            expect(useAuthStore.getState().status).toBe("guest");
            expect(await guestDb.characters.count()).toBe(1);
            expect(
                useCharacterStore.getState().characters.map((c) => c.name)
            ).toEqual(["Legacy Flow"]);

            // 1st sign-in adopts it into the account.
            const first = await useAuthStore
                .getState()
                .signInWithPassword({ email: "hero@example.com", password: "secret12" });
            expect(first.ok).toBe(true);
            await waitFor(() =>
                expect(useAuthStore.getState().status).toBe("authenticated")
            );
            const userDb = getLocalDb(USER_ID);
            await waitFor(async () =>
                expect(await getPendingOutboxItems(userDb)).toHaveLength(0)
            );
            expect(await userDb.characters.count()).toBe(1);
            expect(await guestDb.characters.count()).toBe(0);
            expect(server.events.map((e) => e.type)).toEqual(["CHARACTER_CREATED"]);
            expect(server.getCharacter("flow-legacy")?.language).toBe("pt-BR");
            expect(
                useCharacterStore.getState().characters.map((c) => c.name)
            ).toEqual(["Legacy Flow"]);

            // Sign out: guest namespace is empty (no duplicate shows up).
            await useAuthStore.getState().signOut();
            expect(useAuthStore.getState().status).toBe("guest");
            expect(useCharacterStore.getState().characters).toEqual([]);
            expect((await guestDb.syncMeta.get("meta"))?.legacyMigratedAt).toEqual(
                expect.any(String)
            );

            // 2nd sign-in: nothing new to adopt, nothing re-imported.
            await useAuthStore
                .getState()
                .signInWithPassword({ email: "hero@example.com", password: "secret12" });
            await waitFor(() =>
                expect(useAuthStore.getState().status).toBe("authenticated")
            );
            expect(await userDb.characters.count()).toBe(1);
            expect(await guestDb.characters.count()).toBe(0);
            expect(server.events).toHaveLength(1);
            expect(
                useCharacterStore.getState().characters.map((c) => c.name)
            ).toEqual(["Legacy Flow"]);
            expect(localStorage.getItem(LEGACY_LOCAL_STORAGE_KEY)).toBe(raw);
        });
    });
});

/* -------------------------------------------------------------------------- */
/* 3. requestPersistentBrowserStorage                                          */
/* -------------------------------------------------------------------------- */

describe("requestPersistentBrowserStorage", () => {
    function installStorage(storage: Partial<StorageManager> | undefined) {
        Object.defineProperty(window.navigator, "storage", {
            configurable: true,
            value: storage,
        });
    }

    it("asks the browser once per session and reuses the result", async () => {
        const persist = jest.fn().mockResolvedValue(true);
        const persisted = jest.fn().mockResolvedValue(false);
        installStorage({ persist, persisted });

        const [a, b] = await Promise.all([
            requestPersistentBrowserStorage(),
            requestPersistentBrowserStorage(),
        ]);
        const c = await requestPersistentBrowserStorage();

        expect([a, b, c]).toEqual([true, true, true]);
        expect(persisted).toHaveBeenCalledTimes(1);
        expect(persist).toHaveBeenCalledTimes(1);
    });

    it("skips persist() when storage is already persistent", async () => {
        const persist = jest.fn().mockResolvedValue(true);
        installStorage({ persist, persisted: jest.fn().mockResolvedValue(true) });

        await expect(requestPersistentBrowserStorage()).resolves.toBe(true);
        expect(persist).not.toHaveBeenCalled();
    });

    it("is a safe no-op when the Storage API is unavailable", async () => {
        installStorage(undefined);
        await expect(requestPersistentBrowserStorage()).resolves.toBe(false);

        resetStoragePersistenceForTests();
        installStorage({});
        await expect(requestPersistentBrowserStorage()).resolves.toBe(false);
    });

    it("never rejects, even when the browser throws", async () => {
        installStorage({
            persist: jest.fn().mockRejectedValue(new Error("denied")),
        });
        await expect(requestPersistentBrowserStorage()).resolves.toBe(false);

        resetStoragePersistenceForTests();
        installStorage({
            persist: () => {
                throw new Error("sync throw");
            },
            persisted: jest.fn().mockRejectedValue(new Error("nope")),
        });
        await expect(requestPersistentBrowserStorage()).resolves.toBe(false);
    });

    it("is requested by addCharacter and updateCharacter", async () => {
        const persist = jest.fn().mockResolvedValue(true);
        installStorage({ persist });

        act(() => {
            useCharacterStore.getState().addCharacter(WIZARD_FORM, "player", "dnd");
        });
        await waitFor(() => expect(persist).toHaveBeenCalledTimes(1));

        // Idempotent for the rest of the session...
        const [created] = useCharacterStore.getState().characters;
        act(() => {
            const store = useCharacterStore.getState();
            store.updateCharacter(created.id, {
                ...store.getFormDefaults(created.id),
                name: "Lyra II",
            });
        });
        await Promise.resolve();
        expect(persist).toHaveBeenCalledTimes(1);

        // ...and a fresh session asks again on update.
        resetStoragePersistenceForTests();
        act(() => {
            const store = useCharacterStore.getState();
            store.updateCharacter(created.id, {
                ...store.getFormDefaults(created.id),
                name: "Lyra III",
            });
        });
        await waitFor(() => expect(persist).toHaveBeenCalledTimes(2));
    });

    it("is requested after a legacy migration that imported characters", async () => {
        const persist = jest.fn().mockResolvedValue(true);
        installStorage({ persist });
        setLegacyStorage([makeCharacter("persist-1", "Persisted")]);

        await migrateLegacyLocalStorage(getLocalDb(GUEST_NAMESPACE));
        await waitFor(() => expect(persist).toHaveBeenCalledTimes(1));

        // Nothing imported (already migrated) => no new request.
        resetStoragePersistenceForTests();
        await migrateLegacyLocalStorage(getLocalDb(GUEST_NAMESPACE));
        await Promise.resolve();
        expect(persist).toHaveBeenCalledTimes(1);
    });
});

/* -------------------------------------------------------------------------- */
/* 4. SyncStatusBadge                                                          */
/* -------------------------------------------------------------------------- */

describe("SyncStatusBadge", () => {
    type Messages = typeof enMessages;

    function renderBadge(locale: "en" | "pt-BR" = "en") {
        const messages = (locale === "en" ? enMessages : ptBrMessages) as Messages;
        return render(
            <NextIntlClientProvider locale={locale} messages={messages}>
                <SyncStatusBadge />
            </NextIntlClientProvider>
        );
    }

    function setStatus(
        mode: "guest" | "online" | "offline" | "syncing" | "error",
        pending = 0
    ) {
        act(() => {
            const store = useSyncStatusStore.getState();
            store.reset(mode);
            store.setPendingCount(pending);
        });
    }

    function addConflict(id: string, localBody: string, serverBody: string) {
        act(() => {
            useSyncStatusStore.getState().addConflict({
                id,
                kind: "note_conflict",
                characterId: "char-1",
                noteId: `note-${id}`,
                conflictCopyNoteId: `conflict-${id}`,
                localBody,
                serverBody,
                serverVersion: 3,
                detectedAt: T0,
            });
        });
    }

    it("renders a subtle link to /user in guest mode (no 'user'/'settings' in its text)", () => {
        setStatus("guest");
        renderBadge();

        const link = screen.getByRole("link");
        expect(link).toHaveAttribute("href", "/user");
        expect(link).toHaveTextContent("Local · No account");
        expect(link.getAttribute("aria-label") ?? "").not.toMatch(/user|settings/i);
        expect(link.textContent ?? "").not.toMatch(/user|settings/i);
    });

    it("renders the guest label in pt-BR", () => {
        setStatus("guest");
        renderBadge("pt-BR");

        expect(screen.getByRole("link")).toHaveTextContent("Local · Sem conta");
    });

    it.each([
        ["en" as const, "Synced"],
        ["pt-BR" as const, "Sincronizado"],
    ])("shows the synced state (%s)", (locale, label) => {
        setStatus("online");
        renderBadge(locale);

        expect(screen.getByRole("status")).toHaveTextContent(label);
        expect(screen.getByRole("status")).toHaveAttribute(
            "data-sync-mode",
            "online"
        );
    });

    it.each([
        ["en" as const, "Syncing…"],
        ["pt-BR" as const, "Sincronizando…"],
    ])("shows a spinner while syncing or online with pending work (%s)", (locale, label) => {
        setStatus("syncing");
        const { container, unmount } = renderBadge(locale);
        expect(screen.getByRole("status")).toHaveTextContent(label);
        expect(container.querySelector(".animate-spin")).not.toBeNull();
        unmount();

        setStatus("online", 2);
        renderBadge(locale);
        expect(screen.getByRole("status")).toHaveTextContent(label);
    });

    it.each([
        ["en" as const, "Offline", "Offline · 3 pending"],
        ["pt-BR" as const, "Offline", "Offline · 3 pendentes"],
    ])("shows offline with and without pending changes (%s)", (locale, plain, pending) => {
        setStatus("offline");
        const { unmount } = renderBadge(locale);
        expect(screen.getByRole("status")).toHaveTextContent(
            new RegExp(`^${plain}$`)
        );
        unmount();

        setStatus("offline", 3);
        renderBadge(locale);
        expect(screen.getByRole("status")).toHaveTextContent(pending);
    });

    it.each([
        ["en" as const, "Sync retry", "Sync retry · 2 pending"],
        ["pt-BR" as const, "Tentando sincronizar", "Tentando sincronizar · 2 pendentes"],
    ])("shows the retry state (%s)", (locale, plain, pending) => {
        setStatus("error");
        const { unmount } = renderBadge(locale);
        expect(screen.getByRole("status")).toHaveTextContent(
            new RegExp(`^${plain}$`)
        );
        unmount();

        setStatus("error", 2);
        renderBadge(locale);
        expect(screen.getByRole("status")).toHaveTextContent(pending);
    });

    it("prioritizes conflicts, compares both bodies and dismisses one at a time (en)", async () => {
        const user = userEvent.setup();
        setStatus("guest");
        addConflict("c1", "my offline draft", "the server text");
        renderBadge();

        // Conflicts beat every other state.
        expect(screen.queryByRole("link")).not.toBeInTheDocument();
        const trigger = screen.getByRole("button", { name: "Review sync conflict" });
        expect(trigger).toHaveTextContent("Conflict");

        await user.click(trigger);
        const dialog = await screen.findByRole("dialog");
        expect(within(dialog).getByText("Sync conflict")).toBeInTheDocument();
        expect(within(dialog).getByTestId("sync-conflict-local")).toHaveTextContent(
            "my offline draft"
        );
        expect(
            within(dialog).getByTestId("sync-conflict-server")
        ).toHaveTextContent("the server text");
        expect(
            within(dialog).getByText(/kept as a private copy/i)
        ).toBeInTheDocument();
        expect(
            within(dialog).queryByRole("button", { name: "Dismiss all" })
        ).not.toBeInTheDocument();

        await user.click(within(dialog).getByRole("button", { name: "Dismiss" }));
        expect(useSyncStatusStore.getState().conflicts).toHaveLength(0);
        await waitFor(() =>
            expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
        );
        expect(screen.getByRole("link")).toHaveTextContent("Local · No account");
    });

    it("shows the count and supports Dismiss all (en)", async () => {
        const user = userEvent.setup();
        setStatus("online");
        addConflict("c1", "first local", "first server");
        addConflict("c2", "second local", "second server");
        renderBadge();

        const trigger = screen.getByRole("button", {
            name: "Review 2 sync conflicts",
        });
        expect(trigger).toHaveTextContent("Conflicts (2)");

        await user.click(trigger);
        let dialog = await screen.findByRole("dialog");
        expect(within(dialog).getByTestId("sync-conflict-local")).toHaveTextContent(
            "first local"
        );

        // Dismiss the first, the second one takes its place.
        await user.click(within(dialog).getByRole("button", { name: "Dismiss" }));
        dialog = await screen.findByRole("dialog");
        expect(within(dialog).getByTestId("sync-conflict-local")).toHaveTextContent(
            "second local"
        );
        expect(useSyncStatusStore.getState().conflicts.map((c) => c.id)).toEqual([
            "c2",
        ]);

        addConflict("c3", "third local", "third server");
        await user.click(
            await within(await screen.findByRole("dialog")).findByRole("button", {
                name: "Dismiss all",
            })
        );
        expect(useSyncStatusStore.getState().conflicts).toEqual([]);
        await waitFor(() =>
            expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
        );
        expect(screen.getByRole("status")).toHaveTextContent("Synced");
    });

    it("renders the conflict dialog in pt-BR", async () => {
        const user = userEvent.setup();
        setStatus("online");
        addConflict("c1", "rascunho", "servidor");
        renderBadge("pt-BR");

        const trigger = screen.getByRole("button", {
            name: "Revisar conflito de sincronização",
        });
        expect(trigger).toHaveTextContent("Conflito");
        await user.click(trigger);

        const dialog = await screen.findByRole("dialog");
        expect(
            within(dialog).getByText("Conflito de sincronização")
        ).toBeInTheDocument();
        expect(
            within(dialog).getByText(/mantido como uma cópia privada/i)
        ).toBeInTheDocument();
        expect(
            within(dialog).getByText(/salvo como uma anotação de cópia privada/i)
        ).toBeInTheDocument();
        await user.click(within(dialog).getByRole("button", { name: "Dispensar" }));
        expect(useSyncStatusStore.getState().conflicts).toHaveLength(0);
    });

    it("keeps the two navbar links to /user matching /settings|user/i", () => {
        setStatus("guest");
        render(
            <NextIntlClientProvider locale="en" messages={enMessages}>
                <Navbar />
            </NextIntlClientProvider>
        );

        expect(screen.getAllByRole("link", { name: /settings|user/i })).toHaveLength(2);
        expect(
            screen.getByRole("link", { name: /sign in to back up/i })
        ).toHaveAttribute("href", "/user");
    });

    it("has symmetric syncBadge / undo message keys in en and pt-BR", () => {
        const flatten = (value: unknown, prefix = ""): string[] =>
            value !== null && typeof value === "object"
                ? Object.entries(value as Record<string, unknown>).flatMap(
                      ([key, child]) => flatten(child, `${prefix}${key}.`)
                  )
                : [prefix.slice(0, -1)];

        expect(flatten(ptBrMessages.syncBadge).sort()).toEqual(
            flatten(enMessages.syncBadge).sort()
        );
        expect(flatten(ptBrMessages.playerSheet.undo).sort()).toEqual(
            flatten(enMessages.playerSheet.undo).sort()
        );
        expect(flatten(ptBrMessages.playerSheet.undoToast).sort()).toEqual(
            flatten(enMessages.playerSheet.undoToast).sort()
        );
    });
});

/* -------------------------------------------------------------------------- */
/* 5. PlayerSheetHeader Undo                                                   */
/* -------------------------------------------------------------------------- */

describe("PlayerSheetHeader Undo", () => {
    function createWizard(): StoredCharacter {
        act(() => {
            useCharacterStore.getState().addCharacter(WIZARD_FORM, "player", "dnd");
        });
        return useCharacterStore.getState().characters[0];
    }

    function renderHeader(
        character: StoredCharacter,
        locale: "en" | "pt-BR" = "en"
    ) {
        const messages = locale === "en" ? enMessages : ptBrMessages;
        return render(
            <NextIntlClientProvider locale={locale} messages={messages}>
                <PlayerSheetHeader
                    stored={character}
                    activeTab="overview"
                    onTabChange={() => undefined}
                />
            </NextIntlClientProvider>
        );
    }

    const moreMenuLabel = (locale: "en" | "pt-BR" = "en") =>
        locale === "en" ? "More sheet actions" : "Mais ações da ficha";

    async function openMoreMenu(
        user: ReturnType<typeof userEvent.setup>,
        locale: "en" | "pt-BR" = "en"
    ) {
        await user.click(
            screen.getByRole("button", { name: moreMenuLabel(locale) })
        );
    }

    async function undoMenuItem(
        user: ReturnType<typeof userEvent.setup>,
        options?: {
            locale?: "en" | "pt-BR";
            label?: string | RegExp;
            expectDisabled?: boolean;
        }
    ) {
        const locale = options?.locale ?? "en";
        await openMoreMenu(user, locale);
        const label =
            options?.label ??
            (locale === "en"
                ? /^(Undo|Nothing to undo)$/
                : /^(Desfazer|Nada para desfazer)$/);
        const item = screen.getByRole("menuitem", { name: label });
        if (options?.expectDisabled) {
            expect(item).toHaveAttribute("aria-disabled", "true");
            await user.keyboard("{Escape}");
            return item;
        }
        expect(item).not.toHaveAttribute("aria-disabled", "true");
        await user.click(item);
        return item;
    }

    const currentChar = (id: string) =>
        useCharacterStore.getState().characters.find((c) => c.id === id)!;

    it("is disabled behind the lifecycle barrier and enables after a damage event", async () => {
        const user = userEvent.setup();
        const char = createWizard();
        renderHeader(char);

        await undoMenuItem(user, { expectDisabled: true });
        expect(toastSuccessMock).not.toHaveBeenCalled();

        const hpBefore = char.resources.hp;
        act(() => {
            useCharacterStore
                .getState()
                .applyVitalityChange(char.id, { type: "damage", amount: 3 });
        });
        expect(currentChar(char.id).resources.hp).toBe(hpBefore - 3);

        await undoMenuItem(user, { label: "Undo" });

        expect(currentChar(char.id).resources.hp).toBe(hpBefore);
        expect(toastSuccessMock).toHaveBeenCalledTimes(1);
        expect(toastSuccessMock).toHaveBeenCalledWith("Undid 3 damage.");
        await undoMenuItem(user, {
            expectDisabled: true,
            label: "Nothing to undo",
        });
    });

    it("reverts a condition using the catalog name", async () => {
        const user = userEvent.setup();
        const char = createWizard();
        renderHeader(char);
        const poisoned =
            contentRepo("dnd").getCondition("poisoned", "en")?.name ?? "poisoned";

        act(() => {
            useCharacterStore
                .getState()
                .setCharacterSession(char.id, { activeConditions: ["poisoned"] });
        });
        await undoMenuItem(user, { label: "Undo" });

        expect(currentChar(char.id).session?.activeConditions ?? []).toEqual([]);
        expect(toastSuccessMock).toHaveBeenLastCalledWith(
            `Removed condition: ${poisoned}.`
        );
    });

    it("reverts a resource spend naming the resource", async () => {
        const user = userEvent.setup();
        const char = createWizard();
        renderHeader(char);
        const before = char.resources["spell-slots-1"];
        expect(before).toBeGreaterThan(0);

        act(() => {
            useCharacterStore.getState().updateResource(char.id, "spell-slots-1", -1);
        });
        expect(currentChar(char.id).resources["spell-slots-1"]).toBe(before - 1);
        await undoMenuItem(user, { label: "Undo" });

        expect(currentChar(char.id).resources["spell-slots-1"]).toBe(before);
        expect(toastSuccessMock).toHaveBeenLastCalledWith(
            expect.stringMatching(/^Undid spending 1 Spell Slots 1\.$/)
        );
    });

    it("reverts a rest, then the damage underneath it", async () => {
        const user = userEvent.setup();
        const char = createWizard();
        renderHeader(char);
        const hpBefore = char.resources.hp;

        act(() => {
            const store = useCharacterStore.getState();
            store.applyVitalityChange(char.id, { type: "damage", amount: 4 });
            store.applyRest(char.id, "long_rest");
        });
        expect(currentChar(char.id).resources.hp).toBe(hpBefore);

        await undoMenuItem(user, { label: "Undo" });
        expect(currentChar(char.id).resources.hp).toBe(hpBefore - 4);
        expect(toastSuccessMock).toHaveBeenLastCalledWith("Long rest undone.");

        await undoMenuItem(user, { label: "Undo" });
        expect(currentChar(char.id).resources.hp).toBe(hpBefore);
        expect(toastSuccessMock).toHaveBeenLastCalledWith("Undid 4 damage.");
        await undoMenuItem(user, {
            expectDisabled: true,
            label: "Nothing to undo",
        });
    });

    it("localizes the descriptive toast in pt-BR", async () => {
        const user = userEvent.setup();
        const char = createWizard();
        renderHeader(char, "pt-BR");

        act(() => {
            useCharacterStore
                .getState()
                .applyVitalityChange(char.id, { type: "damage", amount: 2 });
        });
        await undoMenuItem(user, { locale: "pt-BR", label: "Desfazer" });

        expect(toastSuccessMock).toHaveBeenCalledWith("Dano de 2 desfeito.");
    });
});

/* -------------------------------------------------------------------------- */
/* 6. describeUndoEvent                                                        */
/* -------------------------------------------------------------------------- */

describe("describeUndoEvent", () => {
    const base = {
        id: "evt",
        campaignId: null,
        sessionId: null,
        characterId: "c",
        actorId: "a",
        deviceId: "d",
        baseVersion: 0,
        clientCreatedAt: T0,
    };
    const t = (key: string, values?: Record<string, string | number>) =>
        `${key}${values ? JSON.stringify(values) : ""}`;
    const describe_ = (event: GameEvent) =>
        describeUndoEvent(event, { system: "dnd", locale: "en", t });

    const cases: Array<[string, GameEvent, string]> = [
        ["VITALITY_DAMAGE", { ...base, type: "VITALITY_DAMAGE", payload: { amount: 4 } }, 'damage{"amount":4}'],
        ["VITALITY_HEAL", { ...base, type: "VITALITY_HEAL", payload: { amount: 5 } }, 'heal{"amount":5}'],
        ["TEMP_HP_SET", { ...base, type: "TEMP_HP_SET", payload: { value: 9 }, inversePatch: { kind: "vitality", tempHp: 2 } }, 'tempHp{"value":2}'],
        ["DEATH_SAVE_SET", { ...base, type: "DEATH_SAVE_SET", payload: { mode: "set", deathSaves: null } }, "deathSave"],
        ["HIT_DIE_SPENT", { ...base, type: "HIT_DIE_SPENT", payload: { dieRoll: 3 } }, "hitDie"],
        ["RESOURCE_DELTA spend", { ...base, type: "RESOURCE_DELTA", payload: { ref: "ki-points", delta: -2 } }, 'resourceSpent{"amount":2,"resource":"Ki Points"}'],
        ["RESOURCE_DELTA gain", { ...base, type: "RESOURCE_DELTA", payload: { ref: "ki-points", delta: 1 } }, 'resourceGained{"amount":1,"resource":"Ki Points"}'],
        ["REST_APPLIED short", { ...base, type: "REST_APPLIED", payload: { kind: "short_rest" } }, "restShort"],
        ["REST_APPLIED long", { ...base, type: "REST_APPLIED", payload: { kind: "long_rest" } }, "restLong"],
        ["CONDITION_ADDED", { ...base, type: "CONDITION_ADDED", payload: { slug: "unknown-cond" } }, 'conditionAdded{"name":"unknown-cond"}'],
        ["CONDITION_REMOVED", { ...base, type: "CONDITION_REMOVED", payload: { slug: "unknown-cond" } }, 'conditionRemoved{"name":"unknown-cond"}'],
        ["EXHAUSTION_SET", { ...base, type: "EXHAUSTION_SET", payload: { level: 3 }, inversePatch: { kind: "session_field", field: "exhaustion", value: 1 } }, 'exhaustion{"level":1}'],
        ["CONCENTRATION_SET start", { ...base, type: "CONCENTRATION_SET", payload: { concentration: { slug: "unknown-spell" } } }, 'concentrationStarted{"name":"unknown-spell"}'],
        ["CONCENTRATION_SET end", { ...base, type: "CONCENTRATION_SET", payload: { concentration: null }, inversePatch: { kind: "session_field", field: "concentratingOn", value: { slug: "unknown-spell" } } }, 'concentrationEnded{"name":"unknown-spell"}'],
        ["META_POINT_SET", { ...base, type: "META_POINT_SET", payload: { ref: "inspiration", value: 1 } }, 'metaPoint{"resource":"Inspiration"}'],
        ["INVENTORY_UPDATED add", { ...base, type: "INVENTORY_UPDATED", payload: { action: { type: "add_to_bag", slug: "unknown-item" } } }, 'inventory.add{"name":"unknown-item"}'],
        ["INVENTORY_UPDATED equip", { ...base, type: "INVENTORY_UPDATED", payload: { action: { type: "equip", slotId: "armor", slug: "unknown-item" } } }, 'inventory.equip{"name":"unknown-item"}'],
        ["INVENTORY_UPDATED charges", { ...base, type: "INVENTORY_UPDATED", payload: { action: { type: "spend_charges", instanceId: "i1" } } }, 'inventory.charges{"name":""}'],
        ["CURRENCY_SET", { ...base, type: "CURRENCY_SET", payload: { mode: "adjust", ref: "gp", delta: 5 } }, 'currency{"currency":"Gp"}'],
        ["CURRENCY_SET replace", { ...base, type: "CURRENCY_SET", payload: { mode: "replace", currency: { gp: 1 } } }, "currencyAll"],
        ["NOTE_UPSERTED", { ...base, type: "NOTE_UPSERTED", payload: { note: { id: "n", body: "b", createdAt: T0, updatedAt: T0, visibility: "private" } } }, "noteSaved"],
        ["NOTE_DELETED", { ...base, type: "NOTE_DELETED", payload: { noteId: "n", deletedAt: T0 } }, "noteDeleted"],
    ];

    it.each(cases)("describes %s", (_label, event, expected) => {
        expect(describe_(event)).toBe(expected);
    });

    it("covers every undoable event type with a specific (non-generic) message", () => {
        const covered = new Set(cases.map(([, event]) => event.type));
        for (const type of UNDOABLE_EVENT_TYPES) {
            expect(covered.has(type)).toBe(true);
        }
        expect(UNDOABLE_EVENT_TYPES).toHaveLength(16);
        for (const [, event] of cases) {
            expect(describe_(event)).not.toBe("generic");
        }
    });

    it("falls back to the generic message for non-undoable events", () => {
        expect(
            describe_({
                ...base,
                type: "CHARACTER_DELETED",
                payload: { deletedAt: T0 },
            })
        ).toBe("generic");
    });

    it("resolves catalog names through the content repository", () => {
        const condition = contentRepo("dnd").getCondition("poisoned", "en");
        expect(condition?.name).toBeTruthy();
        expect(
            describe_({
                ...base,
                type: "CONDITION_ADDED",
                payload: { slug: "poisoned" },
            })
        ).toBe(`conditionAdded${JSON.stringify({ name: condition!.name })}`);
    });
});
