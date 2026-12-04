/**
 * Reactive sync status store for UI indicators and conflict notifications.
 *
 * System-agnostic: tracks connectivity mode, pending outbox count, last sync
 * timestamp, last error message, and unresolved optimistic-concurrency note
 * conflicts.
 */
import { create, type StoreApi, type UseBoundStore } from "zustand";

export type SyncStatusMode =
    | "guest"
    | "online"
    | "offline"
    | "syncing"
    | "error";

export interface SyncConflictItem {
    /** Unique conflict identifier (typically the conflicted event id). */
    id: string;
    kind: "note_conflict";
    characterId: string;
    noteId: string;
    conflictCopyNoteId: string;
    localBody: string;
    serverBody: string;
    serverVersion: number;
    detectedAt: string;
}

export interface SyncStatusState {
    mode: SyncStatusMode;
    pendingCount: number;
    lastSyncedAt: string | null;
    lastError: string | null;
    conflicts: SyncConflictItem[];
}

export interface SyncStatusActions {
    setMode: (mode: SyncStatusMode) => void;
    setPendingCount: (count: number) => void;
    setLastSyncedAt: (iso: string | null) => void;
    setLastError: (error: string | null) => void;
    addConflict: (conflict: SyncConflictItem) => void;
    dismissConflict: (id: string) => void;
    clearConflicts: () => void;
    reset: (mode?: SyncStatusMode) => void;
}

export type SyncStatusStore = SyncStatusState & SyncStatusActions;
export type SyncStatusStoreApi = StoreApi<SyncStatusStore>;
export type SyncStatusBoundStore = UseBoundStore<SyncStatusStoreApi>;

function createInitialState(mode: SyncStatusMode = "guest"): SyncStatusState {
    return {
        mode,
        pendingCount: 0,
        lastSyncedAt: null,
        lastError: null,
        conflicts: [],
    };
}

/**
 * Factory for isolated sync status stores (useful in multi-client tests).
 */
export function createSyncStatusStore(
    initialMode: SyncStatusMode = "guest"
): SyncStatusBoundStore {
    return create<SyncStatusStore>()((set) => ({
        ...createInitialState(initialMode),

        setMode: (mode) => set({ mode }),

        setPendingCount: (count) =>
            set({
                pendingCount: Number.isFinite(count)
                    ? Math.max(0, Math.floor(count))
                    : 0,
            }),

        setLastSyncedAt: (lastSyncedAt) => set({ lastSyncedAt }),

        setLastError: (lastError) => set({ lastError }),

        addConflict: (conflict) =>
            set((state) => {
                if (state.conflicts.some((item) => item.id === conflict.id)) {
                    return state;
                }
                return { conflicts: [...state.conflicts, conflict] };
            }),

        dismissConflict: (id) =>
            set((state) => ({
                conflicts: state.conflicts.filter((item) => item.id !== id),
            })),

        clearConflicts: () => set({ conflicts: [] }),

        reset: (mode = "guest") => set(createInitialState(mode)),
    }));
}

export const useSyncStatusStore = createSyncStatusStore("guest");
