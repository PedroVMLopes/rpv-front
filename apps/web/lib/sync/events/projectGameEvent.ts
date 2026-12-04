/**
 * Pure, deterministic projection of a `GameEvent` onto a `StoredCharacter`.
 *
 * Rules (see AGENTS.md):
 * - No React / Zustand / Supabase, no clock, no random ids. Instance ids for
 *   charged items are derived from the event (`instanceIds` or
 *   `${event.id}:${n}`) so every replica converges to the same state.
 * - Never branches on an RPG system name; rules come from
 *   `getSystemRules(character.system)` and `@rpv/content` helpers.
 */
import type { CharacterInventory, Locale } from "@rpv/domain";
import {
    applyDamage,
    applyDeathSaveMark,
    applyHeal,
    isDead,
    isDying,
} from "@/lib/character/vitality";
import { applyRest as applyRestResources } from "@/lib/character/applyRest";
import {
    flattenStoredToForm,
    getResolvedStatsForCharacter,
    storedCharacterToProps,
} from "@/lib/character/characterAdapter";
import {
    buildStoredCharacter,
    rebuildStoredCharacter,
} from "@/lib/character/buildCharacter";
import { readLevelFromForm } from "@/lib/character/level";
import { getResourceMax } from "@/lib/character/presetStats";
import { getSystemRules } from "@/lib/character/systemRules";
import { resolveInventoryGrantProvenance } from "@/lib/character/materializeInventoryGrants";
import {
    adjustCurrencyAmount,
    sanitizeCurrency,
    setCurrencyAmount,
} from "@/lib/character/materializeCurrencyGrants";
import {
    addToBag,
    attuneItem,
    deleteInventoryItem,
    equipItem,
    rechargeLongRestItemCharges,
    removeFromBag,
    setBagQuantity,
    spendItemCharges,
    unattuneItem,
    unequipItem,
    unequipItemFromMultiSlot,
    useInventoryItem as consumeInventoryItem,
} from "@/lib/character/inventory";
import { mergeCharacterSession } from "@/lib/character/session";
import { sanitizeCharacterNotes } from "@/lib/character/notes";
import type {
    CharacterDeathSaves,
    CharacterNote,
    CharacterSession,
    StoredCharacter,
} from "@/lib/character/storedCharacter";
import type {
    GameEvent,
    InventoryUpdateOp,
    InversePatch,
} from "./gameEvent.types";

export type ProjectGameEventStatus =
    | "applied"
    | "duplicate"
    | "rejected"
    | "noop";

export type ProjectGameEventResult = {
    status: ProjectGameEventStatus;
    /** `true` only when `status === "applied"`. */
    applied: boolean;
    /** Resulting character (`null` after `CHARACTER_DELETED` / missing). */
    character: StoredCharacter | null;
    /** Field-scoped pre-event values; `{ kind: "noop" }` when nothing changed. */
    inversePatch: InversePatch;
    /** Machine-readable reason for `rejected` / `noop`. */
    reason?: string;
};

export type ProjectGameEventOptions = {
    /** Content locale used when a rebuild is required. Defaults to the character language. */
    locale?: Locale;
};

const NOOP: InversePatch = { kind: "noop" };

/* -------------------------------------------------------------------------- */
/* Small pure utilities                                                        */
/* -------------------------------------------------------------------------- */

function deepEqual(a: unknown, b: unknown): boolean {
    if (a === b) return true;
    if (
        a === null ||
        b === null ||
        typeof a !== "object" ||
        typeof b !== "object"
    ) {
        return false;
    }
    if (Array.isArray(a) !== Array.isArray(b)) return false;

    if (Array.isArray(a) && Array.isArray(b)) {
        return (
            a.length === b.length && a.every((v, i) => deepEqual(v, b[i]))
        );
    }

    const left = a as Record<string, unknown>;
    const right = b as Record<string, unknown>;
    const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
    for (const key of keys) {
        if (!deepEqual(left[key], right[key])) return false;
    }
    return true;
}

function clamp(value: number, min: number, max: number): number {
    return Math.max(min, Math.min(max, value));
}

function toInt(value: number): number {
    return Number.isFinite(value) ? Math.floor(value) : 0;
}

function hpCap(character: StoredCharacter, explicit?: number): number {
    return explicit ?? getResourceMax(character, "hp") ?? Number.POSITIVE_INFINITY;
}

function withSession(
    character: StoredCharacter,
    patch: CharacterSession
): StoredCharacter {
    return {
        ...character,
        session: mergeCharacterSession(character.session, patch),
    };
}

/* -------------------------------------------------------------------------- */
/* Rebuild (inventory)                                                         */
/* -------------------------------------------------------------------------- */

