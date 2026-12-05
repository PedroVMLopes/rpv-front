"use client";

import { useEffect, useState, type FormEvent } from "react";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import AccountSyncSection from "@/components/account/AccountSyncSection";
import {
    campaignErrorMessage,
    createCampaign,
    listCampaigns,
    type CampaignSummary,
} from "@/lib/campaigns/api";
import { rememberInviteCode } from "@/lib/campaigns/inviteMemory";
import { useAuthStore } from "@/store/useAuthStore";

export default function CampaignBrowser() {
    const t = useTranslations("campaigns");
    const router = useRouter();
    const status = useAuthStore((state) => state.status);
    const [campaigns, setCampaigns] = useState<CampaignSummary[]>([]);
    const [name, setName] = useState("");
    const [loading, setLoading] = useState(false);
    const [creating, setCreating] = useState(false);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        if (status !== "authenticated") return;
        let cancelled = false;
        setLoading(true);
        listCampaigns()
            .then((rows) => {
                if (!cancelled) setCampaigns(rows);
            })
            .catch((cause) => {
                if (!cancelled) setError(campaignErrorMessage(cause));
            })
            .finally(() => {
                if (!cancelled) setLoading(false);
            });
        return () => {
            cancelled = true;
        };
    }, [status]);

    async function onCreate(event: FormEvent) {
        event.preventDefault();
        const trimmed = name.trim();
        if (!trimmed || creating) return;
        setCreating(true);
        setError(null);
        try {
            const created = await createCampaign(trimmed);
            rememberInviteCode(created.campaignId, created.inviteCode);
            router.push(`/campaigns/${created.campaignId}`);
        } catch (cause) {
            setError(campaignErrorMessage(cause));
            setCreating(false);
        }
    }

    return (
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 py-8">
            <header className="flex flex-col gap-1">
                <h1 className="font-serif text-3xl font-bold">{t("title")}</h1>
                <p className="text-muted-foreground">{t("description")}</p>
            </header>

            {status !== "authenticated" ? (
                <div className="flex flex-col gap-3">
                    <p className="text-sm text-muted-foreground">
                        {t("signInPrompt")}
                    </p>
                    <AccountSyncSection />
                </div>
            ) : (
                <>
                    <Card>
                        <CardHeader>
                            <CardTitle>{t("create")}</CardTitle>
                        </CardHeader>
                        <CardContent>
                            <form
                                className="flex flex-col gap-3 sm:flex-row sm:items-end"
                                onSubmit={onCreate}
                            >
                                <div className="flex flex-1 flex-col gap-2">
                                    <Label htmlFor="campaign-name">
                                        {t("name")}
                                    </Label>
                                    <Input
                                        id="campaign-name"
                                        value={name}
                                        placeholder={t("namePlaceholder")}
                                        onChange={(event) =>
                                            setName(event.target.value)
                                        }
                                    />
                                </div>
                                <Button type="submit" disabled={creating || !name.trim()}>
                                    {creating ? t("creating") : t("create")}
                                </Button>
                            </form>
                        </CardContent>
                    </Card>

                    {error ? (
                        <p className="text-sm text-destructive" role="alert">
                            {error}
                        </p>
                    ) : null}

                    {loading ? (
                        <p className="text-sm text-muted-foreground">
                            {t("loading")}
                        </p>
                    ) : campaigns.length === 0 ? (
                        <p className="text-sm text-muted-foreground">{t("empty")}</p>
                    ) : (
                        <ul className="flex flex-col gap-3">
                            {campaigns.map((campaign) => (
                                <li key={campaign.id}>
                                    <Card>
                                        <CardHeader>
                                            <CardTitle>
                                                <Link
                                                    href={`/campaigns/${campaign.id}`}
                                                    className="hover:underline"
                                                >
                                                    {campaign.name}
                                                </Link>
                                            </CardTitle>
                                            <CardDescription>
                                                {t("system")}: {campaign.systemKey}
                                            </CardDescription>
                                        </CardHeader>
                                    </Card>
                                </li>
                            ))}
                        </ul>
                    )}
                </>
            )}
        </div>
    );
}
