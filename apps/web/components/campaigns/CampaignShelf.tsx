"use client";

import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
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
import { campaignErrorMessage } from "@/lib/campaigns/api";
import {
    createCampaignArc,
    createCampaignEncounter,
    detachArcMember,
    loadCampaignShelf,
    markCampaignArcMemberProgress,
    setCampaignArcMembers,
    updateCampaignArc,
    updateCampaignEncounter,
} from "@/lib/campaigns/shelfApi";
import type {
    CampaignShelfSnapshot,
    ShelfEncounter,
    ShelfEncounterKind,
} from "@/lib/campaigns/shelfTypes";

const KINDS: ShelfEncounterKind[] = [
    "combat",
    "social",
    "exploration",
    "other",
];

function kindLabel(
    t: ReturnType<typeof useTranslations<"shelf">>,
    kind: ShelfEncounterKind
): string {
    if (kind === "combat") return t("kindCombat");
    if (kind === "social") return t("kindSocial");
    if (kind === "exploration") return t("kindExploration");
    return t("kindOther");
}

function emptyShelf(): CampaignShelfSnapshot {
    return { encounters: [], arcs: [], members: [] };
}

function moveId(ids: string[], index: number, delta: number): string[] {
    const next = [...ids];
    const target = index + delta;
    if (target < 0 || target >= next.length) return next;
    const tmp = next[index]!;
    next[index] = next[target]!;
    next[target] = tmp;
    return next;
}

