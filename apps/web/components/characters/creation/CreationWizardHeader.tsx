"use client";

import { ChevronDown } from "lucide-react";
import { useTranslations } from "next-intl";

type CreationWizardHeaderProps = {
    stepTitle: string;
    current: number;
    total: number;
    onOpenSteps: () => void;
    children?: React.ReactNode;
};

export function CreationWizardHeader({
    stepTitle,
    current,
    total,
    onOpenSteps,
    children,
}: CreationWizardHeaderProps) {
    const t = useTranslations("characterCreation.navigation");
    const safeTotal = Math.max(total, 1);
    const safeCurrent = Math.min(Math.max(current, 1), safeTotal);
    const progress = Math.round((safeCurrent / safeTotal) * 100);

    return (
        <div className="shrink-0 border-b bg-background/95 px-1 pb-3 backdrop-blur">
            <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                    <p className="text-xs text-muted-foreground">
                        {t("progress", {
                            current: safeCurrent,
                            total: safeTotal,
                        })}
                    </p>
                    <button
                        type="button"
                        className="flex w-full min-h-11 items-center gap-1 text-left md:hidden"
                        onClick={onOpenSteps}
                    >
                        <span className="truncate font-serif text-xl leading-tight">
                            {stepTitle}
                        </span>
                        <ChevronDown className="size-4 shrink-0" aria-hidden />
                        <span className="sr-only">{t("openSteps")}</span>
                    </button>
                    <p
                        aria-hidden="true"
                        className="hidden truncate font-serif text-xl leading-tight md:block"
                    >
                        {stepTitle}
                    </p>
                </div>
            </div>
            <div
                className="mt-2 h-1 overflow-hidden rounded-full bg-muted"
                role="progressbar"
                aria-valuenow={safeCurrent}
                aria-valuemin={1}
                aria-valuemax={safeTotal}
                aria-label={t("progress", {
                    current: safeCurrent,
                    total: safeTotal,
                })}
            >
                <div
                    className="h-full bg-primary"
                    style={{ width: `${progress}%` }}
                />
            </div>
            {children ? <div className="mt-2">{children}</div> : null}
        </div>
    );
}
