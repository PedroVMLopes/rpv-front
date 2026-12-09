"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { setActivePlayStamp } from "@/lib/play/activePlay";
import { loadPlayTable } from "@/lib/play/api";
import { subscribePlayTable } from "@/lib/play/realtime";
import type { PlayTableSnapshot } from "@/lib/play/types";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { selectStoredCharacter, useCharacterStore } from "@/store/useCharacterStore";

type PlayStatusBarProps = {
    campaignId: string;
    rosterSessionId: string | null;
    /** Character on this sheet — used to stamp the open encounter they are in. */
    characterId: string;
};

async function lookupRosterSession(campaignId: string): Promise<string | null> {
    try {
        const client = getSupabaseBrowserClient();
        const { data } = await client
            .from("sessions")
            .select("id")
            .eq("campaign_id", campaignId)
            .eq("status", "active")
            .limit(1);
        return data?.[0]?.id ?? null;
    } catch {
        return null;
    }
}

export function PlayStatusBar({
    campaignId,
    rosterSessionId,
    characterId,
}: PlayStatusBarProps) {
    const t = useTranslations("play");
    const characters = useCharacterStore((state) => state.characters);
    const tableCharacters = useCharacterStore((state) => state.tableCharacters);
    const [snapshot, setSnapshot] = useState<PlayTableSnapshot | null>(null);

    const playSessionId = snapshot?.openSession?.id ?? null;
    const encounterId = snapshot?.openEncounter?.id ?? null;

    useEffect(() => {
        let cancelled = false;
        const apply = async (next: PlayTableSnapshot) => {
            if (cancelled) return;
            setSnapshot(next);
            if (!next.openSession) {
                setActivePlayStamp(null);
                return;
            }
            const roster = rosterSessionId ?? (await lookupRosterSession(campaignId));
            if (cancelled || !roster) return;
            setActivePlayStamp({
                campaignId,
                rosterSessionId: roster,
                playSessionId: next.openSession.id,
                playEncounterId: next.openEncounter?.id ?? null,
            });
        };
        const load = () => {
            loadPlayTable(campaignId, { viewerCharacterId: characterId })
                .then(apply)
                .catch(() => undefined);
        };
        load();
        const subscription = subscribePlayTable({
            campaignId,
            playSessionId,
            encounterId,
            onChange: load,
        });
        return () => {
            cancelled = true;
            subscription.dispose();
            setActivePlayStamp(null);
        };
    }, [campaignId, characterId, rosterSessionId, playSessionId, encounterId]);

    const session = snapshot?.openSession;
    if (!session) return null;
    const encounter = snapshot?.openEncounter ?? null;
    let turnName: string | null = null;
    if (encounter?.turnState === "running" && encounter.turnIndex !== null) {
        const turn = snapshot?.turns.find(
            (row) => row.position === encounter.turnIndex
        );
        if (turn?.characterId) {
            turnName =
                selectStoredCharacter(
                    { characters, tableCharacters },
                    turn.characterId
                )?.name ?? turn.characterId;
        } else if (turn?.combatantId) {
            turnName =
                snapshot?.combatants.find((foe) => foe.id === turn.combatantId)
                    ?.name ?? null;
        }
    }

    return (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-x border-border bg-muted/30 px-3 py-2 text-sm">
            <span>{t("statusSession", { name: session.name })}</span>
            {encounter ? (
                <span>{t("statusEncounter", { name: encounter.name })}</span>
            ) : null}
            {turnName ? <span>{t("statusTurn", { name: turnName })}</span> : null}
            <Link
                href={`/campaigns/${campaignId}`}
                className="ml-auto text-primary underline-offset-2 hover:underline"
            >
                {t("statusLink")}
            </Link>
        </div>
    );
}
