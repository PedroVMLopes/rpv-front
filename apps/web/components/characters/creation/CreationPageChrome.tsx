"use client";

import Link from "next/link";
import { X } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { SystemKey } from "@/presets";
import { presets } from "@/presets";

type CreationPageChromeProps = {
    title: string;
    cancelHref: string;
    system?: SystemKey;
    onSystemChange?: (system: SystemKey) => void;
    className?: string;
};

export function CreationPageChrome({
    title,
    cancelHref,
    system,
    onSystemChange,
    className,
}: CreationPageChromeProps) {
    const t = useTranslations("characterCreation");
    const showSystem = system !== undefined && onSystemChange !== undefined;

    return (
        <header
            data-testid="creation-page-chrome"
            className={cn(
                "flex shrink-0 items-start gap-2 border-b border-border/60 pb-3",
                className
            )}
        >
            <Button
                asChild
                type="button"
                variant="ghost"
                size="icon"
                className="size-11 shrink-0"
            >
                <Link href={cancelHref} aria-label={t("page.cancelAria")}>
                    <X className="size-5" aria-hidden />
                </Link>
            </Button>

            <div className="flex min-w-0 flex-1 flex-col gap-1">
                <h1 className="truncate text-sm font-medium text-muted-foreground">
                    {title}
                </h1>

                {showSystem ? (
                    <label className="flex min-w-0 items-center gap-2">
                        <span className="shrink-0 font-serif text-base font-bold leading-tight sm:text-lg">
                            {t("page.systemLabel")}
                        </span>
                        <select
                            className="min-h-11 min-w-0 flex-1 rounded-lg border border-border bg-card px-3 py-2 text-sm font-semibold text-card-foreground shadow-xs"
                            value={system}
                            onChange={(event) =>
                                onSystemChange(event.target.value as SystemKey)
                            }
                            aria-label={t("page.systemLabelAria")}
                        >
                            {Object.entries(presets).map(([key, preset]) => (
                                <option key={key} value={key}>
                                    {preset.name}
                                </option>
                            ))}
                        </select>
                    </label>
                ) : null}
            </div>
        </header>
    );
}
