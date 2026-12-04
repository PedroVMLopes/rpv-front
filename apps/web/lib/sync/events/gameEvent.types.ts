import type {
    CharacterInventory,
    CharacterType,
    Locale,
} from "@rpv/domain";
import type { SystemKey } from "@/presets";
import type { RestKind } from "@/lib/character/applyRest";
import type { NoteColorChoice } from "@/lib/character/notes";
import type {
    CharacterConcentration,
    CharacterDeathSaves,
    CharacterNote,
    StoredCharacter,
} from "@/lib/character/storedCharacter";
import type { DeathSaveOutcome } from "@/lib/character/vitality";

export type {
    RollLogDetail,
    RollLogDie,
    RollLogEntry,
    RollLogKind,
    RollLogMode,
    RollLogModifier,
    RollLogVisibility,
} from "./rollLog.types";

/* -------------------------------------------------------------------------- */
/* Inventory                                                                   */
/* -------------------------------------------------------------------------- */

/** Every inventory mutation exposed by `useCharacterStore`, as data. */
export type InventoryUpdateOp =
    | {
          type: "add_to_bag";
          slug: string;
          quantity?: number;
          /**
           * Deterministic ids for charged-item instances created by this add
           * (consumed in order). Missing ids fall back to `${event.id}:${n}`.
           */
          instanceIds?: string[];
      }
    | { type: "remove_from_bag"; slug: string; quantity?: number }
    | { type: "use_item"; slug: string; quantity?: number }
    | { type: "spend_charges"; instanceId: string; amount?: number }
    | { type: "set_bag_quantity"; slug: string; quantity: number }
    | {
          type: "delete_item";
          slug: string;
          slotId?: string;
          multiEquipped?: boolean;
      }
    | { type: "equip"; slotId: string; slug: string }
    | { type: "unequip"; slotId: string; restoredQuantity?: number }
    | {
          type: "unequip_multi";
          slotId: string;
          slug: string;
          restoredQuantity?: number;
      }
    | {
          type: "unequip_to_bag";
          slotId: string;
          restoredQuantity?: number;
          multiSlug?: string;
      }
    | { type: "attune"; slug: string }
    | { type: "unattune"; slug: string }
    | { type: "replace"; inventory: CharacterInventory };

/* -------------------------------------------------------------------------- */
/* Inverse patches                                                             */
/* -------------------------------------------------------------------------- */

/**
 * Minimal, field-scoped "before" values captured when an event was applied.
 * Only the fields the event actually touched are recorded so that undoing it
 * never clobbers unrelated (possibly concurrent) fields.
 */
export type InversePatch =
    | { kind: "noop" }
    | {
          kind: "vitality";
          hp?: number;
          /** `0` clears. */
          tempHp?: number;
          /** `null` clears. */
          deathSaves?: CharacterDeathSaves | null;
          /** Extra resource pools touched by the event (e.g. hit dice). */
          resources?: Record<string, number>;
      }
    | { kind: "resources"; values: Record<string, number> }
    | {
          kind: "rest";
          resources: Record<string, number>;
          tempHp?: number;
          deathSaves?: CharacterDeathSaves | null;
          /** `instanceId -> previous charges.current` */
          itemCharges?: Record<string, number>;
      }
    | {
          kind: "session_field";
          field: "condition";
          slug: string;
          wasPresent: boolean;
          /** Original index, used to re-insert a removed condition in place. */
          index?: number;
      }
    | { kind: "session_field"; field: "exhaustion"; value: number }
    | {
          kind: "session_field";
          field: "concentratingOn";
          value: CharacterConcentration | null;
      }
    | { kind: "meta_point"; ref: string; value: number }
    | { kind: "inventory"; inventory: CharacterInventory }
    | {
          kind: "currency";
          mode: "refs";
          /** `ref -> previous amount` (`null` = ref was absent). */
          previous: Record<string, number | null>;
          walletWasUndefined?: boolean;
      }
    | {
          kind: "currency";
          mode: "replace";
          previous: Record<string, number> | undefined;
      }
    | {
          kind: "note";
          noteId: string;
          /** `null` = the note did not exist before the event. */
          previous: CharacterNote | null;
          /** Original index in `notes`, used to restore deletions in place. */
          index?: number;
      };

/* -------------------------------------------------------------------------- */
/* Payloads                                                                    */
/* -------------------------------------------------------------------------- */

