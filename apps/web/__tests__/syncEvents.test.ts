import type { CharacterInventory } from "@rpv/domain";
import { buildStoredCharacter } from "../lib/character/buildCharacter";
import { getSystemRules } from "../lib/character/systemRules";
import { getResourceMax } from "../lib/character/presetStats";
import type {
    CharacterNote,
    StoredCharacter,
} from "../lib/character/storedCharacter";
import {
    UndoNotAllowedError,
    buildUndoEvent,
    enrichEventForServer,
    findNextUndoableEvent,
    isUndoableEventType,
    projectGameEvent,
    rebasePendingEvents,
    GAME_EVENT_TYPES,
    NON_UNDOABLE_LIFECYCLE_EVENT_TYPES,
    UNDOABLE_EVENT_TYPES,
    type GameEvent,
    type GameEventBase,
    type GameEventOf,
    type GameEventPayloadMap,
    type GameEventType,
    type InventoryUpdateOp,
} from "../lib/sync/events";

/* -------------------------------------------------------------------------- */
/* Fixtures                                                                    */
/* -------------------------------------------------------------------------- */

const CHAR_ID = "char-1";
const AMULET = "rpv_amulet-of-vitality"; // +5 max HP when equipped
const WAND = "rpv_wand-of-magic-missiles"; // 7 charges, long-rest recharge

const attributes = [
    "strength",
    "dexterity",
    "constitution",
    "intelligence",
    "wisdom",
    "charisma",
].map((name) => ({ name, value: name === "constitution" ? 14 : 10 }));

type MakeOptions = {
    characterClass?: "fighter" | "wizard" | "monk";
    level?: number;
    language?: "en" | "pt-BR";
    inventory?: Partial<CharacterInventory>;
};

function makeCharacter(options: MakeOptions = {}): StoredCharacter {
    const characterClass = options.characterClass ?? "fighter";
    return buildStoredCharacter({
        id: CHAR_ID,
        type: "player",
        system: "dnd",
        locale: options.language ?? "en",
        formData: {
            name: "Test Hero",
            ac: 12,
            attributes,
            characterClass,
            race: "human",
            level: options.level ?? 3,
            language: options.language ?? "en",
            choices: {
                grantPicks:
                    characterClass === "fighter"
                        ? {
                              "class:fighter:base:exclusive:starting-wealth":
                                  "equipment",
                          }
                        : {},
            },
            ...(options.inventory
                ? {
                      inventory: {
                          bag: [],
                          equipped: {},
                          equippedMulti: {},
                          ...options.inventory,
                      },
                  }
                : {}),
        },
    });
}

function withResources(
    character: StoredCharacter,
    resources: Record<string, number>
): StoredCharacter {
    return {
        ...character,
        resources: { ...character.resources, ...resources },
    };
}

let seq = 0;
function ev<T extends GameEventType>(
    type: T,
    payload: GameEventPayloadMap[T],
    overrides: Partial<GameEventBase> = {}
): GameEventOf<T> {
    seq += 1;
    return {
        id: `evt-${seq}`,
        campaignId: null,
        sessionId: null,
        characterId: CHAR_ID,
        actorId: "user-1",
        deviceId: "device-1",
        baseVersion: 0,
        clientCreatedAt: "2026-01-01T00:00:00.000Z",
        type,
        payload,
        ...overrides,
    } as GameEventOf<T>;
}

function inv(action: InventoryUpdateOp, overrides: Partial<GameEventBase> = {}) {
    return ev("INVENTORY_UPDATED", { action }, overrides);
}

/** Project and assert the event applied; returns the new character. */
function apply(
    character: StoredCharacter | null,
    event: GameEvent
): StoredCharacter {
    const result = projectGameEvent(character, event);
    expect(result.status).toBe("applied");
    expect(result.character).not.toBeNull();
    return result.character as StoredCharacter;
}

function hp(character: StoredCharacter | null): number | undefined {
    return character?.resources.hp;
}

const maxHp = (character: StoredCharacter) =>
    getResourceMax(character, "hp") as number;

function note(overrides: Partial<CharacterNote> = {}): CharacterNote {
    return {
        id: "note-1",
        body: "Remember the key",
        createdAt: "2026-01-01T10:00:00.000Z",
        updatedAt: "2026-01-01T10:00:00.000Z",
        visibility: "private",
        ...overrides,
    };
}

/* -------------------------------------------------------------------------- */
/* Contract sanity                                                             */
/* -------------------------------------------------------------------------- */

describe("event contract", () => {
    it("declares all 20 event types, split into undoable / lifecycle / undo", () => {
        expect(GAME_EVENT_TYPES).toHaveLength(20);
        expect(new Set(GAME_EVENT_TYPES).size).toBe(20);
        expect(UNDOABLE_EVENT_TYPES).toHaveLength(16);
        expect(NON_UNDOABLE_LIFECYCLE_EVENT_TYPES).toHaveLength(3);
        expect(isUndoableEventType("VITALITY_DAMAGE")).toBe(true);
        expect(isUndoableEventType("UNDO_APPLIED")).toBe(false);
        expect(isUndoableEventType("CHARACTER_DELETED")).toBe(false);
    });
});

/* -------------------------------------------------------------------------- */
/* Vitality                                                                    */
/* -------------------------------------------------------------------------- */

