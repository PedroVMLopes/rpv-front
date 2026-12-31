"use client";

import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from "@/components/ui/card";
import type { ShelfEncounter } from "@/lib/campaigns/shelfTypes";
import type { EncounterKind } from "@/lib/play/types";

function kindLabel(
    t: ReturnType<typeof useTranslations<"play">>,
    kind: EncounterKind
): string {
    if (kind === "combat") return t("kindCombat");
    if (kind === "social") return t("kindSocial");
    if (kind === "exploration") return t("kindExploration");
    return t("kindOther");
}

export default function EncounterPreviewCard(props: {
    encounter: ShelfEncounter;
    sessionOpen: boolean;
    busy: boolean;
    onClose: () => void;
    onRun: () => void;
}) {
    const t = useTranslations("play");
    const encounter = props.encounter;

    return (
        <Card data-testid="encounter-preview">
            <CardHeader>
                <CardTitle className="font-serif text-2xl">
                    {encounter.name.trim()
                        ? encounter.name
                        : t("untitledEncounter")}
                </CardTitle>
                <CardDescription>
                    {kindLabel(t, encounter.kind)}
                    {encounter.summary ? ` · ${encounter.summary}` : ""}
                </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
                <p
                    className="rounded-md border bg-muted px-3 py-2 text-sm"
                    role="status"
                >
                    {t("previewBanner")}
                </p>
                {!props.sessionOpen ? (
                    <p className="text-sm text-muted-foreground">
                        {t("previewNeedSession")}
                    </p>
                ) : null}
                <div className="flex flex-wrap gap-2">
                    <Button
                        type="button"
                        disabled={!props.sessionOpen || props.busy}
                        onClick={props.onRun}
                    >
                        {t("previewRun")}
                    </Button>
                    <Button
                        type="button"
                        variant="outline"
                        onClick={props.onClose}
                    >
                        {t("previewClose")}
                    </Button>
                </div>
            </CardContent>
        </Card>
    );
}
