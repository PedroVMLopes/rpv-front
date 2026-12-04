"use client";

import { useEffect } from "react";
import { useAuthStore } from "@/store/useAuthStore";
import { useCharacterStore } from "@/store/useCharacterStore";

/**
 * Boots the local-first runtime on mount: `useAuthStore.initialize()` restores
 * a cached Supabase session (or falls back to guest mode), binds the matching
 * Dexie namespace and hydrates `useCharacterStore`.
 *
 * In guest / unconfigured mode, characters already present in memory are kept
 * when the local DB is still empty.
 */
export function LocalStoreHydrator() {
    const hasHydratedFromDb = useCharacterStore(
        (state) => state.hasHydratedFromDb
    );

    useEffect(() => {
        if (!hasHydratedFromDb) {
            void useAuthStore.getState().initialize();
        }
    }, [hasHydratedFromDb]);

    return null;
}
