"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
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
    leaveCampaign,
    loadCampaign,
    regenerateInvite,
    removeCampaignMember,
    setCampaignMemberRole,
    setMyCampaignCharacter,
    type CampaignDetail,
    type CampaignSeat,
} from "@/lib/campaigns/api";
import {
    clearInviteCode,
    readInviteCode,
    rememberInviteCode,
} from "@/lib/campaigns/inviteMemory";
import { selectStoredCharacter, useCharacterStore } from "@/store/useCharacterStore";
import { getActiveSyncEngine } from "@/store/characterSyncRuntime";
import {
    startCampaignPresence,
    subscribeSessionRoster,
    type RealtimePeer,
} from "@/lib/supabase/realtimeSession";
import { useAuthStore } from "@/store/useAuthStore";
import CampaignShelf from "@/components/campaigns/CampaignShelf";
import InviteShareCard from "@/components/campaigns/InviteShareCard";
import PlayTable from "@/components/campaigns/PlayTable";
import {
    Collapsible,
    CollapsibleContent,
    CollapsibleTrigger,
} from "@/components/ui/collapsible";

function roleLabel(
    t: ReturnType<typeof useTranslations<"campaigns">>,
    role: CampaignSeat["role"]
): string {
    if (role === "gm") return t("roleGm");
    if (role === "observer") return t("roleObserver");
    return t("rolePlayer");
}

