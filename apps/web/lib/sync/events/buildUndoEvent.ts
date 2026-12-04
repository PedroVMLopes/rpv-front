import type { GameEvent, GameEventType } from "./gameEvent.types";

/** Events whose effect can be reverted via their `inversePatch`. */
export const UNDOABLE_EVENT_TYPES = [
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
] as const satisfies readonly GameEventType[];

/** Lifecycle events: they can never be undone and act as undo barriers. */
export const NON_UNDOABLE_LIFECYCLE_EVENT_TYPES = [
    "CHARACTER_CREATED",
    "CHARACTER_BUILD_UPDATED",
    "CHARACTER_DELETED",
] as const satisfies readonly GameEventType[];

export type UndoableEventType = (typeof UNDOABLE_EVENT_TYPES)[number];
export type LifecycleEventType =
    (typeof NON_UNDOABLE_LIFECYCLE_EVENT_TYPES)[number];

const UNDOABLE_SET: ReadonlySet<GameEventType> = new Set(UNDOABLE_EVENT_TYPES);
const LIFECYCLE_SET: ReadonlySet<GameEventType> = new Set(
    NON_UNDOABLE_LIFECYCLE_EVENT_TYPES
);

export function isUndoableEventType(
    type: GameEventType
): type is UndoableEventType {
    return UNDOABLE_SET.has(type);
}

export function isLifecycleEventType(
    type: GameEventType
): type is LifecycleEventType {
    return LIFECYCLE_SET.has(type);
}

export type UndoNotAllowedReason =
    | "not_undoable_type"
    | "lifecycle_barrier"
    | "missing_inverse_patch";

export class UndoNotAllowedError extends Error {
    readonly reason: UndoNotAllowedReason;
    readonly targetEventId: string;
    readonly targetEventType: GameEventType;

    constructor(target: GameEvent, reason: UndoNotAllowedReason) {
        super(
            `Cannot undo ${target.type} (${target.id}): ${reason.replace(/_/g, " ")}`
        );
        this.name = "UndoNotAllowedError";
        this.reason = reason;
        this.targetEventId = target.id;
        this.targetEventType = target.type;
    }
}

export type BuildUndoEventOptions = {
    /** Defaults to `crypto.randomUUID()`. */
    eventId?: string;
    /** Defaults to `new Date().toISOString()`. */
    nowIso?: string;
    /** Defaults to the target's actor. */
    actorId?: string;
    /** Defaults to the target's device. */
    deviceId?: string;
    /** Defaults to the target's `baseVersion`. */
    baseVersion?: number;
};

/** Build the `UNDO_APPLIED` event that reverts `target` using its `inversePatch`. */
export function buildUndoEvent(
    target: GameEvent,
    options: BuildUndoEventOptions = {}
): GameEvent {
    if (isLifecycleEventType(target.type)) {
        throw new UndoNotAllowedError(target, "lifecycle_barrier");
    }
    if (!isUndoableEventType(target.type)) {
        throw new UndoNotAllowedError(target, "not_undoable_type");
    }
    if (!target.inversePatch) {
        throw new UndoNotAllowedError(target, "missing_inverse_patch");
    }

    return {
        id: options.eventId ?? crypto.randomUUID(),
        campaignId: target.campaignId,
        sessionId: target.sessionId,
        characterId: target.characterId,
        actorId: options.actorId ?? target.actorId,
        deviceId: options.deviceId ?? target.deviceId,
        baseVersion: options.baseVersion ?? target.baseVersion,
        clientCreatedAt: options.nowIso ?? new Date().toISOString(),
        type: "UNDO_APPLIED",
        payload: {
            targetEventId: target.id,
            targetEventType: target.type,
            inversePatch: target.inversePatch,
        },
    };
}

/**
 * Next event to undo from an ordered history (oldest → newest).
 *
 * Walks backwards, skipping events already undone by an `UNDO_APPLIED`, so
 * `[E1, E2, E3]` yields E3, then (after `U1(E3)`) E2, then E1. Stops (returns
 * `null`) at a lifecycle barrier or at an event that cannot be undone.
 */
export function findNextUndoableEvent(
    history: readonly GameEvent[]
): GameEvent | null {
    const undone = new Set<string>();

    for (let i = history.length - 1; i >= 0; i -= 1) {
        const event = history[i];

        if (event.type === "UNDO_APPLIED") {
            undone.add(event.payload.targetEventId);
            continue;
        }
        if (isLifecycleEventType(event.type)) {
            return null;
        }
        if (undone.has(event.id)) {
            continue;
        }
        if (!isUndoableEventType(event.type) || !event.inversePatch) {
            return null;
        }
        if (event.inversePatch.kind === "noop") {
            continue;
        }
        return event;
    }

    return null;
}
