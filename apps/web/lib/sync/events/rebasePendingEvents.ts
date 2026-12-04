/**
 * Replays locally pending events on top of a (fresher) server character.
 * Pure + deterministic: same inputs always give the same outputs.
 */
import type { Locale } from "@rpv/domain";
import type { StoredCharacter } from "@/lib/character/storedCharacter";
import type { GameEvent, InversePatch } from "./gameEvent.types";
import {
    projectGameEvent,
    type ProjectGameEventResult,
} from "./projectGameEvent";

export type RebasePendingOptions = {
    /** Ids the server already committed; replayed as `"duplicate"` no-ops. */
    committedEventIds?: ReadonlySet<string>;
    locale?: Locale;
};

export type RebaseOutcome = {
    /** Event as evaluated (an `UNDO_APPLIED` carries its substituted patch). */
    event: GameEvent;
    result: ProjectGameEventResult;
};

export type RebasePendingResult = {
    /** Server character with every surviving pending event applied. */
    character: StoredCharacter | null;
    /**
     * Events still to be sent to the server, FIFO. Dropped: `duplicate`,
     * `rejected`, `noop`. Applied events carry the inverse patch recomputed
     * against the new base.
     */
    remainingPending: GameEvent[];
    /** One entry per input event (in order), including dropped ones. */
    outcomes: RebaseOutcome[];
};

export function rebasePendingEvents(
    serverCharacter: StoredCharacter | null,
    pendingEvents: readonly GameEvent[],
    options?: RebasePendingOptions
): RebasePendingResult {
    const seen = new Set<string>(options?.committedEventIds ?? []);
    /** Fresh inverse patch + status for every event evaluated in this batch. */
    const rebased = new Map<
        string,
        { status: ProjectGameEventResult["status"]; patch: InversePatch }
    >();

    let character = serverCharacter;
    const remainingPending: GameEvent[] = [];
    const outcomes: RebaseOutcome[] = [];

    for (const original of pendingEvents) {
        let event = original;

        // An undo of an event rebased earlier in this batch must restore the
        // *new* pre-event values, not the stale ones captured offline.
        if (event.type === "UNDO_APPLIED") {
            const target = rebased.get(event.payload.targetEventId);
            if (target) {
                event = {
                    ...event,
                    payload: { ...event.payload, inversePatch: target.patch },
                };
            }
        }

        const result = projectGameEvent(character, event, seen, {
            locale: options?.locale,
        });

        outcomes.push({ event, result });
        if (result.status !== "duplicate") {
            rebased.set(event.id, {
                status: result.status,
                patch: result.inversePatch,
            });
        }

        if (result.status === "applied") {
            seen.add(event.id);
            character = result.character;
            remainingPending.push(
                event.type === "UNDO_APPLIED"
                    ? event
                    : { ...event, inversePatch: result.inversePatch }
            );
        } else if (result.status === "noop") {
            seen.add(event.id);
        }
    }

    return { character, remainingPending, outcomes };
}
