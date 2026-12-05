"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from "@/components/ui/card";
import AccountSyncSection from "@/components/account/AccountSyncSection";
import {
    campaignErrorMessage,
    joinCampaign,
    loadCampaign,
    lookupInvite,
} from "@/lib/campaigns/api";
import { isInAppBrowser } from "@/lib/campaigns/inAppBrowser";
import { useAuthStore } from "@/store/useAuthStore";
import { getActiveSyncEngine } from "@/store/characterSyncRuntime";
import { useCharacterStore } from "@/store/useCharacterStore";

export default function JoinCampaign({ code }: { code: string }) {
    const t = useTranslations("campaigns");
    const router = useRouter();
    const status = useAuthStore((state) => state.status);
    const user = useAuthStore((state) => state.user);
    const characters = useCharacterStore((state) => state.characters);
    const hasHydrated = useCharacterStore((state) => state.hasHydratedFromDb);
    const [preview, setPreview] = useState<{
        name: string;
        systemKey: string;
        campaignId: string;
    } | null>(null);
    const [selected, setSelected] = useState("");
    const [error, setError] = useState<string | null>(null);
    const [joining, setJoining] = useState(false);
    const [webview, setWebview] = useState(false);

    useEffect(() => {
        if (typeof navigator === "undefined") return;
        setWebview(isInAppBrowser(navigator.userAgent));
    }, []);

    useEffect(() => {
        if (status !== "authenticated" || !hasHydrated) return;
        let cancelled = false;
        lookupInvite(code)
            .then(async (found) => {
                if (cancelled) return;
                setPreview(found);
                const detail = await loadCampaign(found.campaignId);
                const seat = detail?.seats.find(
                    (member) => member.userId === user?.id
                );
                if (!cancelled && seat?.characterId) {
                    setSelected(seat.characterId);
                }
            })
            .catch((cause) => {
                if (!cancelled) setError(campaignErrorMessage(cause));
            });
        return () => {
            cancelled = true;
        };
    }, [code, hasHydrated, status, user?.id]);

    const options = useMemo(() => {
        if (!preview) return [];
        return characters.filter(
            (character) =>
                character.type === "player" &&
                character.system === preview.systemKey
        );
    }, [characters, preview]);

    async function onJoin() {
        if (!selected || joining) return;
        setJoining(true);
        setError(null);
        try {
            const joined = await joinCampaign(code, selected);
            void getActiveSyncEngine()?.requestPull().catch(() => undefined);
            router.push(`/campaigns/${joined.campaignId}`);
        } catch (cause) {
            setError(campaignErrorMessage(cause));
            setJoining(false);
        }
    }

    return (
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 py-8">
            <header className="flex flex-col gap-1">
                <h1 className="font-serif text-3xl font-bold">{t("joinTitle")}</h1>
                <p className="text-muted-foreground">
                    {preview?.name ?? t("joinDescription")}
                </p>
            </header>

            {webview ? (
                <p className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm">
                    {t("webview")}
                </p>
            ) : null}

            {status !== "authenticated" ? (
                <AccountSyncSection />
            ) : !hasHydrated || (!preview && !error) ? (
                <p className="text-sm text-muted-foreground">{t("waiting")}</p>
            ) : (
                <Card>
                    <CardHeader>
                        <CardTitle>{preview?.name ?? t("joinTitle")}</CardTitle>
                        {preview ? (
                            <CardDescription>
                                {t("system")}: {preview.systemKey}
                            </CardDescription>
                        ) : null}
                    </CardHeader>
                    <CardContent className="flex flex-col gap-3">
                        {options.length === 0 ? (
                            <>
                                <p className="text-sm text-muted-foreground">
                                    {t("noCharacters")}
                                </p>
                                <Button asChild>
                                    <Link
                                        href={`/characters/player/create?next=${encodeURIComponent(`/join/${code}`)}`}
                                    >
                                        {t("createCharacter")}
                                    </Link>
                                </Button>
                            </>
                        ) : (
                            <>
                                <label className="flex flex-col gap-2 text-sm">
                                    {t("yourCharacter")}
                                    <select
                                        className="h-10 rounded-md border bg-background px-3"
                                        value={selected}
                                        onChange={(event) =>
                                            setSelected(event.target.value)
                                        }
                                    >
                                        <option value="">{t("noCharacter")}</option>
                                        {options.map((character) => (
                                            <option
                                                key={character.id}
                                                value={character.id}
                                            >
                                                {character.name}
                                            </option>
                                        ))}
                                    </select>
                                </label>
                                <Button
                                    type="button"
                                    disabled={!selected || joining}
                                    onClick={onJoin}
                                >
                                    {joining ? t("joining") : t("join")}
                                </Button>
                            </>
                        )}
                        {error ? (
                            <p className="text-sm text-destructive" role="alert">
                                {error}
                            </p>
                        ) : null}
                    </CardContent>
                </Card>
            )}
        </div>
    );
}