export type GameEventPayloadMap = {
    VITALITY_DAMAGE: { amount: number };
    VITALITY_HEAL: {
        amount: number;
        maxHpCap?: number;
        clearDeathSavesWhenPositive?: boolean;
        rollLogId?: string;
    };
    TEMP_HP_SET: { value: number; rollLogId?: string };
    DEATH_SAVE_SET:
        | { mode: "set"; deathSaves: CharacterDeathSaves | null }
        | { mode: "outcome"; outcome: DeathSaveOutcome; rollLogId?: string };
    HIT_DIE_SPENT: {
        dieRoll: number;
        healAmount?: number;
        maxHpCap?: number;
        hitDiceRef?: string;
        rollLogId?: string;
    };
    RESOURCE_DELTA: { ref: string; delta: number; maxCap?: number };
    REST_APPLIED: {
        kind: RestKind;
        resourceTargets?: Record<string, number>;
        hpTarget?: number;
        clearTempHp?: boolean;
        clearDeathSaves?: boolean;
        rechargedInventory?: CharacterInventory;
    };
    CONDITION_ADDED: { slug: string };
    CONDITION_REMOVED: { slug: string };
    EXHAUSTION_SET: { level: number };
    CONCENTRATION_SET: { concentration: CharacterConcentration | null };
    META_POINT_SET: { ref: string; value: number };
    INVENTORY_UPDATED: {
        reason?: string;
        action: InventoryUpdateOp;
        /** Informational hint for the server; projection replays `action`. */
        resultingInventory?: CharacterInventory;
    };
    CURRENCY_SET:
        | { mode: "set"; ref: string; amount: number }
        | { mode: "adjust"; ref: string; delta: number }
        | { mode: "replace"; currency: Record<string, number> | undefined };
    NOTE_UPSERTED: {
        note: CharacterNote;
        color?: NoteColorChoice;
        baseVersion?: number;
    };
    NOTE_DELETED: { noteId: string; deletedAt: string };
    CHARACTER_CREATED: {
        characterType: CharacterType;
        system: SystemKey;
        locale: Locale;
        formData: Record<string, unknown>;
        snapshot?: StoredCharacter;
    };
    CHARACTER_BUILD_UPDATED: {
        locale: Locale;
        formData: Record<string, unknown>;
        snapshot?: StoredCharacter;
    };
    CHARACTER_DELETED: {
        deletedAt: string;
        reason?: "user_delete" | "clear_all";
    };
    UNDO_APPLIED: {
        targetEventId: string;
        targetEventType: GameEventType;
        inversePatch: InversePatch;
    };
};

export type GameEventType = keyof GameEventPayloadMap;
export type GameEventPayload = GameEventPayloadMap[GameEventType];

export const GAME_EVENT_TYPES = [
    "VITALITY_DAMAGE",
    "VITALITY_HEAL",
    "TEMP_HP_SET",
    "DEATH_SAVE_SET",
    "HIT_DIE_SPENT",
    "RESOURCE_DELTA",
    "REST_APPLIED",
    "CONDITION_ADDED",
    "CONDITION_REMOVED",
    "EXHAUSTION_SET",
    "CONCENTRATION_SET",
    "META_POINT_SET",
    "INVENTORY_UPDATED",
    "CURRENCY_SET",
    "NOTE_UPSERTED",
    "NOTE_DELETED",
    "CHARACTER_CREATED",
    "CHARACTER_BUILD_UPDATED",
    "CHARACTER_DELETED",
    "UNDO_APPLIED",
] as const satisfies readonly GameEventType[];

/* -------------------------------------------------------------------------- */
/* Envelope                                                                    */
/* -------------------------------------------------------------------------- */

export type GameEventBase = {
    /** UUID, also the idempotency key. */
    id: string;
    campaignId: string | null;
    sessionId: string | null;
    characterId: string;
    actorId: string;
    deviceId: string;
    /** Last server version the author had seen when creating the event. */
    baseVersion: number;
    /** ISO-8601 */
    clientCreatedAt: string;
    serverSeq?: number;
    inversePatch?: InversePatch;
};

export type GameEventOf<T extends GameEventType> = GameEventBase & {
    type: T;
    payload: GameEventPayloadMap[T];
};

/** Discriminated by `type`; `payload` always matches. */
export type GameEvent = { [T in GameEventType]: GameEventOf<T> }[GameEventType];