export default function CampaignTable({ campaignId }: { campaignId: string }) {
    const t = useTranslations("campaigns");
    const router = useRouter();
    const status = useAuthStore((state) => state.status);
    const user = useAuthStore((state) => state.user);
    const characters = useCharacterStore((state) => state.characters);
    const tableCharacters = useCharacterStore((state) => state.tableCharacters);
    const [detail, setDetail] = useState<CampaignDetail | null>(null);
    const [missing, setMissing] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [code, setCode] = useState<string | null>(null);
    const [busy, setBusy] = useState<string | null>(null);
    const [peers, setPeers] = useState<RealtimePeer[]>([]);

    const refresh = useCallback(async () => {
        const next = await loadCampaign(campaignId);
        if (!next) {
            setDetail(null);
            setMissing(true);
            return;
        }
        setMissing(false);
        setDetail(next);
    }, [campaignId]);

    useEffect(() => {
        if (status !== "authenticated") return;
        setCode(readInviteCode(campaignId));
        let cancelled = false;
        refresh().catch((cause) => {
            if (!cancelled) setError(campaignErrorMessage(cause));
        });
        void getActiveSyncEngine()?.requestPull().catch(() => undefined);
        return () => {
            cancelled = true;
        };
    }, [campaignId, refresh, status]);

    useEffect(() => {
        if (!detail?.sessionId || status !== "authenticated") return;
        return subscribeSessionRoster(detail.sessionId, () => {
            refresh().catch((cause) => setError(campaignErrorMessage(cause)));
            void getActiveSyncEngine()?.requestPull().catch(() => undefined);
        }).dispose;
    }, [detail?.sessionId, refresh, status]);

    useEffect(() => {
        if (status !== "authenticated" || !user) return;
        const displayName =
            typeof user.user_metadata?.display_name === "string"
                ? user.user_metadata.display_name
                : user.email ?? "";
        return startCampaignPresence({
            campaignId,
            userId: user.id,
            displayName,
            onPeersChange: setPeers,
        }).dispose;
    }, [campaignId, status, user]);

    const presentIds = useMemo(
        () => new Set(peers.map((peer) => peer.userId)),
        [peers]
    );

    const mine = detail?.seats.find((seat) => seat.userId === user?.id) ?? null;
    const isOwner = Boolean(user && detail && detail.campaign.ownerId === user.id);
    const canRunTable = Boolean(isOwner || mine?.role === "gm");
    const candidates = characters.filter(
        (character) =>
            character.type === "player" &&
            character.system === detail?.campaign.systemKey
    );

    async function onRegenerate() {
        setBusy("invite");
        setError(null);
        try {
            const next = await regenerateInvite(campaignId);
            rememberInviteCode(campaignId, next);
            setCode(next);
        } catch (cause) {
            setError(campaignErrorMessage(cause));
        } finally {
            setBusy(null);
        }
    }

    async function onChangeCharacter(characterId: string) {
        setBusy("character");
        setError(null);
        try {
            await setMyCampaignCharacter(campaignId, characterId);
            await refresh();
            void getActiveSyncEngine()?.requestPull().catch(() => undefined);
        } catch (cause) {
            setError(campaignErrorMessage(cause));
        } finally {
            setBusy(null);
        }
    }

    async function onLeave() {
        setBusy("leave");
        setError(null);
        try {
            await leaveCampaign(campaignId);
            clearInviteCode(campaignId);
            router.push("/campaigns");
        } catch (cause) {
            setError(campaignErrorMessage(cause));
            setBusy(null);
        }
    }

    async function onKick(userId: string) {
        setBusy(userId);
        setError(null);
        try {
            await removeCampaignMember(campaignId, userId);
            await refresh();
        } catch (cause) {
            setError(campaignErrorMessage(cause));
        } finally {
            setBusy(null);
        }
    }

    async function onSetRole(userId: string, role: "gm" | "player") {
        setBusy(`role:${userId}`);
        setError(null);
        try {
            await setCampaignMemberRole(campaignId, userId, role);
            await refresh();
        } catch (cause) {
            setError(campaignErrorMessage(cause));
        } finally {
            setBusy(null);
        }
    }

    if (status !== "authenticated") {
        return (
            <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 px-4 py-8">
                <p className="text-sm text-muted-foreground">{t("signInPrompt")}</p>
                <AccountSyncSection />
            </div>
        );
    }

    if (missing) {
        return (
            <div className="mx-auto w-full max-w-6xl px-4 py-8">
                <p>{t("notFound")}</p>
            </div>
        );
    }

    if (!detail) {
        return (
            <div className="mx-auto w-full max-w-6xl px-4 py-8">
                <p className="text-sm text-muted-foreground">{t("loading")}</p>
            </div>
        );
    }

    return (
        <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-8">
            <header className="flex flex-col gap-2">
                <Link
                    href="/campaigns"
                    className="text-sm text-muted-foreground hover:underline"
                >
                    {t("back")}
                </Link>
                <h1 className="font-serif text-3xl font-bold">
                    {detail.campaign.name}
                </h1>
                <p className="text-sm text-muted-foreground">
                    {t("system")}: {detail.campaign.systemKey}
                </p>
            </header>

            <PlayTable
                campaignId={campaignId}
                systemKey={detail.campaign.systemKey}
                rosterSessionId={detail.sessionId}
                canRunTable={canRunTable}
                selfUserId={user?.id ?? ""}
                selfCharacterIds={
                    mine?.characterId ? [mine.characterId] : []
                }
                rosterSeats={detail.seats.flatMap((seat) =>
                    seat.characterId
                        ? [
                              {
                                  characterId: seat.characterId,
                                  label: seat.displayName,
                                  userId: seat.userId,
                              },
                          ]
                        : []
                )}
                presentUserIds={presentIds}
            />

            {canRunTable ? (
                <CampaignShelf
                    campaignId={campaignId}
                    systemKey={detail.campaign.systemKey}
                />
            ) : null}

            {error ? (
                <p className="text-sm text-destructive" role="alert">
                    {error}
                </p>
            ) : null}

            <Collapsible defaultOpen className="flex flex-col gap-3">
                <CollapsibleTrigger asChild>
                    <Button type="button" variant="outline" className="w-full sm:w-auto">
                        {t("tablePanel")}
                    </Button>
                </CollapsibleTrigger>
                <CollapsibleContent className="flex flex-col gap-4">
                    <p className="text-sm text-muted-foreground">
                        {t("tablePanelHint")}
                    </p>
                    {isOwner ? (
                        <InviteShareCard
                            code={code}
                            busy={busy === "invite"}
                            onRegenerate={() => {
                                void onRegenerate();
                            }}
                        />
                    ) : null}

                    {mine ? (
                        <Card>
                            <CardHeader>
                                <CardTitle>{t("yourCharacter")}</CardTitle>
                            </CardHeader>
                            <CardContent className="flex flex-col gap-3">
                                <label className="flex flex-col gap-2 text-sm">
                                    {t("changeCharacter")}
                                    <select
                                        className="h-10 rounded-md border bg-background px-3"
                                        value={mine.characterId ?? ""}
                                        disabled={
                                            busy === "character" ||
                                            candidates.length === 0
                                        }
                                        onChange={(event) => {
                                            if (event.target.value) {
                                                void onChangeCharacter(
                                                    event.target.value
                                                );
                                            }
                                        }}
                                    >
                                        <option value="">{t("noCharacter")}</option>
                                        {candidates.map((character) => (
                                            <option
                                                key={character.id}
                                                value={character.id}
                                            >
                                                {character.name}
                                            </option>
                                        ))}
                                    </select>
                                </label>
                                {!isOwner ? (
                                    <Button
                                        type="button"
                                        variant="outline"
                                        onClick={onLeave}
                                        disabled={busy === "leave"}
                                    >
                                        {busy === "leave" ? t("leaving") : t("leave")}
                                    </Button>
                                ) : null}
                            </CardContent>
                        </Card>
                    ) : null}

                    <ul className="flex flex-col gap-3">
                        {detail.seats.map((seat) => {
                            const linked = seat.characterId
                                ? selectStoredCharacter(
                                      { characters, tableCharacters },
                                      seat.characterId
                                  )
                                : undefined;
                            const here = presentIds.has(seat.userId);
                            return (
                                <li key={seat.userId} data-testid="campaign-seat">
                                    <Card>
                                        <CardHeader>
                                            <CardTitle className="flex items-center gap-2 text-xl">
                                                <span
                                                    className={
                                                        here
                                                            ? "size-2.5 rounded-full bg-emerald-500"
                                                            : "size-2.5 rounded-full bg-muted-foreground/40"
                                                    }
                                                    aria-label={
                                                        here ? t("present") : t("away")
                                                    }
                                                />
                                                {seat.displayName || seat.userId}
                                            </CardTitle>
                                            <CardDescription>
                                                {roleLabel(t, seat.role)}
                                                {" · "}
                                                {linked?.name ?? t("noCharacter")}
                                            </CardDescription>
                                        </CardHeader>
                                        <CardContent className="flex flex-wrap gap-2">
                                            {seat.characterId ? (
                                                <Button asChild variant="secondary">
                                                    <Link
                                                        href={`/campaigns/${campaignId}/characters/${seat.characterId}`}
                                                    >
                                                        {t("openSheet")}
                                                    </Link>
                                                </Button>
                                            ) : null}
                                            {isOwner &&
                                            seat.userId !== user?.id &&
                                            seat.userId !==
                                                detail.campaign.ownerId ? (
                                                <>
                                                    {seat.role === "player" ? (
                                                        <Button
                                                            type="button"
                                                            variant="secondary"
                                                            disabled={
                                                                busy ===
                                                                `role:${seat.userId}`
                                                            }
                                                            onClick={() =>
                                                                void onSetRole(
                                                                    seat.userId,
                                                                    "gm"
                                                                )
                                                            }
                                                        >
                                                            {busy ===
                                                            `role:${seat.userId}`
                                                                ? t("promoting")
                                                                : t("makeGuide")}
                                                        </Button>
                                                    ) : null}
                                                    {seat.role === "gm" ? (
                                                        <Button
                                                            type="button"
                                                            variant="secondary"
                                                            disabled={
                                                                busy ===
                                                                `role:${seat.userId}`
                                                            }
                                                            onClick={() =>
                                                                void onSetRole(
                                                                    seat.userId,
                                                                    "player"
                                                                )
                                                            }
                                                        >
                                                            {busy ===
                                                            `role:${seat.userId}`
                                                                ? t("demoting")
                                                                : t("makePlayer")}
                                                        </Button>
                                                    ) : null}
                                                    <Button
                                                        type="button"
                                                        variant="outline"
                                                        disabled={busy === seat.userId}
                                                        onClick={() =>
                                                            onKick(seat.userId)
                                                        }
                                                    >
                                                        {busy === seat.userId
                                                            ? t("kicking")
                                                            : t("kick")}
                                                    </Button>
                                                </>
                                            ) : null}
                                        </CardContent>
                                    </Card>
                                </li>
                            );
                        })}
                    </ul>
                </CollapsibleContent>
            </Collapsible>
        </div>
    );
}
