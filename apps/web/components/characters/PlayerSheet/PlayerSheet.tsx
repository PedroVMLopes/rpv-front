"use client";

import { useEffect, useState } from "react";
import type { StoredCharacter } from "@/lib/character/storedCharacter";
import { characterHasMagic } from "@/lib/character/characterHasMagic";
import {
    SHEET_FIND_SCROLL_MARGIN,
    SHEET_TABPANEL_ID,
} from "@/lib/character/sheetFind";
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
import {
    SheetFindProvider,
    useSheetFind,
    useSheetFindScroll,
} from "./find/SheetFindProvider";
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
    return (
        <RollAssistantProvider characterId={stored.id}>
            <SheetFindProvider>
                <PlayerSheetFrame stored={stored} />
            </SheetFindProvider>
        </RollAssistantProvider>
    );
}

function PlayerSheetFrame({ stored }: PlayerSheetProps) {
    const [activeTab, setActiveTab] = useState<PlayerSheetTabId>(initialSheetTab);
    const showMagic = characterHasMagic(stored);
    const { combatMode, setCombatMode } = useCombatMode(stored.id);
    const { request } = useSheetFind();
    const [appliedFindToken, setAppliedFindToken] = useState<number | null>(null);

    let visibleTab = activeTab;
    if (request && appliedFindToken !== request.token) {
        const nextTab = request.target.tab;
        if (nextTab !== "magic" || showMagic) {
            visibleTab = nextTab;
        }
        setAppliedFindToken(request.token);
        if (visibleTab !== activeTab) {
            setActiveTab(visibleTab);
        }
    }

    useSheetFindScroll(request);

    useEffect(() => {
        if (!showMagic && activeTab === "magic") {
            setActiveTab("overview");
        }
    }, [showMagic, activeTab]);

    return (
            <div className="flex min-h-full flex-col">
                <PlayerSheetHeader
                    stored={stored}
                    activeTab={visibleTab}
                    onTabChange={setActiveTab}
                    showMagic={showMagic}
                    combatMode={combatMode}
                    onCombatModeChange={setCombatMode}
                />
                <main
                    id={SHEET_TABPANEL_ID}
                    className={cn(
                        "flex-1 rounded-b-xl border border-t-0 border-border px-3 pt-3 pb-20 sm:px-4 sm:pt-4 sm:pb-20",
                        SHEET_FIND_SCROLL_MARGIN,
                        sheetSurface
                    )}
                    role="tabpanel"
                >
                    {visibleTab === "overview" ? (
                        <OverviewTab stored={stored} />
                    ) : null}
                    {visibleTab === "combat" ? (
                        <CombatTab stored={stored} combatMode={combatMode} />
                    ) : null}
                    {visibleTab === "inventory" ? (
                        <InventoryTab stored={stored} />
                    ) : null}
                    {visibleTab === "magic" && showMagic ? (
                        <MagicTab stored={stored} />
                    ) : null}
                    {visibleTab === "notes" ? <NotesTab stored={stored} /> : null}
                </main>
                <PlayerSheetActionBar stored={stored} />
            </div>
    );
}
