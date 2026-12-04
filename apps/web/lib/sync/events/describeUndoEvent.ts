/**
 * Human-readable (localized) description of an event that was just undone.
 *
 * System-agnostic: entity names are resolved through `contentRepo(system)` and
 * resource names through `formatResourceRefLabel`; unknown slugs fall back to
 * the raw slug / a humanized ref. Nothing here knows about a specific system.
 *
 * Message keys live under `playerSheet.undoToast.*` and are resolved by the
 * injected translators (so the function stays pure and trivially testable).
 */
import type { Locale } from "@rpv/domain";
import type { SystemKey } from "@/presets";
import { contentRepo } from "@/lib/content/contentRepository";
import { formatResourceRefLabel } from "@/lib/character/resourceLabels";
import type { GameEvent, InventoryUpdateOp } from "./gameEvent.types";

export type UndoTranslator = (
    key: string,
    values?: Record<string, string | number>
) => string;

export interface DescribeUndoEventContext {
    system: SystemKey;
    locale: Locale;
    /** Translator scoped to `playerSheet.undoToast`. */
    t: UndoTranslator;
    /** Translator scoped to `classResources` (`refs.<ref>` labels). */
    tResources?: (key: string) => string;
    /** Optional `has` check for `tResources` (avoids MISSING_MESSAGE noise). */
    hasResourceKey?: (key: string) => boolean;
}

function inventoryKey(action: InventoryUpdateOp): string {
    switch (action.type) {
        case "add_to_bag":
            return "inventory.add";
        case "remove_from_bag":
            return "inventory.remove";
        case "use_item":
            return "inventory.use";
        case "spend_charges":
            return "inventory.charges";
        case "set_bag_quantity":
            return "inventory.quantity";
        case "delete_item":
            return "inventory.delete";
        case "equip":
            return "inventory.equip";
        case "unequip":
        case "unequip_multi":
        case "unequip_to_bag":
            return "inventory.unequip";
        case "attune":
            return "inventory.attune";
        case "unattune":
            return "inventory.unattune";
        case "replace":
            return "inventory.replace";
    }
}

/**
 * Describes the effect of undoing `target` (the event that was reverted).
 * Covers every undoable event type; anything else yields the generic message.
 */
export function describeUndoEvent(
    target: GameEvent,
    context: DescribeUndoEventContext
): string {
    const { system, locale, t } = context;
    const repo = () => contentRepo(system);

    const resourceLabel = (ref: string): string =>
        formatResourceRefLabel(
            ref,
            (key) => (context.tResources ? context.tResources(key) : key),
            context.tResources ? context.hasResourceKey : () => false
        );
    const itemName = (slug: string): string =>
        repo().getItem(slug, locale)?.name ?? slug;
    const conditionName = (slug: string): string =>
        repo().getCondition(slug, locale)?.name ?? slug;
    const spellName = (slug: string): string =>
        repo().getSpell(slug, locale)?.name ?? slug;

    switch (target.type) {
        case "VITALITY_DAMAGE":
            return t("damage", { amount: target.payload.amount });

        case "VITALITY_HEAL":
            return t("heal", { amount: target.payload.amount });

        case "TEMP_HP_SET": {
            const inverse = target.inversePatch;
            const value =
                inverse?.kind === "vitality" ? (inverse.tempHp ?? 0) : 0;
            return t("tempHp", { value });
        }

        case "DEATH_SAVE_SET":
            return t("deathSave");

        case "HIT_DIE_SPENT": {
            const ref = target.payload.hitDiceRef;
            return ref
                ? t("hitDieResource", { resource: resourceLabel(ref) })
                : t("hitDie");
        }

        case "RESOURCE_DELTA": {
            const { ref, delta } = target.payload;
            const amount = Math.abs(delta);
            return t(delta < 0 ? "resourceSpent" : "resourceGained", {
                amount,
                resource: resourceLabel(ref),
            });
        }

        case "REST_APPLIED":
            return t(
                target.payload.kind === "short_rest" ? "restShort" : "restLong"
            );

        case "CONDITION_ADDED":
            return t("conditionAdded", {
                name: conditionName(target.payload.slug),
            });

        case "CONDITION_REMOVED":
            return t("conditionRemoved", {
                name: conditionName(target.payload.slug),
            });

        case "EXHAUSTION_SET": {
            const inverse = target.inversePatch;
            const level =
                inverse?.kind === "session_field" &&
                inverse.field === "exhaustion"
                    ? inverse.value
                    : 0;
            return t("exhaustion", { level });
        }

        case "CONCENTRATION_SET": {
            const next = target.payload.concentration;
            if (next) {
                return t("concentrationStarted", { name: spellName(next.slug) });
            }
            const inverse = target.inversePatch;
            if (
                inverse?.kind === "session_field" &&
                inverse.field === "concentratingOn" &&
                inverse.value
            ) {
                return t("concentrationEnded", {
                    name: spellName(inverse.value.slug),
                });
            }
            return t("concentrationChanged");
        }

        case "META_POINT_SET":
            return t("metaPoint", { resource: resourceLabel(target.payload.ref) });

        case "INVENTORY_UPDATED": {
            const action = target.payload.action;
            const slug =
                "slug" in action
                    ? action.slug
                    : action.type === "unequip_to_bag" && action.multiSlug
                      ? action.multiSlug
                      : undefined;
            return t(inventoryKey(action), {
                name: slug ? itemName(slug) : "",
            });
        }

        case "CURRENCY_SET": {
            const payload = target.payload;
            if (payload.mode === "replace") return t("currencyAll");
            return t("currency", { currency: resourceLabel(payload.ref) });
        }

        case "NOTE_UPSERTED":
            return t("noteSaved");

        case "NOTE_DELETED":
            return t("noteDeleted");

        default:
            return t("generic");
    }
}