describe("vitality events", () => {
    it("damage drains temp HP first and keeps exhaustion + metaPoints", () => {
        const base = makeCharacter();
        const start = {
            ...base,
            session: {
                tempHp: 5,
                exhaustion: 2,
                metaPoints: { inspiration: 1 },
            },
        };

        const after = apply(start, ev("VITALITY_DAMAGE", { amount: 8 }));

        expect(hp(after)).toBe(maxHp(base) - 3);
        expect(after.session).toEqual({
            exhaustion: 2,
            metaPoints: { inspiration: 1 },
        });
    });

    it("damage to 0 never goes negative; heal brings the character back and clears death saves", () => {
        const base = makeCharacter();
        const down = apply(base, ev("VITALITY_DAMAGE", { amount: 999 }));
        expect(hp(down)).toBe(0);

        const dying = apply(
            down,
            ev("DEATH_SAVE_SET", {
                mode: "set",
                deathSaves: { successes: 1, failures: 2 },
            })
        );
        expect(dying.session?.deathSaves).toEqual({
            successes: 1,
            failures: 2,
        });

        const healed = apply(dying, ev("VITALITY_HEAL", { amount: 4 }));
        expect(hp(healed)).toBe(4);
        expect(healed.session).toBeUndefined();
    });

    it("heal clamps to the cap (explicit or derived) and never lowers HP", () => {
        const base = withResources(makeCharacter(), { hp: 10 });

        expect(
            hp(apply(base, ev("VITALITY_HEAL", { amount: 100 })))
        ).toBe(maxHp(base));
        expect(
            hp(
                apply(
                    base,
                    ev("VITALITY_HEAL", { amount: 100, maxHpCap: 15 })
                )
            )
        ).toBe(15);
        // Cap below current HP: heal must not reduce HP (noop).
        const capped = projectGameEvent(
            base,
            ev("VITALITY_HEAL", { amount: 5, maxHpCap: 4 })
        );
        expect(capped.status).toBe("noop");
        expect(hp(capped.character)).toBe(10);
    });

    it("clearDeathSavesWhenPositive clears leftover pips on any positive-HP heal", () => {
        const base = withResources(makeCharacter(), { hp: 3 });
        const marked = {
            ...base,
            session: { deathSaves: { successes: 2, failures: 1 } },
        };

        const plain = apply(marked, ev("VITALITY_HEAL", { amount: 1 }));
        expect(plain.session?.deathSaves).toEqual({ successes: 2, failures: 1 });

        const cleared = apply(
            marked,
            ev("VITALITY_HEAL", { amount: 1, clearDeathSavesWhenPositive: true })
        );
        expect(cleared.session).toBeUndefined();
    });

    it("TEMP_HP_SET sets, floors and removes temp HP (empty session -> undefined)", () => {
        const base = makeCharacter();
        const withTemp = apply(base, ev("TEMP_HP_SET", { value: 7.9 }));
        expect(withTemp.session).toEqual({ tempHp: 7 });

        const cleared = apply(withTemp, ev("TEMP_HP_SET", { value: 0 }));
        expect(cleared.session).toBeUndefined();
        expect("session" in cleared && cleared.session).toBeFalsy();
    });

    it("DEATH_SAVE_SET outcome: failures accumulate, crit success revives, non-dying is a noop", () => {
        const base = makeCharacter();
        const alive = projectGameEvent(
            base,
            ev("DEATH_SAVE_SET", { mode: "outcome", outcome: "failure" })
        );
        expect(alive.status).toBe("noop");

        let c = apply(base, ev("VITALITY_DAMAGE", { amount: 999 }));
        c = apply(
            c,
            ev("DEATH_SAVE_SET", { mode: "outcome", outcome: "success" })
        );
        c = apply(
            c,
            ev("DEATH_SAVE_SET", { mode: "outcome", outcome: "critical_failure" })
        );
        expect(c.session?.deathSaves).toEqual({ successes: 1, failures: 2 });

        c = apply(
            c,
            ev("DEATH_SAVE_SET", { mode: "outcome", outcome: "failure" })
        );
        expect(c.session?.deathSaves).toEqual({ successes: 1, failures: 3 });
        // Dead: further outcomes do nothing.
        expect(
            projectGameEvent(
                c,
                ev("DEATH_SAVE_SET", { mode: "outcome", outcome: "success" })
            ).status
        ).toBe("noop");

        const revived = apply(
            apply(base, ev("VITALITY_DAMAGE", { amount: 999 })),
            ev("DEATH_SAVE_SET", {
                mode: "outcome",
                outcome: "critical_success",
            })
        );
        expect(hp(revived)).toBe(1);
        expect(revived.session).toBeUndefined();
    });

    it("HIT_DIE_SPENT heals (derived or explicit), spends a die, and noops with none left", () => {
        const base = withResources(makeCharacter(), { hp: 10 });
        const expectedHeal = getSystemRules("dnd").vitality!.hitDieHeal(5, 14);

        const derived = apply(
            base,
            ev("HIT_DIE_SPENT", { dieRoll: 5 })
        );
        expect(hp(derived)).toBe(Math.min(maxHp(base), 10 + expectedHeal));
        expect(derived.resources["hit-dice"]).toBe(
            (base.resources["hit-dice"] ?? 0) - 1
        );

        const explicit = apply(
            base,
            ev("HIT_DIE_SPENT", { dieRoll: 1, healAmount: 3 })
        );
        expect(hp(explicit)).toBe(13);

        const empty = withResources(base, { "hit-dice": 0 });
        expect(
            projectGameEvent(empty, ev("HIT_DIE_SPENT", { dieRoll: 5 })).status
        ).toBe("noop");
    });
});

/* -------------------------------------------------------------------------- */
/* Resources and rests                                                         */
/* -------------------------------------------------------------------------- */