/**
 * Rebuild grants/modifiers for a new inventory while keeping live state safe:
 * - `language` is re-injected (flatten drops it, build would reset to default).
 * - HP is not resurrected / reset by `hpSync` (0 stays 0, "full" follows a
 *   higher max, otherwise clamp to the new max).
 */
function rebuildWithInventory(
    character: StoredCharacter,
    inventory: CharacterInventory,
    locale: Locale
): StoredCharacter {
    const prevHp = character.resources.hp ?? 0;
    const prevMaxHp = getResourceMax(character, "hp");

    const rebuilt = rebuildStoredCharacter(
        character,
        {
            ...flattenStoredToForm(character, character.system),
            language: character.language,
            inventory,
        },
        locale
    );

    const nextMaxHp = getResourceMax(rebuilt, "hp");
    let hp = prevHp;
    if (nextMaxHp !== undefined) {
        if (prevHp === 0) {
            hp = 0;
        } else if (
            prevMaxHp !== undefined &&
            prevHp === prevMaxHp &&
            nextMaxHp > prevMaxHp
        ) {
            hp = nextMaxHp;
        } else {
            hp = Math.min(prevHp, nextMaxHp);
        }
    }

    return {
        ...rebuilt,
        language: character.language,
        resources: { ...rebuilt.resources, hp },
    };
}

/* -------------------------------------------------------------------------- */
/* Vitality                                                                    */
/* -------------------------------------------------------------------------- */

type VitalityState = {
    hp: number;
    tempHp: number;
    deathSaves: CharacterDeathSaves | undefined;
};

function readVitality(character: StoredCharacter): VitalityState {
    return {
        hp: character.resources.hp ?? 0,
        tempHp: character.session?.tempHp ?? 0,
        deathSaves: character.session?.deathSaves ?? undefined,
    };
}

/**
 * Unlike `vitality.ts`'s private writer this goes through
 * `mergeCharacterSession`, so `exhaustion` and `metaPoints` survive.
 */
function writeVitality(
    character: StoredCharacter,
    next: VitalityState,
    extraResources?: Record<string, number>
): StoredCharacter {
    return withSession(
        {
            ...character,
            resources: {
                ...character.resources,
                hp: next.hp,
                ...extraResources,
            },
        },
        { tempHp: next.tempHp, deathSaves: next.deathSaves ?? null }
    );
}

function vitalityInverse(
    before: StoredCharacter,
    after: StoredCharacter,
    extraRefs: readonly string[] = []
): InversePatch {
    const b = readVitality(before);
    const a = readVitality(after);
    const patch: Extract<InversePatch, { kind: "vitality" }> = {
        kind: "vitality",
    };
    let changed = false;

    if (b.hp !== a.hp) {
        patch.hp = b.hp;
        changed = true;
    }
    if (b.tempHp !== a.tempHp) {
        patch.tempHp = b.tempHp;
        changed = true;
    }
    if (!deepEqual(b.deathSaves, a.deathSaves)) {
        patch.deathSaves = b.deathSaves ?? null;
        changed = true;
    }
    for (const ref of extraRefs) {
        const prev = before.resources[ref] ?? 0;
        if (prev !== (after.resources[ref] ?? 0)) {
            patch.resources = { ...patch.resources, [ref]: prev };
            changed = true;
        }
    }

    return changed ? patch : NOOP;
}

export function resolveHitDieHeal(
    character: StoredCharacter,
    dieRoll: number
): number {
    const vitality = getSystemRules(character.system).vitality;
    if (!vitality) {
        return Math.max(1, dieRoll);
    }
    const resolved = getResolvedStatsForCharacter(
        storedCharacterToProps(character),
        character.selections.inventory,
        character.system,
        [],
        { activeConditions: character.session?.activeConditions }
    );
    return vitality.hitDieHeal(dieRoll, resolved.constitution);
}

/* -------------------------------------------------------------------------- */
/* Inventory                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * Charged items get random ids from `inventory.ts`. Replace every instance id
 * that did not exist before with a deterministic one.
 */
function stabilizeInstanceIds(
    previous: CharacterInventory,
    next: CharacterInventory,
    eventId: string,
    provided?: readonly string[]
): CharacterInventory {
    const known = new Set(
        previous.bag.flatMap((stack) =>
            stack.instanceId ? [stack.instanceId] : []
        )
    );
    let n = 0;
    let changed = false;
    const bag = next.bag.map((stack) => {
        if (!stack.instanceId || known.has(stack.instanceId)) {
            return stack;
        }
        const instanceId = provided?.[n] ?? `${eventId}:${n}`;
        n += 1;
        changed = true;
        return { ...stack, instanceId };
    });
    return changed ? { ...next, bag } : next;
}