export default function CampaignShelf(props: {
    campaignId: string;
    systemKey: string;
    onPreview?: (
        encounter: ShelfEncounter,
        campaignArcId: string | null
    ) => void;
}) {
    const t = useTranslations("shelf");
    const [shelf, setShelf] = useState<CampaignShelfSnapshot>(emptyShelf);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState<string | null>(null);

    const [encounterName, setEncounterName] = useState("");
    const [encounterKind, setEncounterKind] =
        useState<ShelfEncounterKind>("combat");
    const [encounterSummary, setEncounterSummary] = useState("");
    const [arcName, setArcName] = useState("");
    const [arcSummary, setArcSummary] = useState("");

    const [editingEncounterId, setEditingEncounterId] = useState<string | null>(
        null
    );
    const [editEncounterName, setEditEncounterName] = useState("");
    const [editEncounterKind, setEditEncounterKind] =
        useState<ShelfEncounterKind>("combat");
    const [editEncounterSummary, setEditEncounterSummary] = useState("");

    const [editingArcId, setEditingArcId] = useState<string | null>(null);
    const [editArcName, setEditArcName] = useState("");
    const [editArcSummary, setEditArcSummary] = useState("");

    const [attachArcId, setAttachArcId] = useState<string | null>(null);
    const [attachEncounterId, setAttachEncounterId] = useState("");

    const refresh = useCallback(async () => {
        const next = await loadCampaignShelf(props.campaignId);
        setShelf(next);
    }, [props.campaignId]);

    useEffect(() => {
        let cancelled = false;
        setLoading(true);
        refresh()
            .catch((cause) => {
                if (!cancelled) setError(campaignErrorMessage(cause));
            })
            .finally(() => {
                if (!cancelled) setLoading(false);
            });
        return () => {
            cancelled = true;
        };
    }, [refresh]);

    const encounterById = useMemo(() => {
        const map = new Map<string, ShelfEncounter>();
        for (const encounter of shelf.encounters) {
            map.set(encounter.id, encounter);
        }
        return map;
    }, [shelf.encounters]);

    const memberCounts = useMemo(() => {
        const counts = new Map<string, number>();
        for (const member of shelf.members) {
            counts.set(
                member.campaignEncounterId,
                (counts.get(member.campaignEncounterId) ?? 0) + 1
            );
        }
        return counts;
    }, [shelf.members]);

    const memberIdsByArc = useMemo(() => {
        const map = new Map<string, string[]>();
        for (const arc of shelf.arcs) {
            map.set(arc.id, []);
        }
        const sorted = [...shelf.members].sort(
            (a, b) => a.position - b.position
        );
        for (const member of sorted) {
            const list = map.get(member.campaignArcId);
            if (list) list.push(member.campaignEncounterId);
        }
        return map;
    }, [shelf.arcs, shelf.members]);

    const looseEncounters = useMemo(() => {
        return shelf.encounters.filter(
            (encounter) => !memberCounts.has(encounter.id)
        );
    }, [shelf.encounters, memberCounts]);

    async function run(key: string, action: () => Promise<void>) {
        setBusy(key);
        setError(null);
        try {
            await action();
            await refresh();
        } catch (cause) {
            setError(campaignErrorMessage(cause));
        } finally {
            setBusy(null);
        }
    }

    function onCreateEncounter(event: FormEvent) {
        event.preventDefault();
        const name = encounterName.trim();
        if (!name) return;
        void run("create-encounter", async () => {
            await createCampaignEncounter({
                campaignId: props.campaignId,
                name,
                kind: encounterKind,
                systemKey: props.systemKey,
                summary: encounterSummary.trim() || null,
            });
            setEncounterName("");
            setEncounterSummary("");
            setEncounterKind("combat");
        });
    }

    function onCreateArc(event: FormEvent) {
        event.preventDefault();
        const name = arcName.trim();
        if (!name) return;
        void run("create-arc", async () => {
            await createCampaignArc({
                campaignId: props.campaignId,
                name,
                systemKey: props.systemKey,
                summary: arcSummary.trim() || null,
            });
            setArcName("");
            setArcSummary("");
        });
    }

    function startEditEncounter(encounter: ShelfEncounter) {
        setEditingEncounterId(encounter.id);
        setEditEncounterName(encounter.name);
        setEditEncounterKind(encounter.kind);
        setEditEncounterSummary(encounter.summary ?? "");
    }

    function startEditArc(arcId: string, name: string, summary: string | null) {
        setEditingArcId(arcId);
        setEditArcName(name);
        setEditArcSummary(summary ?? "");
    }

    function previewButton(
        encounter: ShelfEncounter,
        campaignArcId: string | null
    ) {
        if (!props.onPreview) return null;
        return (
            <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => props.onPreview?.(encounter, campaignArcId)}
            >
                {t("preview")}
            </Button>
        );
    }

    if (loading) {
        return (
            <Card>
                <CardHeader>
                    <CardTitle>{t("title")}</CardTitle>
                    <CardDescription>{t("loading")}</CardDescription>
                </CardHeader>
            </Card>
        );
    }

    return (
        <section className="flex flex-col gap-4" aria-label={t("title")}>
            <header className="flex flex-col gap-1">
                <h2 className="font-serif text-2xl font-bold">{t("title")}</h2>
                <p className="text-sm text-muted-foreground">
                    {t("description")}
                </p>
            </header>

            {error ? (
                <p className="text-sm text-destructive" role="alert">
                    {error}
                </p>
            ) : null}

            <Card>
                <CardHeader>
                    <CardTitle className="text-xl">{t("newEncounter")}</CardTitle>
                    <CardDescription>{t("newEncounterHint")}</CardDescription>
                </CardHeader>
                <CardContent>
                    <form
                        className="flex flex-col gap-3"
                        onSubmit={onCreateEncounter}
                    >
                        <div className="flex flex-col gap-2">
                            <Label htmlFor="shelf-encounter-name">
                                {t("encounterName")}
                            </Label>
                            <Input
                                id="shelf-encounter-name"
                                value={encounterName}
                                onChange={(event) =>
                                    setEncounterName(event.target.value)
                                }
                                placeholder={t("encounterNamePlaceholder")}
                                maxLength={120}
                                required
                            />
                        </div>
                        <div className="flex flex-col gap-2">
                            <Label htmlFor="shelf-encounter-kind">
                                {t("encounterKind")}
                            </Label>
                            <select
                                id="shelf-encounter-kind"
                                className="h-10 rounded-md border bg-background px-3"
                                value={encounterKind}
                                onChange={(event) =>
                                    setEncounterKind(
                                        event.target.value as ShelfEncounterKind
                                    )
                                }
                            >
                                {KINDS.map((kind) => (
                                    <option key={kind} value={kind}>
                                        {kindLabel(t, kind)}
                                    </option>
                                ))}
                            </select>
                        </div>
                        <div className="flex flex-col gap-2">
                            <Label htmlFor="shelf-encounter-summary">
                                {t("summary")}
                            </Label>
                            <Input
                                id="shelf-encounter-summary"
                                value={encounterSummary}
                                onChange={(event) =>
                                    setEncounterSummary(event.target.value)
                                }
                                placeholder={t("summaryPlaceholder")}
                            />
                        </div>
                        <Button
                            type="submit"
                            disabled={busy === "create-encounter"}
                        >
                            {busy === "create-encounter"
                                ? t("creating")
                                : t("createEncounter")}
                        </Button>
                    </form>
                </CardContent>
            </Card>

            <Card>
                <CardHeader>
                    <CardTitle className="text-xl">{t("newArc")}</CardTitle>
                    <CardDescription>{t("newArcHint")}</CardDescription>
                </CardHeader>
                <CardContent>
                    <form className="flex flex-col gap-3" onSubmit={onCreateArc}>
                        <div className="flex flex-col gap-2">
                            <Label htmlFor="shelf-arc-name">{t("arcName")}</Label>
                            <Input
                                id="shelf-arc-name"
                                value={arcName}
                                onChange={(event) =>
                                    setArcName(event.target.value)
                                }
                                placeholder={t("arcNamePlaceholder")}
                                maxLength={120}
                                required
                            />
                        </div>
                        <div className="flex flex-col gap-2">
                            <Label htmlFor="shelf-arc-summary">
                                {t("summary")}
                            </Label>
                            <Input
                                id="shelf-arc-summary"
                                value={arcSummary}
                                onChange={(event) =>
                                    setArcSummary(event.target.value)
                                }
                                placeholder={t("summaryPlaceholder")}
                            />
                        </div>
                        <Button type="submit" disabled={busy === "create-arc"}>
                            {busy === "create-arc"
                                ? t("creating")
                                : t("createArc")}
                        </Button>
                    </form>
                </CardContent>
            </Card>

            <div className="flex flex-col gap-3">
                <h3 className="font-serif text-xl font-semibold">
                    {t("arcsTitle")}
                </h3>
                {shelf.arcs.length === 0 ? (
                    <p className="text-sm text-muted-foreground">
                        {t("arcsEmpty")}
                    </p>
                ) : (
                    <ul className="flex flex-col gap-3">
                        {shelf.arcs.map((arc) => {
                            const memberIds = memberIdsByArc.get(arc.id) ?? [];
                            const members = shelf.members
                                .filter((m) => m.campaignArcId === arc.id)
                                .sort((a, b) => a.position - b.position);
                            return (
                                <li key={arc.id}>
                                    <Card>
                                        <CardHeader>
                                            {editingArcId === arc.id ? (
                                                <form
                                                    className="flex flex-col gap-2"
                                                    onSubmit={(event) => {
                                                        event.preventDefault();
                                                        void run(
                                                            `edit-arc:${arc.id}`,
                                                            async () => {
                                                                await updateCampaignArc(
                                                                    {
                                                                        campaignArcId:
                                                                            arc.id,
                                                                        name: editArcName.trim(),
                                                                        summary:
                                                                            editArcSummary.trim() ||
                                                                            null,
                                                                    }
                                                                );
                                                                setEditingArcId(
                                                                    null
                                                                );
                                                            }
                                                        );
                                                    }}
                                                >
                                                    <Input
                                                        value={editArcName}
                                                        onChange={(event) =>
                                                            setEditArcName(
                                                                event.target
                                                                    .value
                                                            )
                                                        }
                                                        required
                                                        maxLength={120}
                                                        aria-label={t(
                                                            "arcName"
                                                        )}
                                                    />
                                                    <Input
                                                        value={editArcSummary}
                                                        onChange={(event) =>
                                                            setEditArcSummary(
                                                                event.target
                                                                    .value
                                                            )
                                                        }
                                                        placeholder={t(
                                                            "summaryPlaceholder"
                                                        )}
                                                        aria-label={t(
                                                            "summary"
                                                        )}
                                                    />
                                                    <div className="flex flex-wrap gap-2">
                                                        <Button
                                                            type="submit"
                                                            size="sm"
                                                            disabled={
                                                                busy ===
                                                                `edit-arc:${arc.id}`
                                                            }
                                                        >
                                                            {t("save")}
                                                        </Button>
                                                        <Button
                                                            type="button"
                                                            size="sm"
                                                            variant="outline"
                                                            onClick={() =>
                                                                setEditingArcId(
                                                                    null
                                                                )
                                                            }
                                                        >
                                                            {t("cancel")}
                                                        </Button>
                                                    </div>
                                                </form>
                                            ) : (
                                                <>
                                                    <CardTitle className="text-xl">
                                                        {arc.name}
                                                    </CardTitle>
                                                    {arc.summary ? (
                                                        <CardDescription>
                                                            {arc.summary}
                                                        </CardDescription>
                                                    ) : null}
                                                    <div className="pt-2">
                                                        <Button
                                                            type="button"
                                                            size="sm"
                                                            variant="outline"
                                                            onClick={() =>
                                                                startEditArc(
                                                                    arc.id,
                                                                    arc.name,
                                                                    arc.summary
                                                                )
                                                            }
                                                        >
                                                            {t("rename")}
                                                        </Button>
                                                    </div>
                                                </>
                                            )}
                                        </CardHeader>
                                        <CardContent className="flex flex-col gap-3">
                                            {members.length === 0 ? (
                                                <p className="text-sm text-muted-foreground">
                                                    {t("arcMembersEmpty")}
                                                </p>
                                            ) : (
                                                <ol className="flex flex-col gap-2">
                                                    {members.map(
                                                        (member, index) => {
                                                            const encounter =
                                                                encounterById.get(
                                                                    member.campaignEncounterId
                                                                );
                                                            if (!encounter) {
                                                                return null;
                                                            }
                                                            const shared =
                                                                (memberCounts.get(
                                                                    encounter.id
                                                                ) ?? 0) > 1;
                                                            return (
                                                                <li
                                                                    key={`${member.campaignArcId}:${member.campaignEncounterId}`}
                                                                    className="flex flex-col gap-2 rounded-md border p-3"
                                                                >
                                                                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                                                                        <div>
                                                                            <p className="font-medium">
                                                                                {
                                                                                    encounter.name
                                                                                }
                                                                            </p>
                                                                            <p className="text-xs text-muted-foreground">
                                                                                {kindLabel(
                                                                                    t,
                                                                                    encounter.kind
                                                                                )}
                                                                                {shared
                                                                                    ? ` · ${t("shared")}`
                                                                                    : ""}
                                                                            </p>
                                                                        </div>
                                                                        <p className="text-xs uppercase tracking-wide text-muted-foreground">
                                                                            {member.progress ===
                                                                            "done"
                                                                                ? t(
                                                                                      "progressDone"
                                                                                  )
                                                                                : t(
                                                                                      "progressPending"
                                                                                  )}
                                                                        </p>
                                                                    </div>
                                                                    <div className="flex flex-wrap gap-2">
                                                                        {previewButton(
                                                                            encounter,
                                                                            arc.id
                                                                        )}
                                                                        <Button
                                                                            type="button"
                                                                            size="sm"
                                                                            variant="outline"
                                                                            disabled={
                                                                                index ===
                                                                                    0 ||
                                                                                busy !==
                                                                                    null
                                                                            }
                                                                            onClick={() =>
                                                                                void run(
                                                                                    `reorder:${arc.id}`,
                                                                                    () =>
                                                                                        setCampaignArcMembers(
                                                                                            {
                                                                                                campaignArcId:
                                                                                                    arc.id,
                                                                                                campaignEncounterIds:
                                                                                                    moveId(
                                                                                                        memberIds,
                                                                                                        index,
                                                                                                        -1
                                                                                                    ),
                                                                                            }
                                                                                        )
                                                                                )
                                                                            }
                                                                        >
                                                                            {t(
                                                                                "moveUp"
                                                                            )}
                                                                        </Button>
                                                                        <Button
                                                                            type="button"
                                                                            size="sm"
                                                                            variant="outline"
                                                                            disabled={
                                                                                index ===
                                                                                    members.length -
                                                                                        1 ||
                                                                                busy !==
                                                                                    null
                                                                            }
                                                                            onClick={() =>
                                                                                void run(
                                                                                    `reorder:${arc.id}`,
                                                                                    () =>
                                                                                        setCampaignArcMembers(
                                                                                            {
                                                                                                campaignArcId:
                                                                                                    arc.id,
                                                                                                campaignEncounterIds:
                                                                                                    moveId(
                                                                                                        memberIds,
                                                                                                        index,
                                                                                                        1
                                                                                                    ),
                                                                                            }
                                                                                        )
                                                                                )
                                                                            }
                                                                        >
                                                                            {t(
                                                                                "moveDown"
                                                                            )}
                                                                        </Button>
                                                                        <Button
                                                                            type="button"
                                                                            size="sm"
                                                                            variant="outline"
                                                                            disabled={
                                                                                busy !==
                                                                                null
                                                                            }
                                                                            onClick={() =>
                                                                                void run(
                                                                                    `progress:${arc.id}:${encounter.id}`,
                                                                                    () =>
                                                                                        markCampaignArcMemberProgress(
                                                                                            {
                                                                                                campaignArcId:
                                                                                                    arc.id,
                                                                                                campaignEncounterId:
                                                                                                    encounter.id,
                                                                                                progress:
                                                                                                    member.progress ===
                                                                                                    "done"
                                                                                                        ? "pending"
                                                                                                        : "done",
                                                                                            }
                                                                                        )
                                                                                )
                                                                            }
                                                                        >
                                                                            {member.progress ===
                                                                            "done"
                                                                                ? t(
                                                                                      "markPending"
                                                                                  )
                                                                                : t(
                                                                                      "markDone"
                                                                                  )}
                                                                        </Button>
                                                                        <Button
                                                                            type="button"
                                                                            size="sm"
                                                                            variant="outline"
                                                                            disabled={
                                                                                busy !==
                                                                                null
                                                                            }
                                                                            onClick={() =>
                                                                                void run(
                                                                                    `remove:${arc.id}:${encounter.id}`,
                                                                                    () =>
                                                                                        setCampaignArcMembers(
                                                                                            {
                                                                                                campaignArcId:
                                                                                                    arc.id,
                                                                                                campaignEncounterIds:
                                                                                                    memberIds.filter(
                                                                                                        (
                                                                                                            id
                                                                                                        ) =>
                                                                                                            id !==
                                                                                                            encounter.id
                                                                                                    ),
                                                                                            }
                                                                                        )
                                                                                )
                                                                            }
                                                                        >
                                                                            {t(
                                                                                "removeFromArc"
                                                                            )}
                                                                        </Button>
                                                                        {shared ? (
                                                                            <Button
                                                                                type="button"
                                                                                size="sm"
                                                                                variant="outline"
                                                                                disabled={
                                                                                    busy !==
                                                                                    null
                                                                                }
                                                                                onClick={() =>
                                                                                    void run(
                                                                                        `detach:${arc.id}:${encounter.id}`,
                                                                                        () =>
                                                                                            detachArcMember(
                                                                                                {
                                                                                                    campaignArcId:
                                                                                                        arc.id,
                                                                                                    campaignEncounterId:
                                                                                                        encounter.id,
                                                                                                    orderedEncounterIds:
                                                                                                        memberIds,
                                                                                                }
                                                                                            ).then(
                                                                                                () =>
                                                                                                    undefined
                                                                                            )
                                                                                    )
                                                                                }
                                                                            >
                                                                                {t(
                                                                                    "detach"
                                                                                )}
                                                                            </Button>
                                                                        ) : null}
                                                                    </div>
                                                                </li>
                                                            );
                                                        }
                                                    )}
                                                </ol>
                                            )}

                                            {attachArcId === arc.id ? (
                                                <form
                                                    className="flex flex-col gap-2 border-t pt-3"
                                                    onSubmit={(event) => {
                                                        event.preventDefault();
                                                        if (!attachEncounterId)
                                                            return;
                                                        void run(
                                                            `attach:${arc.id}`,
                                                            async () => {
                                                                await setCampaignArcMembers(
                                                                    {
                                                                        campaignArcId:
                                                                            arc.id,
                                                                        campaignEncounterIds:
                                                                            [
                                                                                ...memberIds,
                                                                                attachEncounterId,
                                                                            ],
                                                                    }
                                                                );
                                                                setAttachArcId(
                                                                    null
                                                                );
                                                                setAttachEncounterId(
                                                                    ""
                                                                );
                                                            }
                                                        );
                                                    }}
                                                >
                                                    <Label
                                                        htmlFor={`attach-${arc.id}`}
                                                    >
                                                        {t("attachExisting")}
                                                    </Label>
                                                    <select
                                                        id={`attach-${arc.id}`}
                                                        className="h-10 rounded-md border bg-background px-3"
                                                        value={
                                                            attachEncounterId
                                                        }
                                                        onChange={(event) =>
                                                            setAttachEncounterId(
                                                                event.target
                                                                    .value
                                                            )
                                                        }
                                                        required
                                                    >
                                                        <option value="">
                                                            {t(
                                                                "attachPlaceholder"
                                                            )}
                                                        </option>
                                                        {shelf.encounters
                                                            .filter(
                                                                (encounter) =>
                                                                    !memberIds.includes(
                                                                        encounter.id
                                                                    )
                                                            )
                                                            .map(
                                                                (encounter) => (
                                                                    <option
                                                                        key={
                                                                            encounter.id
                                                                        }
                                                                        value={
                                                                            encounter.id
                                                                        }
                                                                    >
                                                                        {
                                                                            encounter.name
                                                                        }
                                                                    </option>
                                                                )
                                                            )}
                                                    </select>
                                                    <div className="flex flex-wrap gap-2">
                                                        <Button
                                                            type="submit"
                                                            size="sm"
                                                            disabled={
                                                                busy ===
                                                                    `attach:${arc.id}` ||
                                                                !attachEncounterId
                                                            }
                                                        >
                                                            {t("attach")}
                                                        </Button>
                                                        <Button
                                                            type="button"
                                                            size="sm"
                                                            variant="outline"
                                                            onClick={() => {
                                                                setAttachArcId(
                                                                    null
                                                                );
                                                                setAttachEncounterId(
                                                                    ""
                                                                );
                                                            }}
                                                        >
                                                            {t("cancel")}
                                                        </Button>
                                                    </div>
                                                </form>
                                            ) : (
                                                <Button
                                                    type="button"
                                                    size="sm"
                                                    variant="outline"
                                                    onClick={() => {
                                                        setAttachArcId(arc.id);
                                                        setAttachEncounterId(
                                                            ""
                                                        );
                                                    }}
                                                >
                                                    {t("attachExisting")}
                                                </Button>
                                            )}
                                        </CardContent>
                                    </Card>
                                </li>
                            );
                        })}
                    </ul>
                )}
            </div>

            <div className="flex flex-col gap-3">
                <h3 className="font-serif text-xl font-semibold">
                    {t("looseTitle")}
                </h3>
                <p className="text-sm text-muted-foreground">
                    {t("looseHint")}
                </p>
                {looseEncounters.length === 0 &&
                shelf.encounters.length === 0 ? (
                    <p className="text-sm text-muted-foreground">
                        {t("encountersEmpty")}
                    </p>
                ) : null}
                {looseEncounters.length === 0 &&
                shelf.encounters.length > 0 ? (
                    <p className="text-sm text-muted-foreground">
                        {t("looseEmpty")}
                    </p>
                ) : null}
                {looseEncounters.length > 0 ? (
                    <ul className="flex flex-col gap-3">
                        {looseEncounters.map((encounter) => (
                            <li key={encounter.id}>
                                <Card>
                                    <CardHeader>
                                        {editingEncounterId ===
                                        encounter.id ? (
                                            <form
                                                className="flex flex-col gap-2"
                                                onSubmit={(event) => {
                                                    event.preventDefault();
                                                    void run(
                                                        `edit-enc:${encounter.id}`,
                                                        async () => {
                                                            await updateCampaignEncounter(
                                                                {
                                                                    campaignEncounterId:
                                                                        encounter.id,
                                                                    name: editEncounterName.trim(),
                                                                    kind: editEncounterKind,
                                                                    summary:
                                                                        editEncounterSummary.trim() ||
                                                                        null,
                                                                }
                                                            );
                                                            setEditingEncounterId(
                                                                null
                                                            );
                                                        }
                                                    );
                                                }}
                                            >
                                                <Input
                                                    value={editEncounterName}
                                                    onChange={(event) =>
                                                        setEditEncounterName(
                                                            event.target.value
                                                        )
                                                    }
                                                    required
                                                    maxLength={120}
                                                    aria-label={t(
                                                        "encounterName"
                                                    )}
                                                />
                                                <select
                                                    className="h-10 rounded-md border bg-background px-3"
                                                    value={editEncounterKind}
                                                    onChange={(event) =>
                                                        setEditEncounterKind(
                                                            event.target
                                                                .value as ShelfEncounterKind
                                                        )
                                                    }
                                                    aria-label={t(
                                                        "encounterKind"
                                                    )}
                                                >
                                                    {KINDS.map((kind) => (
                                                        <option
                                                            key={kind}
                                                            value={kind}
                                                        >
                                                            {kindLabel(
                                                                t,
                                                                kind
                                                            )}
                                                        </option>
                                                    ))}
                                                </select>
                                                <Input
                                                    value={
                                                        editEncounterSummary
                                                    }
                                                    onChange={(event) =>
                                                        setEditEncounterSummary(
                                                            event.target.value
                                                        )
                                                    }
                                                    placeholder={t(
                                                        "summaryPlaceholder"
                                                    )}
                                                    aria-label={t("summary")}
                                                />
                                                <div className="flex flex-wrap gap-2">
                                                    <Button
                                                        type="submit"
                                                        size="sm"
                                                        disabled={
                                                            busy ===
                                                            `edit-enc:${encounter.id}`
                                                        }
                                                    >
                                                        {t("save")}
                                                    </Button>
                                                    <Button
                                                        type="button"
                                                        size="sm"
                                                        variant="outline"
                                                        onClick={() =>
                                                            setEditingEncounterId(
                                                                null
                                                            )
                                                        }
                                                    >
                                                        {t("cancel")}
                                                    </Button>
                                                </div>
                                            </form>
                                        ) : (
                                            <>
                                                <CardTitle className="text-xl">
                                                    {encounter.name}
                                                </CardTitle>
                                                <CardDescription>
                                                    {kindLabel(
                                                        t,
                                                        encounter.kind
                                                    )}
                                                    {encounter.summary
                                                        ? ` · ${encounter.summary}`
                                                        : ""}
                                                </CardDescription>
                                                <div className="flex flex-wrap gap-2 pt-2">
                                                    {previewButton(
                                                        encounter,
                                                        null
                                                    )}
                                                    <Button
                                                        type="button"
                                                        size="sm"
                                                        variant="outline"
                                                        onClick={() =>
                                                            startEditEncounter(
                                                                encounter
                                                            )
                                                        }
                                                    >
                                                        {t("rename")}
                                                    </Button>
                                                </div>
                                            </>
                                        )}
                                    </CardHeader>
                                </Card>
                            </li>
                        ))}
                    </ul>
                ) : null}

                {shelf.encounters.some((encounter) =>
                    memberCounts.has(encounter.id)
                ) ? (
                    <details className="text-sm" open={Boolean(editingEncounterId && memberCounts.has(editingEncounterId))}>
                        <summary className="cursor-pointer text-muted-foreground">
                            {t("allEncounters")}
                        </summary>
                        <ul className="mt-2 flex flex-col gap-2">
                            {shelf.encounters.map((encounter) => (
                                <li
                                    key={`all:${encounter.id}`}
                                    className="rounded-md border p-2"
                                >
                                    {editingEncounterId === encounter.id ? (
                                        <form
                                            className="flex flex-col gap-2"
                                            onSubmit={(event) => {
                                                event.preventDefault();
                                                void run(
                                                    `edit-enc:${encounter.id}`,
                                                    async () => {
                                                        await updateCampaignEncounter(
                                                            {
                                                                campaignEncounterId:
                                                                    encounter.id,
                                                                name: editEncounterName.trim(),
                                                                kind: editEncounterKind,
                                                                summary:
                                                                    editEncounterSummary.trim() ||
                                                                    null,
                                                            }
                                                        );
                                                        setEditingEncounterId(
                                                            null
                                                        );
                                                    }
                                                );
                                            }}
                                        >
                                            <Input
                                                value={editEncounterName}
                                                onChange={(event) =>
                                                    setEditEncounterName(
                                                        event.target.value
                                                    )
                                                }
                                                required
                                                maxLength={120}
                                                aria-label={t("encounterName")}
                                            />
                                            <select
                                                className="h-10 rounded-md border bg-background px-3"
                                                value={editEncounterKind}
                                                onChange={(event) =>
                                                    setEditEncounterKind(
                                                        event.target
                                                            .value as ShelfEncounterKind
                                                    )
                                                }
                                                aria-label={t("encounterKind")}
                                            >
                                                {KINDS.map((kind) => (
                                                    <option
                                                        key={kind}
                                                        value={kind}
                                                    >
                                                        {kindLabel(t, kind)}
                                                    </option>
                                                ))}
                                            </select>
                                            <Input
                                                value={editEncounterSummary}
                                                onChange={(event) =>
                                                    setEditEncounterSummary(
                                                        event.target.value
                                                    )
                                                }
                                                placeholder={t(
                                                    "summaryPlaceholder"
                                                )}
                                                aria-label={t("summary")}
                                            />
                                            <div className="flex flex-wrap gap-2">
                                                <Button
                                                    type="submit"
                                                    size="sm"
                                                    disabled={
                                                        busy ===
                                                        `edit-enc:${encounter.id}`
                                                    }
                                                >
                                                    {t("save")}
                                                </Button>
                                                <Button
                                                    type="button"
                                                    size="sm"
                                                    variant="outline"
                                                    onClick={() =>
                                                        setEditingEncounterId(
                                                            null
                                                        )
                                                    }
                                                >
                                                    {t("cancel")}
                                                </Button>
                                            </div>
                                        </form>
                                    ) : (
                                        <div className="flex flex-wrap items-center justify-between gap-2">
                                            <span>
                                                {encounter.name}{" "}
                                                <span className="text-muted-foreground">
                                                    (
                                                    {kindLabel(
                                                        t,
                                                        encounter.kind
                                                    )}
                                                    )
                                                </span>
                                            </span>
                                            <div className="flex flex-wrap gap-2">
                                                {previewButton(
                                                    encounter,
                                                    shelf.members.find(
                                                        (member) =>
                                                            member.campaignEncounterId ===
                                                            encounter.id
                                                    )?.campaignArcId ?? null
                                                )}
                                                <Button
                                                    type="button"
                                                    size="sm"
                                                    variant="outline"
                                                    onClick={() =>
                                                        startEditEncounter(
                                                            encounter
                                                        )
                                                    }
                                                >
                                                    {t("rename")}
                                                </Button>
                                            </div>
                                        </div>
                                    )}
                                </li>
                            ))}
                        </ul>
                    </details>
                ) : null}
            </div>
        </section>
    );
}
