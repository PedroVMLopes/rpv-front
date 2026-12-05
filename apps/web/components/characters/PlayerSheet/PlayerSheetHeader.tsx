"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ChevronDown, LucideHeart, MoreHorizontal, Undo2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { FaArrowLeft, FaGear, FaShieldHalved } from "react-icons/fa6";
import { Button } from "@/components/ui/button";
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { SyncStatusBadge } from "@/components/sync/SyncStatusBadge";
import { contentRepo } from "@/lib/content/contentRepository";
import { getCharacterWalkSpeed } from "@/lib/character/characterSpeed";
import {
    computeInitiative,
    getProficiencyBonus,
} from "@/lib/character/derivedStats";
import { formatModifier } from "@/lib/character/skillModifiers";
import { getRaceLineFromSelections } from "@/lib/character/raceDisplay";
import type { StoredCharacter } from "@/lib/character/storedCharacter";
import {
    describeUndoEvent,
    findNextUndoableEvent,
    type GameEvent,
} from "@/lib/sync/events";
import { useCharacterStore } from "@/store/useCharacterStore";
import { useContentLocale } from "@/store/useContentLocale";
import { cn } from "@/lib/utils";
import { CombatStatsBlock } from "./CombatStatsBlock";
import {
    PlayerSheetTabBar,
    type PlayerSheetTabId,
} from "./PlayerSheetTabBar";

const HP_RESOURCE = "hp";

/** Aligns with Tailwind `md` (768px). */
const MD_MIN_WIDTH_QUERY = "(min-width: 768px)";

function formatLevel(level: unknown): number | undefined {
    if (typeof level === "number" && !Number.isNaN(level)) {
        return level;
    }
    if (typeof level === "string" && level !== "") {
        const parsed = Number(level);
        return Number.isNaN(parsed) ? undefined : parsed;
    }
    return undefined;
}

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

type PlayerSheetHeaderProps = {
    stored: StoredCharacter;
    activeTab: PlayerSheetTabId;
    onTabChange: (tab: PlayerSheetTabId) => void;
    showMagic?: boolean;
    combatMode?: boolean;
    onCombatModeChange?: (next: boolean) => void;
};

const EMPTY_CONDITIONS: string[] = [];
const EMPTY_HISTORY: GameEvent[] = [];

