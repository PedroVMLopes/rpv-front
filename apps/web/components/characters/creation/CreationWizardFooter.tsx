"use client";

import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";

type CreationWizardFooterProps = {
    isFirstStep: boolean;
    isLastStep: boolean;
    isSaving?: boolean;
    stepHint?: string | null;
    onBack: () => void;
    onNext: () => void;
    onSave: () => void;
};

export function CreationWizardFooter({
    isFirstStep,
    isLastStep,
    isSaving = false,
    stepHint,
    onBack,
    onNext,
    onSave,
}: CreationWizardFooterProps) {
    const t = useTranslations("characterCreation");

    return (
        <div
            data-testid="creation-wizard-footer"
            className="shrink-0 border-t bg-background/95 px-1 pt-3 backdrop-blur pb-[max(0.75rem,env(safe-area-inset-bottom))]"
        >
            {stepHint ? (
                <p className="mb-2 text-sm font-medium text-destructive">
                    {stepHint}
                </p>
            ) : null}
            <div className="flex items-center justify-between gap-2">
                <Button
                    type="button"
                    variant="outline"
                    className="min-h-11"
                    onClick={onBack}
                    disabled={isFirstStep}
                >
                    {t("navigation.back")}
                </Button>

                {isLastStep ? (
                    <Button
                        type="button"
                        className="min-h-11 font-semibold"
                        onClick={onSave}
                        disabled={isSaving}
                    >
                        {t("navigation.save")}
                    </Button>
                ) : (
                    <Button
                        type="button"
                        className="min-h-11 font-semibold"
                        onClick={onNext}
                    >
                        {t("navigation.next")}
                    </Button>
                )}
            </div>
        </div>
    );
}
