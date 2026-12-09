/**
 * Auth + sync lifecycle store (P0 Etapa 5).
 *
 * Owns the transition between the two runtime modes:
 *   - guest:         namespace `guest`, no transport, nothing leaves the device;
 *   - authenticated: namespace `<user.id>`, Supabase transport, Realtime hints.
 *
 * Rules (see AGENTS.md):
 * - System-agnostic: no RPG-system knowledge. The system key used to seed the
 *   solo workspace is resolved opaquely inside `bootstrapSoloWorkspace`.
 * - Local data is never destroyed: signing out only switches the runtime back
 *   to the guest namespace; `rpv-local-v1:<userId>` stays on disk.
 * - GoTrue callbacks never `await` Supabase calls inline (lock deadlocks);
 *   `onAuthStateChange` defers every async transition via a microtask.
 */
import { create } from "zustand";
import type {
    AuthChangeEvent,
    Session,
    Subscription,
    User,
} from "@supabase/supabase-js";
import { GUEST_NAMESPACE, getLocalDb } from "@/lib/localDb";
import {
    defaultBeforeAuthenticatedActivateHook,
    defaultBeforeGuestHydrateHook,
    installDefaultAuthMigrationHooks as installHooksOn,
} from "@/lib/sync/migration/authHooks";
import { clearAllInviteCodes } from "@/lib/campaigns/inviteMemory";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import {
    bootstrapSoloWorkspace,
    deriveDisplayNameFromUser,
    type SoloWorkspace,
} from "@/lib/supabase/bootstrapSoloWorkspace";
import {
    startRealtimeSession,
    type RealtimeConnectionStatus,
    type RealtimePeer,
    type RealtimeSessionHandle,
} from "@/lib/supabase/realtimeSession";
import { createSupabaseSyncTransport } from "@/lib/supabase/syncTransport";
import {
    bindSyncRuntime,
    flushPendingCharacterPersistence,
    getActiveNamespace,
    getActiveSyncEngine,
} from "@/store/characterSyncRuntime";
import { useCharacterStore } from "@/store/useCharacterStore";

/* -------------------------------------------------------------------------- */
/* Types                                                                       */
/* -------------------------------------------------------------------------- */

export type AuthStatus = "loading" | "guest" | "authenticated";
export type AuthRealtimeStatus = RealtimeConnectionStatus | "idle";

export interface AuthProfile {
    id: string;
    displayName: string;
    email: string | null;
}

export interface AuthActivationContext {
    user: User;
    /** Dexie namespace that is about to be bound (the user id). */
    namespace: string;
    /** `null` when offline with nothing cached or the bootstrap failed. */
    soloWorkspace: SoloWorkspace | null;
}

/** Etapa 6 hook: runs after the bootstrap, before bind + first sync. */
export type BeforeAuthenticatedActivateHook = (
    context: AuthActivationContext
) => void | Promise<void>;

/** Etapa 6 hook: runs before the guest namespace is hydrated. */
export type BeforeGuestHydrateHook = () => void | Promise<void>;

export interface SignInInput {
    email: string;
    password: string;
}

export interface SignUpInput extends SignInInput {
    displayName?: string;
}

export interface AuthActionResult {
    ok: boolean;
    error?: string;
    /** Sign-up succeeded but the project requires e-mail confirmation. */
    needsEmailConfirmation?: boolean;
}

export interface AuthState {
    status: AuthStatus;
    isConfigured: boolean;
    user: User | null;
    session: Session | null;
    profile: AuthProfile | null;
    soloWorkspace: SoloWorkspace | null;
    connectedPeers: RealtimePeer[];
    realtimeStatus: AuthRealtimeStatus;
    authError: string | null;
    isSubmitting: boolean;
    hasInitialized: boolean;
}

export interface AuthActions {
    initialize: () => Promise<void>;
    signInWithPassword: (input: SignInInput) => Promise<AuthActionResult>;
    signUpWithPassword: (input: SignUpInput) => Promise<AuthActionResult>;
    signOut: () => Promise<void>;
    syncNow: () => Promise<void>;
    clearAuthError: () => void;
}

export type AuthStore = AuthState & AuthActions;

/* -------------------------------------------------------------------------- */
/* Module state                                                                */
/* -------------------------------------------------------------------------- */