describe("resources and rests", () => {
    it("RESOURCE_DELTA clamps between 0 and max", () => {
        const base = makeCharacter({ characterClass: "wizard" });
        const max = base.resources["spell-slots-1"];
        expect(max).toBeGreaterThan(0);

        const spent = apply(
            base,
            ev("RESOURCE_DELTA", { ref: "spell-slots-1", delta: -1 })
        );
        expect(spent.resources["spell-slots-1"]).toBe(max - 1);

        const floor = apply(
            base,
            ev("RESOURCE_DELTA", { ref: "spell-slots-1", delta: -999 })
        );
        expect(floor.resources["spell-slots-1"]).toBe(0);

        expect(
            projectGameEvent(
                base,
                ev("RESOURCE_DELTA", { ref: "spell-slots-1", delta: 5 })
            ).status
        ).toBe("noop");
        const explicitCap = apply(
            floor,
            ev("RESOURCE_DELTA", { ref: "spell-slots-1", delta: 99, maxCap: 2 })
        );
        expect(explicitCap.resources["spell-slots-1"]).toBe(2);
    });

    it("short rest uses recoverOn only and leaves HP / temp HP alone", () => {
        const base = makeCharacter({ characterClass: "monk" });
        const hurt = {
            ...withResources(base, { hp: 5, "ki-points": 0 }),
            session: { tempHp: 4 },
        };

        const after = apply(hurt, ev("REST_APPLIED", { kind: "short_rest" }));

        expect(after.resources["ki-points"]).toBe(base.resources["ki-points"]);
        expect(hp(after)).toBe(5);
        expect(after.session).toEqual({ tempHp: 4 });
    });

    it("long rest restores HP and hit dice, clears temp HP / death saves, keeps metaPoints + exhaustion", () => {
        const base = makeCharacter({ characterClass: "wizard" });
        const max = maxHp(base);
        const wounded = {
            ...withResources(base, {
                hp: 2,
                "hit-dice": 0,
                "spell-slots-1": 0,
            }),
            session: {
                tempHp: 4,
                deathSaves: { successes: 1, failures: 1 },
                exhaustion: 1,
                metaPoints: { inspiration: 1 },
            },
        };

        const after = apply(wounded, ev("REST_APPLIED", { kind: "long_rest" }));

        expect(hp(after)).toBe(max);
        expect(after.resources["hit-dice"]).toBeGreaterThan(0);
        expect(after.session).toEqual({
            exhaustion: 1,
            metaPoints: { inspiration: 1 },
        });
    });

    it("long rest recharges charged items (language + 0-HP safety preserved)", () => {
        const start = makeCharacter({ language: "pt-BR" });
        let c = apply(
            start,
            inv({ type: "add_to_bag", slug: WAND, instanceIds: ["wand-1"] })
        );
        c = apply(c, inv({ type: "spend_charges", instanceId: "wand-1", amount: 4 }));
        expect(
            c.selections.inventory.bag.find((s) => s.instanceId === "wand-1")
                ?.charges?.current
        ).toBe(3);

        const after = apply(c, ev("REST_APPLIED", { kind: "long_rest" }));

        expect(
            after.selections.inventory.bag.find((s) => s.instanceId === "wand-1")
                ?.charges
        ).toEqual({ current: 7, max: 7 });
        expect(after.language).toBe("pt-BR");
        expect(hp(after)).toBe(maxHp(after));
    });

    it("honours explicit resourceTargets / hpTarget / clear flags", () => {
        const base = makeCharacter({ characterClass: "wizard" });
        const wounded = {
            ...withResources(base, { hp: 3, "spell-slots-1": 0 }),
            session: { tempHp: 3 },
        };

        const after = apply(
            wounded,
            ev("REST_APPLIED", {
                kind: "short_rest",
                resourceTargets: { "spell-slots-1": 2 },
                hpTarget: 9,
                clearTempHp: true,
            })
        );

        expect(after.resources["spell-slots-1"]).toBe(2);
        expect(hp(after)).toBe(9);
        expect(after.session).toBeUndefined();
    });
});

/* -------------------------------------------------------------------------- */
/* Session: conditions, exhaustion, concentration, meta points                 */
/* -------------------------------------------------------------------------- */

describe("session events", () => {
    it("adds and removes conditions idempotently", () => {
        const base = makeCharacter();
        const poisoned = apply(base, ev("CONDITION_ADDED", { slug: "poisoned" }));
        expect(poisoned.session?.activeConditions).toEqual(["poisoned"]);
        expect(
            projectGameEvent(poisoned, ev("CONDITION_ADDED", { slug: "poisoned" }))
                .status
        ).toBe("noop");

        const both = apply(poisoned, ev("CONDITION_ADDED", { slug: "prone" }));
        const one = apply(both, ev("CONDITION_REMOVED", { slug: "poisoned" }));
        expect(one.session?.activeConditions).toEqual(["prone"]);

        const none = apply(one, ev("CONDITION_REMOVED", { slug: "prone" }));
        expect(none.session).toBeUndefined();
        expect(
            projectGameEvent(none, ev("CONDITION_REMOVED", { slug: "prone" })).status
        ).toBe("noop");
    });

    it("sets exhaustion (clamped) and concentration", () => {
        const base = makeCharacter();
        const tired = apply(base, ev("EXHAUSTION_SET", { level: 9 }));
        expect(tired.session?.exhaustion).toBe(6);
        expect(
            apply(tired, ev("EXHAUSTION_SET", { level: 0 })).session
        ).toBeUndefined();

        const focused = apply(
            base,
            ev("CONCENTRATION_SET", {
                concentration: { slug: "bless", slotLevel: 1 },
            })
        );
        expect(focused.session?.concentratingOn).toEqual({
            slug: "bless",
            slotLevel: 1,
        });
        expect(
            apply(focused, ev("CONCENTRATION_SET", { concentration: null }))
                .session
        ).toBeUndefined();
    });

    it("sets meta points with the sanitizer's cap and removes at 0", () => {
        const base = makeCharacter();
        const inspired = apply(
            base,
            ev("META_POINT_SET", { ref: "inspiration", value: 5 })
        );
        expect(inspired.session?.metaPoints).toEqual({ inspiration: 1 });
        expect(
            apply(inspired, ev("META_POINT_SET", { ref: "inspiration", value: 0 }))
                .session
        ).toBeUndefined();
    });
});

/* -------------------------------------------------------------------------- */
/* Inventory                                                                   */
/* -------------------------------------------------------------------------- */

