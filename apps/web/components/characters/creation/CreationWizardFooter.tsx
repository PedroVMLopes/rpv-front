"use client";

import { ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

type CreationWizardFooterProps = {
    stepTitle: string;
    current: number;
    total: number;
    isFirstStep: boolean;
    isLastStep: boolean;
    isSaving?: boolean;
    stepHint?: string | null;
    onOpenSteps: () => void;
    onBack: () => void;
    onNext: () => void;
    onSave: () => void;
    children?: React.ReactNode;
};

export function CreationWizardFooter({
    stepTitle,
    current,
    total,
    isFirstStep,
    isLastStep,
    isSaving = false,
    stepHint,
    onOpenSteps,
    onBack,
    onNext,
    onSave,
    children,
}: CreationWizardFooterProps) {
    const t = useTranslations("characterCreation");
    const safeTotal = Math.max(total, 1);
    const safeCurrent = Math.min(Math.max(current, 1), safeTotal);
    const progress = Math.round((safeCurrent / safeTotal) * 100);
    const progressLabel = t("navigation.progress", {
        current: safeCurrent,
        total: safeTotal,
    });

    return (
        <div
            data-testid="creation-wizard-footer"
            className="shrink-0 border-t bg-background/95 px-1 pt-2 backdrop-blur pb-[max(0.75rem,env(safe-area-inset-bottom))]"
        >
            {stepHint ? (
                <p className="mb-2 text-sm font-medium text-destructive">
                    {stepHint}
                </p>
            ) : null}

            <div className="flex items-center gap-2">
                <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    className="size-11 shrink-0 md:hidden"
                    onClick={onBack}
                    disabled={isFirstStep}
                    aria-label={t("navigation.back")}
                >
                    <ChevronLeft className="size-5" aria-hidden />
                </Button>
                <Button
                    type="button"
                    variant="outline"
                    className="hidden min-h-11 md:inline-flex"
                    onClick={onBack}
                    disabled={isFirstStep}
                >
                    {t("navigation.back")}
                </Button>

                <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                    <div className="flex min-w-0 items-center gap-2">
                        <p className="shrink-0 text-xs tabular-nums text-muted-foreground">
                            {progressLabel}
                        </p>
                        <div
                            className="h-1 min-w-0 flex-1 overflow-hidden rounded-full bg-muted"
                            role="progressbar"
                            aria-valuenow={safeCurrent}
                            aria-valuemin={1}
                            aria-valuemax={safeTotal}
                            aria-label={progressLabel}
                        >
                            <div
                                className="h-full bg-primary transition-[width]"
                                style={{ width: `${progress}%` }}
                            />
                        </div>
                    </div>

                    <button
                        type="button"
                        className={cn(
                            "flex min-h-9 w-full min-w-0 items-center gap-1 text-left md:pointer-events-none"
                        )}
                        onClick={onOpenSteps}
                    >
                        <span className="truncate font-serif text-base leading-tight md:text-lg">
                            {stepTitle}
                        </span>
                        <ChevronDown
                            className="size-4 shrink-0 md:hidden"
                            aria-hidden
                        />
                        <span className="sr-only md:hidden">
                            {t("navigation.openSteps")}
                        </span>
                    </button>

                    {children ? (
                        <div className="min-w-0">{children}</div>
                    ) : null}
                </div>

                {isLastStep ? (
                    <Button
                        type="button"
                        className="min-h-11 shrink-0 font-semibold"
                        onClick={onSave}
                        disabled={isSaving}
                    >
                        {t("navigation.save")}
                    </Button>
                ) : (
                    <>
                        <Button
                            type="button"
                            size="icon"
                            className="size-11 shrink-0 font-semibold md:hidden"
                            onClick={onNext}
                            aria-label={t("navigation.next")}
                        >
                            <ChevronRight className="size-5" aria-hidden />
                        </Button>
                        <Button
                            type="button"
                            className="hidden min-h-11 font-semibold md:inline-flex"
                            onClick={onNext}
                        >
                            {t("navigation.next")}
                        </Button>
                    </>
                )}
            </div>
        </div>
    );
}