// Etapa 6: legacy `character-storage` import (guest) and guest → account
// adoption (sign-in) are wired by default. `resetAuthStoreForTests()` clears
// them so unrelated suites stay isolated; tests opt back in with
// `installDefaultAuthMigrationHooks()`.
let beforeAuthenticatedActivateHook: BeforeAuthenticatedActivateHook | null =
    defaultBeforeAuthenticatedActivateHook;
let beforeGuestHydrateHook: BeforeGuestHydrateHook | null =
    defaultBeforeGuestHydrateHook;

let initPromise: Promise<void> | null = null;
let activationSeq = 0;
let activationPromise: Promise<void> | null = null;
let activationUserId: string | null = null;
let realtimeHandle: RealtimeSessionHandle | null = null;
let authSubscription: Subscription | null = null;
let onlineHandler: (() => void) | null = null;
let signOutInFlight = false;

export function setBeforeAuthenticatedActivateHook(
    hook: BeforeAuthenticatedActivateHook | null
): void {
    beforeAuthenticatedActivateHook = hook;
}

export function setBeforeGuestHydrateHook(
    hook: BeforeGuestHydrateHook | null
): void {
    beforeGuestHydrateHook = hook;
}

/** Re-installs the default Etapa 6 migration hooks (see `authHooks`). */
export function installDefaultAuthMigrationHooks(): void {
    installHooksOn({
        setBeforeAuthenticatedActivateHook,
        setBeforeGuestHydrateHook,
    });
}

function isOnline(): boolean {
    return typeof navigator === "undefined" ? true : navigator.onLine !== false;
}

function initialState(): AuthState {
    return {
        status: "loading",
        isConfigured: isSupabaseConfigured(),
        user: null,
        session: null,
        profile: null,
        soloWorkspace: null,
        connectedPeers: [],
        realtimeStatus: "idle",
        authError: null,
        isSubmitting: false,
        hasInitialized: false,
    };
}

function errorMessage(error: unknown, fallback: string): string {
    if (error instanceof Error && error.message) return error.message;
    if (
        error !== null &&
        typeof error === "object" &&
        typeof (error as { message?: unknown }).message === "string"
    ) {
        return (error as { message: string }).message;
    }
    return fallback;
}

/* -------------------------------------------------------------------------- */
/* Store                                                                       */
/* -------------------------------------------------------------------------- */