function provenanceFor(
    character: StoredCharacter,
    slug: string | undefined,
    locale: Locale
): string | undefined {
    if (!slug) return undefined;
    const level = readLevelFromForm(
        flattenStoredToForm(character, character.system)
    );
    return resolveInventoryGrantProvenance(
        character.selections,
        slug,
        locale,
        character.system,
        level
    );
}

function applyInventoryOp(
    character: StoredCharacter,
    op: InventoryUpdateOp,
    eventId: string,
    locale: Locale
): CharacterInventory {
    const inventory = character.selections.inventory;
    const system = character.system;

    switch (op.type) {
        case "replace":
            return op.inventory;
        case "add_to_bag":
            return stabilizeInstanceIds(
                inventory,
                addToBag(inventory, op.slug, op.quantity ?? 1, undefined, system),
                eventId,
                op.instanceIds
            );
        case "remove_from_bag":
            return removeFromBag(inventory, op.slug, op.quantity ?? 1);
        case "use_item":
            return consumeInventoryItem(inventory, op.slug, op.quantity ?? 1);
        case "spend_charges":
            return spendItemCharges(inventory, op.instanceId, op.amount ?? 1);
        case "set_bag_quantity":
            return setBagQuantity(inventory, op.slug, op.quantity, system);
        case "delete_item":
            return deleteInventoryItem(inventory, {
                slug: op.slug,
                slotId: op.slotId,
                multiEquipped: op.multiEquipped,
            });
        case "equip":
            return equipItem(inventory, op.slotId, op.slug, system);
        case "attune":
            return attuneItem(inventory, op.slug, system);
        case "unattune":
            return unattuneItem(inventory, op.slug);
        case "unequip": {
            const slug = inventory.equipped[op.slotId];
            return stabilizeInstanceIds(
                inventory,
                unequipItem(
                    inventory,
                    op.slotId,
                    system,
                    provenanceFor(character, slug, locale),
                    op.restoredQuantity ?? 1
                ),
                eventId
            );
        }
        case "unequip_multi":
            return stabilizeInstanceIds(
                inventory,
                unequipItemFromMultiSlot(
                    inventory,
                    op.slotId,
                    op.slug,
                    system,
                    provenanceFor(character, op.slug, locale),
                    op.restoredQuantity ?? 1
                ),
                eventId
            );
        case "unequip_to_bag": {
            const slug = op.multiSlug ?? inventory.equipped[op.slotId];
            const provenance = provenanceFor(character, slug, locale);
            const restored = op.restoredQuantity ?? 1;
            return stabilizeInstanceIds(
                inventory,
                op.multiSlug
                    ? unequipItemFromMultiSlot(
                          inventory,
                          op.slotId,
                          op.multiSlug,
                          system,
                          provenance,
                          restored
                      )
                    : unequipItem(
                          inventory,
                          op.slotId,
                          system,
                          provenance,
                          restored
                      ),
                eventId
            );
        }
    }
}

/** Copy `charges` from `target` onto stacks of `inventory` with matching instance ids. */
function mergeChargesFrom(
    inventory: CharacterInventory,
    target: CharacterInventory
): CharacterInventory {
    const byInstance = new Map(
        target.bag.flatMap((stack) =>
            stack.instanceId && stack.charges
                ? [[stack.instanceId, stack.charges] as const]
                : []
        )
    );
    let changed = false;
    const bag = inventory.bag.map((stack) => {
        const charges = stack.instanceId
            ? byInstance.get(stack.instanceId)
            : undefined;
        if (!charges || deepEqual(charges, stack.charges)) {
            return stack;
        }
        changed = true;
        return { ...stack, charges: { ...charges } };
    });
    return changed ? { ...inventory, bag } : inventory;
}

function chargeSnapshot(
    inventory: CharacterInventory
): Record<string, number> {
    const out: Record<string, number> = {};
    for (const stack of inventory.bag) {
        if (stack.instanceId && stack.charges) {
            out[stack.instanceId] = stack.charges.current;
        }
    }
    return out;
}

/* -------------------------------------------------------------------------- */
/* Inverse patch application (UNDO_APPLIED)                                    */
/* -------------------------------------------------------------------------- */