describe("inventory events", () => {
    it("assigns deterministic instance ids to charged items", () => {
        const base = makeCharacter();

        const explicit = apply(
            base,
            inv({
                type: "add_to_bag",
                slug: WAND,
                quantity: 2,
                instanceIds: ["a", "b"],
            })
        );
        expect(
            explicit.selections.inventory.bag.map((s) => s.instanceId)
        ).toEqual(["a", "b"]);

        const event = inv({ type: "add_to_bag", slug: WAND });
        const first = apply(base, event);
        const second = apply(base, event);
        expect(first.selections.inventory.bag[0]?.instanceId).toBe(
            `${event.id}:0`
        );
        expect(first).toEqual(second);
    });

    it("equip raises max HP (full HP follows) and unequip clamps it back", () => {
        const base = makeCharacter({ inventory: { bag: [{ slug: AMULET, quantity: 1 }] } });
        const baseMax = maxHp(base);
        expect(hp(base)).toBe(baseMax);

        const equipped = apply(base, inv({ type: "equip", slotId: "amulet", slug: AMULET }));
        expect(equipped.selections.inventory.equipped.amulet).toBe(AMULET);
        expect(maxHp(equipped)).toBe(baseMax + 5);
        expect(hp(equipped)).toBe(baseMax + 5);

        const unequipped = apply(equipped, inv({ type: "unequip", slotId: "amulet" }));
        expect(maxHp(unequipped)).toBe(baseMax);
        expect(hp(unequipped)).toBe(baseMax);
        expect(
            unequipped.selections.inventory.bag.find((s) => s.slug === AMULET)
                ?.quantity
        ).toBe(1);
    });

    it("max HP drop clamps damaged HP to the new maximum", () => {
        const base = makeCharacter({
            inventory: { bag: [], equipped: { amulet: AMULET } },
        });
        const max = maxHp(base);
        const hurt = withResources(base, { hp: max - 1 });

        const after = apply(hurt, inv({ type: "unequip", slotId: "amulet" }));
        expect(hp(after)).toBe(max - 5);
    });

    it("does not resurrect a 0 HP character on equip", () => {
        const base = makeCharacter({ inventory: { bag: [{ slug: AMULET, quantity: 1 }] } });
        const down = apply(base, ev("VITALITY_DAMAGE", { amount: 999 }));
        const after = apply(
            down,
            inv({ type: "equip", slotId: "amulet", slug: AMULET })
        );
        expect(hp(after)).toBe(0);
        expect(maxHp(after)).toBe(maxHp(base) + 5);
    });

    it("preserves pt-BR language, session and notes across a rebuild", () => {
        const base = {
            ...makeCharacter({
                language: "pt-BR",
                inventory: { bag: [{ slug: AMULET, quantity: 1 }] },
            }),
            session: { exhaustion: 1, metaPoints: { inspiration: 1 } },
            notes: [note()],
        };
        expect(base.language).toBe("pt-BR");

        const after = apply(
            base,
            inv({ type: "equip", slotId: "amulet", slug: AMULET })
        );

        expect(after.language).toBe("pt-BR");
        expect(after.session).toEqual(base.session);
        expect(after.notes).toEqual(base.notes);
    });

    it("attune / unattune / spend charges / quantities / delete", () => {
        const base = makeCharacter({
            characterClass: "monk",
            inventory: {
                bag: [
                    { slug: "rpv_amulet-of-warding", quantity: 1 },
                    { slug: "srd_longsword", quantity: 3 },
                ],
            },
        });

        const attuned = apply(base, inv({ type: "attune", slug: "rpv_amulet-of-warding" }));
        expect(attuned.selections.inventory.attuned).toEqual(["rpv_amulet-of-warding"]);
        const un = apply(attuned, inv({ type: "unattune", slug: "rpv_amulet-of-warding" }));
        expect(un.selections.inventory.attuned).toBeUndefined();
        expect(
            projectGameEvent(base, inv({ type: "attune", slug: "srd_longsword" })).status
        ).toBe("noop");

        const used = apply(base, inv({ type: "use_item", slug: "srd_longsword" }));
        expect(
            used.selections.inventory.bag.find((s) => s.slug === "srd_longsword")?.quantity
        ).toBe(2);
        const removed = apply(base, inv({ type: "remove_from_bag", slug: "srd_longsword", quantity: 3 }));
        expect(
            removed.selections.inventory.bag.find((s) => s.slug === "srd_longsword")
                ?.quantity ?? 0
        ).toBe(0);
        const set = apply(base, inv({ type: "set_bag_quantity", slug: "srd_longsword", quantity: 9 }));
        expect(
            set.selections.inventory.bag.find((s) => s.slug === "srd_longsword")?.quantity
        ).toBe(9);
        const deleted = apply(base, inv({ type: "delete_item", slug: "srd_longsword" }));
        expect(
            deleted.selections.inventory.bag.some((s) => s.slug === "srd_longsword")
        ).toBe(false);
    });

    it("spend_charges that cannot be paid is a noop", () => {
        const c = apply(
            makeCharacter(),
            inv({ type: "add_to_bag", slug: WAND, instanceIds: ["w"] })
        );
        expect(
            projectGameEvent(c, inv({ type: "spend_charges", instanceId: "w", amount: 8 }))
                .status
        ).toBe("noop");
    });

    it("unequip_multi and unequip_to_bag return items to the bag", () => {
        const base = makeCharacter({
            inventory: {
                bag: [
                    { slug: "srd_clothes-travelers", quantity: 1 },
                    { slug: "srd_rapier", quantity: 1 },
                ],
            },
        });
        let c = apply(
            base,
            inv({ type: "equip", slotId: "cosmetic", slug: "srd_clothes-travelers" })
        );
        expect(c.selections.inventory.equippedMulti.cosmetic).toEqual([
            "srd_clothes-travelers",
        ]);
        const multi = apply(
            c,
            inv({ type: "unequip_multi", slotId: "cosmetic", slug: "srd_clothes-travelers" })
        );
        expect(multi.selections.inventory.equippedMulti.cosmetic).toBeUndefined();
        expect(
            multi.selections.inventory.bag.find((s) => s.slug === "srd_clothes-travelers")
                ?.quantity
        ).toBe(1);

        c = apply(
            c,
            inv({
                type: "unequip_to_bag",
                slotId: "cosmetic",
                multiSlug: "srd_clothes-travelers",
            })
        );
        expect(c.selections.inventory.equippedMulti.cosmetic).toBeUndefined();

        let w = apply(
            base,
            inv({ type: "equip", slotId: "melee-main", slug: "srd_rapier" })
        );
        expect(w.selections.inventory.equipped["melee-main"]).toBe("srd_rapier");
        w = apply(w, inv({ type: "unequip_to_bag", slotId: "melee-main" }));
        expect(w.selections.inventory.equipped["melee-main"]).toBeUndefined();
        expect(
            w.selections.inventory.bag.find((s) => s.slug === "srd_rapier")?.quantity
        ).toBe(1);
    });

    it("replace swaps the whole inventory", () => {
        const base = makeCharacter({ characterClass: "monk" });
        const replacement: CharacterInventory = {
            bag: [{ slug: "srd_longsword", quantity: 2 }],
            equipped: {},
            equippedMulti: {},
        };
        const after = apply(base, inv({ type: "replace", inventory: replacement }));
        expect(after.selections.inventory.bag).toEqual(replacement.bag);
    });
});