export const useAuthStore = create<AuthStore>()((set, get) => {
    /* ---------------------------------------------------------------------- */
    /* Realtime                                                                */
    /* ---------------------------------------------------------------------- */

    function stopRealtime(): void {
        if (realtimeHandle) {
            realtimeHandle.dispose();
            realtimeHandle = null;
        }
        set({ connectedPeers: [], realtimeStatus: "idle" });
    }

    function startRealtime(
        user: User,
        workspace: SoloWorkspace | null,
        displayName: string
    ): void {
        if (realtimeHandle || !isOnline()) return;
        try {
            realtimeHandle = startRealtimeSession({
                client: getSupabaseBrowserClient(),
                userId: user.id,
                displayName,
                campaignId: workspace?.campaignId ?? null,
                onRemoteChange: () => {
                    void getActiveSyncEngine()?.requestPull();
                },
                onPeersChange: (peers) => set({ connectedPeers: peers }),
                onStatusChange: (realtimeStatus) => set({ realtimeStatus }),
            });
        } catch (error) {
            realtimeHandle = null;
            set({
                realtimeStatus: "error",
                authError: errorMessage(error, "Realtime unavailable"),
            });
        }
    }

    /* ---------------------------------------------------------------------- */
    /* Guest activation                                                        */
    /* ---------------------------------------------------------------------- */

    async function activateGuestSession(options: {
        preserveInMemoryIfDbEmpty: boolean;
    }): Promise<void> {
        const seq = ++activationSeq;
        activationUserId = null;
        activationPromise = null;
        stopRealtime();

        // Rebind only when something other than the pristine guest runtime is
        // active; the default runtime already points at the guest namespace.
        const needsRebind =
            getActiveNamespace() !== GUEST_NAMESPACE ||
            getActiveSyncEngine() !== null;
        if (needsRebind) {
            await flushPendingCharacterPersistence();
            if (seq !== activationSeq) return;
            await bindSyncRuntime({
                namespace: GUEST_NAMESPACE,
                actorId: GUEST_NAMESPACE,
                transport: null,
                autoHydrate: false,
            });
            if (seq !== activationSeq) return;
        }

        try {
            await beforeGuestHydrateHook?.();
        } catch {
            // A failing Etapa 6 hook must never block the local-first runtime.
        }
        if (seq !== activationSeq) return;

        await useCharacterStore.getState().hydrateCharactersFromDb({
            namespace: GUEST_NAMESPACE,
            preserveInMemoryIfDbEmpty: options.preserveInMemoryIfDbEmpty,
        });
        if (seq !== activationSeq) return;

        set({
            status: "guest",
            user: null,
            session: null,
            profile: null,
            soloWorkspace: null,
            connectedPeers: [],
            realtimeStatus: "idle",
            isSubmitting: false,
        });
    }

    /* ---------------------------------------------------------------------- */
    /* Authenticated activation                                                */
    /* ---------------------------------------------------------------------- */

    /** Same user, new token: update in place, keep Realtime and the engine. */
    function refreshSessionInPlace(session: Session): void {
        const state = get();
        set({
            session,
            user: session.user,
            profile: state.profile
                ? { ...state.profile, email: session.user.email ?? null }
                : state.profile,
        });
    }

    function activateAuthenticatedSession(
        session: Session,
        options: { force?: boolean } = {}
    ): Promise<void> {
        const user = session.user;
        const state = get();

        const sameUser =
            !options.force &&
            (activationUserId === user.id ||
                (state.status === "authenticated" &&
                    state.user?.id === user.id));
        if (sameUser) {
            refreshSessionInPlace(session);
            return activationPromise ?? Promise.resolve();
        }

        const seq = ++activationSeq;
        activationUserId = user.id;
        stopRealtime();

        const run = (async () => {
            const client = getSupabaseBrowserClient();
            const namespace = user.id;
            const derivedName = deriveDisplayNameFromUser(user);

            set({
                user,
                session,
                profile: {
                    id: user.id,
                    displayName: derivedName,
                    email: user.email ?? null,
                },
                authError: null,
            });

            // Queued guest writes must land in the guest DB before the epoch
            // bump of `bindSyncRuntime` drops them.
            await flushPendingCharacterPersistence();
            if (seq !== activationSeq) return;

            let workspace: SoloWorkspace | null = null;
            try {
                workspace = await bootstrapSoloWorkspace({
                    user,
                    client,
                    db: getLocalDb(namespace),
                });
            } catch (error) {
                const retryable =
                    (error as { retryable?: boolean }).retryable !== false;
                if (!retryable) {
                    set({
                        authError: errorMessage(
                            error,
                            "Could not prepare your workspace"
                        ),
                    });
                }
            }
            if (seq !== activationSeq) return;

            try {
                await beforeAuthenticatedActivateHook?.({
                    user,
                    namespace,
                    soloWorkspace: workspace,
                });
            } catch {
                // A failing Etapa 6 hook must never block sign-in.
            }
            if (seq !== activationSeq) return;

            const engine = await bindSyncRuntime({
                namespace,
                actorId: user.id,
                transport: createSupabaseSyncTransport({ client }),
                campaignId: workspace?.campaignId,
                sessionId: workspace?.sessionId,
            });
            if (seq !== activationSeq) return;

            const displayName = workspace?.displayName || derivedName;
            set({
                status: "authenticated",
                user,
                session: get().session ?? session,
                profile: {
                    id: user.id,
                    displayName,
                    email: user.email ?? null,
                },
                soloWorkspace: workspace,
            });

            startRealtime(user, workspace, displayName);

            await engine.syncNow({ ignoreBackoff: true }).catch(() => undefined);
        })()
            .catch((error: unknown) => {
                if (seq === activationSeq) {
                    activationUserId = null;
                    set({
                        authError: errorMessage(error, "Sign-in failed"),
                    });
                }
            })
            .finally(() => {
                if (seq === activationSeq) {
                    set({ isSubmitting: false });
                    if (activationPromise === run) activationPromise = null;
                }
            });

        activationPromise = run;
        return run;
    }

    /* ---------------------------------------------------------------------- */
    /* Connectivity + auth events                                              */
    /* ---------------------------------------------------------------------- */

    async function recoverOnline(): Promise<void> {
        const state = get();
        if (state.status !== "authenticated" || !state.user || !state.session) {
            return;
        }
        if (activationPromise) {
            await activationPromise;
        }

        const workspace = state.soloWorkspace;
        if (workspace === null) {
            // Offline first boot never learned the workspace ids: redo it.
            const session = get().session;
            if (!session) return;
            await activateAuthenticatedSession(session, { force: true });
            return;
        }

        if (workspace.fromCache) {
            try {
                const fresh = await bootstrapSoloWorkspace({
                    user: state.user,
                    client: getSupabaseBrowserClient(),
                    db: getLocalDb(state.user.id),
                });
                if (get().user?.id !== state.user.id) return;
                if (!fresh.fromCache) {
                    set({
                        soloWorkspace: fresh,
                        profile: get().profile
                            ? {
                                  ...(get().profile as AuthProfile),
                                  displayName:
                                      fresh.displayName ||
                                      (get().profile as AuthProfile)
                                          .displayName,
                              }
                            : get().profile,
                    });
                }
            } catch {
                return;
            }
        }

        const current = get();
        if (current.status === "authenticated" && current.user) {
            startRealtime(
                current.user,
                current.soloWorkspace,
                current.profile?.displayName ?? ""
            );
        }
        await getActiveSyncEngine()
            ?.syncNow({ ignoreBackoff: true })
            .catch(() => undefined);
    }

    async function handleAuthStateChange(
        event: AuthChangeEvent,
        session: Session | null
    ): Promise<void> {
        switch (event) {
            case "INITIAL_SESSION":
                // Handled explicitly by `initialize()`.
                return;
            case "SIGNED_IN":
            case "TOKEN_REFRESHED":
            case "USER_UPDATED":
                if (session) await activateAuthenticatedSession(session);
                return;
            case "SIGNED_OUT":
                if (!signOutInFlight && get().status === "authenticated") {
                    await activateGuestSession({
                        preserveInMemoryIfDbEmpty: false,
                    });
                }
                return;
            default:
                return;
        }
    }

    function attachListeners(): void {
        if (!authSubscription) {
            const client = getSupabaseBrowserClient();
            const { data } = client.auth.onAuthStateChange((event, session) => {
                // Never await Supabase calls inside this callback (GoTrue lock).
                void Promise.resolve()
                    .then(() => handleAuthStateChange(event, session))
                    .catch(() => undefined);
            });
            authSubscription = data.subscription;
        }
        if (!onlineHandler && typeof window !== "undefined") {
            onlineHandler = () => {
                void recoverOnline().catch(() => undefined);
            };
            window.addEventListener("online", onlineHandler);
        }
    }

    /* ---------------------------------------------------------------------- */
    /* Public actions                                                          */
    /* ---------------------------------------------------------------------- */

    async function runInitialize(): Promise<void> {
        const configured = isSupabaseConfigured();
        set({ isConfigured: configured });

        try {
            if (!configured) {
                await activateGuestSession({ preserveInMemoryIfDbEmpty: true });
                return;
            }

            const client = getSupabaseBrowserClient();
            attachListeners();

            let session: Session | null = null;
            try {
                const result = await client.auth.getSession();
                session = result.data.session;
            } catch {
                session = null;
            }

            if (session) {
                await activateAuthenticatedSession(session);
            } else {
                await activateGuestSession({ preserveInMemoryIfDbEmpty: true });
            }
        } finally {
            set({ hasInitialized: true });
        }
    }

    return {
        ...initialState(),

        initialize: () => {
            if (initPromise) {
                const state = get();
                // Store was reset (e.g. between tests) while auth stayed
                // initialized as guest: hydrate the guest namespace again.
                if (
                    state.hasInitialized &&
                    state.status === "guest" &&
                    !useCharacterStore.getState().hasHydratedFromDb
                ) {
                    return initPromise.then(() =>
                        useCharacterStore.getState().hydrateCharactersFromDb({
                            namespace: GUEST_NAMESPACE,
                            preserveInMemoryIfDbEmpty: true,
                        })
                    );
                }
                return initPromise;
            }
            initPromise = runInitialize().catch((error: unknown) => {
                initPromise = null;
                throw error;
            });
            return initPromise;
        },

        signInWithPassword: async ({ email, password }) => {
            if (!isSupabaseConfigured()) {
                const error = "Supabase is not configured";
                set({ authError: error });
                return { ok: false, error };
            }
            set({ isSubmitting: true, authError: null });
            try {
                const client = getSupabaseBrowserClient();
                attachListeners();
                const { data, error } = await client.auth.signInWithPassword({
                    email: email.trim(),
                    password,
                });
                if (error || !data.session) {
                    const message = errorMessage(error, "Sign-in failed");
                    set({ authError: message, isSubmitting: false });
                    return { ok: false, error: message };
                }
                await activateAuthenticatedSession(data.session);
                return { ok: true };
            } catch (error) {
                const message = errorMessage(error, "Sign-in failed");
                set({ authError: message, isSubmitting: false });
                return { ok: false, error: message };
            } finally {
                set({ isSubmitting: false });
            }
        },

        signUpWithPassword: async ({ email, password, displayName }) => {
            if (!isSupabaseConfigured()) {
                const error = "Supabase is not configured";
                set({ authError: error });
                return { ok: false, error };
            }
            set({ isSubmitting: true, authError: null });
            try {
                const client = getSupabaseBrowserClient();
                attachListeners();
                const name = displayName?.trim();
                const { data, error } = await client.auth.signUp({
                    email: email.trim(),
                    password,
                    ...(name ? { options: { data: { display_name: name } } } : {}),
                });
                if (error) {
                    const message = errorMessage(error, "Sign-up failed");
                    set({ authError: message, isSubmitting: false });
                    return { ok: false, error: message };
                }
                if (!data.session) {
                    return { ok: true, needsEmailConfirmation: true };
                }
                await activateAuthenticatedSession(data.session);
                return { ok: true };
            } catch (error) {
                const message = errorMessage(error, "Sign-up failed");
                set({ authError: message, isSubmitting: false });
                return { ok: false, error: message };
            } finally {
                set({ isSubmitting: false });
            }
        },

        signOut: async () => {
            if (get().status !== "authenticated") return;
            signOutInFlight = true;
            set({ isSubmitting: true, authError: null });
            try {
                await flushPendingCharacterPersistence();
                stopRealtime();

                const client = getSupabaseBrowserClient();
                let failed = false;
                try {
                    const { error } = await client.auth.signOut();
                    failed = error !== null;
                } catch {
                    failed = true;
                }
                if (failed || !isOnline()) {
                    // Offline: only clear the local session, keep the data.
                    try {
                        await client.auth.signOut({ scope: "local" });
                    } catch {
                        // Best effort; the runtime switch below is what matters.
                    }
                }

                // Local rows of `rpv-local-v1:<userId>` stay on disk untouched.
                // Invite plaintext must not survive sign-out on a shared browser.
                clearAllInviteCodes();
                await activateGuestSession({ preserveInMemoryIfDbEmpty: false });
            } finally {
                signOutInFlight = false;
                set({ isSubmitting: false });
            }
        },

        syncNow: async () => {
            await getActiveSyncEngine()
                ?.syncNow({ ignoreBackoff: true })
                .catch(() => undefined);
        },

        clearAuthError: () => set({ authError: null }),
    };
});

/* -------------------------------------------------------------------------- */
/* Test support                                                                */
/* -------------------------------------------------------------------------- */

/** Forgets listeners, hooks and state so each test starts from scratch. */
export function resetAuthStoreForTests(): void {
    activationSeq += 1;
    activationUserId = null;
    activationPromise = null;
    initPromise = null;
    beforeAuthenticatedActivateHook = null;
    beforeGuestHydrateHook = null;

    if (realtimeHandle) {
        realtimeHandle.dispose();
        realtimeHandle = null;
    }
    if (authSubscription) {
        authSubscription.unsubscribe();
        authSubscription = null;
    }
    if (onlineHandler && typeof window !== "undefined") {
        window.removeEventListener("online", onlineHandler);
    }
    onlineHandler = null;
    signOutInFlight = false;

    useAuthStore.setState(initialState());
}
