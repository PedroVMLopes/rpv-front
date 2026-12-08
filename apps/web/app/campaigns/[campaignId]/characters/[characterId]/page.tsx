"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { PlayerSheet } from "@/components/characters/PlayerSheet/PlayerSheet";
import type { SheetAccess } from "@/components/characters/PlayerSheet/SheetAccess";
import { loadCampaign } from "@/lib/campaigns/api";
import { getActiveSyncEngine } from "@/store/characterSyncRuntime";
import { selectStoredCharacter, useCharacterStore } from "@/store/useCharacterStore";
import { useAuthStore } from "@/store/useAuthStore";

export default function CampaignCharacterPage() {
    const t = useTranslations("campaigns");
    const params = useParams<{ campaignId: string; characterId: string }>();
    const campaignId = params.campaignId;
    const characterId = params.characterId;
    const user = useAuthStore((state) => state.user);
    const characters = useCharacterStore((state) => state.characters);
    const tableCharacters = useCharacterStore((state) => state.tableCharacters);
    const owners = useCharacterStore((state) => state.characterOwners);
    const stored = selectStoredCharacter(
        { characters, tableCharacters },
        characterId
    );
    const [access, setAccess] = useState<SheetAccess | null>(null);
    const [denied, setDenied] = useState(false);

    // Pull once per route and account. The character list is a dependency of
    // access resolution below, and a pull replaces that list: requesting the
    // pull from the same effect restarts the cycle after every snapshot.
    useEffect(() => {
        if (!user?.id) return;
        void getActiveSyncEngine()?.requestPull().catch(() => undefined);
    }, [campaignId, characterId, user?.id]);

    useEffect(() => {
        let cancelled = false;
        loadCampaign(campaignId)
            .then((detail) => {
                if (cancelled) return;
                if (!detail || !user) {
                    setDenied(true);
                    return;
                }
                const seat = detail.seats.find(
                    (member) => member.userId === user.id
                );
                if (!seat) {
                    setDenied(true);
                    return;
                }
                const ownerId = owners[characterId];
                if (ownerId && ownerId === user.id) {
                    setAccess("owner");
                    return;
                }
                if (!ownerId && characters.some((row) => row.id === characterId)) {
                    setAccess("owner");
                    return;
                }
                setAccess(seat.role === "gm" ? "gm" : "read");
            })
            .catch(() => {
                if (!cancelled) setDenied(true);
            });
        return () => {
            cancelled = true;
        };
    }, [campaignId, characterId, characters, owners, user]);

    if (denied) {
        return (
            <div className="mx-auto w-full max-w-3xl px-4 py-8">
                <p>{t("notFound")}</p>
            </div>
        );
    }

    if (!stored || !access) {
        return (
            <div className="mx-auto flex w-full max-w-3xl flex-col gap-3 px-4 py-8">
                <p className="text-sm text-muted-foreground">{t("sheetWaiting")}</p>
                <Link
                    href={`/campaigns/${campaignId}`}
                    className="text-sm underline"
                >
                    {t("back")}
                </Link>
            </div>
        );
    }

    return (
        <PlayerSheet
            stored={stored}
            access={access}
            backHref={`/campaigns/${campaignId}`}
            campaignId={campaignId}
        />
    );
}
