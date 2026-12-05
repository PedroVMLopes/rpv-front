/**
 * Lossless mapping between `StoredCharacter` and the normalized Dexie rows.
 *
 * - `dehydrateStoredCharacter` splits a character into authored build data and
 *   live play state. Derived data (`modifiers`, `grants`, resource maxima) is
 *   dropped and never written to Dexie.
 * - `hydrateStoredCharacter` rebuilds the character through the engine
 *   (`loadStoredCharacter`) so derived data is recomputed, then restores the
 *   handful of persisted live values the rebuild would otherwise reset.
 *
 * System-agnostic: every slug / ref handled here is opaque.
 */
import { DEFAULT_LOCALE, isLocale } from "@rpv/domain";
import { loadStoredCharacter } from "@/lib/character/buildCharacter";
import { sanitizeCurrency } from "@/lib/character/materializeCurrencyGrants";
import type {
    CharacterNote,
    CharacterSelections,
    CharacterSession,
    StoredCharacter,
} from "@/lib/character/storedCharacter";
import type {
    LocalCharacterRow,
    LocalCharacterSelections,
    LocalConditionRow,
    LocalInventoryRow,
    LocalNoteRow,
    LocalResourceRow,
    LocalSessionStateRow,
    RpvLocalDb,
} from "./appDb";
import { deepEqual } from "./deepEqual";

/* -------------------------------------------------------------------------- */
/* Types                                                                       */
/* -------------------------------------------------------------------------- */

export interface DehydratedCharacterBundle {
    characterRow: LocalCharacterRow;
    inventoryRow: LocalInventoryRow;
    sessionStateRow: LocalSessionStateRow;
    resourceRows: LocalResourceRow[];
    conditionRows: LocalConditionRow[];
    noteRows: LocalNoteRow[];
}

export interface DehydrateCharacterContext {
    /** Owner of a newly created character (ignored when `existing` is given). */
    ownerId: string;
    /** Author of newly created notes / `appliedBy` of newly added conditions. */
    actorId: string;
    /** ISO-8601 timestamp used for rows that actually change. */
    now: string;
    campaignId?: string | null;
    sessionId?: string | null;
    /** Previously persisted rows; preserves versions, timestamps and authorship. */
    existing?: DehydratedCharacterBundle | null;
}

/* -------------------------------------------------------------------------- */
/* Helpers                                                                     */
/* -------------------------------------------------------------------------- */

function omitKeys<T extends object, K extends keyof T>(
    value: T,
    keys: readonly K[]
): Omit<T, K> {
    const copy = { ...value };
    for (const key of keys) {
        delete copy[key];
    }
    return copy;
}

function toNonNegativeInt(value: unknown): number {
    return typeof value === "number" && Number.isFinite(value)
        ? Math.max(0, Math.floor(value))
        : 0;
}

/**
 * Keep the previous `updatedAt` when the row did not change, so unrelated
 * events never touch (and re-order) rows they did not modify.
 */
function stampUpdatedAt<T extends { updatedAt: string }>(
    next: T,
    previous: T | undefined,
    now: string
): T {
    if (previous && deepEqual(omitKeys(next, ["updatedAt"]), omitKeys(previous, ["updatedAt"]))) {
        return { ...next, updatedAt: previous.updatedAt };
    }
    return { ...next, updatedAt: now };
}

function addMilliseconds(iso: string, ms: number): string {
    const time = Date.parse(iso);
    return Number.isNaN(time) ? iso : new Date(time + ms).toISOString();
}

/* -------------------------------------------------------------------------- */
/* Dehydrate                                                                   */
/* -------------------------------------------------------------------------- */

