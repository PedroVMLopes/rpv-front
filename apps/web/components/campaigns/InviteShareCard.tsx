"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import QRCode from "qrcode";
import { Button } from "@/components/ui/button";
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from "@/components/ui/card";
import { buildJoinUrl } from "@/lib/campaigns/inviteMemory";

type InviteShareCardProps = {
    code: string | null;
    busy: boolean;
    onRegenerate: () => void;
    /** Defaults to `window.location.origin` in the browser. */
    origin?: string;
};

export default function InviteShareCard({
    code,
    busy,
    onRegenerate,
    origin,
}: InviteShareCardProps) {
    const t = useTranslations("campaigns");
    const [copied, setCopied] = useState<"code" | "link" | null>(null);
    const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
    const [joinUrl, setJoinUrl] = useState<string | null>(null);

    useEffect(() => {
        const resolvedOrigin =
            origin ??
            (typeof window !== "undefined" ? window.location.origin : "");
        if (!code || !resolvedOrigin) {
            setJoinUrl(null);
            setQrDataUrl(null);
            return;
        }
        const url = buildJoinUrl(resolvedOrigin, code);
        setJoinUrl(url);
        let cancelled = false;
        QRCode.toDataURL(url, {
            margin: 1,
            width: 180,
            errorCorrectionLevel: "M",
        })
            .then((dataUrl) => {
                if (!cancelled) setQrDataUrl(dataUrl);
            })
            .catch(() => {
                if (!cancelled) setQrDataUrl(null);
            });
        return () => {
            cancelled = true;
        };
    }, [code, origin]);

    useEffect(() => {
        if (!copied) return;
        const timer = window.setTimeout(() => setCopied(null), 2000);
        return () => window.clearTimeout(timer);
    }, [copied]);

    async function copyText(kind: "code" | "link", value: string) {
        await navigator.clipboard.writeText(value);
        setCopied(kind);
    }

    return (
        <Card>
            <CardHeader>
                <CardTitle>{t("invite")}</CardTitle>
                <CardDescription>
                    {code ? t("inviteReady") : t("inviteMissing")}
                </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
                {code ? (
                    <>
                        <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:gap-4">
                            {qrDataUrl ? (
                                // eslint-disable-next-line @next/next/no-img-element
                                <img
                                    src={qrDataUrl}
                                    alt={t("inviteQrAlt")}
                                    width={180}
                                    height={180}
                                    className="rounded-md border bg-white p-2"
                                />
                            ) : null}
                            <div className="flex min-w-0 flex-1 flex-col gap-2">
                                <p
                                    className="font-mono text-2xl tracking-[0.3em]"
                                    data-testid="invite-code"
                                >
                                    {code}
                                </p>
                                {joinUrl ? (
                                    <p className="break-all text-sm text-muted-foreground">
                                        {joinUrl}
                                    </p>
                                ) : null}
                            </div>
                        </div>
                        <div className="flex flex-wrap gap-2">
                            <Button
                                type="button"
                                variant="secondary"
                                onClick={() => void copyText("code", code)}
                            >
                                {copied === "code"
                                    ? t("copied")
                                    : t("copyCode")}
                            </Button>
                            {joinUrl ? (
                                <Button
                                    type="button"
                                    variant="secondary"
                                    onClick={() => void copyText("link", joinUrl)}
                                >
                                    {copied === "link"
                                        ? t("copied")
                                        : t("copyLink")}
                                </Button>
                            ) : null}
                            <Button
                                type="button"
                                onClick={onRegenerate}
                                disabled={busy}
                            >
                                {busy ? t("regenerating") : t("regenerate")}
                            </Button>
                        </div>
                    </>
                ) : (
                    <Button
                        type="button"
                        onClick={onRegenerate}
                        disabled={busy}
                    >
                        {busy ? t("regenerating") : t("regenerate")}
                    </Button>
                )}
            </CardContent>
        </Card>
    );
}