function applyInversePatch(
    character: StoredCharacter,
    patch: InversePatch,
    locale: Locale
): StoredCharacter {
    switch (patch.kind) {
        case "noop":
            return character;

        case "vitality": {
            const current = readVitality(character);
            return writeVitality(
                character,
                {
                    hp: patch.hp ?? current.hp,
                    tempHp: patch.tempHp ?? current.tempHp,
                    deathSaves:
                        patch.deathSaves === undefined
                            ? current.deathSaves
                            : (patch.deathSaves ?? undefined),
                },
                patch.resources
            );
        }

        case "resources":
            return {
                ...character,
                resources: { ...character.resources, ...patch.values },
            };

        case "rest": {
            let next: StoredCharacter = {
                ...character,
                resources: { ...character.resources, ...patch.resources },
            };
            const sessionPatch: CharacterSession = {};
            if (patch.tempHp !== undefined) sessionPatch.tempHp = patch.tempHp;
            if (patch.deathSaves !== undefined) {
                sessionPatch.deathSaves = patch.deathSaves;
            }
            if (Object.keys(sessionPatch).length > 0) {
                next = withSession(next, sessionPatch);
            }
            if (patch.itemCharges) {
                const charges = patch.itemCharges;
                const inventory = next.selections.inventory;
                next = {
                    ...next,
                    selections: {
                        ...next.selections,
                        inventory: {
                            ...inventory,
                            bag: inventory.bag.map((stack) =>
                                stack.instanceId &&
                                stack.charges &&
                                charges[stack.instanceId] !== undefined
                                    ? {
                                          ...stack,
                                          charges: {
                                              ...stack.charges,
                                              current:
                                                  charges[stack.instanceId],
                                          },
                                      }
                                    : stack
                            ),
                        },
                    },
                };
            }
            return next;
        }

        case "session_field": {
            if (patch.field === "exhaustion") {
                return withSession(character, { exhaustion: patch.value });
            }
            if (patch.field === "concentratingOn") {
                return withSession(character, {
                    concentratingOn: patch.value,
                });
            }
            const list = [...(character.session?.activeConditions ?? [])];
            const index = list.indexOf(patch.slug);
            if (patch.wasPresent) {
                if (index < 0) {
                    list.splice(
                        clamp(patch.index ?? list.length, 0, list.length),
                        0,
                        patch.slug
                    );
                }
            } else if (index >= 0) {
                list.splice(index, 1);
            }
            return withSession(character, { activeConditions: list });
        }

        case "meta_point":
            return withSession(character, {
                metaPoints: { [patch.ref]: patch.value },
            });

        case "inventory":
            return rebuildWithInventory(character, patch.inventory, locale);

        case "currency": {
            if (patch.mode === "replace") {
                return {
                    ...character,
                    selections: {
                        ...character.selections,
                        currency: patch.previous
                            ? { ...patch.previous }
                            : undefined,
                    },
                };
            }
            const wallet = { ...(character.selections.currency ?? {}) };
            for (const [ref, value] of Object.entries(patch.previous)) {
                if (value === null) {
                    delete wallet[ref];
                } else {
                    wallet[ref] = value;
                }
            }
            const empty = Object.keys(wallet).length === 0;
            return {
                ...character,
                selections: {
                    ...character.selections,
                    currency:
                        empty && patch.walletWasUndefined ? undefined : wallet,
                },
            };
        }

        case "note": {
            const notes = (character.notes ?? []).filter(
                (note) => note.id !== patch.noteId
            );
            if (patch.previous) {
                const existing = character.notes ?? [];
                const at = existing.findIndex((n) => n.id === patch.noteId);
                const target =
                    at >= 0 ? at : (patch.index ?? 0);
                notes.splice(clamp(target, 0, notes.length), 0, patch.previous);
            }
            return { ...character, notes };
        }
    }
}

/* -------------------------------------------------------------------------- */
/* Event handlers                                                              */
/* -------------------------------------------------------------------------- */

type Handled =
    | { character: StoredCharacter | null; inverse: InversePatch }
    | { rejected: string };

function reject(reason: string): Handled {
    return { rejected: reason };
}

