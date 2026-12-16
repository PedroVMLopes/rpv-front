/**
 * Closed-beta scope: only character creation and the player sheet are exposed.
 * Campaigns, the play table, the encounter library and enemy/NPC authoring stay
 * in the codebase but are hidden (nav, hub, routes) until this is turned on.
 *
 * Build-time switch (inlined by Next): `NEXT_PUBLIC_ENABLE_PLAY_FEATURES=1`.
 */
export const PLAY_FEATURES_ENABLED =
    process.env.NEXT_PUBLIC_ENABLE_PLAY_FEATURES === "1";

/** Route prefixes that belong to the hidden (non-beta) features. */
export const PLAY_FEATURE_ROUTE_PREFIXES = [
    "/campaigns",
    "/join",
    "/encounters",
    "/Iniciatives",
    "/characters/enemy",
    "/characters/npc",
    "/forge",
    "/tests",
] as const;

/** Where testers should send feedback; leave empty to hide the link. */
export const BETA_FEEDBACK_URL: string = "";
