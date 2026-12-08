import { create } from "zustand";
import type {
    CharacterProps,
    CharacterType,
    Locale,
    Stats,
} from "@rpv/domain";
import { emptyInventory } from "@rpv/domain";
import { SystemKey } from "@/presets";
import {
    flattenStoredToForm,
    getResolvedStatsForCharacter,
    storedCharacterToProps,
} from "@/lib/character/characterAdapter";
import {
    buildNewStoredCharacter,
    rebuildStoredCharacter,
} from "@/lib/character/buildCharacter";
import { collectArmorClassFormulaGrants } from "@/lib/character/characterGrants";
import { readCharacterLevel } from "@/lib/character/skillModifiers";
import type { DeleteInventoryItemInput } from "@/lib/character/inventory";
import { getResourceMax } from "@/lib/character/presetStats";
import type { RestKind } from "@/lib/character/applyRest";
import type { VitalityChange } from "@/lib/character/vitality";
import { getSystemRules } from "@/lib/character/systemRules";
import {
    createCharacterNote,
    updateCharacterNote,
    type NoteColorChoice,
} from "@/lib/character/notes";
import type {
    CharacterSession,
    StoredCharacter,
} from "@/lib/character/storedCharacter";
import {
    GUEST_NAMESPACE,
    SYNC_META_KEY,
    getLocalDb,
    loadAllHydratedCharacters,
    loadCharacterOwnerMap,
    requestPersistentBrowserStorage,
} from "@/lib/localDb";
import {
    NON_OWNER_EVENT_TYPES,
    partitionStoredCharacters,
    stampsFromRosterLinks,
    type CharacterTableStamp,
} from "@/lib/campaigns/library";
import {
    buildUndoEvent,
    enrichEventForServer,
    findNextUndoableEvent,
    projectGameEvent,
    resolveHitDieHeal,
    type GameEvent,
    type GameEventOf,
    type GameEventPayloadMap,
    type GameEventType,
    type InventoryUpdateOp,
    type RollLogDetail,
    type RollLogEntry,
    type RollLogKind,
    type RollLogVisibility,
} from "@/lib/sync/events";
import { getActivePlayStamp } from "@/lib/play/activePlay";
import { useContentLocale } from "@/store/useContentLocale";
import {
    bindSyncRuntime,
    bumpRuntimeEpoch,
    computeRolledOffline,
    enqueueEventPersistence,
    enqueueRollLogPersistence,
    flushPendingCharacterPersistence,
    getActiveLocalDb,
    getActiveNamespace,
    getActiveSyncEngine,
    getRuntimeEpoch,
    getRuntimeEventContext,
    loadCharacterHistoryMap,
    registerCharacterStoreRuntimeAdapter,
    resetCharacterSyncRuntimeForTests,
    type BindSyncRuntimeOptions,
    type EnqueueEventPersistenceInput,
    type HydrateCharactersOptions,
    type RuntimeEventContext,
} from "@/store/characterSyncRuntime";

export type { CharacterType };
export type { StoredCharacter };
/** @deprecated Use StoredCharacter */
export type Character = StoredCharacter;

export {
    bindSyncRuntime,
    bumpRuntimeEpoch,
    computeRolledOffline,
    enqueueEventPersistence,
    enqueueRollLogPersistence,
    flushPendingCharacterPersistence,
    getActiveLocalDb,
    getActiveNamespace,
    getActiveSyncEngine,
    getRuntimeEventContext,
    loadCharacterHistoryMap,
    resetCharacterSyncRuntimeForTests,
    type BindSyncRuntimeOptions,
    type EnqueueEventPersistenceInput,
    type HydrateCharactersOptions,
    type RuntimeEventContext,
};

export interface ApplyVitalityOptions {
    rollLogId?: string;
}

export interface RecordRollLogInput {
    characterId?: string | null;
    rollKind: RollLogKind;
    label: string;
    payload: RollLogDetail;
    visibility?: RollLogVisibility;
    campaignId?: string | null;
    sessionId?: string | null;
    playSessionId?: string | null;
    playEncounterId?: string | null;
    id?: string;
    clientCreatedAt?: string;
}