function handleLoaded(
    character: StoredCharacter,
    event: GameEvent,
    locale: Locale
): Handled {
    switch (event.type) {
        case "VITALITY_DAMAGE": {
            const state = readVitality(character);
            const next = applyDamage({
                hp: state.hp,
                tempHp: state.tempHp,
                amount: event.payload.amount,
            });
            const after = writeVitality(character, {
                ...state,
                hp: next.hp,
                tempHp: next.tempHp,
            });
            return {
                character: after,
                inverse: vitalityInverse(character, after),
            };
        }

        case "VITALITY_HEAL": {
            const state = readVitality(character);
            const healed = applyHeal({
                hp: state.hp,
                maxHp: hpCap(character, event.payload.maxHpCap),
                amount: event.payload.amount,
                deathSaves: state.deathSaves,
            });
            const hp = Math.max(state.hp, healed.hp);
            const deathSaves =
                event.payload.clearDeathSavesWhenPositive && hp > 0
                    ? undefined
                    : healed.deathSaves;
            const after = writeVitality(character, {
                ...state,
                hp,
                deathSaves,
            });
            return {
                character: after,
                inverse: vitalityInverse(character, after),
            };
        }

        case "TEMP_HP_SET": {
            const state = readVitality(character);
            const after = writeVitality(character, {
                ...state,
                tempHp: Math.max(0, toInt(event.payload.value)),
            });
            return {
                character: after,
                inverse: vitalityInverse(character, after),
            };
        }

        case "DEATH_SAVE_SET": {
            const payload = event.payload;
            const state = readVitality(character);

            if (payload.mode === "set") {
                const after = withSession(character, {
                    deathSaves: payload.deathSaves,
                });
                return {
                    character: after,
                    inverse: vitalityInverse(character, after),
                };
            }

            if (!isDying(state.hp, state.deathSaves) && !isDead(state.deathSaves)) {
                return { character, inverse: NOOP };
            }

            if (payload.outcome === "critical_success") {
                const healed = applyHeal({
                    hp: state.hp,
                    maxHp: hpCap(character),
                    amount: 1,
                    deathSaves: state.deathSaves,
                });
                const after = writeVitality(character, {
                    ...state,
                    hp: Math.max(state.hp, healed.hp),
                    deathSaves: healed.deathSaves,
                });
                return {
                    character: after,
                    inverse: vitalityInverse(character, after),
                };
            }

            if (isDead(state.deathSaves)) {
                return { character, inverse: NOOP };
            }

            const after = writeVitality(character, {
                ...state,
                deathSaves: applyDeathSaveMark(
                    state.deathSaves,
                    payload.outcome
                ),
            });
            return {
                character: after,
                inverse: vitalityInverse(character, after),
            };
        }

        case "HIT_DIE_SPENT": {
            const ref =
                event.payload.hitDiceRef ??
                getSystemRules(character.system).vitality?.hitDiceRef;
            if (!ref) return reject("no_hit_dice");

            const dice = character.resources[ref] ?? 0;
            if (dice < 1) return { character, inverse: NOOP };

            const state = readVitality(character);
            const healed = applyHeal({
                hp: state.hp,
                maxHp: hpCap(character, event.payload.maxHpCap),
                amount:
                    event.payload.healAmount ??
                    resolveHitDieHeal(character, event.payload.dieRoll),
                deathSaves: state.deathSaves,
            });
            const after = writeVitality(
                character,
                {
                    ...state,
                    hp: Math.max(state.hp, healed.hp),
                    deathSaves: healed.deathSaves,
                },
                { [ref]: dice - 1 }
            );
            return {
                character: after,
                inverse: vitalityInverse(character, after, [ref]),
            };
        }

        case "RESOURCE_DELTA": {
            const { ref, delta, maxCap } = event.payload;
            const current = character.resources[ref] ?? 0;
            const max = maxCap ?? getResourceMax(character, ref);
            const raw = current + toInt(delta);
            const next =
                max !== undefined ? clamp(raw, 0, max) : Math.max(0, raw);
            if (next === character.resources[ref]) {
                return { character, inverse: NOOP };
            }
            return {
                character: {
                    ...character,
                    resources: { ...character.resources, [ref]: next },
                },
                inverse: { kind: "resources", values: { [ref]: current } },
            };
        }

        case "REST_APPLIED":
            return handleRest(character, event, locale);

        case "CONDITION_ADDED": {
            const slug = event.payload.slug.trim();
            const list = character.session?.activeConditions ?? [];
            if (!slug || list.includes(slug)) {
                return { character, inverse: NOOP };
            }
            return {
                character: withSession(character, {
                    activeConditions: [...list, slug],
                }),
                inverse: {
                    kind: "session_field",
                    field: "condition",
                    slug,
                    wasPresent: false,
                },
            };
        }

        case "CONDITION_REMOVED": {
            const slug = event.payload.slug.trim();
            const list = character.session?.activeConditions ?? [];
            const index = list.indexOf(slug);
            if (index < 0) return { character, inverse: NOOP };
            return {
                character: withSession(character, {
                    activeConditions: list.filter((s) => s !== slug),
                }),
                inverse: {
                    kind: "session_field",
                    field: "condition",
                    slug,
                    wasPresent: true,
                    index,
                },
            };
        }

        case "EXHAUSTION_SET": {
            const prev = character.session?.exhaustion ?? 0;
            return {
                character: withSession(character, {
                    exhaustion: toInt(event.payload.level),
                }),
                inverse: {
                    kind: "session_field",
                    field: "exhaustion",
                    value: prev,
                },
            };
        }

        case "CONCENTRATION_SET":
            return {
                character: withSession(character, {
                    concentratingOn: event.payload.concentration,
                }),
                inverse: {
                    kind: "session_field",
                    field: "concentratingOn",
                    value: character.session?.concentratingOn ?? null,
                },
            };

        case "META_POINT_SET": {
            const ref = event.payload.ref.trim();
            if (!ref) return reject("invalid_payload");
            return {
                character: withSession(character, {
                    metaPoints: { [ref]: event.payload.value },
                }),
                inverse: {
                    kind: "meta_point",
                    ref,
                    value: character.session?.metaPoints?.[ref] ?? 0,
                },
            };
        }

        case "INVENTORY_UPDATED": {
            const before = character.selections.inventory;
            const nextInventory = applyInventoryOp(
                character,
                event.payload.action,
                event.id,
                locale
            );
            if (nextInventory === before) {
                return { character, inverse: NOOP };
            }
            return {
                character: rebuildWithInventory(character, nextInventory, locale),
                inverse: { kind: "inventory", inventory: before },
            };
        }

        case "CURRENCY_SET":
            return handleCurrency(character, event.payload);

        case "NOTE_UPSERTED": {
            const [clean] = sanitizeCharacterNotes([event.payload.note]);
            if (!clean) return reject("invalid_payload");

            let note: CharacterNote = clean;
            const color = event.payload.color;
            if (color === "default") {
                const withoutColor = { ...note };
                delete withoutColor.color;
                note = withoutColor;
            } else if (color) {
                note = { ...note, color };
            }

            const notes = character.notes ?? [];
            const index = notes.findIndex((n) => n.id === note.id);
            const previous = index >= 0 ? notes[index] : null;
            return {
                character: {
                    ...character,
                    notes:
                        index >= 0
                            ? notes.map((n, i) => (i === index ? note : n))
                            : [note, ...notes],
                },
                inverse: {
                    kind: "note",
                    noteId: note.id,
                    previous,
                    ...(index >= 0 ? { index } : {}),
                },
            };
        }

        case "NOTE_DELETED": {
            const notes = character.notes ?? [];
            const index = notes.findIndex((n) => n.id === event.payload.noteId);
            if (index < 0) return { character, inverse: NOOP };
            return {
                character: {
                    ...character,
                    notes: notes.filter((_, i) => i !== index),
                },
                inverse: {
                    kind: "note",
                    noteId: event.payload.noteId,
                    previous: notes[index],
                    index,
                },
            };
        }

        case "CHARACTER_CREATED":
            return reject("character_exists");

        case "CHARACTER_BUILD_UPDATED": {
            const { snapshot, formData, locale: buildLocale } = event.payload;
            const next = snapshot
                ? { ...snapshot, id: character.id }
                : rebuildStoredCharacter(
                      character,
                      { language: character.language, ...formData },
                      buildLocale
                  );
            return { character: next, inverse: NOOP };
        }

        case "CHARACTER_DELETED":
            return { character: null, inverse: NOOP };

        case "UNDO_APPLIED":
            return {
                character: applyInversePatch(
                    character,
                    event.payload.inversePatch,
                    locale
                ),
                inverse: NOOP,
            };
    }
}