export function dehydrateStoredCharacter(
    character: StoredCharacter,
    context: DehydrateCharacterContext
): DehydratedCharacterBundle {
    const { existing, now } = context;
    const id = character.id;

    /* characters ------------------------------------------------------- */
    const selections = omitKeys(character.selections, [
        "inventory",
        "currency",
    ]) as LocalCharacterSelections;

    const characterBase: LocalCharacterRow = {
        id,
        ownerId: existing?.characterRow.ownerId ?? context.ownerId,
        campaignId:
            context.campaignId !== undefined
                ? context.campaignId
                : (existing?.characterRow.campaignId ?? null),
        schemaVersion: character.schemaVersion,
        type: character.type,
        system: character.system,
        language: character.language,
        name: character.name,
        baseStats: character.baseStats,
        selections,
        systemData: character.systemData,
        version: existing?.characterRow.version ?? 1,
        createdAt: existing?.characterRow.createdAt ?? now,
        updatedAt: now,
        deletedAt: existing?.characterRow.deletedAt ?? null,
    };
    const characterRow = stampUpdatedAt(
        characterBase,
        existing?.characterRow,
        now
    );

    /* inventories ------------------------------------------------------ */
    const inventory = character.selections.inventory;
    const inventoryBase: LocalInventoryRow = {
        characterId: id,
        bag: inventory.bag,
        equipped: inventory.equipped,
        equippedMulti: inventory.equippedMulti,
        attuned: [...(inventory.attuned ?? [])],
        currency:
            character.selections.currency === undefined
                ? null
                : { ...character.selections.currency },
        version: existing?.inventoryRow.version ?? 1,
        updatedAt: now,
    };
    const inventoryRow = stampUpdatedAt(
        inventoryBase,
        existing?.inventoryRow,
        now
    );

    /* sessionStates ---------------------------------------------------- */
    const session = character.session;
    const sessionBase: LocalSessionStateRow = {
        characterId: id,
        sessionId:
            context.sessionId !== undefined
                ? context.sessionId
                : (existing?.sessionStateRow.sessionId ?? null),
        hp: toNonNegativeInt(character.resources.hp),
        tempHp: toNonNegativeInt(session?.tempHp),
        exhaustion: toNonNegativeInt(session?.exhaustion),
        concentratingOn: session?.concentratingOn ?? null,
        deathSaves: session?.deathSaves ?? null,
        metaPoints: { ...(session?.metaPoints ?? {}) },
        version: existing?.sessionStateRow.version ?? 1,
        lastSeq: existing?.sessionStateRow.lastSeq ?? 0,
        updatedAt: now,
    };
    const sessionStateRow = stampUpdatedAt(
        sessionBase,
        existing?.sessionStateRow,
        now
    );

    /* resources (non-HP only) ------------------------------------------ */
    const existingResources = new Map(
        (existing?.resourceRows ?? []).map((row) => [row.resourceRef, row])
    );
    const resourceRows: LocalResourceRow[] = [];
    for (const [ref, value] of Object.entries(character.resources)) {
        if (ref === "hp" || ref.trim() === "" || !Number.isFinite(value)) {
            continue;
        }
        resourceRows.push(
            stampUpdatedAt<LocalResourceRow>(
                {
                    characterId: id,
                    resourceRef: ref,
                    currentValue: toNonNegativeInt(value),
                    updatedAt: now,
                },
                existingResources.get(ref),
                now
            )
        );
    }

    /* conditions ------------------------------------------------------- */
    const existingConditions = new Map(
        (existing?.conditionRows ?? []).map((row) => [row.conditionSlug, row])
    );
    const conditionRows: LocalConditionRow[] = [];
    const seenConditions = new Set<string>();
    let newConditions = 0;
    for (const slug of session?.activeConditions ?? []) {
        if (seenConditions.has(slug)) continue;
        seenConditions.add(slug);
        const previous = existingConditions.get(slug);
        if (previous) {
            conditionRows.push({ ...previous });
        } else {
            // Distinct, increasing timestamps keep the authored order stable.
            conditionRows.push({
                characterId: id,
                conditionSlug: slug,
                appliedBy: context.actorId,
                createdAt: addMilliseconds(now, newConditions),
            });
            newConditions += 1;
        }
    }

    /* notes ------------------------------------------------------------ */
    const existingNotes = new Map(
        (existing?.noteRows ?? []).map((row) => [row.id, row])
    );
    const noteRows: LocalNoteRow[] = [];
    const liveNoteIds = new Set<string>();
    for (const note of character.notes ?? []) {
        liveNoteIds.add(note.id);
        const previous = existingNotes.get(note.id);
        const candidate: LocalNoteRow = {
            characterId: id,
            id: note.id,
            authorId: previous?.authorId ?? context.actorId,
            body: note.body,
            visibility: note.visibility,
            color: note.color ?? null,
            version: previous?.version ?? 1,
            createdAt: note.createdAt,
            updatedAt: note.updatedAt,
            deletedAt: null,
        };
        noteRows.push(candidate);
    }
    // Notes that vanished from the character become (or stay) tombstones.
    for (const previous of existing?.noteRows ?? []) {
        if (liveNoteIds.has(previous.id)) continue;
        noteRows.push(
            previous.deletedAt === null
                ? { ...previous, deletedAt: now, updatedAt: now }
                : { ...previous }
        );
    }

    return {
        characterRow,
        inventoryRow,
        sessionStateRow,
        resourceRows,
        conditionRows,
        noteRows,
    };
}

/* -------------------------------------------------------------------------- */
/* Hydrate                                                                     */
/* -------------------------------------------------------------------------- */

