"use client";

import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from "@/components/ui/dialog";
import type {
    CampaignIndexItem,
    CampaignReadingDetails,
} from "@/lib/play/campaignIndex";
import type { EncounterKind } from "@/lib/play/types";

function encounterKindLabel(
    t: ReturnType<typeof useTranslations<"play">>,
    kind: EncounterKind
): string {
    if (kind === "combat") return t("kindCombat");
    if (kind === "social") return t("kindSocial");
    if (kind === "exploration") return t("kindExploration");
    return t("kindOther");
}

function readingKindLabel(
    play: ReturnType<typeof useTranslations<"play">>,
    details: CampaignReadingDetails
): string {
    if (details.item.kind === "arc") return play("readingKindArc");
    if (details.encounterKind) {
        return encounterKindLabel(play, details.encounterKind);
    }
    if (details.item.kind === "live") return play("indexLive");
    return play("readingKindEncounter");
}

export default function CampaignReaderModal(props: {
    open: boolean;
    canRunTable: boolean;
    details: CampaignReadingDetails | null;
    sessionOpen: boolean;
    busy: boolean;
    onClose: () => void;
    onRun: () => void;
    onOpenEncounter: (item: CampaignIndexItem) => void;
}) {
    const t = useTranslations("play");
    const details = props.details;
    const canRun =
        props.canRunTable &&
        details?.item.kind === "encounter" &&
        Boolean(details.campaignEncounterId) &&
        props.sessionOpen;

    return (
        <Dialog
            open={props.open && details !== null}
            onOpenChange={(open) => {
                if (!open) props.onClose();
            }}
        >
            {details ? (
                <DialogContent
                    className="max-h-[85vh] overflow-y-auto sm:max-w-2xl"
                    data-testid="campaign-reader"
                    data-kind={details.item.kind}
                    data-id={details.item.id}
                >
                    <DialogHeader>
                        <DialogTitle className="font-serif text-2xl">
                            {details.item.name}
                        </DialogTitle>
                        <DialogDescription>
                            {readingKindLabel(t, details)}
                        </DialogDescription>
                    </DialogHeader>

                    {details.item.summary ? (
                        <p className="text-sm leading-relaxed">
                            {details.item.summary}
                        </p>
                    ) : null}

                    {details.item.kind === "arc" ? (
                        <div className="flex flex-col gap-2">
                            <p className="text-sm font-medium">
                                {t("readingArcEncounters")}
                            </p>
                            {details.arcEncounters.length === 0 ? (
                                <p className="text-sm text-muted-foreground">
                                    {t("readingArcEncountersEmpty")}
                                </p>
                            ) : (
                                <ul className="flex flex-col gap-1">
                                    {details.arcEncounters.map((encounter) => (
                                        <li key={`${encounter.kind}:${encounter.id}`}>
                                            <button
                                                type="button"
                                                className="flex w-full min-w-0 flex-col items-start rounded-md px-2 py-1.5 text-left hover:bg-accent/60 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
                                                data-testid="campaign-reader-arc-encounter"
                                                onClick={() =>
                                                    props.onOpenEncounter(
                                                        encounter
                                                    )
                                                }
                                            >
                                                <span className="w-full truncate text-sm font-medium">
                                                    {encounter.name}
                                                </span>
                                                {encounter.summary ? (
                                                    <span className="w-full truncate text-xs text-muted-foreground">
                                                        {encounter.summary}
                                                    </span>
                                                ) : null}
                                            </button>
                                        </li>
                                    ))}
                                </ul>
                            )}
                        </div>
                    ) : null}

                    {props.canRunTable ? (
                        <p
                            className="rounded-md border bg-muted px-3 py-2 text-sm"
                            role="status"
                        >
                            {t("readingGuideOnly")}
                        </p>
                    ) : null}

                    {props.canRunTable &&
                    details.item.kind === "encounter" &&
                    !props.sessionOpen ? (
                        <p className="text-sm text-muted-foreground">
                            {t("previewNeedSession")}
                        </p>
                    ) : null}

                    <DialogFooter>
                        {canRun ? (
                            <Button
                                type="button"
                                disabled={props.busy}
                                onClick={props.onRun}
                            >
                                {t("previewRun")}
                            </Button>
                        ) : null}
                        <Button
                            type="button"
                            variant="outline"
                            onClick={props.onClose}
                        >
                            {props.canRunTable
                                ? t("previewClose")
                                : t("readingClose")}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            ) : null}
        </Dialog>
    );
}
