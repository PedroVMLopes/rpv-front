/** In-memory stamp for rolls made while a sitting is open on this device. */
export type ActivePlayStamp = {
    campaignId: string;
    rosterSessionId: string;
    playSessionId: string;
    playEncounterId: string | null;
};

let current: ActivePlayStamp | null = null;

export function setActivePlayStamp(stamp: ActivePlayStamp | null): void {
    current = stamp;
}

export function getActivePlayStamp(): ActivePlayStamp | null {
    return current;
}