function handleRest(
    character: StoredCharacter,
    event: Extract<GameEvent, { type: "REST_APPLIED" }>,
    locale: Locale
): Handled {
    const payload = event.payload;
    const isLong = payload.kind === "long_rest";
    let base = character;

    // 1) Item charges (long rest / explicit hint).
    if (isLong || payload.rechargedInventory) {
        const inventory = character.selections.inventory;
        const recharged = payload.rechargedInventory
            ? mergeChargesFrom(inventory, payload.rechargedInventory)
            : rechargeLongRestItemCharges(inventory, character.system);
        if (recharged !== inventory) {
            base = rebuildWithInventory(character, recharged, locale);
        }
    }

    // 2) Resource pools.
    let resources: Record<string, number>;
    if (payload.resourceTargets) {
        resources = { ...base.resources };
        for (const [ref, target] of Object.entries(payload.resourceTargets)) {
            const max = getResourceMax(base, ref);
            resources[ref] = clamp(
                toInt(target),
                0,
                max ?? Number.POSITIVE_INFINITY
            );
        }
    } else {
        const vitality = getSystemRules(base.system).vitality;
        const hitDiceMax = vitality
            ? getResourceMax(base, vitality.hitDiceRef)
            : undefined;
        resources = applyRestResources(
            base.resources,
            base.grants ?? [],
            payload.kind,
            {
                maxHp: getResourceMax(base, "hp"),
                hitDice:
                    vitality && hitDiceMax !== undefined && hitDiceMax > 0
                        ? {
                              ref: vitality.hitDiceRef,
                              max: hitDiceMax,
                              recover: vitality.longRestHitDiceRecover,
                          }
                        : undefined,
            }
        );
    }
    if (payload.hpTarget !== undefined) {
        resources.hp = clamp(
            toInt(payload.hpTarget),
            0,
            getResourceMax(base, "hp") ?? Number.POSITIVE_INFINITY
        );
    }
    let next: StoredCharacter = { ...base, resources };

    // 3) Session (temp HP / death saves).
    const clearTempHp = payload.clearTempHp ?? isLong;
    const clearDeathSaves = payload.clearDeathSaves ?? isLong;
    const sessionPatch: CharacterSession = {};
    if (clearTempHp) sessionPatch.tempHp = 0;
    if (clearDeathSaves) sessionPatch.deathSaves = null;
    if (Object.keys(sessionPatch).length > 0) {
        next = withSession(next, sessionPatch);
    }

    // Inverse: only fields that actually changed.
    const inverse: Extract<InversePatch, { kind: "rest" }> = {
        kind: "rest",
        resources: {},
    };
    for (const ref of new Set([
        ...Object.keys(character.resources),
        ...Object.keys(next.resources),
    ])) {
        const prev = character.resources[ref] ?? 0;
        if (prev !== (next.resources[ref] ?? 0)) {
            inverse.resources[ref] = prev;
        }
    }
    const before = readVitality(character);
    const after = readVitality(next);
    if (before.tempHp !== after.tempHp) inverse.tempHp = before.tempHp;
    if (!deepEqual(before.deathSaves, after.deathSaves)) {
        inverse.deathSaves = before.deathSaves ?? null;
    }
    const prevCharges = chargeSnapshot(character.selections.inventory);
    const nextCharges = chargeSnapshot(next.selections.inventory);
    const itemCharges: Record<string, number> = {};
    for (const [id, current] of Object.entries(prevCharges)) {
        if (nextCharges[id] !== current) itemCharges[id] = current;
    }
    if (Object.keys(itemCharges).length > 0) inverse.itemCharges = itemCharges;

    const touched =
        Object.keys(inverse.resources).length > 0 ||
        inverse.tempHp !== undefined ||
        inverse.deathSaves !== undefined ||
        inverse.itemCharges !== undefined;

    return { character: next, inverse: touched ? inverse : NOOP };
}