export function PlayerSheetHeader({
    stored,
    activeTab,
    onTabChange,
    showMagic = true,
    combatMode = false,
    onCombatModeChange,
}: PlayerSheetHeaderProps) {
    const t = useTranslations("playerSheet");
    const tCharacter = useTranslations("character");
    const tCombat = useTranslations("combat");
    const tUndoToast = useTranslations("playerSheet.undoToast");
    const tResources = useTranslations("classResources");
    const contentLocale = useContentLocale((state) => state.contentLocale);
    const isMdUp = useIsMdUp();
    const [vitalsExpanded, setVitalsExpanded] = useState(false);
    const showExpandedVitals = isMdUp || vitalsExpanded;

    const getResolvedStats = useCharacterStore((state) => state.getResolvedStats);
    const setCharacterSession = useCharacterStore(
        (state) => state.setCharacterSession
    );
    const undoLastSessionEvent = useCharacterStore(
        (state) => state.undoLastSessionEvent
    );
    const eventHistory = useCharacterStore(
        (state) => state.characterEventHistory[stored.id] ?? EMPTY_HISTORY
    );
    const nextUndoableEvent = useMemo(
        () => findNextUndoableEvent(eventHistory),
        [eventHistory]
    );
    const concentratingOn = useCharacterStore(
        (state) =>
            state.characters.find((c) => c.id === stored.id)?.session
                ?.concentratingOn
    );
    const activeConditions = useCharacterStore(
        (state) =>
            state.characters.find((c) => c.id === stored.id)?.session
                ?.activeConditions ?? EMPTY_CONDITIONS
    );
    const exhaustion = useCharacterStore(
        (state) =>
            state.characters.find((c) => c.id === stored.id)?.session
                ?.exhaustion ?? 0
    );
    const currentHp = useCharacterStore(
        (state) =>
            state.characters.find((c) => c.id === stored.id)?.resources[
                HP_RESOURCE
            ] ?? 0
    );
    const resolved = getResolvedStats(stored.id);

    const handleUndo = () => {
        const target = nextUndoableEvent;
        if (!target) return;
        const undone = undoLastSessionEvent(stored.id);
        if (!undone) return;
        toast.success(
            describeUndoEvent(target, {
                system: stored.system,
                locale: contentLocale,
                t: (key, values) => tUndoToast(key, values),
                tResources: (key) => tResources(key),
                hasResourceKey: (key) => tResources.has(key),
            })
        );
    };

    const systemData = stored.systemData;
    const levelNum = formatLevel(systemData.level);
    const ac = resolved?.armorClass ?? 0;
    const maxHp = resolved?.hitPoints ?? 0;
    const initiative = resolved
        ? computeInitiative(stored.system, resolved)
        : 0;
    const walkSpeed = getCharacterWalkSpeed(stored.selections, contentLocale);
    const proficiencyBonus =
        levelNum !== undefined
            ? getProficiencyBonus(stored.system, levelNum)
            : undefined;
    const initiativeLabel = formatModifier(initiative);
    const concentratingSpell = concentratingOn
        ? contentRepo(stored.system).getSpell(
              concentratingOn.slug,
              contentLocale
          )
        : undefined;
    const concentratingLabel = concentratingOn
        ? t("combat.concentratingOn", {
              name: concentratingSpell?.name ?? concentratingOn.slug,
          })
        : null;
    const conditionChips = activeConditions.map((slug) => {
        const entry = contentRepo(stored.system).getCondition(
            slug,
            contentLocale
        );
        return { slug, name: entry?.name ?? slug };
    });

    const raceLine = getRaceLineFromSelections(
        stored.selections,
        contentLocale
    );
    const classSlug = stored.selections.characterClass;
    const className = classSlug
        ? (contentRepo().getClass(classSlug, contentLocale)?.name ?? classSlug)
        : "";
    const subclassSlug = stored.selections.subclass;
    const subclassName = subclassSlug
        ? (contentRepo().getSubclass(subclassSlug, contentLocale)?.name ??
          subclassSlug)
        : "";

    const identityParts = [raceLine, className].filter(Boolean);
    let identityLine = identityParts.join(" ");
    if (subclassName) {
        identityLine = identityLine
            ? `${identityLine} (${subclassName})`
            : subclassName;
    }
    const levelLine =
        levelNum !== undefined
            ? identityLine
                ? `${t("levelLine", { level: levelNum })} · ${identityLine}`
                : t("levelLine", { level: levelNum })
            : identityLine;

    const moreMenu = (
        <DropdownMenu>
            <DropdownMenuTrigger asChild>
                <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    className="size-9 shrink-0 md:size-11"
                    aria-label={t("moreMenu")}
                >
                    <MoreHorizontal aria-hidden />
                </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
                <DropdownMenuItem asChild>
                    <Link href={`/characters/player/edit/${stored.id}`}>
                        <FaGear className="size-4" aria-hidden />
                        {t("edit")}
                    </Link>
                </DropdownMenuItem>
                <DropdownMenuItem
                    disabled={!nextUndoableEvent}
                    onSelect={() => {
                        handleUndo();
                    }}
                >
                    <Undo2 className="size-4" aria-hidden />
                    {nextUndoableEvent
                        ? t("undo.button")
                        : t("undo.nothingToUndo")}
                </DropdownMenuItem>
                {onCombatModeChange ? (
                    <DropdownMenuItem
                        onSelect={() => {
                            onCombatModeChange(!combatMode);
                        }}
                    >
                        {combatMode
                            ? t("combatMode.disable")
                            : t("combatMode.enable")}
                    </DropdownMenuItem>
                ) : null}
            </DropdownMenuContent>
        </DropdownMenu>
    );

    return (
        <header className="sticky top-0 z-10 bg-background/95 pt-2 backdrop-blur supports-[backdrop-filter]:bg-background/80 md:pt-3">
            <div className="flex flex-col gap-2 md:gap-3">
                <div className="flex items-center gap-1.5 md:gap-2">
                    <Button
                        asChild
                        size="icon"
                        variant="ghost"
                        className="size-9 shrink-0 md:size-11"
                        aria-label={t("back")}
                    >
                        <Link href="/characters/player">
                            <FaArrowLeft />
                        </Link>
                    </Button>

                    <div className="min-w-0 flex-1 overflow-hidden">
                        <div className="flex min-w-0 items-center gap-1">
                            <h1 className="min-w-0 flex-1 truncate text-base font-bold font-serif md:text-3xl">
                                {stored.name}
                            </h1>
                            <SyncStatusBadge />
                            {moreMenu}
                        </div>
                        {showExpandedVitals && levelLine ? (
                            <p className="truncate text-xs font-medium md:text-sm">
                                {levelLine}
                            </p>
                        ) : null}
                    </div>
                </div>

                {!showExpandedVitals ? (
                    <div className="flex items-center gap-1">
                        <div
                            className="flex min-w-0 flex-1 items-center gap-3 overflow-x-auto rounded-lg border border-border/50 bg-card px-2.5 py-1.5 text-card-foreground"
                            data-testid="sheet-vitals-collapsed"
                        >
                            <span
                                className="inline-flex shrink-0 items-center gap-1 text-sm font-semibold tabular-nums"
                                aria-label={`${t("hitPoints")} ${currentHp} / ${maxHp}`}
                            >
                                <LucideHeart
                                    className="size-3.5 text-primary"
                                    aria-hidden
                                />
                                {currentHp}
                                <span className="opacity-50">/{maxHp}</span>
                            </span>
                            <span
                                className="inline-flex shrink-0 items-center gap-1 text-sm font-semibold tabular-nums"
                                aria-label={`${tCombat("ac")} ${ac}`}
                            >
                                <FaShieldHalved
                                    className="size-3.5 text-primary"
                                    aria-hidden
                                />
                                {ac}
                            </span>
                            <span
                                className="inline-flex shrink-0 items-center gap-1 text-sm font-semibold tabular-nums"
                                aria-label={`${tCharacter("initiative")} ${initiativeLabel}`}
                            >
                                <span className="text-xs font-serif opacity-70">
                                    {tCharacter("initiative")}
                                </span>
                                {initiativeLabel}
                            </span>
                        </div>
                        <Button
                            type="button"
                            size="icon"
                            variant="ghost"
                            className="size-9 shrink-0"
                            aria-expanded={false}
                            aria-label={t("expandVitals")}
                            onClick={() => setVitalsExpanded(true)}
                        >
                            <ChevronDown className="size-5" aria-hidden />
                        </Button>
                    </div>
                ) : (
                    <div className="flex flex-col gap-2">
                        {!isMdUp ? (
                            <div className="flex justify-end">
                                <Button
                                    type="button"
                                    size="icon"
                                    variant="ghost"
                                    className="size-9 shrink-0"
                                    aria-expanded={true}
                                    aria-label={t("collapseVitals")}
                                    onClick={() => setVitalsExpanded(false)}
                                >
                                    <ChevronDown
                                        className="size-5 rotate-180"
                                        aria-hidden
                                    />
                                </Button>
                            </div>
                        ) : null}
                        <CombatStatsBlock
                            characterId={stored.id}
                            ac={ac}
                            initiative={initiative}
                            walkSpeed={walkSpeed}
                            proficiencyBonus={proficiencyBonus}
                            className="w-full"
                        />
                        {concentratingLabel ||
                        exhaustion > 0 ||
                        conditionChips.length > 0 ? (
                            <div
                                className={cn(
                                    "flex max-w-full flex-wrap items-center gap-1"
                                )}
                            >
                                {concentratingLabel ? (
                                    <button
                                        type="button"
                                        className="inline-flex max-w-full items-center gap-1 rounded-full bg-primary/15 px-2 py-0.5 text-xs font-medium text-primary"
                                        onClick={() =>
                                            setCharacterSession(stored.id, {
                                                concentratingOn: null,
                                            })
                                        }
                                        aria-label={t(
                                            "combat.stopConcentrating"
                                        )}
                                    >
                                        <span className="truncate">
                                            {concentratingLabel}
                                        </span>
                                        {concentratingOn?.slotLevel !==
                                        undefined ? (
                                            <span className="shrink-0 tabular-nums">
                                                {t("combat.slotLevel", {
                                                    level: concentratingOn.slotLevel,
                                                })}
                                            </span>
                                        ) : null}
                                    </button>
                                ) : null}
                                {exhaustion > 0 ? (
                                    <span
                                        className="inline-flex max-w-full items-center truncate rounded-full bg-amber-500/20 px-2 py-0.5 text-xs font-medium text-amber-900 dark:text-amber-100"
                                        aria-label={t(
                                            "combat.exhaustionLevel",
                                            { level: exhaustion }
                                        )}
                                    >
                                        {t("combat.exhaustionChip", {
                                            level: exhaustion,
                                        })}
                                    </span>
                                ) : null}
                                {conditionChips.map((chip) => (
                                    <button
                                        key={chip.slug}
                                        type="button"
                                        className="inline-flex max-w-full items-center truncate rounded-full bg-secondary px-2 py-0.5 text-xs font-medium"
                                        onClick={() =>
                                            setCharacterSession(stored.id, {
                                                activeConditions:
                                                    activeConditions.filter(
                                                        (entry) =>
                                                            entry !== chip.slug
                                                    ),
                                            })
                                        }
                                        aria-label={t(
                                            "combat.removeCondition",
                                            { name: chip.name }
                                        )}
                                    >
                                        {chip.name}
                                    </button>
                                ))}
                            </div>
                        ) : null}
                    </div>
                )}

                <PlayerSheetTabBar
                    activeTab={activeTab}
                    onTabChange={onTabChange}
                    showMagic={showMagic}
                />
            </div>
        </header>
    );
}