interface CharacterStore {
    characters: StoredCharacter[];
    activeNamespace: string;
    hasHydratedFromDb: boolean;
    characterEventHistory: Record<string, GameEvent[]>;
    addCharacter: (
        formData: Record<string, unknown>,
        type: CharacterType,
        system: SystemKey
    ) => void;
    removeCharacter: (id: string) => void;
    clearCharacters: () => void;
    updateCharacter: (id: string, formData: Record<string, unknown>) => void;
    equipItem: (id: string, slotId: string, slug: string) => void;
    unequipItem: (id: string, slotId: string) => void;
    attuneItem: (id: string, slug: string) => void;
    unattuneItem: (id: string, slug: string) => void;
    unequipItemFromMultiSlot: (
        id: string,
        slotId: string,
        slug: string
    ) => void;
    addToBag: (id: string, slug: string, quantity?: number) => void;
    removeFromBag: (id: string, slug: string, quantity?: number) => void;
    useInventoryItem: (id: string, slug: string, quantity?: number) => void;
    spendItemCharges: (
        id: string,
        instanceId: string,
        amount?: number
    ) => void;
    setBagQuantity: (id: string, slug: string, quantity: number) => void;
    deleteInventoryItem: (id: string, input: DeleteInventoryItemInput) => void;
    unequipItemToBag: (
        id: string,
        slotId: string,
        restoredQuantity?: number,
        multiSlug?: string
    ) => void;
    updateResource: (id: string, resourceName: string, delta: number) => void;
    setCurrency: (id: string, ref: string, amount: number) => void;
    adjustCurrency: (id: string, ref: string, delta: number) => void;
    applyVitalityChange: (
        id: string,
        change: VitalityChange,
        options?: ApplyVitalityOptions
    ) => void;
    applyRest: (id: string, kind: RestKind) => void;
    addNote: (id: string, body: string) => void;
    updateNote: (
        id: string,
        noteId: string,
        body: string,
        color?: NoteColorChoice
    ) => void;
    deleteNote: (id: string, noteId: string) => void;
    setCharacterSession: (id: string, patch: CharacterSession) => void;
    canUndoSessionEvent: (characterId: string) => boolean;
    getNextUndoableEvent: (characterId: string) => GameEvent | null;
    undoLastSessionEvent: (characterId: string) => GameEvent | null;
    recordRollLog: (input: RecordRollLogInput) => RollLogEntry;
    hydrateCharactersFromDb: (
        options?: HydrateCharactersOptions | string
    ) => Promise<void>;
    tableCharacters: StoredCharacter[];
    /** Local row owner, keyed by character id. Not part of the snapshot. */
    characterOwners: Record<string, string>;
    /** Non-solo seat that should stamp events for a linked character. */
    characterTableStamp: Record<string, CharacterTableStamp>;
    getResolvedStats: (id: string) => Stats | undefined;
    getCharacterProps: (id: string) => CharacterProps | undefined;
    getFormDefaults: (id: string) => Record<string, unknown> | undefined;
}

/* -------------------------------------------------------------------------- */
/* Helpers                                                                     */
/* -------------------------------------------------------------------------- */

export function selectStoredCharacter(
    state: {
        characters: readonly StoredCharacter[];
        tableCharacters?: readonly StoredCharacter[];
    },
    id: string
): StoredCharacter | undefined {
    return (
        state.characters.find((character) => character.id === id) ??
        state.tableCharacters?.find((character) => character.id === id)
    );
}

function makeGameEvent<T extends GameEventType>(
    characterId: string,
    type: T,
    payload: GameEventPayloadMap[T],
    nowIso: string = new Date().toISOString()
): GameEventOf<T> {
    const ctx = getRuntimeEventContext();
    const stamp = useCharacterStore.getState().characterTableStamp?.[characterId];
    return {
        id: globalThis.crypto.randomUUID(),
        campaignId: stamp?.campaignId ?? ctx.campaignId,
        sessionId: stamp?.sessionId ?? ctx.sessionId,
        characterId,
        actorId: ctx.actorId,
        deviceId: ctx.deviceId,
        baseVersion: 0,
        clientCreatedAt: nowIso,
        type,
        payload,
    };
}