/* -------------------------------------------------------------------------- */
/* Currency and notes                                                          */
/* -------------------------------------------------------------------------- */

describe("currency events", () => {
    it("sets, adjusts and replaces the wallet", () => {
        const base = makeCharacter();
        const set = apply(base, ev("CURRENCY_SET", { mode: "set", ref: "gold", amount: 25 }));
        expect(set.selections.currency?.gold).toBe(25);

        const adjusted = apply(set, ev("CURRENCY_SET", { mode: "adjust", ref: "gold", delta: -10 }));
        expect(adjusted.selections.currency?.gold).toBe(15);

        const clamped = apply(adjusted, ev("CURRENCY_SET", { mode: "adjust", ref: "gold", delta: -999 }));
        expect(clamped.selections.currency?.gold ?? 0).toBe(0);

        const replaced = apply(
            adjusted,
            ev("CURRENCY_SET", { mode: "replace", currency: { silver: 3 } })
        );
        expect(replaced.selections.currency).toEqual({ silver: 3 });
        expect(
            apply(replaced, ev("CURRENCY_SET", { mode: "replace", currency: undefined }))
                .selections.currency
        ).toBeUndefined();
    });
});

describe("note events", () => {
    it("upserts (prepend / update in place), colors and deletes", () => {
        const base = makeCharacter();
        const created = apply(base, ev("NOTE_UPSERTED", { note: note() }));
        expect(created.notes).toEqual([note()]);

        const second = apply(
            created,
            ev("NOTE_UPSERTED", { note: note({ id: "note-2", body: "Second" }) })
        );
        expect(second.notes?.map((n) => n.id)).toEqual(["note-2", "note-1"]);

        const colored = apply(
            second,
            ev("NOTE_UPSERTED", {
                note: note({ body: "Edited", updatedAt: "2026-01-02T00:00:00.000Z" }),
                color: "chart-3",
            })
        );
        expect(colored.notes?.map((n) => n.id)).toEqual(["note-2", "note-1"]);
        expect(colored.notes?.[1]).toMatchObject({ body: "Edited", color: "chart-3" });

        const uncolored = apply(
            colored,
            ev("NOTE_UPSERTED", { note: colored.notes![1], color: "default" })
        );
        expect(uncolored.notes?.[1]?.color).toBeUndefined();

        const deleted = apply(
            uncolored,
            ev("NOTE_DELETED", { noteId: "note-1", deletedAt: "2026-01-03T00:00:00.000Z" })
        );
        expect(deleted.notes?.map((n) => n.id)).toEqual(["note-2"]);
        expect(
            projectGameEvent(
                deleted,
                ev("NOTE_DELETED", { noteId: "missing", deletedAt: "2026-01-03T00:00:00.000Z" })
            ).status
        ).toBe("noop");
    });

    it("rejects invalid notes", () => {
        const result = projectGameEvent(
            makeCharacter(),
            ev("NOTE_UPSERTED", { note: note({ body: "   " }) })
        );
        expect(result.status).toBe("rejected");
        expect(result.reason).toBe("invalid_payload");
    });
});

/* -------------------------------------------------------------------------- */
/* Lifecycle                                                                   */
/* -------------------------------------------------------------------------- */

describe("lifecycle events", () => {
    const formData = {
        name: "Fresh",
        ac: 12,
        attributes,
        characterClass: "fighter",
        race: "human",
        level: 1,
        choices: {
            grantPicks: {
                "class:fighter:base:exclusive:starting-wealth": "equipment",
            },
        },
    };

    it("CHARACTER_CREATED builds a character with the event's id, and is rejected if one exists", () => {
        const created = apply(
            null,
            ev("CHARACTER_CREATED", {
                characterType: "player",
                system: "dnd",
                locale: "pt-BR",
                formData,
            })
        );
        expect(created.id).toBe(CHAR_ID);
        expect(created.name).toBe("Fresh");
        expect(created.language).toBe("pt-BR");

        const again = projectGameEvent(
            created,
            ev("CHARACTER_CREATED", {
                characterType: "player",
                system: "dnd",
                locale: "en",
                formData,
            })
        );
        expect(again.status).toBe("rejected");
        expect(again.character).toBe(created);
    });

    it("CHARACTER_CREATED / BUILD_UPDATED prefer a provided snapshot", () => {
        const snapshot = makeCharacter();
        const created = apply(
            null,
            ev("CHARACTER_CREATED", {
                characterType: "player",
                system: "dnd",
                locale: "en",
                formData: {},
                snapshot,
            })
        );
        expect(created).toEqual(snapshot);

        const renamed = { ...snapshot, name: "Snap" };
        expect(
            apply(
                created,
                ev("CHARACTER_BUILD_UPDATED", {
                    locale: "en",
                    formData: {},
                    snapshot: renamed,
                })
            ).name
        ).toBe("Snap");
    });

    it("CHARACTER_BUILD_UPDATED rebuilds from formData, preserving live state", () => {
        const base = {
            ...withResources(makeCharacter({ level: 1 }), { hp: 3 }),
            session: { exhaustion: 2 },
        };
        const after = apply(
            base,
            ev("CHARACTER_BUILD_UPDATED", {
                locale: "en",
                formData: { ...formData, name: "Renamed", level: 2 },
            })
        );
        expect(after.name).toBe("Renamed");
        expect(after.session).toEqual({ exhaustion: 2 });
        expect(after.language).toBe(base.language);
    });

    it("CHARACTER_DELETED removes the character; later events are rejected", () => {
        const base = makeCharacter();
        const deleted = projectGameEvent(
            base,
            ev("CHARACTER_DELETED", { deletedAt: "2026-01-04T00:00:00.000Z" })
        );
        expect(deleted.status).toBe("applied");
        expect(deleted.character).toBeNull();

        const after = projectGameEvent(null, ev("VITALITY_DAMAGE", { amount: 1 }));
        expect(after.status).toBe("rejected");
        expect(after.reason).toBe("character_missing");
    });

    it("rejects events for another character", () => {
        const result = projectGameEvent(
            makeCharacter(),
            ev("VITALITY_DAMAGE", { amount: 1 }, { characterId: "other" })
        );
        expect(result.status).toBe("rejected");
        expect(result.reason).toBe("character_mismatch");
    });
});

