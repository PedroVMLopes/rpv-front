/**
 * Default Etapa 6 auth lifecycle hooks (see `useAuthStore`).
 *
 * - `defaultBeforeGuestHydrateHook`: imports the legacy `character-storage`
 *   payload into the guest namespace before it is hydrated.
 * - `defaultBeforeAuthenticatedActivateHook`: adopts the guest characters into
 *   the signed-in account namespace before the runtime is bound to it.
 *
 * This module deliberately does NOT import `useAuthStore` (the store imports
 * these defaults at module init); installation goes through a setter target.
 */
import { GUEST_NAMESPACE, getLocalDb } from "@/lib/localDb";
import type {
    BeforeAuthenticatedActivateHook,
    BeforeGuestHydrateHook,
} from "@/store/useAuthStore";
import { adoptGuestCharactersOnSignIn } from "./adoptGuestCharactersOnSignIn";
import { migrateLegacyLocalStorage } from "./migrateLegacyLocalStorage";

export const defaultBeforeGuestHydrateHook: BeforeGuestHydrateHook =
    async () => {
        await migrateLegacyLocalStorage(getLocalDb(GUEST_NAMESPACE));
    };

export const defaultBeforeAuthenticatedActivateHook: BeforeAuthenticatedActivateHook =
    async ({ user, namespace, soloWorkspace }) => {
        // Without a workspace (offline, nothing cached) there is no campaign
        // to attach to: keep the guest data untouched and adopt on a later
        // sign-in instead of queueing events the server would reject.
        if (!soloWorkspace) return;

        await adoptGuestCharactersOnSignIn({
            guestDb: getLocalDb(GUEST_NAMESPACE),
            userDb: getLocalDb(namespace),
            userId: user.id,
            campaignId: soloWorkspace.campaignId,
            sessionId: soloWorkspace.sessionId,
        });
    };

export interface AuthMigrationHookTarget {
    setBeforeGuestHydrateHook: (hook: BeforeGuestHydrateHook | null) => void;
    setBeforeAuthenticatedActivateHook: (
        hook: BeforeAuthenticatedActivateHook | null
    ) => void;
}

/** Installs both default hooks on `target` (normally the auth store). */
export function installDefaultAuthMigrationHooks(
    target: AuthMigrationHookTarget
): void {
    target.setBeforeGuestHydrateHook(defaultBeforeGuestHydrateHook);
    target.setBeforeAuthenticatedActivateHook(
        defaultBeforeAuthenticatedActivateHook
    );
}
