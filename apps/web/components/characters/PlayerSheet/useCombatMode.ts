"use client";

import { useCallback, useEffect, useState } from "react";

const STORAGE_PREFIX = "rpv.sheet.combatMode.";

function storageKey(characterId: string): string {
    return `${STORAGE_PREFIX}${characterId}`;
}

function readStored(characterId: string): boolean {
    if (typeof window === "undefined") {
        return false;
    }
    try {
        return window.localStorage.getItem(storageKey(characterId)) === "1";
    } catch {
        return false;
    }
}

function writeStored(characterId: string, enabled: boolean): void {
    if (typeof window === "undefined") {
        return;
    }
    try {
        if (enabled) {
            window.localStorage.setItem(storageKey(characterId), "1");
        } else {
            window.localStorage.removeItem(storageKey(characterId));
        }
    } catch {
        // ignore quota / private mode
    }
}

/**
 * Explicit combat-mode preference, persisted per character on this device only.
 */
export function useCombatMode(characterId: string): {
    combatMode: boolean;
    setCombatMode: (next: boolean) => void;
    toggleCombatMode: () => void;
} {
    const [combatMode, setCombatModeState] = useState(() =>
        readStored(characterId)
    );

    useEffect(() => {
        setCombatModeState(readStored(characterId));
    }, [characterId]);

    const setCombatMode = useCallback(
        (next: boolean) => {
            setCombatModeState(next);
            writeStored(characterId, next);
        },
        [characterId]
    );

    const toggleCombatMode = useCallback(() => {
        setCombatMode(!combatMode);
    }, [combatMode, setCombatMode]);

    return { combatMode, setCombatMode, toggleCombatMode };
}