/* -------------------------------------------------------------------------- */
/* Idempotency                                                                 */
/* -------------------------------------------------------------------------- */

describe("idempotency", () => {
    it("treats an event whose id is in appliedIds as a safe duplicate", () => {
        const base = makeCharacter();
        const event = ev("VITALITY_DAMAGE", { amount: 5 });
        const once = apply(base, event);

        const result = projectGameEvent(once, event, new Set([event.id]));
        expect(result.status).toBe("duplicate");
        expect(result.applied).toBe(false);
        expect(result.inversePatch).toEqual({ kind: "noop" });
        expect(result.character).toBe(once);
    });

    it("rebase skips committedEventIds as duplicates and drops them from the queue", () => {
        const base = makeCharacter();
        const committed = ev("VITALITY_DAMAGE", { amount: 5 });
        const pending = ev("VITALITY_DAMAGE", { amount: 2 });
        const server = apply(base, committed);

        const rebased = rebasePendingEvents(server, [committed, pending], {
            committedEventIds: new Set([committed.id]),
        });

        expect(rebased.outcomes.map((o) => o.result.status)).toEqual([
            "duplicate",
            "applied",
        ]);
        expect(hp(rebased.character)).toBe(maxHp(base) - 7);
        expect(rebased.remainingPending.map((e) => e.id)).toEqual([pending.id]);
    });

    it("an in-batch repeated id only applies once", () => {
        const base = makeCharacter();
        const event = ev("VITALITY_DAMAGE", { amount: 5 });
        const rebased = rebasePendingEvents(base, [event, event]);
        expect(hp(rebased.character)).toBe(maxHp(base) - 5);
        expect(rebased.remainingPending).toHaveLength(1);
    });
});

/* -------------------------------------------------------------------------- */
/* Rebase / commutativity                                                      */
/* -------------------------------------------------------------------------- */

describe("rebasePendingEvents", () => {
    it("converges when the server applied concurrent deltas (heal + condition vs damage + slot)", () => {
        const wizard = makeCharacter({ characterClass: "wizard" });
        const slots = wizard.resources["spell-slots-1"];
        const start = withResources(wizard, { hp: 10 });

        // Server (another actor): GM heals +5 and adds a condition.
        const gmHeal = ev("VITALITY_HEAL", { amount: 5 }, { actorId: "gm", deviceId: "gm-dev" });
        const gmCondition = ev("CONDITION_ADDED", { slug: "blessed" }, { actorId: "gm", deviceId: "gm-dev" });
        const server = apply(apply(start, gmHeal), gmCondition);
        expect(hp(server)).toBe(15);

        // Offline client: damage -8 and spend a slot.
        const damage = ev("VITALITY_DAMAGE", { amount: 8 });
        const spend = ev("RESOURCE_DELTA", { ref: "spell-slots-1", delta: -1 });

        const rebased = rebasePendingEvents(server, [damage, spend]);

        expect(rebased.outcomes.map((o) => o.result.status)).toEqual(["applied", "applied"]);
        expect(hp(rebased.character)).toBe(7);
        expect(rebased.character?.session?.activeConditions).toEqual(["blessed"]);
        expect(rebased.character?.resources["spell-slots-1"]).toBe(slots - 1);
        expect(rebased.remainingPending.map((e) => e.id)).toEqual([damage.id, spend.id]);

        // Same result regardless of which side is applied first.
        const clientFirst = [damage, spend, gmHeal, gmCondition].reduce<StoredCharacter | null>(
            (c, e) => projectGameEvent(c, e).character,
            start
        );
        expect(clientFirst?.resources).toEqual(rebased.character?.resources);
        expect(clientFirst?.session).toEqual(rebased.character?.session);
    });

    it("drops duplicate / rejected / noop events from the queue but reports every outcome", () => {
        const base = makeCharacter();
        const good = ev("VITALITY_DAMAGE", { amount: 3 });
        const noop = ev("CONDITION_REMOVED", { slug: "ghost" });
        const rejected = ev("VITALITY_DAMAGE", { amount: 1 }, { characterId: "other" });

        const rebased = rebasePendingEvents(base, [good, noop, rejected]);

        expect(rebased.outcomes.map((o) => o.result.status)).toEqual([
            "applied",
            "noop",
            "rejected",
        ]);
        expect(rebased.remainingPending.map((e) => e.id)).toEqual([good.id]);
        expect(hp(rebased.character)).toBe(maxHp(base) - 3);
    });

    it("refreshes inverse patches against the new base and rebases in-batch UNDO_APPLIED", () => {
        const authored = makeCharacter(); // hp = max at authoring time
        const max = maxHp(authored);

        const damage = enrichEventForServer(authored, ev("VITALITY_DAMAGE", { amount: 8 }));
        expect(damage.inversePatch).toEqual({ kind: "vitality", hp: max });
        const undo = buildUndoEvent(damage, {
            eventId: "undo-1",
            nowIso: "2026-01-01T00:01:00.000Z",
        });

        // Meanwhile the server moved HP: someone else damaged the character.
        const server = withResources(authored, { hp: 20 });
        const rebased = rebasePendingEvents(server, [damage, undo]);

        // Damage 8 from 20 -> 12; undoing it restores 20 (not the stale `max`).
        expect(rebased.outcomes[0].result.status).toBe("applied");
        expect(hp(rebased.character)).toBe(20);
        expect(rebased.remainingPending[0].inversePatch).toEqual({
            kind: "vitality",
            hp: 20,
        });
        const rebasedUndo = rebased.remainingPending[1];
        expect(rebasedUndo.type).toBe("UNDO_APPLIED");
        if (rebasedUndo.type === "UNDO_APPLIED") {
            expect(rebasedUndo.payload.inversePatch).toEqual({
                kind: "vitality",
                hp: 20,
            });
        }
    });

    it("turns an undo into a noop when its target was dropped", () => {
        const base = makeCharacter();
        const target = enrichEventForServer(base, ev("VITALITY_DAMAGE", { amount: 5 }));
        const undo = buildUndoEvent(target, { eventId: "undo-x", nowIso: "2026-01-01T00:00:00.000Z" });
        const rebased = rebasePendingEvents(
            base,
            [{ ...target, characterId: "other" } as GameEvent, undo]
        );
        // Undo still carries its original patch (target id differs) -> sets HP to max (noop).
        expect(rebased.outcomes.map((o) => o.result.status)).toEqual(["rejected", "noop"]);
        expect(rebased.remainingPending).toHaveLength(0);
    });
});