export function hydrateStoredCharacter(
    bundle: DehydratedCharacterBundle
): StoredCharacter | null {
    const { characterRow, inventoryRow, sessionStateRow } = bundle;
    if (characterRow.deletedAt !== null) {
        return null;
    }

    const language = isLocale(characterRow.language)
        ? characterRow.language
        : DEFAULT_LOCALE;

    /* inventory + currency -------------------------------------------- */
    const inventory: CharacterSelections["inventory"] = {
        bag: inventoryRow.bag,
        equipped: inventoryRow.equipped,
        equippedMulti: inventoryRow.equippedMulti,
        ...(inventoryRow.attuned.length > 0
            ? { attuned: [...inventoryRow.attuned] }
            : {}),
    };
    const selections: CharacterSelections = {
        ...characterRow.selections,
        inventory,
        ...(inventoryRow.currency !== null
            ? { currency: { ...inventoryRow.currency } }
            : {}),
    };

    /* resources -------------------------------------------------------- */
    const persistedNonHpResources: Record<string, number> = {};
    for (const row of bundle.resourceRows) {
        if (row.resourceRef !== "hp") {
            persistedNonHpResources[row.resourceRef] = row.currentValue;
        }
    }

    /* session ---------------------------------------------------------- */
    const session: CharacterSession = {};
    if (sessionStateRow.concentratingOn) {
        session.concentratingOn = sessionStateRow.concentratingOn;
    }
    const conditions = [...bundle.conditionRows].sort(
        (a, b) =>
            a.createdAt.localeCompare(b.createdAt) ||
            a.conditionSlug.localeCompare(b.conditionSlug)
    );
    if (conditions.length > 0) {
        session.activeConditions = conditions.map((row) => row.conditionSlug);
    }
    if (sessionStateRow.exhaustion > 0) {
        session.exhaustion = sessionStateRow.exhaustion;
    }
    if (sessionStateRow.tempHp > 0) {
        session.tempHp = sessionStateRow.tempHp;
    }
    if (sessionStateRow.deathSaves) {
        session.deathSaves = sessionStateRow.deathSaves;
    }
    if (Object.keys(sessionStateRow.metaPoints).length > 0) {
        session.metaPoints = { ...sessionStateRow.metaPoints };
    }

    /* notes ------------------------------------------------------------ */
    const notes: CharacterNote[] = bundle.noteRows
        .filter((row) => row.deletedAt === null)
        .sort(
            (a, b) =>
                b.createdAt.localeCompare(a.createdAt) ||
                b.id.localeCompare(a.id)
        )
        .map((row) => ({
            id: row.id,
            body: row.body,
            createdAt: row.createdAt,
            updatedAt: row.updatedAt,
            visibility: row.visibility as CharacterNote["visibility"],
            ...(row.color !== null ? { color: row.color } : {}),
        }));

    const raw: StoredCharacter = {
        id: characterRow.id,
        schemaVersion: characterRow.schemaVersion,
        type: characterRow.type,
        system: characterRow.system,
        language,
        name: characterRow.name,
        baseStats: characterRow.baseStats,
        // Derived data is recomputed by `loadStoredCharacter`.
        modifiers: [],
        grants: [],
        selections,
        resources: { ...persistedNonHpResources, hp: sessionStateRow.hp },
        systemData: characterRow.systemData,
        notes,
        ...(Object.keys(session).length > 0 ? { session } : {}),
    };

    const rebuilt = loadStoredCharacter(raw);

    /* Lossless guards (the rebuild would otherwise reset these) -------- */
    const restoredSelections: CharacterSelections = { ...rebuilt.selections };

    // 3) Currency: `undefined` must stay unseeded (`null` row), never re-seeded.
    if (inventoryRow.currency === null) {
        delete restoredSelections.currency;
    } else {
        restoredSelections.currency = sanitizeCurrency(inventoryRow.currency);
    }

    // 4) `attuned` stays omitted when empty.
    if (
        restoredSelections.inventory.attuned &&
        restoredSelections.inventory.attuned.length === 0
    ) {
        restoredSelections.inventory = omitKeys(restoredSelections.inventory, [
            "attuned",
        ]);
    }

    return {
        ...rebuilt,
        // 1) Language is re-injected (flatten/build would reset it).
        language,
        selections: restoredSelections,
        // 2) 0 HP is never resurrected, `hp === baseMaxHp < resolvedMaxHp`
        //    never phantom-heals, and custom resource refs survive.
        resources: {
            ...persistedNonHpResources,
            ...rebuilt.resources,
            hp: sessionStateRow.hp,
        },
    };
}

/* -------------------------------------------------------------------------- */
/* Reads                                                                       */
/* -------------------------------------------------------------------------- */

/**
 * Reads every row of one character. Call inside a transaction that includes
 * all six character-state tables (see `CHARACTER_STATE_TABLE_NAMES`).
 */