function handleCurrency(
    character: StoredCharacter,
    payload: Extract<GameEvent, { type: "CURRENCY_SET" }>["payload"]
): Handled {
    const before = character.selections.currency;

    if (payload.mode === "replace") {
        const next = payload.currency
            ? sanitizeCurrency(payload.currency)
            : undefined;
        return {
            character: {
                ...character,
                selections: { ...character.selections, currency: next },
            },
            inverse: {
                kind: "currency",
                mode: "replace",
                previous: before ? { ...before } : undefined,
            },
        };
    }

    const after =
        payload.mode === "set"
            ? setCurrencyAmount(before, payload.ref, payload.amount)
            : adjustCurrencyAmount(before, payload.ref, payload.delta);

    const previous: Record<string, number | null> = {};
    for (const ref of new Set([
        ...Object.keys(before ?? {}),
        ...Object.keys(after),
    ])) {
        const prev = before?.[ref] ?? null;
        if (prev !== (after[ref] ?? null)) previous[ref] = prev;
    }
    if (Object.keys(previous).length === 0) {
        return { character, inverse: NOOP };
    }

    return {
        character: {
            ...character,
            selections: { ...character.selections, currency: after },
        },
        inverse: {
            kind: "currency",
            mode: "refs",
            previous,
            ...(before === undefined ? { walletWasUndefined: true } : {}),
        },
    };
}

function handleCreated(
    event: Extract<GameEvent, { type: "CHARACTER_CREATED" }>
): Handled {
    const { snapshot, formData, characterType, system, locale } = event.payload;
    const character = snapshot
        ? { ...snapshot, id: event.characterId }
        : buildStoredCharacter({
              id: event.characterId,
              type: characterType,
              system,
              locale,
              formData: { language: locale, ...formData },
          });
    return { character, inverse: NOOP };
}

/* -------------------------------------------------------------------------- */
/* Public API                                                                  */
/* -------------------------------------------------------------------------- */

