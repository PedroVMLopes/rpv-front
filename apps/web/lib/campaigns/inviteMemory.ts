const PREFIX = "rpv:campaign-invite:";

/** The plaintext code lives only in this tab, until the tab is closed. */
export function rememberInviteCode(campaignId: string, code: string): void {
    if (typeof sessionStorage === "undefined" || !code) return;
    try {
        sessionStorage.setItem(PREFIX + campaignId, code);
    } catch {
        // Private mode can reject storage. The code was still returned once.
    }
}

export function readInviteCode(campaignId: string): string | null {
    if (typeof sessionStorage === "undefined") return null;
    try {
        return sessionStorage.getItem(PREFIX + campaignId);
    } catch {
        return null;
    }
}
