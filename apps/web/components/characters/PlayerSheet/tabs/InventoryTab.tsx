"use client";

import { useEffect, useMemo, useState } from "react";
import { useSheetFindRequest } from "../find/SheetFindProvider";
import { useTranslations } from "next-intl";
import { emptyInventory } from "@rpv/domain";
import type { StoredCharacter } from "@/lib/character/storedCharacter";
import { sanitizeInventory } from "@/lib/character/inventory";
import {
    filterInventoryRows,
    filterInventoryRowsByQuery,
    listCarriedRows,
    type InventoryFilterId,
} from "@/lib/character/inventoryDisplay";
import { useContentLocale } from "@/store/useContentLocale";
import { cn } from "@/lib/utils";
import { InventoryAddItemModal } from "../inventory/InventoryAddItemModal";
import { InventoryCosmeticPanel } from "../inventory/InventoryCosmeticPanel";
import { InventoryEquipmentPanel } from "../inventory/InventoryEquipmentPanel";
import { InventoryPossessionsPanel } from "../inventory/InventoryPossessionsPanel";
import { InventorySummaryRow } from "../inventory/InventorySummaryRow";
import { sheetInset } from "../playerSheetSurfaces";
import type { SheetFindInventoryPanel } from "@/lib/character/sheetFind";

type InventoryTabProps = {
    stored: StoredCharacter;
};

type InventoryPanelId = SheetFindInventoryPanel;

const MOBILE_PANELS: InventoryPanelId[] = [
    "equipment",
    "possessions",
    "cosmetic",
];

/** Aligns with Tailwind `md` (768px). */
const MD_MIN_WIDTH_QUERY = "(min-width: 768px)";

function useIsMdUp(): boolean {
    const [matches, setMatches] = useState(() => {
        if (typeof window === "undefined") {
            return true;
        }
        try {
            return window.matchMedia(MD_MIN_WIDTH_QUERY).matches;
        } catch {
            return true;
        }
    });

    useEffect(() => {
        const media = window.matchMedia(MD_MIN_WIDTH_QUERY);
        const update = () => setMatches(media.matches);
        update();
        media.addEventListener("change", update);
        return () => media.removeEventListener("change", update);
    }, []);

    return matches;
}

export function InventoryTab({ stored }: InventoryTabProps) {
    const t = useTranslations("playerSheet.inventory");
    const [activeFilter, setActiveFilter] = useState<InventoryFilterId>("all");
    const [searchQuery, setSearchQuery] = useState("");
    const [addItemOpen, setAddItemOpen] = useState(false);
    const [mobilePanel, setMobilePanel] =
        useState<InventoryPanelId>("equipment");
    const findRequest = useSheetFindRequest();
    const [appliedFindToken, setAppliedFindToken] = useState<number | null>(
        null
    );

    let visibleMobilePanel = mobilePanel;
    if (findRequest && appliedFindToken !== findRequest.token) {
        const requestedPanel =
            findRequest.target.tab === "inventory"
                ? findRequest.target.inventoryPanel
                : undefined;
        if (requestedPanel) {
            visibleMobilePanel = requestedPanel;
        }
        setAppliedFindToken(findRequest.token);
        if (requestedPanel && mobilePanel !== requestedPanel) {
            setMobilePanel(requestedPanel);
        }
    }

    const isMdUp = useIsMdUp();
    const contentLocale = useContentLocale((state) => state.contentLocale);

    const inventory = useMemo(
        () =>
            sanitizeInventory(
                stored.selections.inventory ?? emptyInventory(),
                stored.system,
                { reconcileEquipped: false }
            ),
        [stored.selections.inventory, stored.system]
    );

    const carriedRows = useMemo(
        () => listCarriedRows(inventory, stored.system),
        [inventory, stored.system]
    );

    const filteredCarriedRows = useMemo(() => {
        const byCategory = filterInventoryRows(
            carriedRows,
            activeFilter,
            stored.system
        );
        return filterInventoryRowsByQuery(
            byCategory,
            searchQuery,
            stored.system
        );
    }, [carriedRows, activeFilter, searchQuery, stored.system]);

    const panelLabel = (panel: InventoryPanelId) => {
        switch (panel) {
            case "equipment":
                return t("equipmentTitle");
            case "possessions":
                return t("possessionsTitle");
            case "cosmetic":
                return t("cosmeticTitle");
        }
    };

    const equipment = (
        <InventoryEquipmentPanel
            inventory={inventory}
            system={stored.system}
            stored={stored}
        />
    );
    const possessions = (
        <InventoryPossessionsPanel
            rows={filteredCarriedRows}
            carriedRowCount={carriedRows.length}
            activeFilter={activeFilter}
            onFilterChange={setActiveFilter}
            searchQuery={searchQuery}
            onSearchChange={setSearchQuery}
            onAddItem={() => setAddItemOpen(true)}
            stored={stored}
            inventory={inventory}
        />
    );
    const cosmetic = (
        <InventoryCosmeticPanel
            inventory={inventory}
            system={stored.system}
            stored={stored}
        />
    );

    return (
        <div className="flex flex-col gap-4">
            <InventorySummaryRow stored={stored} />

            {!isMdUp ? (
                <>
                    <div
                        className={cn("flex gap-1 rounded-xl p-1", sheetInset)}
                        role="tablist"
                        aria-label={t("panelNavLabel")}
                    >
                        {MOBILE_PANELS.map((panel) => {
                            const selected = visibleMobilePanel === panel;
                            return (
                                <button
                                    key={panel}
                                    type="button"
                                    role="tab"
                                    aria-selected={selected}
                                    className={cn(
                                        "min-h-11 flex-1 rounded-lg px-2 py-2 text-xs font-medium transition-colors sm:text-sm",
                                        selected
                                            ? "border border-card-foreground/10 bg-card text-card-foreground shadow-sm"
                                            : "text-card-foreground/60 hover:text-card-foreground"
                                    )}
                                    onClick={() => setMobilePanel(panel)}
                                >
                                    {panelLabel(panel)}
                                </button>
                            );
                        })}
                    </div>
                    {visibleMobilePanel === "equipment" ? equipment : null}
                    {visibleMobilePanel === "possessions" ? possessions : null}
                    {visibleMobilePanel === "cosmetic" ? cosmetic : null}
                </>
            ) : (
                <div className="flex flex-col gap-4">
                    {equipment}
                    {possessions}
                    {cosmetic}
                </div>
            )}

            <InventoryAddItemModal
                open={addItemOpen}
                onOpenChange={setAddItemOpen}
                system={stored.system}
                characterId={stored.id}
                locale={contentLocale}
            />
        </div>
    );
}
