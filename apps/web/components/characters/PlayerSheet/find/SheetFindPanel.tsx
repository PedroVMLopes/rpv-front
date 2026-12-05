"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Input } from "@/components/ui/input";
import {
    characterCanPrepareSpells,
    characterHasMagic,
} from "@/lib/character/characterHasMagic";
import {
    filterSheetDestinations,
    listSheetDestinations,
    splitSheetFindSynonyms,
    type SheetFindItem,
    type SheetFindTarget,
} from "@/lib/character/sheetFind";
import type { StoredCharacter } from "@/lib/character/storedCharacter";
import { useContentLocale } from "@/store/useContentLocale";
import { cn } from "@/lib/utils";
import { useSheetFind } from "./SheetFindProvider";

type ResolvedDestination = SheetFindItem & {
    target: SheetFindTarget;
};

type SheetFindPanelProps = {
    stored: StoredCharacter;
    onNavigate: () => void;
};

export function SheetFindPanel({ stored, onNavigate }: SheetFindPanelProps) {
    const translate = useTranslations() as unknown as (key: string) => string;
    const tFinder = useTranslations("playerSheet.finder");
    const { goTo } = useSheetFind();
    const contentLocale = useContentLocale((state) => state.contentLocale);
    const [query, setQuery] = useState("");
    const inputRef = useRef<HTMLInputElement>(null);

    useEffect(() => {
        inputRef.current?.focus();
    }, []);

    const destinations = useMemo(() => {
        const listed = listSheetDestinations(stored.system, {
            hasMagic: characterHasMagic(stored),
            canPrepareSpells: characterCanPrepareSpells(stored, contentLocale),
        });

        return listed.map(
            (destination): ResolvedDestination => ({
                id: destination.id,
                label: translate(destination.labelKey),
                hint: translate(destination.hintKey),
                synonyms: splitSheetFindSynonyms(translate(destination.synonymKey)),
                target: destination.target,
            })
        );
    }, [contentLocale, stored, translate]);

    const results = filterSheetDestinations(destinations, query);

    const choose = (destination: ResolvedDestination) => {
        goTo(destination.target);
        onNavigate();
    };

    return (
        <div className="flex min-h-0 flex-1 flex-col gap-2 pb-2">
            <Input
                ref={inputRef}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={tFinder("placeholder")}
                aria-label={tFinder("placeholder")}
                autoComplete="off"
                onKeyDown={(event) => {
                    if (event.key === "Enter" && results[0]) {
                        event.preventDefault();
                        choose(results[0]);
                    }
                }}
            />
            {results.length === 0 ? (
                <p className="px-1 pb-1 text-sm text-muted-foreground">
                    {tFinder("empty")}
                </p>
            ) : (
                <ul
                    aria-label={tFinder("resultsLabel")}
                    className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto pb-1"
                >
                    {results.map((destination) => (
                        <li key={destination.id}>
                            <button
                                type="button"
                                className={cn(
                                    "flex w-full flex-col items-start rounded-lg px-2 py-2 text-left",
                                    "hover:bg-accent hover:text-accent-foreground",
                                    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                )}
                                onClick={() => choose(destination)}
                            >
                                <span className="text-sm font-medium">
                                    {destination.label}
                                </span>
                                <span className="text-xs text-muted-foreground">
                                    {destination.hint}
                                </span>
                            </button>
                        </li>
                    ))}
                </ul>
            )}
        </div>
    );
}
