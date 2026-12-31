"use client";

import { FormEvent, useEffect, useMemo, useState } from "react";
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
import {
    createCampaignEncounter,
    loadCampaignShelf,
} from "@/lib/campaigns/shelfApi";
import type { ShelfEncounter } from "@/lib/campaigns/shelfTypes";
import { localizeUserFacingError } from "@/lib/campaigns/userFacingError";
import {
    openPlayEncounter,
    runPlanItem,
    setPlaySessionPlan,
} from "@/lib/play/api";
import type {
    EncounterKind,
    PlaySessionPlanItem,
    PlaySessionRunLogEntry,
} from "@/lib/play/types";

const KINDS: EncounterKind[] = [
    "combat",
    "social",
    "exploration",
    "other",
];

function kindLabel(
    t: ReturnType<typeof useTranslations<"play">>,
    kind: EncounterKind
): string {
    if (kind === "combat") return t("kindCombat");
    if (kind === "social") return t("kindSocial");
    if (kind === "exploration") return t("kindExploration");
    return t("kindOther");
}

function moveItem<T>(items: T[], index: number, delta: number): T[] {
    const next = [...items];
    const target = index + delta;
    if (target < 0 || target >= next.length) return next;
    const tmp = next[index]!;
    next[index] = next[target]!;
    next[target] = tmp;
    return next;
}