function sanitizeConditionList(value: unknown): string[] {
    if (!Array.isArray(value)) return [];
    return [
        ...new Set(
            value
                .filter((entry): entry is string => typeof entry === "string")
                .map((entry) => entry.trim())
                .filter(Boolean)
        ),
    ];
}

let isInternalMutation = false;

export const useCharacterStore = create<CharacterStore>()((set, get) => {
    const internalSet: typeof set = (partial, replace) => {
        isInternalMutation = true;
        try {
            if (replace) {
                set(partial as CharacterStore, true);
            } else {
                set(partial);
            }
        } finally {
            isInternalMutation = false;
        }
    };

    const appendHistory = (
        history: Record<string, GameEvent[]>,
        characterId: string,
        event: GameEvent
    ): Record<string, GameEvent[]> => {
        const prev = history[characterId] ?? [];
        return {
            ...history,
            [characterId]: [...prev, event],
        };
    };

    const storedById = (id: string): StoredCharacter | undefined =>
        selectStoredCharacter(get(), id);

    const dispatchCharacterEvent = (
        characterId: string,
        event: GameEvent,
        localeOverride?: Locale
    ): GameEvent | null => {
        const current = storedById(characterId);
        if (!current) return null;

        const ownerId = get().characterOwners?.[characterId];
        const actorId = getRuntimeEventContext().actorId;
        if (
            ownerId &&
            ownerId !== actorId &&
            !NON_OWNER_EVENT_TYPES.has(event.type)
        ) {
            return null;
        }

        const locale =
            localeOverride ?? useContentLocale.getState().contentLocale;
        const projected = projectGameEvent(current, event, undefined, {
            locale,
        });
        if (!projected.applied) {
            return null;
        }

        let enriched = enrichEventForServer(current, event, { locale });
        if (!enriched.inversePatch) {
            enriched = {
                ...enriched,
                inversePatch: projected.inversePatch,
            } as GameEvent;
        }

        internalSet((state) => {
            const inTable = (state.tableCharacters ?? []).some(
                (character) => character.id === characterId
            );
            const listKey = inTable ? "tableCharacters" : "characters";
            const list = state[listKey] ?? [];
            const nextList =
                enriched.type === "CHARACTER_DELETED"
                    ? list.filter((character) => character.id !== characterId)
                    : list.map((character) =>
                          character.id === characterId && projected.character
                              ? projected.character
                              : character
                      );
            return {
                [listKey]: nextList,
                characterEventHistory: appendHistory(
                    state.characterEventHistory,
                    characterId,
                    enriched
                ),
            };
        });

        enqueueEventPersistence({
            event: enriched,
            locale,
            preMutationSnapshot: current,
        });

        return enriched;
    };

    const dispatchInventoryOp = (id: string, action: InventoryUpdateOp) => {
        const event = makeGameEvent(id, "INVENTORY_UPDATED", { action });
        dispatchCharacterEvent(id, event);
    };

    return {
        characters: [],
        tableCharacters: [],
        characterOwners: {},
        characterTableStamp: {},
        activeNamespace: GUEST_NAMESPACE,
        hasHydratedFromDb: false,
        characterEventHistory: {},

        addCharacter: (formData, type, system) => {
            const locale = useContentLocale.getState().contentLocale;
            const built = buildNewStoredCharacter(
                formData,
                type,
                system,
                locale
            );
            const event = makeGameEvent(built.id, "CHARACTER_CREATED", {
                characterType: type,
                system,
                locale,
                formData,
                snapshot: built,
            });
            const projected = projectGameEvent(null, event, undefined, {
                locale,
            });
            if (!projected.applied || !projected.character) {
                return;
            }
            const persistedEvent: GameEventOf<"CHARACTER_CREATED"> = {
                ...event,
                inversePatch: projected.inversePatch,
                payload: {
                    ...event.payload,
                    snapshot: projected.character,
                },
            };

            internalSet((state) => ({
                characters: [...state.characters, projected.character!],
                characterEventHistory: appendHistory(
                    state.characterEventHistory,
                    built.id,
                    persistedEvent
                ),
            }));

            enqueueEventPersistence({
                event: persistedEvent,
                locale,
                preMutationSnapshot: null,
            });
            void requestPersistentBrowserStorage();
        },

        removeCharacter: (id) => {
            const nowIso = new Date().toISOString();
            const event = makeGameEvent(
                id,
                "CHARACTER_DELETED",
                { deletedAt: nowIso, reason: "user_delete" },
                nowIso
            );
            dispatchCharacterEvent(id, event);
        },

        clearCharacters: () => {
            const existing = get().characters;
            if (existing.length === 0) return;

            const nowIso = new Date().toISOString();
            for (const char of existing) {
                const event = makeGameEvent(
                    char.id,
                    "CHARACTER_DELETED",
                    { deletedAt: nowIso, reason: "clear_all" },
                    nowIso
                );
                dispatchCharacterEvent(char.id, event);
            }
        },

        updateCharacter: (id, formData) => {
            const current = storedById(id);
            if (!current) return;

            const locale = useContentLocale.getState().contentLocale;
            const rebuilt = rebuildStoredCharacter(current, formData, locale);
            const event = makeGameEvent(id, "CHARACTER_BUILD_UPDATED", {
                locale,
                formData,
                snapshot: rebuilt,
            });
            dispatchCharacterEvent(id, event, locale);
            void requestPersistentBrowserStorage();
        },

        equipItem: (id, slotId, slug) =>
            dispatchInventoryOp(id, { type: "equip", slotId, slug }),

        attuneItem: (id, slug) =>
            dispatchInventoryOp(id, { type: "attune", slug }),

        unattuneItem: (id, slug) =>
            dispatchInventoryOp(id, { type: "unattune", slug }),

        unequipItem: (id, slotId) =>
            dispatchInventoryOp(id, { type: "unequip", slotId }),

        unequipItemFromMultiSlot: (id, slotId, slug) =>
            dispatchInventoryOp(id, { type: "unequip_multi", slotId, slug }),

        addToBag: (id, slug, quantity = 1) =>
            dispatchInventoryOp(id, { type: "add_to_bag", slug, quantity }),

        removeFromBag: (id, slug, quantity = 1) =>
            dispatchInventoryOp(id, {
                type: "remove_from_bag",
                slug,
                quantity,
            }),

        useInventoryItem: (id, slug, quantity = 1) =>
            dispatchInventoryOp(id, { type: "use_item", slug, quantity }),

        spendItemCharges: (id, instanceId, amount = 1) =>
            dispatchInventoryOp(id, {
                type: "spend_charges",
                instanceId,
                amount,
            }),

        setBagQuantity: (id, slug, quantity) =>
            dispatchInventoryOp(id, {
                type: "set_bag_quantity",
                slug,
                quantity,
            }),

        deleteInventoryItem: (id, input) =>
            dispatchInventoryOp(id, {
                type: "delete_item",
                slug: input.slug,
                slotId: input.slotId,
                multiEquipped: input.multiEquipped,
            }),

        unequipItemToBag: (id, slotId, restoredQuantity = 1, multiSlug) =>
            dispatchInventoryOp(id, {
                type: "unequip_to_bag",
                slotId,
                restoredQuantity,
                multiSlug,
            }),

        updateResource: (id, resourceName, delta) => {
            const current = storedById(id);
            if (!current) return;

            const maxCap = getResourceMax(current, resourceName);
            const event = makeGameEvent(id, "RESOURCE_DELTA", {
                ref: resourceName,
                delta,
                ...(maxCap !== undefined ? { maxCap } : {}),
            });
            dispatchCharacterEvent(id, event);
        },

        setCurrency: (id, ref, amount) => {
            const event = makeGameEvent(id, "CURRENCY_SET", {
                mode: "set",
                ref,
                amount,
            });
            dispatchCharacterEvent(id, event);
        },

        adjustCurrency: (id, ref, delta) => {
            const event = makeGameEvent(id, "CURRENCY_SET", {
                mode: "adjust",
                ref,
                delta,
            });
            dispatchCharacterEvent(id, event);
        },

        applyVitalityChange: (id, change, options) => {
            const current = storedById(id);
            if (!current) return;

            const rollLogId = options?.rollLogId;
            let event: GameEvent;

            switch (change.type) {
                case "damage":
                    event = makeGameEvent(id, "VITALITY_DAMAGE", {
                        amount: change.amount,
                    });
                    break;
                case "heal": {
                    const maxHpCap = getResourceMax(current, "hp");
                    event = makeGameEvent(id, "VITALITY_HEAL", {
                        amount: change.amount,
                        ...(maxHpCap !== undefined ? { maxHpCap } : {}),
                        clearDeathSavesWhenPositive: true,
                        ...(rollLogId ? { rollLogId } : {}),
                    });
                    break;
                }
                case "setTempHp":
                    event = makeGameEvent(id, "TEMP_HP_SET", {
                        value: change.value,
                        ...(rollLogId ? { rollLogId } : {}),
                    });
                    break;
                case "deathSave":
                    event = makeGameEvent(id, "DEATH_SAVE_SET", {
                        mode: "outcome",
                        outcome: change.outcome,
                        ...(rollLogId ? { rollLogId } : {}),
                    });
                    break;
                case "spendHitDie": {
                    const vitality = getSystemRules(current.system).vitality;
                    const maxHpCap = getResourceMax(current, "hp");
                    event = makeGameEvent(id, "HIT_DIE_SPENT", {
                        dieRoll: change.dieRoll,
                        healAmount: resolveHitDieHeal(current, change.dieRoll),
                        ...(maxHpCap !== undefined ? { maxHpCap } : {}),
                        hitDiceRef: vitality?.hitDiceRef ?? "hit-dice",
                        ...(rollLogId ? { rollLogId } : {}),
                    });
                    break;
                }
            }

            dispatchCharacterEvent(id, event);
        },

        applyRest: (id, kind) => {
            const event = makeGameEvent(id, "REST_APPLIED", { kind });
            dispatchCharacterEvent(id, event);
        },

        addNote: (id, body) => {
            const current = storedById(id);
            if (!current) return;

            const note = createCharacterNote(body);
            if (!note) return;

            const event = makeGameEvent(id, "NOTE_UPSERTED", { note });
            dispatchCharacterEvent(id, event);
        },

        updateNote: (id, noteId, body, color) => {
            const current = storedById(id);
            if (!current) return;

            const existing = (current.notes ?? []).find(
                (note) => note.id === noteId
            );
            if (!existing) return;

            const next = updateCharacterNote(existing, body, color);
            if (!next) return;

            const event = makeGameEvent(id, "NOTE_UPSERTED", {
                note: next,
                ...(color !== undefined ? { color } : {}),
            });
            dispatchCharacterEvent(id, event);
        },

        deleteNote: (id, noteId) => {
            const nowIso = new Date().toISOString();
            const event = makeGameEvent(
                id,
                "NOTE_DELETED",
                { noteId, deletedAt: nowIso },
                nowIso
            );
            dispatchCharacterEvent(id, event);
        },

        setCharacterSession: (id, patch) => {
            const current = storedById(id);
            if (!current) return;

            if ("concentratingOn" in patch) {
                dispatchCharacterEvent(
                    id,
                    makeGameEvent(id, "CONCENTRATION_SET", {
                        concentration: patch.concentratingOn ?? null,
                    })
                );
            }

            if ("activeConditions" in patch) {
                const latest = storedById(id);
                const prev = latest?.session?.activeConditions ?? [];
                const target = sanitizeConditionList(patch.activeConditions);

                for (const slug of prev) {
                    if (!target.includes(slug)) {
                        dispatchCharacterEvent(
                            id,
                            makeGameEvent(id, "CONDITION_REMOVED", { slug })
                        );
                    }
                }
                for (const slug of target) {
                    if (!prev.includes(slug)) {
                        dispatchCharacterEvent(
                            id,
                            makeGameEvent(id, "CONDITION_ADDED", { slug })
                        );
                    }
                }
            }

            if ("exhaustion" in patch) {
                dispatchCharacterEvent(
                    id,
                    makeGameEvent(id, "EXHAUSTION_SET", {
                        level: patch.exhaustion ?? 0,
                    })
                );
            }

            if ("tempHp" in patch) {
                dispatchCharacterEvent(
                    id,
                    makeGameEvent(id, "TEMP_HP_SET", {
                        value: patch.tempHp ?? 0,
                    })
                );
            }

            if ("deathSaves" in patch) {
                dispatchCharacterEvent(
                    id,
                    makeGameEvent(id, "DEATH_SAVE_SET", {
                        mode: "set",
                        deathSaves: patch.deathSaves ?? null,
                    })
                );
            }

            if ("metaPoints" in patch && patch.metaPoints) {
                for (const [ref, value] of Object.entries(patch.metaPoints)) {
                    dispatchCharacterEvent(
                        id,
                        makeGameEvent(id, "META_POINT_SET", { ref, value })
                    );
                }
            }
        },

        canUndoSessionEvent: (characterId) => {
            const history = get().characterEventHistory[characterId] ?? [];
            return findNextUndoableEvent(history) !== null;
        },

        getNextUndoableEvent: (characterId) => {
            const history = get().characterEventHistory[characterId] ?? [];
            return findNextUndoableEvent(history);
        },

        undoLastSessionEvent: (characterId) => {
            const history = get().characterEventHistory[characterId] ?? [];
            const target = findNextUndoableEvent(history);
            if (!target) return null;

            const current = storedById(characterId);
            if (!current) return null;

            const ctx = getRuntimeEventContext();
            const undoEvent = buildUndoEvent(target, {
                actorId: ctx.actorId,
                deviceId: ctx.deviceId,
                baseVersion: 0,
                nowIso: new Date().toISOString(),
            });

            return dispatchCharacterEvent(characterId, undoEvent);
        },

        recordRollLog: (input) => {
            const ctx = getRuntimeEventContext();
            const play = getActivePlayStamp();
            const entry: RollLogEntry = {
                id: input.id ?? globalThis.crypto.randomUUID(),
                campaignId:
                    input.campaignId !== undefined
                        ? input.campaignId
                        : play
                          ? play.campaignId
                          : ctx.campaignId,
                sessionId:
                    input.sessionId !== undefined
                        ? input.sessionId
                        : play
                          ? play.rosterSessionId
                          : ctx.sessionId,
                playSessionId:
                    input.playSessionId !== undefined
                        ? input.playSessionId
                        : play?.playSessionId ?? null,
                playEncounterId:
                    input.playEncounterId !== undefined
                        ? input.playEncounterId
                        : play?.playEncounterId ?? null,
                characterId: input.characterId ?? null,
                actorId: ctx.actorId,
                deviceId: ctx.deviceId,
                rollKind: input.rollKind,
                label: input.label,
                payload: input.payload,
                rolledOffline: computeRolledOffline(),
                visibility: input.visibility ?? "party",
                clientCreatedAt:
                    input.clientCreatedAt ?? new Date().toISOString(),
            };
            enqueueRollLogPersistence(entry);
            return entry;
        },

        hydrateCharactersFromDb: async (options) => {
            const targetNamespace =
                typeof options === "string"
                    ? options
                    : (options?.namespace ?? getActiveNamespace());
            const preserveInMemoryIfDbEmpty =
                typeof options === "object" &&
                options?.preserveInMemoryIfDbEmpty === true;

            if (typeof indexedDB === "undefined") {
                internalSet({
                    activeNamespace: targetNamespace,
                    hasHydratedFromDb: true,
                });
                return;
            }

            const expectedEpoch = getRuntimeEpoch();
            await flushPendingCharacterPersistence();
            if (expectedEpoch !== getRuntimeEpoch()) {
                return;
            }

            const db = getLocalDb(targetNamespace);
            const [hydrated, historyMap, owners, meta] = await Promise.all([
                loadAllHydratedCharacters(db),
                loadCharacterHistoryMap(db),
                loadCharacterOwnerMap(db),
                db.syncMeta.get(SYNC_META_KEY),
            ]);
            const selfId =
                targetNamespace === GUEST_NAMESPACE
                    ? GUEST_NAMESPACE
                    : targetNamespace;
            const partitioned = partitionStoredCharacters(
                hydrated,
                owners,
                selfId
            );

            if (expectedEpoch !== getRuntimeEpoch()) {
                return;
            }

            if (
                preserveInMemoryIfDbEmpty &&
                partitioned.characters.length === 0 &&
                partitioned.tableCharacters.length === 0 &&
                get().characters.length > 0
            ) {
                internalSet({
                    activeNamespace: targetNamespace,
                    hasHydratedFromDb: true,
                });
                return;
            }

            internalSet({
                characters: partitioned.characters,
                tableCharacters: partitioned.tableCharacters,
                characterOwners: owners,
                characterTableStamp: stampsFromRosterLinks(meta?.rosterLinks ?? []),
                characterEventHistory: historyMap,
                activeNamespace: targetNamespace,
                hasHydratedFromDb: true,
            });
        },

        getResolvedStats: (id) => {
            const char = storedById(id);
            if (!char) return undefined;
            return getResolvedStatsForCharacter(
                storedCharacterToProps(char),
                char.selections.inventory ?? emptyInventory(),
                char.system,
                collectArmorClassFormulaGrants(
                    char.selections,
                    char.language,
                    readCharacterLevel(char.systemData),
                    char.system
                ),
                { activeConditions: char.session?.activeConditions }
            );
        },

        getCharacterProps: (id) => {
            const char = storedById(id);
            if (!char) return undefined;
            return storedCharacterToProps(char);
        },

        getFormDefaults: (id) => {
            const char = storedById(id);
            if (!char) return undefined;
            return flattenStoredToForm(char, char.system);
        },
    };
});

