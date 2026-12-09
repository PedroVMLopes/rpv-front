const PREFIX = "rpv:campaign-invite:";

/**
 * The plaintext invite code is never stored on the server (hash only).
 * Keep it in localStorage so the same browser can reopen the campaign
 * and still share the link/QR without regenerating (which revokes).
 */
export function rememberInviteCode(campaignId: string, code: string): void {
    if (typeof localStorage === "undefined" || !code) return;
    try {
        localStorage.setItem(PREFIX + campaignId, code);
    } catch {
        // Private mode can reject storage. The code was still returned once.
    }
}

export function readInviteCode(campaignId: string): string | null {
    if (typeof localStorage === "undefined") return null;
    try {
        return localStorage.getItem(PREFIX + campaignId);
    } catch {
        return null;
    }
}

export function clearInviteCode(campaignId: string): void {
    if (typeof localStorage === "undefined") return;
    try {
        localStorage.removeItem(PREFIX + campaignId);
    } catch {
        // Ignore storage failures.
    }
}

export function buildJoinUrl(origin: string, code: string): string {
    const base = origin.replace(/\/$/, "");
    return `${base}/join/${encodeURIComponent(code)}`;
}