/* -------------------------------------------------------------------------- */
/* Undo                                                                        */
/* -------------------------------------------------------------------------- */

describe("undo", () => {
    function record(
        history: GameEvent[],
        character: StoredCharacter,
        event: GameEvent
    ): StoredCharacter {
        const enriched = enrichEventForServer(character, event);
        history.push(enriched);
        return apply(character, enriched);
    }

    it("undoes a 3-step chain in reverse order back to the exact initial state", () => {
        const initial = makeCharacter({
            inventory: { bag: [{ slug: AMULET, quantity: 1 }] },
        });
        expect(initial.session).toBeUndefined();

        const history: GameEvent[] = [];
        let c = initial;
        c = record(history, c, ev("VITALITY_DAMAGE", { amount: 6 }));
        c = record(history, c, ev("CONDITION_ADDED", { slug: "poisoned" }));
        c = record(history, c, inv({ type: "equip", slotId: "amulet", slug: AMULET }));
        expect(c.session?.activeConditions).toEqual(["poisoned"]);
        expect(c.selections.inventory.equipped.amulet).toBe(AMULET);

        const expectedTargets = [history[2], history[1], history[0]];
        for (const [i, target] of expectedTargets.entries()) {
            const next = findNextUndoableEvent(history);
            expect(next?.id).toBe(target.id);
            const undo = buildUndoEvent(next as GameEvent, {
                eventId: `undo-${i}`,
                nowIso: "2026-01-01T01:00:00.000Z",
            });
            history.push(undo);
            c = apply(c, undo);
        }

        expect(findNextUndoableEvent(history)).toBeNull();
        expect(c.session).toBeUndefined();
        expect(c).toEqual(initial);
    });

    it("undoes currency, notes, resources, rest and meta points exactly", () => {
        const wizard = makeCharacter({ characterClass: "wizard" });
        const hurt = withResources(wizard, { hp: 5, "spell-slots-1": 1 });
        const events: GameEvent[] = [
            ev("CURRENCY_SET", { mode: "set", ref: "gold", amount: 12 }),
            ev("NOTE_UPSERTED", { note: note() }),
            ev("NOTE_DELETED", { noteId: "note-1", deletedAt: "2026-01-02T00:00:00.000Z" }),
            ev("RESOURCE_DELTA", { ref: "spell-slots-1", delta: -1 }),
            ev("META_POINT_SET", { ref: "inspiration", value: 1 }),
            ev("REST_APPLIED", { kind: "long_rest" }),
        ];

        const history: GameEvent[] = [];
        let c = hurt;
        for (const event of events) c = record(history, c, event);
        expect(hp(c)).toBe(maxHp(c));

        for (let i = history.length - 1; i >= 0; i -= 1) {
            const target = findNextUndoableEvent(history);
            expect(target).not.toBeNull();
            const undo = buildUndoEvent(target as GameEvent, {
                eventId: `u-${i}`,
                nowIso: "2026-01-01T02:00:00.000Z",
            });
            history.push(undo);
            c = apply(c, undo);
        }
        expect(c).toEqual(hurt);
    });

    it("undo of a condition removal re-inserts it at its original position", () => {
        const base = apply(
            apply(makeCharacter(), ev("CONDITION_ADDED", { slug: "a" })),
            ev("CONDITION_ADDED", { slug: "b" })
        );
        const removal = enrichEventForServer(base, ev("CONDITION_REMOVED", { slug: "a" }));
        const after = apply(base, removal);
        expect(after.session?.activeConditions).toEqual(["b"]);
        const undone = apply(
            after,
            buildUndoEvent(removal, { eventId: "u", nowIso: "2026-01-01T00:00:00.000Z" })
        );
        expect(undone.session?.activeConditions).toEqual(["a", "b"]);
    });

    it("an undo only touches the fields its target changed", () => {
        const base = makeCharacter();
        const damage = enrichEventForServer(base, ev("VITALITY_DAMAGE", { amount: 4 }));
        const afterDamage = apply(base, damage);
        const withCondition = apply(
            afterDamage,
            ev("CONDITION_ADDED", { slug: "prone" })
        );
        const undone = apply(
            withCondition,
            buildUndoEvent(damage, { eventId: "u", nowIso: "2026-01-01T00:00:00.000Z" })
        );
        expect(hp(undone)).toBe(maxHp(base));
        expect(undone.session?.activeConditions).toEqual(["prone"]);
    });

    it("stops at lifecycle barriers", () => {
        const base = makeCharacter();
        const history: GameEvent[] = [];
        let c = record(history, base, ev("VITALITY_DAMAGE", { amount: 2 }));
        c = record(
            history,
            c,
            ev("CHARACTER_BUILD_UPDATED", {
                locale: "en",
                formData: { name: "Rebuilt" },
            })
        );
        record(history, c, ev("CONDITION_ADDED", { slug: "prone" }));

        const first = findNextUndoableEvent(history);
        expect(first?.type).toBe("CONDITION_ADDED");
        history.push(buildUndoEvent(first as GameEvent, { eventId: "u1", nowIso: "2026-01-01T00:00:00.000Z" }));

        // The damage before BUILD_UPDATED must stay protected.
        expect(findNextUndoableEvent(history)).toBeNull();
        expect(findNextUndoableEvent([ev("CHARACTER_DELETED", { deletedAt: "x" })])).toBeNull();
    });

    it("refuses to build undo events for lifecycle, undo, or patch-less events", () => {
        const lifecycle = ev("CHARACTER_BUILD_UPDATED", { locale: "en", formData: {} });
        expect(() => buildUndoEvent(lifecycle)).toThrow(UndoNotAllowedError);

        const undoEvent = ev("UNDO_APPLIED", {
            targetEventId: "x",
            targetEventType: "VITALITY_DAMAGE",
            inversePatch: { kind: "noop" },
        });
        expect(() => buildUndoEvent(undoEvent)).toThrow(UndoNotAllowedError);

        const noPatch = ev("VITALITY_DAMAGE", { amount: 1 });
        try {
            buildUndoEvent(noPatch);
            throw new Error("expected throw");
        } catch (error) {
            expect(error).toBeInstanceOf(UndoNotAllowedError);
            expect((error as UndoNotAllowedError).reason).toBe("missing_inverse_patch");
        }
    });

    it("builds an UNDO_APPLIED envelope inheriting the target scope", () => {
        const base = makeCharacter();
        const target = enrichEventForServer(
            base,
            ev("VITALITY_DAMAGE", { amount: 1 }, { campaignId: "camp", sessionId: "sess", baseVersion: 4 })
        );
        const undo = buildUndoEvent(target, {
            eventId: "undo-env",
            nowIso: "2026-02-02T00:00:00.000Z",
            actorId: "gm",
        });
        expect(undo).toMatchObject({
            id: "undo-env",
            type: "UNDO_APPLIED",
            campaignId: "camp",
            sessionId: "sess",
            characterId: CHAR_ID,
            actorId: "gm",
            deviceId: "device-1",
            baseVersion: 4,
            clientCreatedAt: "2026-02-02T00:00:00.000Z",
            payload: { targetEventId: target.id, targetEventType: "VITALITY_DAMAGE" },
        });
        // Defaults (no id / time) still produce a valid envelope.
        const generated = buildUndoEvent(target);
        expect(generated.id).toEqual(expect.any(String));
        expect(Number.isNaN(Date.parse(generated.clientCreatedAt))).toBe(false);
    });
});

