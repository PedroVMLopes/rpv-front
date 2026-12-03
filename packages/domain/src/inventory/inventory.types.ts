export type ItemStackCharges = {
    current: number;
    max: number;
};

export type ItemStack = {
    slug: string;
    quantity: number;
    /** Set when stack comes from build-time grant materialization. */
    provenance?: string;
    /**
     * Unique id for non-merging stacks (charged magic items).
     * When set, the stack never merges with another bag row.
     */
    instanceId?: string;
    /** Remaining uses for charged items. */
    charges?: ItemStackCharges;
};

export type CharacterInventory = {
    bag: ItemStack[];
    /** Single-item equipment slots (slotId → slug). Feeds grants/AC/combat. */
    equipped: Record<string, string>;
    /** Multi-item slots (slotId → slugs). Roleplay/cosmetic; does not feed grants. */
    equippedMulti: Record<string, string[]>;
    /**
     * Attuned item slugs, in attunement order. Subset of owned items (bag or
     * equipped). Optional and omitted when empty. Whether an item needs
     * attunement, and the limit, are decided by content/system rules.
     */
    attuned?: string[];
};

export function emptyInventory(): CharacterInventory {
    return { bag: [], equipped: {}, equippedMulti: {} };
}
