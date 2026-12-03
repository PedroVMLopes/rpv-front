import type { CharacterInventory } from "@rpv/domain";
import {
    canEquipItem,
    getItem,
    isMultiEquipmentSlot,
    isRangedWeaponItem,
    isValidEquipmentSlot,
} from "@rpv/content";
import type { SystemKey } from "@/presets";
import { getSystemRules } from "./systemRules";

function coerceSlug(value: unknown): string | undefined {
    if (typeof value !== "string") {
        return undefined;
    }

    const slug = value.trim().toLowerCase();
    return slug.length > 0 ? slug : undefined;
}

function isValidItemSlug(slug: string, system: SystemKey): boolean {
    return getItem(slug, system) !== undefined;
}

function stackMergeKey(stack: {
    slug: string;
    provenance?: string;
    instanceId?: string;
}): string {
    if (stack.instanceId) {
        return `instance\0${stack.instanceId}`;
    }
    return `${stack.slug}\0${stack.provenance ?? ""}`;
}

export function bagStackReactKey(stack: {
    slug: string;
    provenance?: string;
    instanceId?: string;
}): string {
    if (stack.instanceId) {
        return `${stack.slug}:instance:${stack.instanceId}`;
    }
    return stack.provenance
        ? `${stack.slug}:${stack.provenance}`
        : `${stack.slug}:manual`;
}

