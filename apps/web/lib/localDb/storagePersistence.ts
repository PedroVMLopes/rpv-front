/**
 * Best-effort request for persistent browser storage (`navigator.storage`).
 *
 * Offline-first data lives in IndexedDB; browsers may evict "best-effort"
 * origins under storage pressure. Asking once per session for persistence
 * greatly reduces that risk. The helper is intentionally forgiving:
 *
 * - idempotent: the browser is asked at most once per session (the same
 *   in-flight / settled promise is returned afterwards);
 * - safe: a no-op returning `false` in SSR / Node / jsdom or whenever the
 *   Storage API is unavailable;
 * - never rejects: every failure resolves to `false`.
 */

let requestPromise: Promise<boolean> | null = null;

async function runRequest(): Promise<boolean> {
    try {
        if (typeof navigator === "undefined") return false;
        const storage = navigator.storage;
        if (!storage || typeof storage.persist !== "function") return false;

        if (typeof storage.persisted === "function") {
            try {
                if (await storage.persisted()) return true;
            } catch {
                // Fall through and ask anyway.
            }
        }

        return (await storage.persist()) === true;
    } catch {
        return false;
    }
}

/**
 * Asks the browser to mark this origin's storage as persistent.
 * Resolves to `true` when storage is (now) persistent, `false` otherwise.
 */
export function requestPersistentBrowserStorage(): Promise<boolean> {
    if (!requestPromise) {
        requestPromise = runRequest();
    }
    return requestPromise;
}

/** Forgets the once-per-session memo so each test can start fresh. */
export function resetStoragePersistenceForTests(): void {
    requestPromise = null;
}
