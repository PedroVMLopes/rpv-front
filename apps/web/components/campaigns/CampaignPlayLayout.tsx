"use client";

import { useEffect, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import {
    Dialog,
    DialogContent,
    DialogHeader,
    DialogTitle,
} from "@/components/ui/dialog";

function useDesktopRail(): boolean {
    const [desktop, setDesktop] = useState(true);

    useEffect(() => {
        if (typeof window.matchMedia !== "function") return;
        const media = window.matchMedia("(min-width: 1024px)");
        const apply = () => setDesktop(media.matches);
        apply();
        media.addEventListener("change", apply);
        return () => media.removeEventListener("change", apply);
    }, []);

    return desktop;
}

export default function CampaignPlayLayout(props: {
    rail: ReactNode;
    stage: ReactNode;
}) {
    const t = useTranslations("play");
    const desktop = useDesktopRail();
    const [railOpen, setRailOpen] = useState(false);

    return (
        <div
            className="flex flex-col gap-4 lg:grid lg:grid-cols-[minmax(16rem,20rem)_minmax(0,1fr)] lg:items-start"
            data-testid="campaign-play-layout"
        >
            {desktop ? (
                <aside
                    className="flex max-h-[calc(100vh-8rem)] flex-col gap-4 overflow-y-auto pr-1"
                    aria-label={t("railLabel")}
                    data-testid="campaign-play-rail"
                >
                    {props.rail}
                </aside>
            ) : null}

            <div
                className="flex min-w-0 flex-col gap-4"
                data-testid="campaign-play-stage"
            >
                {props.stage}
            </div>

            {desktop ? null : (
                <Button
                    type="button"
                    variant="outline"
                    className="w-full"
                    onClick={() => setRailOpen(true)}
                >
                    {t("openRail")}
                </Button>
            )}

            {desktop ? null : (
                <Dialog open={railOpen} onOpenChange={setRailOpen}>
                    <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-md">
                        <DialogHeader>
                            <DialogTitle>{t("railLabel")}</DialogTitle>
                        </DialogHeader>
                        <div
                            className="flex flex-col gap-4"
                            data-testid="campaign-play-rail"
                        >
                            {props.rail}
                        </div>
                    </DialogContent>
                </Dialog>
            )}
        </div>
    );
}
