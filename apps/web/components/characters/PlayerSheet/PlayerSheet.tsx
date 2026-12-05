"use client";

import { useEffect, useState } from "react";
import type { StoredCharacter } from "@/lib/character/storedCharacter";
import { characterHasMagic } from "@/lib/character/characterHasMagic";
import { cn } from "@/lib/utils";
import { PlayerSheetHeader } from "./PlayerSheetHeader";
import type { PlayerSheetTabId } from "./PlayerSheetTabBar";
import { sheetSurface } from "./playerSheetSurfaces";
import { OverviewTab } from "./tabs/OverviewTab";
import { CombatTab } from "./tabs/CombatTab";
import { InventoryTab } from "./tabs/InventoryTab";
import { MagicTab } from "./tabs/MagicTab";
import { NotesTab } from "./tabs/NotesTab";
import { PlayerSheetActionBar } from "./PlayerSheetActionBar";
import { RollAssistantProvider } from "./roll/RollAssistantProvider";
import { useCombatMode } from "./useCombatMode";

/** Aligns with Tailwind `md` (768px): narrower viewports open on Combat. */
const MOBILE_MAX_WIDTH_QUERY = "(max-width: 767px)";

function initialSheetTab(): PlayerSheetTabId {
    if (typeof window === "undefined") {
        return "overview";
    }
    try {
        if (window.matchMedia(MOBILE_MAX_WIDTH_QUERY).matches) {
            return "combat";
        }
    } catch {
        // ignore matchMedia failures (older test envs)
    }
    return "overview";
}

type PlayerSheetProps = {
    stored: StoredCharacter;
};

export function PlayerSheet({ stored }: PlayerSheetProps) {
    const [activeTab, setActiveTab] = useState<PlayerSheetTabId>(initialSheetTab);
    const showMagic = characterHasMagic(stored);
    const { combatMode, setCombatMode } = useCombatMode(stored.id);

    useEffect(() => {
        if (!showMagic && activeTab === "magic") {
            setActiveTab("overview");
        }
    }, [showMagic, activeTab]);

    return (
        <RollAssistantProvider characterId={stored.id}>
            <div className="flex min-h-full flex-col">
                <PlayerSheetHeader
                    stored={stored}
                    activeTab={activeTab}
                    onTabChange={setActiveTab}
                    showMagic={showMagic}
                    combatMode={combatMode}
                    onCombatModeChange={setCombatMode}
                />
                <main
                    className={cn(
                        "flex-1 rounded-b-xl border border-t-0 border-border px-3 pt-3 pb-20 sm:px-4 sm:pt-4 sm:pb-20",
                        sheetSurface
                    )}
                    role="tabpanel"
                >
                    {activeTab === "overview" ? (
                        <OverviewTab stored={stored} />
                    ) : null}
                    {activeTab === "combat" ? (
                        <CombatTab stored={stored} combatMode={combatMode} />
                    ) : null}
                    {activeTab === "inventory" ? (
                        <InventoryTab stored={stored} />
                    ) : null}
                    {activeTab === "magic" && showMagic ? (
                        <MagicTab stored={stored} />
                    ) : null}
                    {activeTab === "notes" ? <NotesTab stored={stored} /> : null}
                </main>
                <PlayerSheetActionBar stored={stored} />
            </div>
        </RollAssistantProvider>
    );
}