useCharacterStore.subscribe((state, prevState) => {
    if (isInternalMutation) return;
    if (state.characters !== prevState.characters) {
        bumpRuntimeEpoch();
        isInternalMutation = true;
        try {
            useCharacterStore.setState({ characterEventHistory: {} });
        } finally {
            isInternalMutation = false;
        }
    }
});

registerCharacterStoreRuntimeAdapter({
    applyExternalCharacters: (characters, owners, rosterLinks) => {
        const selfId = getRuntimeEventContext().actorId;
        const partitioned = partitionStoredCharacters(characters, owners, selfId);
        isInternalMutation = true;
        try {
            useCharacterStore.setState({
                characters: partitioned.characters,
                tableCharacters: partitioned.tableCharacters,
                characterOwners: owners,
                characterTableStamp: stampsFromRosterLinks(rosterLinks),
            });
        } finally {
            isInternalMutation = false;
        }
    },
    applyEventHistory: (characterEventHistory) => {
        isInternalMutation = true;
        try {
            useCharacterStore.setState({ characterEventHistory });
        } finally {
            isInternalMutation = false;
        }
    },
    hydrateFromDb: (options) =>
        useCharacterStore.getState().hydrateCharactersFromDb(options),
    setActiveNamespace: (activeNamespace) => {
        isInternalMutation = true;
        try {
            useCharacterStore.setState({ activeNamespace });
        } finally {
            isInternalMutation = false;
        }
    },
    resetStoreForTests: () => {
        isInternalMutation = true;
        try {
            useCharacterStore.setState({
                characters: [],
                tableCharacters: [],
                characterOwners: {},
                characterTableStamp: {},
                activeNamespace: GUEST_NAMESPACE,
                hasHydratedFromDb: false,
                characterEventHistory: {},
            });
        } finally {
            isInternalMutation = false;
        }
    },
});
