"use client";

import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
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
import AccountSyncSection from "@/components/account/AccountSyncSection";
import {
    campaignErrorMessage,
    listCampaigns,
    type CampaignSummary,
} from "@/lib/campaigns/api";
import {
    createArcDef,
    createEncounterDef,
    forkArcDefToCampaign,
    forkEncounterDefToCampaign,
    loadPersonalLibrary,
    setArcDefMembers,
    softDeleteArcDef,
    softDeleteEncounterDef,
    updateArcDef,
    updateEncounterDef,
} from "@/lib/campaigns/libraryApi";
import type {
    LibraryEncounterDef,
    LibraryEncounterKind,
    PersonalLibrarySnapshot,
} from "@/lib/campaigns/libraryTypes";
import { resolveDefaultSystemKey } from "@/lib/supabase/bootstrapSoloWorkspace";
import { useAuthStore } from "@/store/useAuthStore";

const KINDS: LibraryEncounterKind[] = [
    "combat",
    "social",
    "exploration",
    "other",
];

function kindLabel(
    t: ReturnType<typeof useTranslations<"library">>,
    kind: LibraryEncounterKind
): string {
    if (kind === "combat") return t("kindCombat");
    if (kind === "social") return t("kindSocial");
    if (kind === "exploration") return t("kindExploration");
    return t("kindOther");
}

