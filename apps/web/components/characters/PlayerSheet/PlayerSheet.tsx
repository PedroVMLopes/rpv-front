"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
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
import {
    SheetAccessProvider,
    useSheetCapabilities,
    type SheetAccess,
} from "./SheetAccess";
import { PlayStatusBar } from "./PlayStatusBar";
import { useCharacterStore } from "@/store/useCharacterStore";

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
    access?: SheetAccess;
    backHref?: string;
    /** Campaign whose open session should stamp rolls from this sheet. */
    campaignId?: string;
};

export function PlayerSheet({
    stored,
    access = "owner",
    backHref,
    campaignId,
}: PlayerSheetProps) {
    return (
        <SheetAccessProvider access={access}>
            <RollAssistantProvider characterId={stored.id}>
                <SheetFindProvider>
                    <PlayerSheetFrame
                        stored={stored}
                        backHref={backHref}
                        campaignId={campaignId}
                    />
                </SheetFindProvider>
            </RollAssistantProvider>
        </SheetAccessProvider>
    );
}

function PlayerSheetFrame({
    stored,
    backHref,
    campaignId,
}: {
    stored: StoredCharacter;
    backHref?: string;
    campaignId?: string;
}) {
    const [activeTab, setActiveTab] = useState<PlayerSheetTabId>(initialSheetTab);
    const showMagic = characterHasMagic(stored);
    const { combatMode, setCombatMode } = useCombatMode(stored.id);
    const { access, canEditInventory, canEditNotes } = useSheetCapabilities();
    const banner = useTranslations("campaigns");
    const tableStamp = useCharacterStore(
        (state) => state.characterTableStamp?.[stored.id]
    );
    const playCampaignId = campaignId ?? tableStamp?.campaignId ?? null;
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
                    backHref={backHref}
                />
                {access === "gm" || access === "read" ? (
                    <p className="border-x border-border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
                        {access === "gm" ? banner("gmBanner") : banner("readBanner")}
                    </p>
                ) : null}
                {playCampaignId ? (
                    <PlayStatusBar
                        campaignId={playCampaignId}
                        rosterSessionId={tableStamp?.sessionId ?? null}
                        characterId={stored.id}
                    />
                ) : null}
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
                        <div
                            className={
                                canEditInventory
                                    ? undefined
                                    : "[&_button]:pointer-events-none [&_input]:pointer-events-none [&_select]:pointer-events-none [&_textarea]:pointer-events-none"
                            }
                        >
                            <InventoryTab stored={stored} />
                        </div>
                    ) : null}
                    {visibleTab === "magic" && showMagic ? (
                        <div
                            className={
                                canEditInventory
                                    ? undefined
                                    : "[&_button]:pointer-events-none [&_input]:pointer-events-none [&_select]:pointer-events-none [&_textarea]:pointer-events-none"
                            }
                        >
                            <MagicTab stored={stored} />
                        </div>
                    ) : null}
                    {visibleTab === "notes" ? (
                        <div
                            className={
                                canEditNotes
                                    ? undefined
                                    : "[&_button]:pointer-events-none [&_input]:pointer-events-none [&_select]:pointer-events-none [&_textarea]:pointer-events-none"
                            }
                        >
                            <NotesTab stored={stored} />
                        </div>
                    ) : null}
                </main>
                <PlayerSheetActionBar stored={stored} />
            </div>
    );
}
