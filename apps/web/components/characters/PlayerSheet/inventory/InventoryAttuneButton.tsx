"use client";

import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { CharacterInventory } from "@rpv/domain";
import {
    canAttuneItem,
    getAttunementLimit,
    isAttuned,
    itemRequiresAttunement,
} from "@/lib/character/inventory";
import type { StoredCharacter } from "@/lib/character/storedCharacter";
import { Button } from "@/components/ui/button";
import { useCharacterStore } from "@/store/useCharacterStore";

type InventoryAttuneButtonProps = {
    slug: string;
    stored: StoredCharacter;
    inventory: CharacterInventory;
    /** Slightly larger trigger for modal footer. */
    size?: "card" | "footer";
};

/** Attune / end-attunement toggle for items that require attunement. */
export function InventoryAttuneButton({
    slug,
    stored,
    inventory,
    size = "card",
}: InventoryAttuneButtonProps) {
    const t = useTranslations("playerSheet.inventory");
    const attuneItem = useCharacterStore((state) => state.attuneItem);
    const unattuneItem = useCharacterStore((state) => state.unattuneItem);

    if (!itemRequiresAttunement(slug, stored.system)) {
        return null;
    }

    const attuned = isAttuned(inventory, slug);
    const label = attuned ? t("unattune") : t("attune");

    const handleClick = () => {
        if (attuned) {
            unattuneItem(stored.id, slug);
            return;
        }

        const check = canAttuneItem(inventory, slug, stored.system);
        if (!check.ok) {
            if (check.reason === "limit_reached") {
                toast(
                    t("attunementLimitReached", {
                        max: getAttunementLimit(stored.system) ?? 0,
                    })
                );
            }
            return;
        }
        attuneItem(stored.id, slug);
    };

    return (
        <Button
            type="button"
            variant={attuned ? "link" : "ghost"}
            size="sm"
            className={
                size === "footer"
                    ? "h-9 shrink-0 px-3 text-sm font-semibold"
                            : "h-8 shrink-0 px-2 text-xs font-semibold"
            }
            aria-label={label}
            data-testid={`inventory-attune-${size}-${slug}`}
            onClick={handleClick}
        >
            {label}
        </Button>
    );
}