export function projectGameEvent(
    character: StoredCharacter | null,
    event: GameEvent,
    appliedIds?: ReadonlySet<string>,
    options?: ProjectGameEventOptions
): ProjectGameEventResult {
    if (appliedIds?.has(event.id)) {
        return {
            status: "duplicate",
            applied: false,
            character,
            inversePatch: NOOP,
            reason: "duplicate_event",
        };
    }

    const rejectedResult = (reason: string): ProjectGameEventResult => ({
        status: "rejected",
        applied: false,
        character,
        inversePatch: NOOP,
        reason,
    });

    let handled: Handled;
    if (event.type === "CHARACTER_CREATED") {
        if (character) return rejectedResult("character_exists");
        handled = handleCreated(event);
    } else {
        if (!character) return rejectedResult("character_missing");
        if (character.id !== event.characterId) {
            return rejectedResult("character_mismatch");
        }
        handled = handleLoaded(
            character,
            event,
            options?.locale ?? character.language
        );
    }

    if ("rejected" in handled) {
        return rejectedResult(handled.rejected);
    }

    const lifecycle =
        event.type === "CHARACTER_CREATED" ||
        event.type === "CHARACTER_DELETED";
    if (!lifecycle && deepEqual(handled.character, character)) {
        return {
            status: "noop",
            applied: false,
            character,
            inversePatch: NOOP,
            reason: "no_change",
        };
    }

    return {
        status: "applied",
        applied: true,
        character: handled.character,
        inversePatch: handled.inverse,
    };
}

/**
 * Fill derived hints (`maxHpCap`, `resourceTargets`, `resultingInventory`, …)
 * and the `inversePatch` from the character as it was *before* the event, so
 * the server (or another device) can replay it without recomputing local rules.
 * Existing hints on the event are preserved.
 */
export function enrichEventForServer(
    characterBefore: StoredCharacter | null,
    event: GameEvent,
    options?: ProjectGameEventOptions
): GameEvent {
    if (!characterBefore) return event;

    const result = projectGameEvent(characterBefore, event, undefined, options);
    const after = result.character;
    const inversePatch = result.inversePatch;

    switch (event.type) {
        case "VITALITY_HEAL":
            return {
                ...event,
                inversePatch,
                payload: {
                    ...event.payload,
                    maxHpCap:
                        event.payload.maxHpCap ??
                        getResourceMax(characterBefore, "hp"),
                },
            };
        case "HIT_DIE_SPENT":
            return {
                ...event,
                inversePatch,
                payload: {
                    ...event.payload,
                    maxHpCap:
                        event.payload.maxHpCap ??
                        getResourceMax(characterBefore, "hp"),
                    hitDiceRef:
                        event.payload.hitDiceRef ??
                        getSystemRules(characterBefore.system).vitality
                            ?.hitDiceRef,
                    healAmount:
                        event.payload.healAmount ??
                        resolveHitDieHeal(characterBefore, event.payload.dieRoll),
                },
            };
        case "RESOURCE_DELTA":
            return {
                ...event,
                inversePatch,
                payload: {
                    ...event.payload,
                    maxCap:
                        event.payload.maxCap ??
                        getResourceMax(characterBefore, event.payload.ref),
                },
            };
        case "REST_APPLIED": {
            if (!result.applied || !after) return { ...event, inversePatch };
            const resourceTargets: Record<string, number> = {};
            for (const [ref, value] of Object.entries(after.resources)) {
                if (ref !== "hp" && value !== characterBefore.resources[ref]) {
                    resourceTargets[ref] = value;
                }
            }
            const isLong = event.payload.kind === "long_rest";
            const inventoryChanged = !deepEqual(
                after.selections.inventory,
                characterBefore.selections.inventory
            );
            return {
                ...event,
                inversePatch,
                payload: {
                    ...event.payload,
                    resourceTargets:
                        event.payload.resourceTargets ?? resourceTargets,
                    hpTarget:
                        event.payload.hpTarget ??
                        (after.resources.hp !== characterBefore.resources.hp
                            ? after.resources.hp
                            : undefined),
                    clearTempHp: event.payload.clearTempHp ?? isLong,
                    clearDeathSaves: event.payload.clearDeathSaves ?? isLong,
                    rechargedInventory:
                        event.payload.rechargedInventory ??
                        (inventoryChanged
                            ? after.selections.inventory
                            : undefined),
                },
            };
        }
        case "INVENTORY_UPDATED":
            return {
                ...event,
                inversePatch,
                payload: {
                    ...event.payload,
                    resultingInventory:
                        event.payload.resultingInventory ??
                        (result.applied && after
                            ? after.selections.inventory
                            : undefined),
                },
            };
        default:
            return { ...event, inversePatch };
    }
}