export async function readCharacterBundle(
    db: RpvLocalDb,
    characterId: string
): Promise<DehydratedCharacterBundle | null> {
    const [
        characterRow,
        inventoryRow,
        sessionStateRow,
        resourceRows,
        conditionRows,
        noteRows,
    ] = await Promise.all([
        db.characters.get(characterId),
        db.inventories.get(characterId),
        db.sessionStates.get(characterId),
        db.resources.where("characterId").equals(characterId).toArray(),
        db.conditions.where("characterId").equals(characterId).toArray(),
        db.notes.where("characterId").equals(characterId).toArray(),
    ]);

    if (!characterRow || !inventoryRow || !sessionStateRow) {
        return null;
    }
    return {
        characterRow,
        inventoryRow,
        sessionStateRow,
        resourceRows,
        conditionRows,
        noteRows,
    };
}

export function characterStateTables(db: RpvLocalDb) {
    return [
        db.characters,
        db.inventories,
        db.sessionStates,
        db.resources,
        db.conditions,
        db.notes,
    ];
}

/** One `'r'` transaction, one read per table. */
export function loadHydratedCharacter(
    db: RpvLocalDb,
    characterId: string
): Promise<StoredCharacter | null> {
    return db.transaction("r", characterStateTables(db), async () => {
        const bundle = await readCharacterBundle(db, characterId);
        return bundle ? hydrateStoredCharacter(bundle) : null;
    });
}

function groupBy<T>(rows: T[], key: (row: T) => string): Map<string, T[]> {
    const grouped = new Map<string, T[]>();
    for (const row of rows) {
        const id = key(row);
        const list = grouped.get(id);
        if (list) {
            list.push(row);
        } else {
            grouped.set(id, [row]);
        }
    }
    return grouped;
}

/** Owner of each local character row, including ones hydration skips. */
export async function loadCharacterOwnerMap(
    db: RpvLocalDb
): Promise<Record<string, string>> {
    const rows = await db.characters.toArray();
    const owners: Record<string, string> = {};
    for (const row of rows) owners[row.id] = row.ownerId;
    return owners;
}

/**
 * Removes one character and its child rows. Must run inside a transaction
 * that already includes the character tables, events, rolls and the outbox.
 */
export async function deleteLocalCharacterRows(
    db: RpvLocalDb,
    characterId: string
): Promise<void> {
    await db.characters.delete(characterId);
    await db.inventories.delete(characterId);
    await db.sessionStates.delete(characterId);
    await db.resources.where("characterId").equals(characterId).delete();
    await db.conditions.where("characterId").equals(characterId).delete();
    await db.notes.where("characterId").equals(characterId).delete();
    await db.localEvents.where("characterId").equals(characterId).delete();
    await db.rollLogs.where("characterId").equals(characterId).delete();
    await db.outbox.where("characterId").equals(characterId).delete();
}

/** One `'r'` transaction, one full scan per table (no N+1). */
export function loadAllHydratedCharacters(
    db: RpvLocalDb
): Promise<StoredCharacter[]> {
    return db.transaction("r", characterStateTables(db), async () => {
        const [
            characterRows,
            inventoryRows,
            sessionRows,
            resourceRows,
            conditionRows,
            noteRows,
        ] = await Promise.all([
            db.characters.toArray(),
            db.inventories.toArray(),
            db.sessionStates.toArray(),
            db.resources.toArray(),
            db.conditions.toArray(),
            db.notes.toArray(),
        ]);

        const inventories = new Map(inventoryRows.map((r) => [r.characterId, r]));
        const sessions = new Map(sessionRows.map((r) => [r.characterId, r]));
        const resources = groupBy(resourceRows, (r) => r.characterId);
        const conditions = groupBy(conditionRows, (r) => r.characterId);
        const notes = groupBy(noteRows, (r) => r.characterId);

        const characters: StoredCharacter[] = [];
        const ordered = [...characterRows].sort(
            (a, b) =>
                a.createdAt.localeCompare(b.createdAt) ||
                a.id.localeCompare(b.id)
        );
        for (const characterRow of ordered) {
            if (characterRow.deletedAt !== null) continue;
            const inventoryRow = inventories.get(characterRow.id);
            const sessionStateRow = sessions.get(characterRow.id);
            if (!inventoryRow || !sessionStateRow) continue;

            const hydrated = hydrateStoredCharacter({
                characterRow,
                inventoryRow,
                sessionStateRow,
                resourceRows: resources.get(characterRow.id) ?? [],
                conditionRows: conditions.get(characterRow.id) ?? [],
                noteRows: notes.get(characterRow.id) ?? [],
            });
            if (hydrated) characters.push(hydrated);
        }

        return characters;
    });
}