export default function SessionAgenda(props: {
    campaignId: string;
    systemKey: string;
    playSessionId: string;
    canRunTable: boolean;
    planItems: PlaySessionPlanItem[];
    runLog: PlaySessionRunLogEntry[];
    busy: string | null;
    onBusy: (key: string | null) => void;
    onError: (message: string | null) => void;
    onRefresh: () => Promise<void>;
    onRanEncounter: (playEncounterId: string) => void;
    onPreview?: (item: PlaySessionPlanItem) => void;
}) {
    const t = useTranslations("play");
    const [shelfEncounters, setShelfEncounters] = useState<ShelfEncounter[]>(
        []
    );
    const [shelfLoaded, setShelfLoaded] = useState(false);
    const [addEncounterId, setAddEncounterId] = useState("");
    const [nowName, setNowName] = useState("");
    const [nowKind, setNowKind] = useState<EncounterKind>("combat");

    const plannedIds = useMemo(
        () => new Set(props.planItems.map((item) => item.campaignEncounterId)),
        [props.planItems]
    );

    useEffect(() => {
        if (!props.canRunTable) return;
        let cancelled = false;
        void loadCampaignShelf(props.campaignId)
            .then((shelf) => {
                if (cancelled) return;
                setShelfEncounters(shelf.encounters);
                setShelfLoaded(true);
            })
            .catch((cause) => {
                if (!cancelled) {
                    props.onError(
                        localizeUserFacingError(cause, (key) => t(key))
                    );
                }
            });
        return () => {
            cancelled = true;
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps -- load once per campaign/session
    }, [props.canRunTable, props.campaignId, props.playSessionId]);

    async function ensureShelf() {
        if (shelfLoaded) return shelfEncounters;
        const shelf = await loadCampaignShelf(props.campaignId);
        setShelfEncounters(shelf.encounters);
        setShelfLoaded(true);
        return shelf.encounters;
    }

    async function run(key: string, action: () => Promise<void>) {
        props.onBusy(key);
        props.onError(null);
        try {
            await action();
            await props.onRefresh();
        } catch (cause) {
            props.onError(localizeUserFacingError(cause, (key) => t(key)));
        } finally {
            props.onBusy(null);
        }
    }

    async function persistOrder(next: PlaySessionPlanItem[]) {
        await setPlaySessionPlan(
            props.playSessionId,
            next.map((item) => ({
                campaignEncounterId: item.campaignEncounterId,
                campaignArcId: item.campaignArcId,
            }))
        );
    }

    function onAddFromShelf(event: FormEvent) {
        event.preventDefault();
        if (!addEncounterId) return;
        void run("plan-add", async () => {
            const encounters = await ensureShelf();
            const encounter = encounters.find(
                (row) => row.id === addEncounterId
            );
            if (!encounter) throw new Error("campaign encounter not found");
            await setPlaySessionPlan(props.playSessionId, [
                ...props.planItems.map((item) => ({
                    campaignEncounterId: item.campaignEncounterId,
                    campaignArcId: item.campaignArcId,
                })),
                {
                    campaignEncounterId: encounter.id,
                    campaignArcId: null,
                },
            ]);
            setAddEncounterId("");
        });
    }

    function onNow(event: FormEvent) {
        event.preventDefault();
        const name = nowName.trim();
        if (!name) return;
        void run("plan-now", async () => {
            const created = await createCampaignEncounter({
                campaignId: props.campaignId,
                name,
                kind: nowKind,
                systemKey: props.systemKey,
            });
            // Shelf → open scene in one step (plan optional; bridge keeps provenance).
            const playEncounterId = await openPlayEncounter(
                props.playSessionId,
                name,
                nowKind,
                {
                    campaignEncounterId: created.campaignEncounterId,
                    campaignArcId: null,
                }
            );
            setNowName("");
            setNowKind("combat");
            setShelfLoaded(false);
            props.onRanEncounter(playEncounterId);
        });
    }

    return (
        <div className="flex flex-col gap-4">
            {props.canRunTable ? (
                <Card>
                    <CardHeader>
                        <CardTitle className="font-serif text-2xl">
                            {t("planTitle")}
                        </CardTitle>
                        <CardDescription>{t("planDescription")}</CardDescription>
                    </CardHeader>
                    <CardContent className="flex flex-col gap-4">
                        {props.planItems.length === 0 ? (
                            <p className="text-sm text-muted-foreground">
                                {t("planEmpty")}
                            </p>
                        ) : (
                            <ol className="flex flex-col gap-2">
                                {props.planItems.map((item, index) => (
                                    <li
                                        key={item.id}
                                        className="flex flex-col gap-2 rounded-md border p-3"
                                    >
                                        <div>
                                            <p className="font-medium">
                                                {item.name.trim()
                                                    ? item.name
                                                    : t("untitledEncounter")}
                                            </p>
                                            <p className="text-xs text-muted-foreground">
                                                {kindLabel(t, item.kind)}
                                            </p>
                                        </div>
                                        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
                                            {props.onPreview ? (
                                                <Button
                                                    type="button"
                                                    size="sm"
                                                    variant="outline"
                                                    className="w-full sm:w-auto"
                                                    onClick={() =>
                                                        props.onPreview?.(item)
                                                    }
                                                >
                                                    {t("preview")}
                                                </Button>
                                            ) : null}
                                            <Button
                                                type="button"
                                                size="sm"
                                                className="w-full sm:w-auto"
                                                disabled={
                                                    props.busy !== null
                                                }
                                                onClick={() =>
                                                    void run(
                                                        `plan-run:${item.id}`,
                                                        async () => {
                                                            const id =
                                                                await runPlanItem(
                                                                    {
                                                                        playSessionId:
                                                                            props.playSessionId,
                                                                        item,
                                                                        remainingItems:
                                                                            props.planItems,
                                                                    }
                                                                );
                                                            props.onRanEncounter(
                                                                id
                                                            );
                                                        }
                                                    )
                                                }
                                            >
                                                {t("planRun")}
                                            </Button>
                                            <div className="flex flex-wrap gap-2">
                                                <Button
                                                    type="button"
                                                    size="sm"
                                                    variant="outline"
                                                    disabled={
                                                        index === 0 ||
                                                        props.busy !== null
                                                    }
                                                    onClick={() =>
                                                        void run(
                                                            "plan-reorder",
                                                            () =>
                                                                persistOrder(
                                                                    moveItem(
                                                                        props.planItems,
                                                                        index,
                                                                        -1
                                                                    )
                                                                )
                                                        )
                                                    }
                                                >
                                                    {t("moveUp")}
                                                </Button>
                                                <Button
                                                    type="button"
                                                    size="sm"
                                                    variant="outline"
                                                    disabled={
                                                        index ===
                                                            props.planItems
                                                                .length -
                                                                1 ||
                                                        props.busy !== null
                                                    }
                                                    onClick={() =>
                                                        void run(
                                                            "plan-reorder",
                                                            () =>
                                                                persistOrder(
                                                                    moveItem(
                                                                        props.planItems,
                                                                        index,
                                                                        1
                                                                    )
                                                                )
                                                        )
                                                    }
                                                >
                                                    {t("moveDown")}
                                                </Button>
                                                <Button
                                                    type="button"
                                                    size="sm"
                                                    variant="outline"
                                                    disabled={
                                                        props.busy !== null
                                                    }
                                                    onClick={() =>
                                                        void run(
                                                            "plan-remove",
                                                            () =>
                                                                persistOrder(
                                                                    props.planItems.filter(
                                                                        (row) =>
                                                                            row.id !==
                                                                            item.id
                                                                    )
                                                                )
                                                        )
                                                    }
                                                >
                                                    {t("planRemove")}
                                                </Button>
                                            </div>
                                        </div>
                                    </li>
                                ))}
                            </ol>
                        )}

                        <form
                            className="flex flex-col gap-2 border-t pt-3"
                            onSubmit={onAddFromShelf}
                        >
                            <Label htmlFor="plan-add-shelf">
                                {t("planAddFromShelf")}
                            </Label>
                            {(() => {
                                const candidates = shelfEncounters.filter(
                                    (encounter) =>
                                        !plannedIds.has(encounter.id)
                                );
                                if (shelfLoaded && candidates.length === 0) {
                                    return (
                                        <p className="text-sm text-muted-foreground">
                                            {t("planAddShelfEmpty")}
                                        </p>
                                    );
                                }
                                return (
                                    <>
                                        <select
                                            id="plan-add-shelf"
                                            className="h-10 w-full rounded-md border bg-background px-3"
                                            value={addEncounterId}
                                            onFocus={() => {
                                                void ensureShelf().catch(
                                                    (cause) =>
                                                        props.onError(
                                                            localizeUserFacingError(
                                                                cause,
                                                                (key) => t(key)
                                                            )
                                                        )
                                                );
                                            }}
                                            onChange={(event) =>
                                                setAddEncounterId(
                                                    event.target.value
                                                )
                                            }
                                        >
                                            <option value="">
                                                {t("planAddPlaceholder")}
                                            </option>
                                            {candidates.map((encounter) => (
                                                <option
                                                    key={encounter.id}
                                                    value={encounter.id}
                                                >
                                                    {encounter.name}
                                                </option>
                                            ))}
                                        </select>
                                        <Button
                                            type="submit"
                                            size="sm"
                                            variant="outline"
                                            disabled={
                                                !addEncounterId ||
                                                props.busy === "plan-add"
                                            }
                                        >
                                            {t("planAdd")}
                                        </Button>
                                    </>
                                );
                            })()}
                        </form>

                        <form
                            className="flex flex-col gap-2 border-t pt-3"
                            onSubmit={onNow}
                        >
                            <p className="text-sm font-medium">
                                {t("planNowTitle")}
                            </p>
                            <p className="text-xs text-muted-foreground">
                                {t("planNowHint")}
                            </p>
                            <Label htmlFor="plan-now-name">
                                {t("encounterName")}
                            </Label>
                            <Input
                                id="plan-now-name"
                                value={nowName}
                                onChange={(event) =>
                                    setNowName(event.target.value)
                                }
                                placeholder={t("encounterNamePlaceholder")}
                                required
                                maxLength={120}
                            />
                            <Label htmlFor="plan-now-kind">
                                {t("encounterKind")}
                            </Label>
                            <select
                                id="plan-now-kind"
                                className="h-10 w-full rounded-md border bg-background px-3"
                                value={nowKind}
                                onChange={(event) =>
                                    setNowKind(
                                        event.target.value as EncounterKind
                                    )
                                }
                            >
                                {KINDS.map((kind) => (
                                    <option key={kind} value={kind}>
                                        {kindLabel(t, kind)}
                                    </option>
                                ))}
                            </select>
                            <Button
                                type="submit"
                                disabled={props.busy === "plan-now"}
                            >
                                {props.busy === "plan-now"
                                    ? t("planNowBusy")
                                    : t("planNow")}
                            </Button>
                        </form>
                    </CardContent>
                </Card>
            ) : null}

            <Card>
                <CardHeader>
                    <CardTitle className="font-serif text-2xl">
                        {t("runLogTitle")}
                    </CardTitle>
                    <CardDescription>{t("runLogDescription")}</CardDescription>
                </CardHeader>
                <CardContent>
                    {props.runLog.length === 0 ? (
                        <p className="text-sm text-muted-foreground">
                            {t("runLogEmpty")}
                        </p>
                    ) : (
                        <ol className="flex flex-col gap-2 text-sm">
                            {props.runLog.map((entry) => (
                                <li
                                    key={entry.id}
                                    className="flex flex-wrap items-baseline justify-between gap-2"
                                >
                                    <span>
                                        {entry.name}{" "}
                                        <span className="text-muted-foreground">
                                            ({kindLabel(t, entry.kind)})
                                        </span>
                                    </span>
                                </li>
                            ))}
                        </ol>
                    )}
                </CardContent>
            </Card>
        </div>
    );
}