/* -------------------------------------------------------------------------- */
/* Server enrichment + purity                                                  */
/* -------------------------------------------------------------------------- */

describe("enrichEventForServer", () => {
    it("fills derived hints without overriding explicit ones", () => {
        const base = makeCharacter({ characterClass: "wizard" });
        const hurt = {
            ...withResources(base, { hp: 4, "spell-slots-1": 0 }),
            session: { tempHp: 2 },
        };

        const heal = enrichEventForServer(hurt, ev("VITALITY_HEAL", { amount: 3 }));
        expect(heal.type === "VITALITY_HEAL" && heal.payload.maxHpCap).toBe(maxHp(base));
        const explicit = enrichEventForServer(hurt, ev("VITALITY_HEAL", { amount: 3, maxHpCap: 9 }));
        expect(explicit.type === "VITALITY_HEAL" && explicit.payload.maxHpCap).toBe(9);

        const delta = enrichEventForServer(hurt, ev("RESOURCE_DELTA", { ref: "spell-slots-1", delta: 1 }));
        expect(delta.type === "RESOURCE_DELTA" && delta.payload.maxCap).toBe(
            base.resources["spell-slots-1"]
        );

        const rest = enrichEventForServer(hurt, ev("REST_APPLIED", { kind: "long_rest" }));
        if (rest.type !== "REST_APPLIED") throw new Error("type");
        expect(rest.payload.hpTarget).toBe(maxHp(base));
        expect(rest.payload.clearTempHp).toBe(true);
        expect(rest.inversePatch?.kind).toBe("rest");

        // An enriched rest replays to the same result as the derived one.
        expect(apply(hurt, rest).resources).toEqual(
            apply(hurt, ev("REST_APPLIED", { kind: "long_rest" })).resources
        );

        const withAmulet = makeCharacter({ inventory: { bag: [{ slug: AMULET, quantity: 1 }] } });
        const equip = enrichEventForServer(
            withAmulet,
            inv({ type: "equip", slotId: "amulet", slug: AMULET })
        );
        if (equip.type !== "INVENTORY_UPDATED") throw new Error("type");
        expect(equip.payload.resultingInventory?.equipped.amulet).toBe(AMULET);
        expect(equip.inversePatch?.kind).toBe("inventory");
    });

    it("is pure: same input, same output, input untouched", () => {
        const base = makeCharacter({ inventory: { bag: [{ slug: AMULET, quantity: 1 }] } });
        const snapshot = JSON.parse(JSON.stringify(base));
        const event = inv({ type: "equip", slotId: "amulet", slug: AMULET });

        const a = projectGameEvent(base, event);
        const b = projectGameEvent(base, event);
        expect(a).toEqual(b);
        expect(JSON.parse(JSON.stringify(base))).toEqual(snapshot);
    });
});