function newInstanceId(): string {
    if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
        return crypto.randomUUID();
    }
    return `inst-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function sanitizeCharges(
    charges: CharacterInventory["bag"][number]["charges"]
): CharacterInventory["bag"][number]["charges"] | undefined {
    if (!charges || typeof charges.max !== "number" || !Number.isFinite(charges.max)) {
        return undefined;
    }
    const max = Math.max(1, Math.floor(charges.max));
    const currentRaw =
        typeof charges.current === "number" && Number.isFinite(charges.current)
            ? Math.floor(charges.current)
            : max;
    return {
        max,
        current: Math.max(0, Math.min(max, currentRaw)),
    };
}

function mergeBagStacks(stacks: CharacterInventory["bag"]): CharacterInventory["bag"] {
    const merged = new Map<string, CharacterInventory["bag"][number]>();

    for (const stack of stacks) {
        const key = stackMergeKey(stack);
        const existing = merged.get(key);
        if (existing && !stack.instanceId) {
            merged.set(key, {
                ...existing,
                quantity: existing.quantity + stack.quantity,
            });
            continue;
        }

        merged.set(key, { ...stack });
    }

    return Array.from(merged.values());
}

function sanitizeBag(
    bag: CharacterInventory["bag"],
    system: SystemKey
): CharacterInventory["bag"] {
    const validStacks = bag.flatMap((stack) => {
        const slug = coerceSlug(stack.slug);
        if (!slug || stack.quantity < 0 || !isValidItemSlug(slug, system)) {
            return [];
        }

        const charges = sanitizeCharges(stack.charges);
        const instanceId =
            typeof stack.instanceId === "string" && stack.instanceId.trim()
                ? stack.instanceId.trim()
                : charges
                  ? newInstanceId()
                  : undefined;

        return [
            {
                slug,
                quantity: stack.quantity,
                ...(stack.provenance ? { provenance: stack.provenance } : {}),
                ...(instanceId ? { instanceId } : {}),
                ...(charges ? { charges } : {}),
            },
        ];
    });

    return mergeBagStacks(validStacks);
}

/** Migrate legacy pilot slot ids to BG3-style ids before validation. */
export function migrateLegacyEquippedSlots(
    equipped: Record<string, string>,
    system: SystemKey
): Record<string, string> {
    const next: Record<string, string> = {};

    for (const [slotId, rawSlug] of Object.entries(equipped)) {
        const slug = coerceSlug(rawSlug);
        if (!slug) {
            continue;
        }

        let migratedSlot = slotId;
        if (slotId === "armor") {
            migratedSlot = "breast";
        } else if (slotId === "neck") {
            migratedSlot = "amulet";
        } else if (slotId === "main-hand") {
            const item = getItem(slug, system);
            migratedSlot = isRangedWeaponItem(item) ? "ranged-main" : "melee-main";
        } else if (slotId === "off-hand") {
            migratedSlot = "melee-off";
        }

        if (next[migratedSlot] === undefined) {
            next[migratedSlot] = slug;
        }
    }

    return next;
}

/** Move single-map entries that are now multi slots into equippedMulti. */
export function migrateSingleToMultiSlots(
    equipped: Record<string, string>,
    equippedMulti: CharacterInventory["equippedMulti"] | undefined,
    system: SystemKey
): {
    equipped: Record<string, string>;
    equippedMulti: CharacterInventory["equippedMulti"];
} {
    const nextEquipped: Record<string, string> = {};
    const nextMulti: CharacterInventory["equippedMulti"] = {
        ...(equippedMulti ?? {}),
    };

    for (const [slotId, rawSlug] of Object.entries(equipped)) {
        const slug = coerceSlug(rawSlug);
        if (!slug) {
            continue;
        }

        if (isMultiEquipmentSlot(slotId, system)) {
            const existing = nextMulti[slotId] ?? [];
            if (!existing.includes(slug)) {
                nextMulti[slotId] = [...existing, slug];
            }
            continue;
        }

        nextEquipped[slotId] = slug;
    }

    return { equipped: nextEquipped, equippedMulti: nextMulti };
}

function sanitizeEquipped(
    equipped: CharacterInventory["equipped"],
    system: SystemKey
): {
    equipped: CharacterInventory["equipped"];
    restoredToBag: CharacterInventory["bag"];
} {
    const migrated = migrateLegacyEquippedSlots(equipped, system);
    const next: CharacterInventory["equipped"] = {};
    const seenSlugs = new Set<string>();
    const restoredToBag: CharacterInventory["bag"] = [];

    for (const [slotId, rawSlug] of Object.entries(migrated)) {
        const slug = coerceSlug(rawSlug);
        if (!slug || !isValidItemSlug(slug, system)) {
            continue;
        }

        if (seenSlugs.has(slug)) {
            continue;
        }

        if (
            !isValidEquipmentSlot(slotId, system) ||
            isMultiEquipmentSlot(slotId, system) ||
            !canEquipItem(slug, slotId, system)
        ) {
            // Policy/slot mismatch (e.g. former equipable scroll → carried):
            // restore the unit to the bag instead of deleting it.
            restoredToBag.push({ slug, quantity: 1 });
            continue;
        }

        next[slotId] = slug;
        seenSlugs.add(slug);
    }

    return { equipped: next, restoredToBag };
}

function sanitizeEquippedMulti(
    equippedMulti: CharacterInventory["equippedMulti"] | undefined,
    system: SystemKey,
    reservedSlugs: Set<string>
): CharacterInventory["equippedMulti"] {
    const next: CharacterInventory["equippedMulti"] = {};

    for (const [slotId, rawSlugs] of Object.entries(equippedMulti ?? {})) {
        if (!isMultiEquipmentSlot(slotId, system) || !Array.isArray(rawSlugs)) {
            continue;
        }

        const slugs: string[] = [];
        for (const raw of rawSlugs) {
            const slug = coerceSlug(raw);
            if (
                !slug ||
                !isValidItemSlug(slug, system) ||
                !canEquipItem(slug, slotId, system) ||
                reservedSlugs.has(slug) ||
                slugs.includes(slug)
            ) {
                continue;
            }
            slugs.push(slug);
            reservedSlugs.add(slug);
        }

        if (slugs.length > 0) {
            next[slotId] = slugs;
        }
    }

    return next;
}

function countEquippedSlugs(
    equipped: CharacterInventory["equipped"],
    equippedMulti: CharacterInventory["equippedMulti"]
): Map<string, number> {
    const counts = new Map<string, number>();

    for (const slug of Object.values(equipped)) {
        counts.set(slug, (counts.get(slug) ?? 0) + 1);
    }

    for (const slugs of Object.values(equippedMulti)) {
        for (const slug of slugs) {
            counts.set(slug, (counts.get(slug) ?? 0) + 1);
        }
    }

    return counts;
}

function reconcileEquippedWithBag(
    bag: CharacterInventory["bag"],
    equipped: CharacterInventory["equipped"],
    equippedMulti: CharacterInventory["equippedMulti"]
): CharacterInventory {
    const remainingBag = bag.map((stack) => ({ ...stack }));
    const equippedCounts = countEquippedSlugs(equipped, equippedMulti);

    for (const [slug, needed] of equippedCounts) {
        let toRemove = needed;

        for (let index = 0; index < remainingBag.length && toRemove > 0; index++) {
            const stack = remainingBag[index];
            if (stack.slug !== slug) {
                continue;
            }

            const take = Math.min(stack.quantity, toRemove);
            stack.quantity -= take;
            toRemove -= take;
        }
    }

    const equippedSlugs = new Set(equippedCounts.keys());
    // Keep intentional qty-0 stacks; drop zeros left after consuming for equipped.
    const nextBag = remainingBag.filter(
        (stack) =>
            stack.quantity > 0 ||
            (stack.quantity === 0 && !equippedSlugs.has(stack.slug))
    );

    return { bag: nextBag, equipped, equippedMulti };
}

function decrementBag(
    bag: CharacterInventory["bag"],
    slug: string,
    quantity: number
): CharacterInventory["bag"] {
    let remaining = quantity;
    const nextBag: CharacterInventory["bag"] = [];

    for (const stack of bag) {
        if (stack.slug !== slug || remaining <= 0) {
            nextBag.push(stack);
            continue;
        }

        const take = Math.min(stack.quantity, remaining);
        remaining -= take;
        const nextQuantity = stack.quantity - take;

        if (nextQuantity > 0) {
            nextBag.push({ ...stack, quantity: nextQuantity });
        }
    }

    return nextBag;
}

function getBagQuantity(bag: CharacterInventory["bag"], slug: string): number {
    return bag
        .filter((stack) => stack.slug === slug)
        .reduce((total, stack) => total + stack.quantity, 0);
}

function findBagStackIndex(
    bag: CharacterInventory["bag"],
    slug: string,
    provenance?: string
): number {
    return bag.findIndex(
        (stack) =>
            stack.slug === slug &&
            (stack.provenance ?? undefined) === (provenance ?? undefined)
    );
}

function findRemovableBagStackIndex(
    bag: CharacterInventory["bag"],
    slug: string
): number {
    const manualIndex = bag.findIndex(
        (stack) => stack.slug === slug && !stack.provenance
    );
    if (manualIndex >= 0) {
        return manualIndex;
    }

    return bag.findIndex((stack) => stack.slug === slug);
}

function isSlugEquippedAnywhere(
    inventory: CharacterInventory,
    slug: string,
    except?: { kind: "single"; slotId: string } | { kind: "multi"; slotId: string }
): boolean {
    for (const [slotId, equippedSlug] of Object.entries(inventory.equipped)) {
        if (
            except?.kind === "single" &&
            except.slotId === slotId
        ) {
            continue;
        }
        if (equippedSlug === slug) {
            return true;
        }
    }

    for (const [slotId, slugs] of Object.entries(inventory.equippedMulti ?? {})) {
        if (except?.kind === "multi" && except.slotId === slotId) {
            continue;
        }
        if (slugs.includes(slug)) {
            return true;
        }
    }

    return false;
}

export function sanitizeInventory(
    inventory: CharacterInventory | (Partial<CharacterInventory> & { bag?: CharacterInventory["bag"]; equipped?: CharacterInventory["equipped"] }),
    system: SystemKey,
    options?: { reconcileEquipped?: boolean }
): CharacterInventory {
    const bagIn = sanitizeBag(inventory.bag ?? [], system);
    const legacyMigrated = migrateLegacyEquippedSlots(
        inventory.equipped ?? {},
        system
    );
    const { equipped: singleEquipped, equippedMulti: mergedMulti } =
        migrateSingleToMultiSlots(
            legacyMigrated,
            inventory.equippedMulti,
            system
        );
    const { equipped, restoredToBag } = sanitizeEquipped(singleEquipped, system);
    const reserved = new Set(Object.values(equipped));
    const equippedMulti = sanitizeEquippedMulti(mergedMulti, system, reserved);

    // Only restore dropped equipped units that would otherwise vanish (no bag
    // remainder for that slug). Avoids doubling inconsistent bag+equipped data.
    const restoredMissing = restoredToBag.filter(
        (stack) => getBagQuantity(bagIn, stack.slug) === 0
    );
    const bag = sanitizeBag([...bagIn, ...restoredMissing], system);
    const validated = { bag, equipped, equippedMulti };

    // Bag stacks are stored as post-reconcile remainders. Re-running reconcile
    // on an already-reconciled bag subtracts equipped units again.
    const result =
        options?.reconcileEquipped === false
            ? validated
            : reconcileEquippedWithBag(bag, equipped, equippedMulti);

    return withSanitizedAttuned(result, inventory.attuned, system);
}

export function equippedItemSlugs(
    inventory: CharacterInventory | undefined
): string[] {
    if (!inventory) {
        return [];
    }

    return [...new Set(Object.values(inventory.equipped ?? {}))];
}

/** Max simultaneously attuned items for the system, or undefined when none. */
export function getAttunementLimit(system: SystemKey): number | undefined {
    let limit: number | undefined;
    try {
        limit = getSystemRules(system)?.attunement?.maxAttuned;
    } catch {
        // Unknown / missing system key: treat as "no attunement rules".
        return undefined;
    }
    if (typeof limit !== "number" || !Number.isFinite(limit)) {
        return undefined;
    }
    return Math.max(0, Math.floor(limit));
}

/** True when the item needs attunement and the system supports attunement. */
export function itemRequiresAttunement(
    slug: string,
    system: SystemKey
): boolean {
    if (getAttunementLimit(system) === undefined) {
        return false;
    }
    const normalized = coerceSlug(slug);
    if (!normalized) {
        return false;
    }
    return getItem(normalized, system)?.requiresAttunement === true;
}

export function isAttuned(
    inventory: CharacterInventory | undefined,
    slug: string
): boolean {
    const normalized = coerceSlug(slug);
    if (!normalized) {
        return false;
    }
    return (inventory?.attuned ?? []).includes(normalized);
}

export function countAttuned(inventory: CharacterInventory | undefined): number {
    return inventory?.attuned?.length ?? 0;
}

function isSlugOwned(inventory: CharacterInventory, slug: string): boolean {
    return (
        getBagQuantity(inventory.bag, slug) > 0 ||
        isSlugEquippedAnywhere(
            { ...inventory, equippedMulti: inventory.equippedMulti ?? {} },
            slug
        )
    );
}

function withSanitizedAttuned(
    inventory: CharacterInventory,
    rawAttuned: unknown,
    system: SystemKey
): CharacterInventory {
    const { attuned: _previous, ...rest } = inventory;
    const limit = getAttunementLimit(system);
    const next: string[] = [];

    if (Array.isArray(rawAttuned) && limit !== undefined) {
        for (const raw of rawAttuned) {
            if (next.length >= limit) {
                break;
            }
            const slug = coerceSlug(raw);
            if (
                !slug ||
                next.includes(slug) ||
                !itemRequiresAttunement(slug, system) ||
                !isSlugOwned(inventory, slug)
            ) {
                continue;
            }
            next.push(slug);
        }
    }

    return next.length > 0 ? { ...rest, attuned: next } : rest;
}

export type AttuneBlockReason =
    | "not_attunable"
    | "not_owned"
    | "already"
    | "limit_reached";

export type CanAttuneResult =
    | { ok: true }
    | { ok: false; reason: AttuneBlockReason };

export function canAttuneItem(
    inventory: CharacterInventory,
    slug: string,
    system: SystemKey
): CanAttuneResult {
    const normalized = coerceSlug(slug);
    if (!normalized || !itemRequiresAttunement(normalized, system)) {
        return { ok: false, reason: "not_attunable" };
    }
    if (isAttuned(inventory, normalized)) {
        return { ok: false, reason: "already" };
    }
    if (!isSlugOwned(inventory, normalized)) {
        return { ok: false, reason: "not_owned" };
    }
    const limit = getAttunementLimit(system) ?? 0;
    if (countAttuned(inventory) >= limit) {
        return { ok: false, reason: "limit_reached" };
    }
    return { ok: true };
}

/** Attune an owned item. No-op (same reference) when not allowed. */
export function attuneItem(
    inventory: CharacterInventory,
    slug: string,
    system: SystemKey
): CharacterInventory {
    if (!canAttuneItem(inventory, slug, system).ok) {
        return inventory;
    }
    const normalized = coerceSlug(slug)!;
    return {
        ...inventory,
        attuned: [...(inventory.attuned ?? []), normalized],
    };
}

/** End attunement. No-op (same reference) when the slug is not attuned. */
export function unattuneItem(
    inventory: CharacterInventory,
    slug: string
): CharacterInventory {
    const normalized = coerceSlug(slug);
    if (!normalized || !isAttuned(inventory, normalized)) {
        return inventory;
    }
    const { attuned, ...rest } = inventory;
    const remaining = (attuned ?? []).filter((entry) => entry !== normalized);
    return remaining.length > 0 ? { ...rest, attuned: remaining } : rest;
}

/**
 * Equipped single-slot slugs whose grants apply: items that do not require
 * attunement, or that are attuned. Feeds `collectGrantSources`.
 */
export function activeItemSlugs(
    inventory: CharacterInventory | undefined,
    system: SystemKey
): string[] {
    return equippedItemSlugs(inventory).filter(
        (slug) =>
            !itemRequiresAttunement(slug, system) ||
            isAttuned(inventory, slug)
    );
}

export function addToBag(
    inventory: CharacterInventory,
    slug: string,
    quantity = 1,
    provenance?: string,
    system: SystemKey = "dnd"
): CharacterInventory {
    const normalizedSlug = coerceSlug(slug);
    if (!normalizedSlug || quantity < 0) {
        return inventory;
    }

    const item = getItem(normalizedSlug, system);
    if (item?.chargeProfile) {
        const max = Math.max(1, Math.floor(item.chargeProfile.max));
        const instances = Math.max(1, Math.floor(quantity) || 1);
        let next = inventory;
        for (let i = 0; i < instances; i += 1) {
            next = {
                ...next,
                bag: [
                    ...next.bag,
                    {
                        slug: normalizedSlug,
                        quantity: 1,
                        instanceId: newInstanceId(),
                        charges: { current: max, max },
                        ...(provenance ? { provenance } : {}),
                    },
                ],
            };
        }
        return next;
    }

    const existingIndex = findBagStackIndex(
        inventory.bag,
        normalizedSlug,
        provenance
    );
    if (existingIndex >= 0) {
        if (quantity === 0) {
            return inventory;
        }
        return {
            ...inventory,
            bag: inventory.bag.map((stack, index) =>
                index === existingIndex
                    ? { ...stack, quantity: stack.quantity + quantity }
                    : stack
            ),
        };
    }

    return {
        ...inventory,
        bag: [
            ...inventory.bag,
            {
                slug: normalizedSlug,
                quantity,
                ...(provenance ? { provenance } : {}),
            },
        ],
    };
}

/** Spend charges on a bag instance. No-op when insufficient. */
export function spendItemCharges(
    inventory: CharacterInventory,
    instanceId: string,
    amount = 1
): CharacterInventory {
    if (!instanceId || amount < 1) {
        return inventory;
    }

    const index = inventory.bag.findIndex(
        (stack) => stack.instanceId === instanceId
    );
    if (index < 0) {
        return inventory;
    }

    const stack = inventory.bag[index];
    const charges = stack.charges;
    if (!charges || charges.current < amount) {
        return inventory;
    }

    return {
        ...inventory,
        bag: inventory.bag.map((entry, i) =>
            i === index
                ? {
                      ...entry,
                      charges: {
                          ...charges,
                          current: charges.current - amount,
                      },
                  }
                : entry
        ),
    };
}

/** Restore charges for items with long_rest recharge profiles. */
export function rechargeLongRestItemCharges(
    inventory: CharacterInventory,
    system: SystemKey = "dnd"
): CharacterInventory {
    let changed = false;
    const bag = inventory.bag.map((stack) => {
        const item = getItem(stack.slug, system);
        if (
            !item?.chargeProfile ||
            item.chargeProfile.recharge !== "long_rest" ||
            !stack.charges
        ) {
            return stack;
        }
        if (stack.charges.current === stack.charges.max) {
            return stack;
        }
        changed = true;
        return {
            ...stack,
            charges: {
                ...stack.charges,
                current: stack.charges.max,
            },
        };
    });

    return changed ? { ...inventory, bag } : inventory;
}

/** Set absolute bag quantity for a slug. Keeps the stack when quantity is 0. */
export function setBagQuantity(
    inventory: CharacterInventory,
    slug: string,
    quantity: number,
    system: SystemKey
): CharacterInventory {
    const normalizedSlug = coerceSlug(slug);
    if (!normalizedSlug || quantity < 0 || !isValidItemSlug(normalizedSlug, system)) {
        return inventory;
    }

    const stackIndex = findRemovableBagStackIndex(inventory.bag, normalizedSlug);
    if (stackIndex < 0) {
        return {
            ...inventory,
            bag: [
                ...inventory.bag,
                { slug: normalizedSlug, quantity },
            ],
        };
    }

    return {
        ...inventory,
        bag: inventory.bag.map((stack, index) =>
            index === stackIndex
                ? { ...stack, quantity }
                : stack
        ),
    };
}

/** Remove all bag stacks for a slug (including quantity 0). */
export function deleteFromBag(
    inventory: CharacterInventory,
    slug: string
): CharacterInventory {
    const normalizedSlug = coerceSlug(slug);
    if (!normalizedSlug) {
        return inventory;
    }

    const nextBag = inventory.bag.filter((stack) => stack.slug !== normalizedSlug);
    if (nextBag.length === inventory.bag.length) {
        return inventory;
    }

    return { ...inventory, bag: nextBag };
}

export type DeleteInventoryItemInput = {
    slug: string;
    slotId?: string;
    multiEquipped?: boolean;
};

/** Remove from bag and/or clear an equipped slot without restoring to bag. */
export function deleteInventoryItem(
    inventory: CharacterInventory,
    input: DeleteInventoryItemInput
): CharacterInventory {
    const normalizedSlug = coerceSlug(input.slug);
    if (!normalizedSlug) {
        return inventory;
    }

    const withMulti = {
        ...inventory,
        equippedMulti: inventory.equippedMulti ?? {},
    };

    if (input.slotId && input.multiEquipped) {
        const list = withMulti.equippedMulti[input.slotId];
        if (!list?.includes(normalizedSlug)) {
            return inventory;
        }
        const nextList = [...list];
        nextList.splice(nextList.indexOf(normalizedSlug), 1);
        const nextMulti = { ...withMulti.equippedMulti };
        if (nextList.length === 0) {
            delete nextMulti[input.slotId];
        } else {
            nextMulti[input.slotId] = nextList;
        }
        return { ...withMulti, equippedMulti: nextMulti };
    }

    if (input.slotId) {
        if (withMulti.equipped[input.slotId] !== normalizedSlug) {
            return inventory;
        }
        const { [input.slotId]: _removed, ...remainingEquipped } =
            withMulti.equipped;
        return { ...withMulti, equipped: remainingEquipped };
    }

    return deleteFromBag(withMulti, normalizedSlug);
}

export function removeFromBag(
    inventory: CharacterInventory,
    slug: string,
    quantity = 1
): CharacterInventory {
    const normalizedSlug = coerceSlug(slug);
    if (!normalizedSlug || quantity < 1) {
        return inventory;
    }

    const stackIndex = findRemovableBagStackIndex(inventory.bag, normalizedSlug);
    if (stackIndex < 0) {
        return inventory;
    }

    const existing = inventory.bag[stackIndex];
    if (existing.quantity < quantity) {
        return inventory;
    }

    const nextQuantity = existing.quantity - quantity;
    if (nextQuantity === 0) {
        // Keep granted (provenance) stacks at qty 0 so rematerialize can
        // preserve consumed starting loot instead of restoring full amount.
        if (existing.provenance) {
            return {
                ...inventory,
                bag: inventory.bag.map((stack, index) =>
                    index === stackIndex
                        ? { ...stack, quantity: 0 }
                        : stack
                ),
            };
        }

        return {
            ...inventory,
            bag: inventory.bag.filter((_, index) => index !== stackIndex),
        };
    }

    return {
        ...inventory,
        bag: inventory.bag.map((stack, index) =>
            index === stackIndex
                ? { ...stack, quantity: nextQuantity }
                : stack
        ),
    };
}

/**
 * Consume units from the bag when using a consumable item.
 * No-op when quantity is insufficient (same as removeFromBag).
 */
export function useInventoryItem(
    inventory: CharacterInventory,
    slug: string,
    quantity = 1
): CharacterInventory {
    return removeFromBag(inventory, slug, quantity);
}

/** Total quantity of a slug across all bag stacks. */
export function getTotalBagQuantity(
    inventory: CharacterInventory,
    slug: string
): number {
    const normalizedSlug = coerceSlug(slug);
    if (!normalizedSlug) {
        return 0;
    }
    return getBagQuantity(inventory.bag, normalizedSlug);
}

/**
 * Equip a bag item into a single slot. When the slot is occupied, the current
 * item is returned to the bag (swap) and the new item is equipped.
 */
export function equipItem(
    inventory: CharacterInventory,
    slotId: string,
    slug: string,
    system: SystemKey
): CharacterInventory {
    if (isMultiEquipmentSlot(slotId, system)) {
        return equipItemToMultiSlot(inventory, slotId, slug, system);
    }

    const normalizedSlug = coerceSlug(slug);
    const withMulti = {
        ...inventory,
        equippedMulti: inventory.equippedMulti ?? {},
    };

    if (
        !normalizedSlug ||
        !isValidEquipmentSlot(slotId, system) ||
        !isValidItemSlug(normalizedSlug, system) ||
        !canEquipItem(normalizedSlug, slotId, system) ||
        isSlugEquippedAnywhere(withMulti, normalizedSlug, {
            kind: "single",
            slotId,
        }) ||
        getBagQuantity(withMulti.bag, normalizedSlug) < 1
    ) {
        return inventory;
    }

    const occupiedBy = withMulti.equipped[slotId];
    let working: CharacterInventory = withMulti;
    if (occupiedBy) {
        working = unequipItem(working, slotId, system);
    }

    return {
        ...working,
        bag: decrementBag(working.bag, normalizedSlug, 1),
        equipped: {
            ...working.equipped,
            [slotId]: normalizedSlug,
        },
        equippedMulti: working.equippedMulti ?? {},
    };
}

export function equipItemToMultiSlot(
    inventory: CharacterInventory,
    slotId: string,
    slug: string,
    system: SystemKey
): CharacterInventory {
    const normalizedSlug = coerceSlug(slug);
    const withMulti = {
        ...inventory,
        equippedMulti: inventory.equippedMulti ?? {},
    };

    if (
        !normalizedSlug ||
        !isMultiEquipmentSlot(slotId, system) ||
        !isValidItemSlug(normalizedSlug, system) ||
        !canEquipItem(normalizedSlug, slotId, system) ||
        isSlugEquippedAnywhere(withMulti, normalizedSlug) ||
        getBagQuantity(withMulti.bag, normalizedSlug) < 1
    ) {
        return inventory;
    }

    const existing = withMulti.equippedMulti[slotId] ?? [];

    return {
        ...withMulti,
        bag: decrementBag(withMulti.bag, normalizedSlug, 1),
        equipped: withMulti.equipped,
        equippedMulti: {
            ...withMulti.equippedMulti,
            [slotId]: [...existing, normalizedSlug],
        },
    };
}

export function unequipItem(
    inventory: CharacterInventory,
    slotId: string,
    _system: SystemKey,
    restoredProvenance?: string,
    restoredQuantity = 1
): CharacterInventory {
    const withMulti = {
        ...inventory,
        equippedMulti: inventory.equippedMulti ?? {},
    };
    const slug = withMulti.equipped[slotId];
    if (!slug || restoredQuantity < 0) {
        return inventory;
    }

    const { [slotId]: _removed, ...remainingEquipped } = withMulti.equipped;

    return addToBag(
        {
            ...withMulti,
            equipped: remainingEquipped,
        },
        slug,
        restoredQuantity,
        restoredProvenance
    );
}

export function unequipItemFromMultiSlot(
    inventory: CharacterInventory,
    slotId: string,
    slug: string,
    _system: SystemKey,
    restoredProvenance?: string,
    restoredQuantity = 1
): CharacterInventory {
    const withMulti = {
        ...inventory,
        equippedMulti: inventory.equippedMulti ?? {},
    };
    const normalizedSlug = coerceSlug(slug);
    const list = withMulti.equippedMulti[slotId];
    if (
        !normalizedSlug ||
        !list?.includes(normalizedSlug) ||
        restoredQuantity < 0
    ) {
        return inventory;
    }

    const nextList = [...list];
    const index = nextList.indexOf(normalizedSlug);
    nextList.splice(index, 1);

    const nextMulti = { ...withMulti.equippedMulti };
    if (nextList.length === 0) {
        delete nextMulti[slotId];
    } else {
        nextMulti[slotId] = nextList;
    }

    return addToBag(
        {
            ...withMulti,
            equippedMulti: nextMulti,
        },
        normalizedSlug,
        restoredQuantity,
        restoredProvenance
    );
}

export function isCharacterInventory(value: unknown): value is CharacterInventory {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
        return false;
    }

    const record = value as Record<string, unknown>;
    if (!Array.isArray(record.bag) || !record.equipped || typeof record.equipped !== "object") {
        return false;
    }

    if (
        record.equippedMulti !== undefined &&
        (typeof record.equippedMulti !== "object" ||
            Array.isArray(record.equippedMulti) ||
            record.equippedMulti === null)
    ) {
        return false;
    }

    if (
        record.attuned !== undefined &&
        (!Array.isArray(record.attuned) ||
            !record.attuned.every((slug) => typeof slug === "string"))
    ) {
        return false;
    }

    return record.bag.every(
        (stack) =>
            stack &&
            typeof stack === "object" &&
            typeof (stack as ItemStackCandidate).slug === "string" &&
            typeof (stack as ItemStackCandidate).quantity === "number" &&
            ((stack as ItemStackCandidate).provenance === undefined ||
                typeof (stack as ItemStackCandidate).provenance === "string")
    );
}

type ItemStackCandidate = {
    slug: string;
    quantity: number;
    provenance?: string;
};
