"use client";

import { useMemo } from "react";
import { useTranslations } from "next-intl";
import type { Locale } from "@rpv/domain";
import { resolveCreationIdentity } from "@/lib/character/creation/resolveCreationIdentity";
import type { SystemKey } from "@/presets";

type CreationIdentityStripProps = {
    formValues: Record<string, unknown>;
    system: SystemKey;
    contentLocale: Locale;
};

export function CreationIdentityStrip({
    formValues,
    system,
    contentLocale,
}: CreationIdentityStripProps) {
    const t = useTranslations("characterCreation.navigation");
    const identity = useMemo(
        () => resolveCreationIdentity(formValues, system, contentLocale),
        [formValues, system, contentLocale]
    );

    const facts = [
        identity.race,
        identity.characterClass,
        identity.background,
    ].filter((fact): fact is string => Boolean(fact));

    return (
        <p
            data-testid="creation-identity-strip"
            aria-label={t("identityLabel")}
            className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5 text-sm"
        >
            <span className="max-w-full truncate font-serif text-base">
                {identity.name ?? t("identityUnnamed")}
            </span>
            {facts.map((fact, index) => (
                <span
                    key={index}
                    className="text-foreground/70"
                >
                    <span aria-hidden="true">· </span>
                    {fact}
                </span>
            ))}
        </p>
    );
}