function emptyLibrary(): PersonalLibrarySnapshot {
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

export default function ContentLibrary() {
    const t = useTranslations("library");
    const status = useAuthStore((state) => state.status);
    const systemKey = resolveDefaultSystemKey();

    const [library, setLibrary] = useState(emptyLibrary);
    const [campaigns, setCampaigns] = useState<CampaignSummary[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState<string | null>(null);
    const [forkNotice, setForkNotice] = useState<string | null>(null);

    const [encounterName, setEncounterName] = useState("");
    const [encounterKind, setEncounterKind] =
        useState<LibraryEncounterKind>("combat");
    const [encounterSummary, setEncounterSummary] = useState("");
    const [arcName, setArcName] = useState("");
    const [arcSummary, setArcSummary] = useState("");

    const [editingEncounterId, setEditingEncounterId] = useState<string | null>(
        null
    );
    const [editEncounterName, setEditEncounterName] = useState("");
    const [editEncounterKind, setEditEncounterKind] =
        useState<LibraryEncounterKind>("combat");
    const [editEncounterSummary, setEditEncounterSummary] = useState("");

    const [editingArcId, setEditingArcId] = useState<string | null>(null);
    const [editArcName, setEditArcName] = useState("");
    const [editArcSummary, setEditArcSummary] = useState("");

    const [attachArcId, setAttachArcId] = useState<string | null>(null);
    const [attachEncounterId, setAttachEncounterId] = useState("");
    const [forkTargetById, setForkTargetById] = useState<Record<string, string>>(
        {}
    );

    const refresh = useCallback(async () => {
        const [nextLibrary, nextCampaigns] = await Promise.all([
            loadPersonalLibrary(),
            listCampaigns(),
        ]);
        setLibrary(nextLibrary);
        setCampaigns(nextCampaigns);
    }, []);

    useEffect(() => {
        if (status !== "authenticated") {
            setLoading(false);
            return;
        }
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
    }, [refresh, status]);

    const encounterById = useMemo(() => {
        const map = new Map<string, LibraryEncounterDef>();
        for (const encounter of library.encounters) {
            map.set(encounter.id, encounter);
        }
        return map;
    }, [library.encounters]);

    const memberIdsByArc = useMemo(() => {
        const map = new Map<string, string[]>();
        for (const arc of library.arcs) map.set(arc.id, []);
        const sorted = [...library.members].sort(
            (a, b) => a.position - b.position
        );
        for (const member of sorted) {
            map.get(member.arcDefId)?.push(member.encounterDefId);
        }
        return map;
    }, [library.arcs, library.members]);

    async function run(key: string, action: () => Promise<void>) {
        setBusy(key);
        setError(null);
        setForkNotice(null);
        try {
            await action();
            await refresh();
        } catch (cause) {
            setError(campaignErrorMessage(cause));
        } finally {
            setBusy(null);
        }
    }

    if (status !== "authenticated") {
        return (
            <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 px-4 py-8">
                <header className="flex flex-col gap-1">
                    <h1 className="font-serif text-3xl font-bold">{t("title")}</h1>
                    <p className="text-muted-foreground">{t("description")}</p>
                </header>
                <p className="text-sm text-muted-foreground">{t("signInPrompt")}</p>
                <AccountSyncSection />
            </div>
        );
    }

    if (loading) {
        return (
            <div className="mx-auto w-full max-w-3xl px-4 py-8">
                <p className="text-sm text-muted-foreground">{t("loading")}</p>
            </div>
        );
    }

    return (
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 py-8">
            <header className="flex flex-col gap-1">
                <h1 className="font-serif text-3xl font-bold">{t("title")}</h1>
                <p className="text-muted-foreground">{t("description")}</p>
            </header>

            {error ? (
                <p className="text-sm text-destructive" role="alert">
                    {error}
                </p>
            ) : null}
            {forkNotice ? (
                <p className="text-sm text-muted-foreground" role="status">
                    {forkNotice}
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
                        onSubmit={(event: FormEvent) => {
                            event.preventDefault();
                            const name = encounterName.trim();
                            if (!name) return;
                            void run("create-enc", async () => {
                                await createEncounterDef({
                                    name,
                                    kind: encounterKind,
                                    systemKey,
                                    summary: encounterSummary.trim() || null,
                                });
                                setEncounterName("");
                                setEncounterSummary("");
                                setEncounterKind("combat");
                            });
                        }}
                    >
                        <div className="flex flex-col gap-2">
                            <Label htmlFor="lib-enc-name">
                                {t("encounterName")}
                            </Label>
                            <Input
                                id="lib-enc-name"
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
                            <Label htmlFor="lib-enc-kind">
                                {t("encounterKind")}
                            </Label>
                            <select
                                id="lib-enc-kind"
                                className="h-10 rounded-md border bg-background px-3"
                                value={encounterKind}
                                onChange={(event) =>
                                    setEncounterKind(
                                        event.target
                                            .value as LibraryEncounterKind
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
                            <Label htmlFor="lib-enc-summary">{t("summary")}</Label>
                            <Input
                                id="lib-enc-summary"
                                value={encounterSummary}
                                onChange={(event) =>
                                    setEncounterSummary(event.target.value)
                                }
                                placeholder={t("summaryPlaceholder")}
                            />
                        </div>
                        <Button type="submit" disabled={busy === "create-enc"}>
                            {busy === "create-enc"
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
                    <form
                        className="flex flex-col gap-3"
                        onSubmit={(event: FormEvent) => {
                            event.preventDefault();
                            const name = arcName.trim();
                            if (!name) return;
                            void run("create-arc", async () => {
                                await createArcDef({
                                    name,
                                    systemKey,
                                    summary: arcSummary.trim() || null,
                                });
                                setArcName("");
                                setArcSummary("");
                            });
                        }}
                    >
                        <div className="flex flex-col gap-2">
                            <Label htmlFor="lib-arc-name">{t("arcName")}</Label>
                            <Input
                                id="lib-arc-name"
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
                            <Label htmlFor="lib-arc-summary">{t("summary")}</Label>
                            <Input
                                id="lib-arc-summary"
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

            <section className="flex flex-col gap-3">
                <h2 className="font-serif text-2xl font-semibold">
                    {t("encountersTitle")}
                </h2>
                {library.encounters.length === 0 ? (
                    <p className="text-sm text-muted-foreground">
                        {t("encountersEmpty")}
                    </p>
                ) : (
                    <ul className="flex flex-col gap-3">
                        {library.encounters.map((encounter) => (
                            <li key={encounter.id}>
                                <Card>
                                    <CardHeader>
                                        {editingEncounterId === encounter.id ? (
                                            <form
                                                className="flex flex-col gap-2"
                                                onSubmit={(event) => {
                                                    event.preventDefault();
                                                    void run(
                                                        `edit-enc:${encounter.id}`,
                                                        async () => {
                                                            await updateEncounterDef(
                                                                {
                                                                    encounterDefId:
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
                                                                .value as LibraryEncounterKind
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
                                            </>
                                        )}
                                    </CardHeader>
                                    {editingEncounterId ===
                                    encounter.id ? null : (
                                        <CardContent className="flex flex-col gap-3">
                                            <div className="flex flex-wrap gap-2">
                                                <Button
                                                    type="button"
                                                    size="sm"
                                                    variant="outline"
                                                    onClick={() => {
                                                        setEditingEncounterId(
                                                            encounter.id
                                                        );
                                                        setEditEncounterName(
                                                            encounter.name
                                                        );
                                                        setEditEncounterKind(
                                                            encounter.kind
                                                        );
                                                        setEditEncounterSummary(
                                                            encounter.summary ??
                                                                ""
                                                        );
                                                    }}
                                                >
                                                    {t("rename")}
                                                </Button>
                                                <Button
                                                    type="button"
                                                    size="sm"
                                                    variant="outline"
                                                    disabled={busy !== null}
                                                    onClick={() => {
                                                        if (
                                                            !window.confirm(
                                                                t(
                                                                    "deleteEncounterConfirm",
                                                                    {
                                                                        name: encounter.name,
                                                                    }
                                                                )
                                                            )
                                                        ) {
                                                            return;
                                                        }
                                                        void run(
                                                            `del-enc:${encounter.id}`,
                                                            () =>
                                                                softDeleteEncounterDef(
                                                                    encounter.id
                                                                )
                                                        );
                                                    }}
                                                >
                                                    {t("delete")}
                                                </Button>
                                            </div>
                                            <div className="flex flex-col gap-2 border-t pt-3">
                                                <Label
                                                    htmlFor={`fork-enc-${encounter.id}`}
                                                >
                                                    {t("addToCampaign")}
                                                </Label>
                                                <select
                                                    id={`fork-enc-${encounter.id}`}
                                                    className="h-10 rounded-md border bg-background px-3"
                                                    value={
                                                        forkTargetById[
                                                            encounter.id
                                                        ] ?? ""
                                                    }
                                                    onChange={(event) =>
                                                        setForkTargetById(
                                                            (prev) => ({
                                                                ...prev,
                                                                [encounter.id]:
                                                                    event.target
                                                                        .value,
                                                            })
                                                        )
                                                    }
                                                >
                                                    <option value="">
                                                        {t(
                                                            "campaignPlaceholder"
                                                        )}
                                                    </option>
                                                    {campaigns.map(
                                                        (campaign) => (
                                                            <option
                                                                key={
                                                                    campaign.id
                                                                }
                                                                value={
                                                                    campaign.id
                                                                }
                                                            >
                                                                {
                                                                    campaign.name
                                                                }
                                                            </option>
                                                        )
                                                    )}
                                                </select>
                                                <Button
                                                    type="button"
                                                    size="sm"
                                                    disabled={
                                                        !forkTargetById[
                                                            encounter.id
                                                        ] || busy !== null
                                                    }
                                                    onClick={() => {
                                                        const campaignId =
                                                            forkTargetById[
                                                                encounter.id
                                                            ];
                                                        if (!campaignId)
                                                            return;
                                                        void run(
                                                            `fork-enc:${encounter.id}`,
                                                            async () => {
                                                                await forkEncounterDefToCampaign(
                                                                    {
                                                                        campaignId,
                                                                        encounterDefId:
                                                                            encounter.id,
                                                                    }
                                                                );
                                                                const campaign =
                                                                    campaigns.find(
                                                                        (row) =>
                                                                            row.id ===
                                                                            campaignId
                                                                    );
                                                                setForkNotice(
                                                                    t(
                                                                        "forkedEncounter",
                                                                        {
                                                                            name: encounter.name,
                                                                            campaign:
                                                                                campaign?.name ??
                                                                                campaignId,
                                                                        }
                                                                    )
                                                                );
                                                            }
                                                        );
                                                    }}
                                                >
                                                    {t("fork")}
                                                </Button>
                                                {campaigns.length === 0 ? (
                                                    <p className="text-xs text-muted-foreground">
                                                        {t("noCampaigns")}{" "}
                                                        <Link
                                                            href="/campaigns"
                                                            className="underline"
                                                        >
                                                            {t(
                                                                "goToCampaigns"
                                                            )}
                                                        </Link>
                                                    </p>
                                                ) : null}
                                            </div>
                                        </CardContent>
                                    )}
                                </Card>
                            </li>
                        ))}
                    </ul>
                )}
            </section>

            <section className="flex flex-col gap-3">
                <h2 className="font-serif text-2xl font-semibold">
                    {t("arcsTitle")}
                </h2>
                {library.arcs.length === 0 ? (
                    <p className="text-sm text-muted-foreground">
                        {t("arcsEmpty")}
                    </p>
                ) : (
                    <ul className="flex flex-col gap-3">
                        {library.arcs.map((arc) => {
                            const memberIds =
                                memberIdsByArc.get(arc.id) ?? [];
                            const members = library.members
                                .filter((m) => m.arcDefId === arc.id)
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
                                                                await updateArcDef(
                                                                    {
                                                                        arcDefId:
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
                                                </>
                                            )}
                                        </CardHeader>
                                        <CardContent className="flex flex-col gap-3">
                                            {editingArcId === arc.id ? null : (
                                                <div className="flex flex-wrap gap-2">
                                                    <Button
                                                        type="button"
                                                        size="sm"
                                                        variant="outline"
                                                        onClick={() => {
                                                            setEditingArcId(
                                                                arc.id
                                                            );
                                                            setEditArcName(
                                                                arc.name
                                                            );
                                                            setEditArcSummary(
                                                                arc.summary ??
                                                                    ""
                                                            );
                                                        }}
                                                    >
                                                        {t("rename")}
                                                    </Button>
                                                    <Button
                                                        type="button"
                                                        size="sm"
                                                        variant="outline"
                                                        disabled={
                                                            busy !== null
                                                        }
                                                        onClick={() => {
                                                            if (
                                                                !window.confirm(
                                                                    t(
                                                                        "deleteArcConfirm",
                                                                        {
                                                                            name: arc.name,
                                                                        }
                                                                    )
                                                                )
                                                            ) {
                                                                return;
                                                            }
                                                            void run(
                                                                `del-arc:${arc.id}`,
                                                                () =>
                                                                    softDeleteArcDef(
                                                                        arc.id
                                                                    )
                                                            );
                                                        }}
                                                    >
                                                        {t("delete")}
                                                    </Button>
                                                </div>
                                            )}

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
                                                                    member.encounterDefId
                                                                );
                                                            if (!encounter)
                                                                return null;
                                                            return (
                                                                <li
                                                                    key={`${member.arcDefId}:${member.encounterDefId}`}
                                                                    className="flex flex-col gap-2 rounded-md border p-3"
                                                                >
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
                                                                        </p>
                                                                    </div>
                                                                    <div className="flex flex-wrap gap-2">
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
                                                                                        setArcDefMembers(
                                                                                            {
                                                                                                arcDefId:
                                                                                                    arc.id,
                                                                                                encounterDefIds:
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
                                                                                        setArcDefMembers(
                                                                                            {
                                                                                                arcDefId:
                                                                                                    arc.id,
                                                                                                encounterDefIds:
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
                                                                                    `remove:${arc.id}`,
                                                                                    () =>
                                                                                        setArcDefMembers(
                                                                                            {
                                                                                                arcDefId:
                                                                                                    arc.id,
                                                                                                encounterDefIds:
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
                                                                await setArcDefMembers(
                                                                    {
                                                                        arcDefId:
                                                                            arc.id,
                                                                        encounterDefIds:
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
                                                        htmlFor={`attach-lib-${arc.id}`}
                                                    >
                                                        {t("attachExisting")}
                                                    </Label>
                                                    <select
                                                        id={`attach-lib-${arc.id}`}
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
                                                        {library.encounters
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

                                            <div className="flex flex-col gap-2 border-t pt-3">
                                                <Label
                                                    htmlFor={`fork-arc-${arc.id}`}
                                                >
                                                    {t("addToCampaign")}
                                                </Label>
                                                <select
                                                    id={`fork-arc-${arc.id}`}
                                                    className="h-10 rounded-md border bg-background px-3"
                                                    value={
                                                        forkTargetById[
                                                            arc.id
                                                        ] ?? ""
                                                    }
                                                    onChange={(event) =>
                                                        setForkTargetById(
                                                            (prev) => ({
                                                                ...prev,
                                                                [arc.id]:
                                                                    event.target
                                                                        .value,
                                                            })
                                                        )
                                                    }
                                                >
                                                    <option value="">
                                                        {t(
                                                            "campaignPlaceholder"
                                                        )}
                                                    </option>
                                                    {campaigns.map(
                                                        (campaign) => (
                                                            <option
                                                                key={
                                                                    campaign.id
                                                                }
                                                                value={
                                                                    campaign.id
                                                                }
                                                            >
                                                                {
                                                                    campaign.name
                                                                }
                                                            </option>
                                                        )
                                                    )}
                                                </select>
                                                <Button
                                                    type="button"
                                                    size="sm"
                                                    disabled={
                                                        !forkTargetById[
                                                            arc.id
                                                        ] || busy !== null
                                                    }
                                                    onClick={() => {
                                                        const campaignId =
                                                            forkTargetById[
                                                                arc.id
                                                            ];
                                                        if (!campaignId)
                                                            return;
                                                        void run(
                                                            `fork-arc:${arc.id}`,
                                                            async () => {
                                                                await forkArcDefToCampaign(
                                                                    {
                                                                        campaignId,
                                                                        arcDefId:
                                                                            arc.id,
                                                                    }
                                                                );
                                                                const campaign =
                                                                    campaigns.find(
                                                                        (row) =>
                                                                            row.id ===
                                                                            campaignId
                                                                    );
                                                                setForkNotice(
                                                                    t(
                                                                        "forkedArc",
                                                                        {
                                                                            name: arc.name,
                                                                            campaign:
                                                                                campaign?.name ??
                                                                                campaignId,
                                                                        }
                                                                    )
                                                                );
                                                            }
                                                        );
                                                    }}
                                                >
                                                    {t("fork")}
                                                </Button>
                                            </div>
                                        </CardContent>
                                    </Card>
                                </li>
                            );
                        })}
                    </ul>
                )}
            </section>
        </div>
    );
}
