"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { HitPointsControl } from "@/components/characters/HitPointsControl";
import {
    SheetAccessProvider,
    type SheetAccess,
} from "@/components/characters/PlayerSheet/SheetAccess";
import { localizeUserFacingError } from "@/lib/campaigns/userFacingError";
import { loadCampaignShelf } from "@/lib/campaigns/shelfApi";
import type { ShelfEncounter } from "@/lib/campaigns/shelfTypes";
import { setActivePlayStamp } from "@/lib/play/activePlay";
import CampaignPlayLayout from "@/components/campaigns/CampaignPlayLayout";
import CampaignShelf from "@/components/campaigns/CampaignShelf";
import EncounterPreviewCard from "@/components/campaigns/EncounterPreviewCard";
import GuideRestPanel from "@/components/campaigns/GuideRestPanel";
import SessionAgenda from "@/components/campaigns/SessionAgenda";
import {
    addEncounterCombatant,
    addEncounterParticipant,
    advanceEncounterTurn,
    appendPlaySessionRunLog,
    closePlayEncounter,
    closePlaySession,
    defeatEncounterCombatant,
    isCharacterAlreadyInOpenEncounterError,
    loadPlayTable,
    moveEncounterParticipant,
    openPlayEncounter,
    openPlaySession,
    removeEncounterCombatant,
    removeEncounterParticipant,
    reopenPlayEncounter,
    reopenPlaySession,
    restoreEncounterCombatant,
    rewindEncounterTurn,
    runPlanItem,
    setCombatantHp,
    setCombatantNote,
    setEncounterCombatantSecrets,
    setEncounterInitiative,
    setEncounterOrder,
    startEncounterTurns,
} from "@/lib/play/api";
import { withCombatantSuffix } from "@/lib/play/combatantName";
import {
    subscribePlayTable,
    type RealtimeConnectionStatus,
} from "@/lib/play/realtime";
import type {
    EncounterKind,
    PlayCombatant,
    PlayEncounter,
    PlayParticipant,
    PlayRoll,
    PlaySession,
    PlaySessionPlanItem,
    PlayTableSnapshot,
    PlayTurn,
    PlayTurnEntry,
} from "@/lib/play/types";
import {
    selectStoredCharacter,
    useCharacterStore,
} from "@/store/useCharacterStore";

const KINDS: EncounterKind[] = ["combat", "social", "exploration", "other"];

function connectionLabel(
    t: ReturnType<typeof useTranslations<"play">>,
    status: RealtimeConnectionStatus
): string {
    if (status === "connected") return t("connectionConnected");
    if (status === "error") return t("connectionError");
    if (status === "closed") return t("connectionClosed");
    return t("connectionConnecting");
}

function todayInputValue(): string {
    const now = new Date();
    const local = new Date(now.getTime() - now.getTimezoneOffset() * 60_000);
    return local.toISOString().slice(0, 10);
}

function formatDay(value: string, locale: string): string {
    const parsed = new Date(`${value}T00:00:00Z`);
    if (Number.isNaN(parsed.getTime())) return value;
    return new Intl.DateTimeFormat(locale, {
        dateStyle: "medium",
        timeZone: "UTC",
    }).format(parsed);
}

function kindLabel(
    t: ReturnType<typeof useTranslations<"play">>,
    kind: EncounterKind
): string {
    if (kind === "combat") return t("kindCombat");
    if (kind === "social") return t("kindSocial");
    if (kind === "exploration") return t("kindExploration");
    return t("kindOther");
}

type PlayTableProps = {
    campaignId: string;
    systemKey: string;
    rosterSessionId: string;
    canRunTable: boolean;
    selfUserId: string;
    selfCharacterIds: string[];
    /** Characters currently seated at the roster, so the guide can return one. */
    rosterSeats: { characterId: string; label: string; userId?: string }[];
    /** User ids currently present on the campaign Realtime channel. */
    presentUserIds?: ReadonlySet<string> | string[];
};

export default function PlayTable(props: PlayTableProps) {
    const t = useTranslations("play");
    const locale = useLocale();
    const [snapshot, setSnapshot] = useState<PlayTableSnapshot | null>(null);
    const [focusedEncounterId, setFocusedEncounterId] = useState<string | null>(
        null
    );
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState<string | null>(null);
    const [confirmClose, setConfirmClose] = useState(false);
    const [preview, setPreview] = useState<{
        encounter: ShelfEncounter;
        campaignArcId: string | null;
    } | null>(null);
    const [arcNames, setArcNames] = useState<Record<string, string>>({});
    const [connectionStatus, setConnectionStatus] =
        useState<RealtimeConnectionStatus>("connecting");

    const viewerCharacterId = props.canRunTable
        ? null
        : (props.selfCharacterIds[0] ?? null);

    const presentIds = useMemo(() => {
        if (!props.presentUserIds) return new Set<string>();
        return props.presentUserIds instanceof Set
            ? props.presentUserIds
            : new Set(props.presentUserIds);
    }, [props.presentUserIds]);

    const refresh = useCallback(
        async (opts?: { focusEncounterId?: string | null }) => {
            const preferred =
                opts && "focusEncounterId" in opts
                    ? opts.focusEncounterId
                    : focusedEncounterId;
            const next = await loadPlayTable(
                props.campaignId,
                viewerCharacterId
                    ? {
                          focusEncounterId: preferred,
                          viewerCharacterId,
                      }
                    : { focusEncounterId: preferred }
            );
            setSnapshot(next);
            setFocusedEncounterId(next.openEncounter?.id ?? null);
            if (!next.openSession) setPreview(null);
            if (next.openSession) {
                setActivePlayStamp({
                    campaignId: props.campaignId,
                    rosterSessionId: props.rosterSessionId,
                    playSessionId: next.openSession.id,
                    playEncounterId: next.openEncounter?.id ?? null,
                });
            } else {
                setActivePlayStamp(null);
            }
        },
        [
            focusedEncounterId,
            props.campaignId,
            props.rosterSessionId,
            viewerCharacterId,
        ]
    );

    function playError(cause: unknown): string {
        return localizeUserFacingError(cause, (key) => t(key));
    }

    useEffect(() => {
        let cancelled = false;
        refresh().catch((cause) => {
            if (!cancelled) setError(playError(cause));
        });
        return () => {
            cancelled = true;
            setActivePlayStamp(null);
        };
        // Initial load / campaign change only; focus changes call refresh explicitly.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [props.campaignId, props.rosterSessionId, viewerCharacterId]);

    useEffect(() => {
        if (!props.canRunTable) {
            setArcNames({});
            return;
        }
        let cancelled = false;
        void loadCampaignShelf(props.campaignId)
            .then((shelf) => {
                if (cancelled) return;
                const next: Record<string, string> = {};
                for (const arc of shelf.arcs) next[arc.id] = arc.name;
                setArcNames(next);
            })
            .catch(() => {
                if (!cancelled) setArcNames({});
            });
        return () => {
            cancelled = true;
        };
    }, [props.campaignId, props.canRunTable]);

    useEffect(() => {
        return subscribePlayTable({
            campaignId: props.campaignId,
            playSessionId: snapshot?.openSession?.id ?? null,
            encounterId: snapshot?.openEncounter?.id ?? null,
            onChange: () => {
                refresh().catch((cause) => setError(playError(cause)));
            },
            onStatusChange: setConnectionStatus,
        }).dispose;
    }, [
        props.campaignId,
        refresh,
        snapshot?.openEncounter?.id,
        snapshot?.openSession?.id,
    ]);

    async function run(
        key: string,
        action: () => Promise<void | string | null | undefined>
    ) {
        setBusy(key);
        setError(null);
        try {
            const focus = await action();
            if (typeof focus === "string") {
                await refresh({ focusEncounterId: focus });
            } else {
                await refresh();
            }
        } catch (cause) {
            setError(playError(cause));
        } finally {
            setBusy(null);
        }
    }

    const openSession = snapshot?.openSession ?? null;
    const openEncounter = snapshot?.openEncounter ?? null;
    const openEncounters = snapshot?.openEncounters ?? [];
    const focusedRolls = (snapshot?.sessionRolls ?? []).filter(
        (roll) =>
            !openEncounter ||
            roll.playEncounterId === null ||
            roll.playEncounterId === openEncounter.id
    );

    const revealedNames = new Set(
        (snapshot?.runLog ?? []).map((entry) => entry.name)
    );
    const closedThisSession = (snapshot?.encounters ?? []).filter(
        (encounter) =>
            encounter.status === "closed" && !revealedNames.has(encounter.name)
    );
    const revealedArcIds = new Set<string>();
    for (const encounter of snapshot?.encounters ?? []) {
        if (
            encounter.campaignArcId &&
            (encounter.status === "open" || encounter.status === "closed")
        ) {
            revealedArcIds.add(encounter.campaignArcId);
        }
    }
    for (const entry of snapshot?.runLog ?? []) {
        if (entry.campaignArcId) revealedArcIds.add(entry.campaignArcId);
    }

    function startPreview(
        encounter: ShelfEncounter,
        campaignArcId: string | null
    ) {
        setPreview({ encounter, campaignArcId });
    }

    function previewPlanItem(item: PlaySessionPlanItem) {
        startPreview(
            {
                id: item.campaignEncounterId,
                campaignId: props.campaignId,
                name: item.name,
                kind: item.kind,
                summary: null,
                systemKey: props.systemKey,
            },
            item.campaignArcId
        );
    }

    const selfCharacterId = props.selfCharacterIds[0] ?? null;
    const playerInFocusedEncounter = Boolean(
        selfCharacterId &&
            (snapshot?.participants ?? []).some(
                (row) => row.characterId === selfCharacterId
            )
    );
    const showPlayerNow =
        Boolean(openEncounter) &&
        (props.canRunTable || playerInFocusedEncounter);

    return (
        <div data-testid="play-table">
            <CampaignPlayLayout
                rail={
                    <>
                        {selfCharacterId ? (
                            <Button asChild variant="secondary">
                                <Link
                                    href={`/campaigns/${props.campaignId}/characters/${selfCharacterId}`}
                                >
                                    {t("yourSheet")}
                                </Link>
                            </Button>
                        ) : null}

                        {props.rosterSeats.length > 0 ? (
                            <Card>
                                <CardHeader>
                                    <CardTitle className="font-serif text-xl">
                                        {t("partyTitle")}
                                    </CardTitle>
                                </CardHeader>
                                <CardContent>
                                    <ul className="flex flex-col gap-2 text-sm">
                                        {props.rosterSeats.map((seat) => {
                                            const here = seat.userId
                                                ? presentIds.has(seat.userId)
                                                : false;
                                            return (
                                                <li
                                                    key={`${seat.userId ?? "seat"}:${seat.characterId}`}
                                                    className="flex items-center gap-2"
                                                >
                                                    <span
                                                        className={
                                                            here
                                                                ? "size-2.5 rounded-full bg-emerald-500"
                                                                : "size-2.5 rounded-full bg-muted-foreground/40"
                                                        }
                                                        aria-label={
                                                            here
                                                                ? t("seatPresent")
                                                                : t("seatAway")
                                                        }
                                                    />
                                                    <span>{seat.label}</span>
                                                </li>
                                            );
                                        })}
                                    </ul>
                                </CardContent>
                            </Card>
                        ) : null}

                        {showPlayerNow && openEncounter ? (
                            <Card>
                                <CardHeader>
                                    <CardTitle className="font-serif text-xl">
                                        {t("nowTitle")}
                                    </CardTitle>
                                    <CardDescription>
                                        {openEncounter.name}
                                        {openEncounter.campaignArcId &&
                                        (props.canRunTable ||
                                            revealedArcIds.has(
                                                openEncounter.campaignArcId
                                            )) &&
                                        arcNames[openEncounter.campaignArcId]
                                            ? ` · ${arcNames[openEncounter.campaignArcId]}`
                                            : ""}
                                    </CardDescription>
                                </CardHeader>
                            </Card>
                        ) : null}

                        {!props.canRunTable &&
                        !openSession &&
                        closedThisSession.length === 0 &&
                        !showPlayerNow ? (
                            <p className="text-sm text-muted-foreground">
                                {t("revealedEmpty")}
                            </p>
                        ) : null}

                        {openSession ? (
                            <SessionAgenda
                                campaignId={props.campaignId}
                                systemKey={props.systemKey}
                                playSessionId={openSession.id}
                                canRunTable={props.canRunTable}
                                planItems={snapshot?.planItems ?? []}
                                runLog={snapshot?.runLog ?? []}
                                busy={busy}
                                onBusy={setBusy}
                                onError={(message) => setError(message)}
                                onRefresh={() => refresh()}
                                onRanEncounter={(playEncounterId) => {
                                    setPreview(null);
                                    setFocusedEncounterId(playEncounterId);
                                }}
                                onPreview={
                                    props.canRunTable
                                        ? previewPlanItem
                                        : undefined
                                }
                            />
                        ) : null}

                        {!props.canRunTable && closedThisSession.length > 0 ? (
                            <Card>
                                <CardHeader>
                                    <CardTitle className="font-serif text-xl">
                                        {t("revealedTitle")}
                                    </CardTitle>
                                </CardHeader>
                                <CardContent>
                                    <ol className="flex flex-col gap-2 text-sm">
                                        {closedThisSession.map((encounter) => (
                                            <li key={encounter.id}>
                                                {encounter.name}{" "}
                                                <span className="text-muted-foreground">
                                                    (
                                                    {kindLabel(
                                                        t,
                                                        encounter.kind
                                                    )}
                                                    )
                                                </span>
                                            </li>
                                        ))}
                                    </ol>
                                </CardContent>
                            </Card>
                        ) : null}

                        {props.canRunTable ? (
                            <CampaignShelf
                                campaignId={props.campaignId}
                                systemKey={props.systemKey}
                                onPreview={startPreview}
                            />
                        ) : null}
                    </>
                }
                stage={
                    <>
                        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                            <p
                                className="text-sm text-muted-foreground"
                                data-testid="play-connection-status"
                            >
                                {connectionLabel(t, connectionStatus)}
                            </p>
                            <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                disabled={busy === "refresh"}
                                onClick={() =>
                                    void run("refresh", async () => {
                                        await refresh();
                                    })
                                }
                            >
                                {t("refreshTable")}
                            </Button>
                        </div>

                        <SessionCard
                            t={t}
                            locale={locale}
                            canRunTable={props.canRunTable}
                            openSession={openSession}
                            history={(snapshot?.sessions ?? []).filter(
                                (session) => session.status === "closed"
                            )}
                            openEncounters={openEncounters}
                            confirmClose={confirmClose}
                            busy={busy}
                            onAskClose={() => {
                                if (openEncounters.length > 0) {
                                    setConfirmClose(true);
                                    return;
                                }
                                if (openSession) {
                                    void run("close-session", () =>
                                        closePlaySession(openSession.id)
                                    );
                                }
                            }}
                            onCancelClose={() => setConfirmClose(false)}
                            onClose={() => {
                                if (!openSession) return;
                                setConfirmClose(false);
                                void run("close-session", () =>
                                    closePlaySession(openSession.id)
                                );
                            }}
                            onOpen={(name, playedOn) =>
                                void run("open-session", () =>
                                    openPlaySession(
                                        props.campaignId,
                                        name,
                                        playedOn
                                    ).then(() => undefined)
                                )
                            }
                            onReopen={(playSessionId) =>
                                void run("reopen-session", () =>
                                    reopenPlaySession(playSessionId)
                                )
                            }
                        />

                        {openSession && props.canRunTable ? (
                            <GuideRestPanel
                                rosterSeats={props.rosterSeats}
                                busy={busy}
                                onBusy={setBusy}
                                onError={(message) => setError(message)}
                            />
                        ) : null}

                        {preview && props.canRunTable ? (
                            <EncounterPreviewCard
                                encounter={preview.encounter}
                                sessionOpen={Boolean(openSession)}
                                busy={busy !== null}
                                onClose={() => setPreview(null)}
                                onRun={() => {
                                    if (!openSession) return;
                                    const current = preview;
                                    void run("preview-run", async () => {
                                        const planned = (
                                            snapshot?.planItems ?? []
                                        ).find(
                                            (item) =>
                                                item.campaignEncounterId ===
                                                current.encounter.id
                                        );
                                        const playEncounterId = planned
                                            ? await runPlanItem({
                                                  playSessionId:
                                                      openSession.id,
                                                  item: planned,
                                                  remainingItems:
                                                      snapshot?.planItems ??
                                                      [],
                                              })
                                            : await openPlayEncounter(
                                                  openSession.id,
                                                  current.encounter.name,
                                                  current.encounter.kind,
                                                  {
                                                      campaignEncounterId:
                                                          current.encounter
                                                              .id,
                                                      campaignArcId:
                                                          current.campaignArcId,
                                                  }
                                              );
                                        setPreview(null);
                                        return playEncounterId;
                                    });
                                }}
                            />
                        ) : openSession ? (
                            <EncounterCard
                                t={t}
                    canRunTable={props.canRunTable}
                    selfUserId={props.selfUserId}
                    selfCharacterIds={props.selfCharacterIds}
                    rosterSeats={props.rosterSeats}
                    openEncounters={openEncounters}
                    encounter={openEncounter}
                    past={(snapshot?.encounters ?? []).filter(
                        (encounter) => encounter.status === "closed"
                    )}
                    participants={snapshot?.participants ?? []}
                    combatants={snapshot?.combatants ?? []}
                    turns={snapshot?.turns ?? []}
                    rolls={focusedRolls}
                    busy={busy}
                    onFocus={(encounterId) => {
                        setFocusedEncounterId(encounterId);
                        void refresh({ focusEncounterId: encounterId }).catch(
                            (cause) => setError(playError(cause))
                        );
                    }}
                    onOpen={(name, kind) =>
                        void run("open-encounter", () =>
                            openPlayEncounter(openSession.id, name, kind)
                        )
                    }
                    onClose={() => {
                        if (!openEncounter || !openSession) return;
                        if (!window.confirm(t("closeEncounterConfirm"))) {
                            return;
                        }
                        const bridged = openEncounter;
                        void run("close-encounter", async () => {
                            await closePlayEncounter(bridged.id);
                            if (bridged.campaignEncounterId) {
                                await appendPlaySessionRunLog({
                                    playSessionId: openSession.id,
                                    name: bridged.name,
                                    kind: bridged.kind,
                                    playEncounterId: bridged.id,
                                    campaignEncounterId:
                                        bridged.campaignEncounterId,
                                    campaignArcId: bridged.campaignArcId,
                                });
                            }
                        });
                    }}
                    onReopenEncounter={(encounterId) =>
                        void run("reopen-encounter", () =>
                            reopenPlayEncounter(encounterId).then(
                                () => encounterId
                            )
                        )
                    }
                    onRemoveParticipant={(characterId) => {
                        if (!openEncounter) return;
                        if (!window.confirm(t("removeParticipantConfirm"))) {
                            return;
                        }
                        void run(`remove:${characterId}`, () =>
                            removeEncounterParticipant(openEncounter.id, characterId)
                        );
                    }}
                    onReturnParticipant={(characterId) => {
                        if (!openEncounter) return;
                        void run(`add:${characterId}`, async () => {
                            try {
                                await addEncounterParticipant(
                                    openEncounter.id,
                                    characterId
                                );
                            } catch (cause) {
                                if (
                                    !isCharacterAlreadyInOpenEncounterError(cause)
                                ) {
                                    throw cause;
                                }
                                const label =
                                    props.rosterSeats.find(
                                        (seat) => seat.characterId === characterId
                                    )?.label ?? characterId;
                                if (
                                    !window.confirm(
                                        t("characterAlreadyInOpenEncounter") +
                                            "\n" +
                                            t("moveParticipantConfirm", {
                                                name: label,
                                                target: openEncounter.name,
                                            })
                                    )
                                ) {
                                    return;
                                }
                                await moveEncounterParticipant(
                                    openEncounter.id,
                                    characterId
                                );
                            }
                        });
                    }}
                    onMoveParticipant={(characterId, targetEncounterId) => {
                        const target = openEncounters.find(
                            (row) => row.id === targetEncounterId
                        );
                        if (!target) return;
                        const label =
                            props.rosterSeats.find(
                                (seat) => seat.characterId === characterId
                            )?.label ?? characterId;
                        if (
                            !window.confirm(
                                t("moveParticipantConfirm", {
                                    name: label,
                                    target: target.name,
                                })
                            )
                        ) {
                            return;
                        }
                        void run(`move:${characterId}`, () =>
                            moveEncounterParticipant(targetEncounterId, characterId)
                        );
                    }}
                    onAddCombatant={(name, maxHp, note) => {
                        if (!openEncounter) return;
                        void run("combatant", () =>
                            addEncounterCombatant(
                                openEncounter.id,
                                name,
                                maxHp,
                                note
                            )
                        );
                    }}
                    onHp={(combatantId, hp) =>
                        void run(`hp:${combatantId}`, () =>
                            setCombatantHp(combatantId, hp)
                        )
                    }
                    onNote={(combatantId, note) =>
                        void run(`note:${combatantId}`, () =>
                            setCombatantNote(combatantId, note)
                        )
                    }
                    onDefeat={(combatantId) => {
                        if (!window.confirm(t("defeatCombatantConfirm"))) {
                            return;
                        }
                        void run(`defeat:${combatantId}`, () =>
                            defeatEncounterCombatant(combatantId)
                        );
                    }}
                    onRemoveCombatant={(combatantId) => {
                        if (!window.confirm(t("removeCombatantConfirm"))) {
                            return;
                        }
                        void run(`remove-foe:${combatantId}`, () =>
                            removeEncounterCombatant(combatantId)
                        );
                    }}
                    onRestoreCombatant={(combatantId) =>
                        void run(`restore-foe:${combatantId}`, () =>
                            restoreEncounterCombatant(combatantId)
                        )
                    }
                    onOrder={(entries) => {
                        if (!openEncounter) return;
                        void run("order", () =>
                            setEncounterOrder(openEncounter.id, entries)
                        );
                    }}
                    onSecrets={(secrets) => {
                        if (!openEncounter) return;
                        void run("secrets", () =>
                            setEncounterCombatantSecrets(openEncounter.id, secrets)
                        );
                    }}
                    onInitiative={(entries) => {
                        if (!openEncounter) return;
                        void run("initiative", () =>
                            setEncounterInitiative(openEncounter.id, entries)
                        );
                    }}
                    onApplyInitiativeOrder={() => {
                        if (!openEncounter || !snapshot) return;
                        const people = snapshot.participants.map((row) => ({
                            kind: "character" as const,
                            id: row.characterId,
                            initiative: row.initiative,
                        }));
                        const foes = snapshot.combatants
                            .filter((foe) => foe.status !== "removed")
                            .map((foe) => ({
                                kind: "combatant" as const,
                                id: foe.id,
                                initiative: foe.initiative,
                            }));
                        const sorted = [...people, ...foes].sort((a, b) => {
                            const left = a.initiative ?? Number.NEGATIVE_INFINITY;
                            const right = b.initiative ?? Number.NEGATIVE_INFINITY;
                            return right - left;
                        });
                        void run("order", () =>
                            setEncounterOrder(
                                openEncounter.id,
                                sorted.map((entry) => ({
                                    kind: entry.kind,
                                    id: entry.id,
                                }))
                            )
                        );
                    }}
                    onStart={() => {
                        if (!openEncounter) return;
                        void run("start", () => startEncounterTurns(openEncounter.id));
                    }}
                    onAdvance={() => {
                        if (!openEncounter) return;
                        void run("advance", () =>
                            advanceEncounterTurn(openEncounter.id)
                        );
                    }}
                    onRewind={() => {
                        if (!openEncounter) return;
                        void run("rewind", () => rewindEncounterTurn(openEncounter.id));
                    }}
                            />
                        ) : null}

                        {error ? (
                            <p className="text-sm text-destructive" role="alert">
                                {error}
                            </p>
                        ) : null}
                    </>
                }
            />
        </div>
    );
}

function SessionCard({
    t,
    locale,
    canRunTable,
    openSession,
    history,
    openEncounters,
    confirmClose,
    busy,
    onAskClose,
    onCancelClose,
    onClose,
    onOpen,
    onReopen,
}: {
    t: ReturnType<typeof useTranslations<"play">>;
    locale: string;
    canRunTable: boolean;
    openSession: PlaySession | null;
    history: PlaySession[];
    openEncounters: PlayEncounter[];
    confirmClose: boolean;
    busy: string | null;
    onAskClose: () => void;
    onCancelClose: () => void;
    onClose: () => void;
    onOpen: (name: string, playedOn: string) => void;
    onReopen: (playSessionId: string) => void;
}) {
    const cancel = useTranslations("common");
    const [name, setName] = useState("");
    const [playedOn, setPlayedOn] = useState(todayInputValue);
    const openNames = openEncounters.map((encounter) => encounter.name).join(", ");

    return (
        <Card data-testid="play-session-card">
            <CardHeader>
                <CardTitle className="font-serif text-2xl">{t("sessionTitle")}</CardTitle>
                <CardDescription>
                    {openSession
                        ? `${openSession.name} · ${formatDay(openSession.playedOn, locale)}`
                        : t("sessionClosed")}
                </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
                {openSession && canRunTable ? (
                    <div className="flex flex-col gap-2">
                        {confirmClose && openEncounters.length === 1 ? (
                            <p className="text-sm">
                                {t("closeSessionConfirm", {
                                    name: openEncounters[0]!.name,
                                })}
                            </p>
                        ) : null}
                        {confirmClose && openEncounters.length > 1 ? (
                            <p className="text-sm">
                                {t("closeSessionConfirmMany", {
                                    count: openEncounters.length,
                                    names: openNames,
                                })}
                            </p>
                        ) : null}
                        <div className="flex flex-wrap gap-2">
                            <Button
                                type="button"
                                variant="outline"
                                disabled={busy === "close-session"}
                                onClick={confirmClose ? onClose : onAskClose}
                            >
                                {busy === "close-session"
                                    ? t("closingSession")
                                    : confirmClose
                                      ? t("confirmClose")
                                      : t("closeSession")}
                            </Button>
                            {confirmClose ? (
                                <Button
                                    type="button"
                                    variant="ghost"
                                    onClick={onCancelClose}
                                >
                                    {cancel("cancel")}
                                </Button>
                            ) : null}
                        </div>
                    </div>
                ) : null}
                {!openSession && canRunTable ? (
                    <form
                        className="flex flex-col gap-3"
                        onSubmit={(event) => {
                            event.preventDefault();
                            if (!name.trim()) return;
                            onOpen(name.trim(), playedOn);
                        }}
                    >
                        <label className="flex flex-col gap-1 text-sm">
                            {t("sessionName")}
                            <Input
                                value={name}
                                onChange={(event) => setName(event.target.value)}
                                placeholder={t("sessionNamePlaceholder")}
                                required
                            />
                        </label>
                        <label className="flex flex-col gap-1 text-sm">
                            {t("sessionDate")}
                            <Input
                                type="date"
                                value={playedOn}
                                onChange={(event) => setPlayedOn(event.target.value)}
                                required
                            />
                        </label>
                        <Button type="submit" disabled={busy === "open-session"}>
                            {busy === "open-session"
                                ? t("openingSession")
                                : t("openSession")}
                        </Button>
                    </form>
                ) : null}
                {history.length > 0 ? (
                    <div className="flex flex-col gap-1">
                        <p className="text-sm text-muted-foreground">{t("history")}</p>
                        <ul className="flex flex-col gap-2 text-sm">
                            {history.map((session) => (
                                <li
                                    key={session.id}
                                    className="flex flex-wrap items-center gap-2"
                                >
                                    <span>
                                        {session.name} ·{" "}
                                        {formatDay(session.playedOn, locale)}
                                    </span>
                                    {canRunTable && !openSession ? (
                                        <Button
                                            type="button"
                                            size="sm"
                                            variant="outline"
                                            disabled={busy === "reopen-session"}
                                            onClick={() => onReopen(session.id)}
                                        >
                                            {t("reopenSession")}
                                        </Button>
                                    ) : null}
                                </li>
                            ))}
                        </ul>
                    </div>
                ) : null}
            </CardContent>
        </Card>
    );
}

function EncounterCard(props: {
    t: ReturnType<typeof useTranslations<"play">>;
    canRunTable: boolean;
    selfUserId: string;
    selfCharacterIds: string[];
    rosterSeats: { characterId: string; label: string }[];
    openEncounters: PlayEncounter[];
    encounter: PlayEncounter | null;
    past: PlayEncounter[];
    participants: PlayParticipant[];
    combatants: PlayCombatant[];
    turns: PlayTurn[];
    rolls: PlayRoll[];
    busy: string | null;
    onFocus: (encounterId: string) => void;
    onOpen: (name: string, kind: EncounterKind) => void;
    onClose: () => void;
    onReopenEncounter: (encounterId: string) => void;
    onRemoveParticipant: (characterId: string) => void;
    onReturnParticipant: (characterId: string) => void;
    onMoveParticipant: (characterId: string, targetEncounterId: string) => void;
    onAddCombatant: (name: string, maxHp: number, note: string) => void;
    onHp: (combatantId: string, hp: number) => void;
    onNote: (combatantId: string, note: string) => void;
    onDefeat: (combatantId: string) => void;
    onRemoveCombatant: (combatantId: string) => void;
    onRestoreCombatant: (combatantId: string) => void;
    onOrder: (entries: PlayTurnEntry[]) => void;
    onSecrets: (secrets: boolean) => void;
    onInitiative: (
        entries: {
            kind: "character" | "combatant";
            id: string;
            initiative: number | null;
        }[]
    ) => void;
    onApplyInitiativeOrder: () => void;
    onStart: () => void;
    onAdvance: () => void;
    onRewind: () => void;
}) {
    const { t, encounter, canRunTable } = props;
    const [name, setName] = useState("");
    const [kind, setKind] = useState<EncounterKind>("combat");
    const [foeName, setFoeName] = useState("");
    const [foeHp, setFoeHp] = useState("10");
    const [foeNote, setFoeNote] = useState("");
    const [moveTargetByCharacter, setMoveTargetByCharacter] = useState<
        Record<string, string>
    >({});
    const [draftInitiative, setDraftInitiative] = useState<Record<string, string>>(
        {}
    );
    const otherOpenEncounters = props.openEncounters.filter(
        (row) => row.id !== encounter?.id
    );
    const characters = useCharacterStore((state) => state.characters);
    const tableCharacters = useCharacterStore((state) => state.tableCharacters);
    const owners = useCharacterStore((state) => state.characterOwners);

    const visibleFoes = props.combatants.filter((foe) => foe.status !== "removed");
    const removedFoes = props.combatants.filter((foe) => foe.status === "removed");
    const seatedOutside = props.selfCharacterIds.filter(
        (id) => !props.participants.some((row) => row.characterId === id)
    );
    const missingFromEncounter = props.rosterSeats.filter(
        (seat) =>
            !props.participants.some((row) => row.characterId === seat.characterId)
    );

    const order = useMemo(
        () =>
            buildOrder(
                props.turns,
                props.participants,
                visibleFoes,
                (id) =>
                    selectStoredCharacter({ characters, tableCharacters }, id)?.name ??
                    id
            ),
        [characters, props.participants, props.turns, tableCharacters, visibleFoes]
    );

    const showOrder = Boolean(encounter && (canRunTable || encounter.turnState === "running"));
    const acting =
        encounter?.turnState === "running"
            ? order.find((entry) => entry.position === encounter.turnIndex) ?? null
            : null;
    const upcoming = acting
        ? order.find((entry) => entry.position > acting.position && entry.canAct) ??
          order.find((entry) => entry.canAct && entry.position !== acting.position) ??
          null
        : null;

    const rollActorName = (roll: PlayRoll) => {
        if (roll.characterId) {
            const stored = selectStoredCharacter(
                { characters, tableCharacters },
                roll.characterId
            );
            if (stored?.name) return stored.name;
            const seat = props.rosterSeats.find(
                (row) => row.characterId === roll.characterId
            );
            if (seat?.label) return seat.label;
        }
        return t("feedTableActor");
    };

    const initiativeSeed = useMemo(() => {
        const people = props.participants
            .map(
                (row) =>
                    `character:${row.characterId}=${
                        row.initiative === null ? "" : String(row.initiative)
                    }`
            )
            .join("|");
        const foes = visibleFoes
            .map(
                (foe) =>
                    `combatant:${foe.id}=${
                        foe.initiative === null ? "" : String(foe.initiative)
                    }`
            )
            .join("|");
        return `${people}||${foes}`;
    }, [props.participants, visibleFoes]);

    useEffect(() => {
        const next: Record<string, string> = {};
        for (const row of props.participants) {
            next[`character:${row.characterId}`] =
                row.initiative === null ? "" : String(row.initiative);
        }
        for (const foe of visibleFoes) {
            next[`combatant:${foe.id}`] =
                foe.initiative === null ? "" : String(foe.initiative);
        }
        setDraftInitiative(next);
        // Seed captures the initiative values we sync from the server.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [initiativeSeed]);

    function saveInitiativeDrafts() {
        const entries: {
            kind: "character" | "combatant";
            id: string;
            initiative: number | null;
        }[] = [];
        for (const row of props.participants) {
            const raw = draftInitiative[`character:${row.characterId}`] ?? "";
            const trimmed = raw.trim();
            entries.push({
                kind: "character",
                id: row.characterId,
                initiative: trimmed === "" ? null : Number(trimmed),
            });
        }
        for (const foe of visibleFoes) {
            const raw = draftInitiative[`combatant:${foe.id}`] ?? "";
            const trimmed = raw.trim();
            entries.push({
                kind: "combatant",
                id: foe.id,
                initiative: trimmed === "" ? null : Number(trimmed),
            });
        }
        if (
            entries.some(
                (entry) =>
                    entry.initiative !== null &&
                    !Number.isFinite(entry.initiative)
            )
        ) {
            return;
        }
        props.onInitiative(entries);
    }

    return (
        <Card data-testid="play-encounter-card">
            <CardHeader>
                <CardTitle className="font-serif text-2xl">
                    {t("encounterTitle")}
                </CardTitle>
                <CardDescription>
                    {encounter
                        ? `${encounter.name} · ${kindLabel(t, encounter.kind)}`
                        : t("encounterNone")}
                </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
                {props.openEncounters.length > 0 ? (
                    <div className="flex min-w-0 flex-col gap-2">
                        <p className="text-sm text-muted-foreground">
                            {t("openEncounters")}
                        </p>
                        <div
                            className="flex min-w-0 gap-2 overflow-x-auto pb-1"
                            role="tablist"
                            aria-label={t("openEncounters")}
                        >
                            {props.openEncounters.map((row) => {
                                const selected = row.id === encounter?.id;
                                return (
                                    <Button
                                        key={row.id}
                                        type="button"
                                        role="tab"
                                        aria-selected={selected}
                                        variant={selected ? "default" : "outline"}
                                        className="max-w-[14rem] shrink-0"
                                        onClick={() => props.onFocus(row.id)}
                                    >
                                        <span className="truncate">{row.name}</span>
                                        <span className="ml-2 shrink-0 text-xs opacity-80">
                                            {kindLabel(t, row.kind)}
                                        </span>
                                    </Button>
                                );
                            })}
                        </div>
                    </div>
                ) : null}

                {canRunTable ? (
                    <form
                        className="flex flex-col gap-3"
                        onSubmit={(event) => {
                            event.preventDefault();
                            if (!name.trim()) return;
                            onOpenEncounter(props, name.trim(), kind);
                            setName("");
                        }}
                    >
                        <label className="flex flex-col gap-1 text-sm">
                            {t("encounterName")}
                            <Input
                                value={name}
                                onChange={(event) => setName(event.target.value)}
                                placeholder={t("encounterNamePlaceholder")}
                                required
                            />
                        </label>
                        <label className="flex flex-col gap-1 text-sm">
                            {t("encounterKind")}
                            <select
                                className="h-10 rounded-md border bg-background px-3"
                                value={kind}
                                onChange={(event) =>
                                    setKind(event.target.value as EncounterKind)
                                }
                            >
                                {KINDS.map((option) => (
                                    <option key={option} value={option}>
                                        {kindLabel(t, option)}
                                    </option>
                                ))}
                            </select>
                        </label>
                        <Button type="submit" disabled={props.busy === "open-encounter"}>
                            {props.busy === "open-encounter"
                                ? t("openingEncounter")
                                : encounter
                                  ? t("openAnotherEncounter")
                                  : t("openEncounter")}
                        </Button>
                    </form>
                ) : null}

                {encounter ? (
                    <>
                        {canRunTable ? (
                            <Button
                                type="button"
                                variant="outline"
                                disabled={props.busy === "close-encounter"}
                                onClick={props.onClose}
                            >
                                {props.busy === "close-encounter"
                                    ? t("closingEncounter")
                                    : t("closeEncounter")}
                            </Button>
                        ) : null}

                        {!canRunTable && seatedOutside.length > 0 ? (
                            <p className="text-sm">{t("notInEncounter")}</p>
                        ) : null}

                        {canRunTable ? (
                            <label className="flex items-center gap-2 text-sm">
                                <input
                                    type="checkbox"
                                    checked={encounter.combatantSecrets}
                                    disabled={props.busy === "secrets"}
                                    onChange={(event) =>
                                        props.onSecrets(event.target.checked)
                                    }
                                />
                                {t("hideCombatantVitals")}
                            </label>
                        ) : null}

                        {canRunTable && encounter.turnState === "setup" ? (
                            <div className="flex flex-col gap-2 rounded-md border border-border p-3">
                                <p className="text-sm font-medium">{t("initiativeTitle")}</p>
                                <ul className="flex flex-col gap-2">
                                    {props.participants.map((row) => {
                                        const stored = selectStoredCharacter(
                                            { characters, tableCharacters },
                                            row.characterId
                                        );
                                        const key = `character:${row.characterId}`;
                                        return (
                                            <li
                                                key={key}
                                                className="flex flex-wrap items-center justify-between gap-2 text-sm"
                                            >
                                                <span>
                                                    {stored?.name ?? row.characterId}
                                                </span>
                                                <Input
                                                    className="h-8 w-20"
                                                    inputMode="decimal"
                                                    aria-label={t("initiativeValue")}
                                                    value={draftInitiative[key] ?? ""}
                                                    onChange={(event) =>
                                                        setDraftInitiative((current) => ({
                                                            ...current,
                                                            [key]: event.target.value,
                                                        }))
                                                    }
                                                />
                                            </li>
                                        );
                                    })}
                                    {visibleFoes.map((foe) => {
                                        const key = `combatant:${foe.id}`;
                                        return (
                                            <li
                                                key={key}
                                                className="flex flex-wrap items-center justify-between gap-2 text-sm"
                                            >
                                                <span className="text-destructive">
                                                    {foe.name}
                                                </span>
                                                <Input
                                                    className="h-8 w-20"
                                                    inputMode="decimal"
                                                    aria-label={t("initiativeValue")}
                                                    value={draftInitiative[key] ?? ""}
                                                    onChange={(event) =>
                                                        setDraftInitiative((current) => ({
                                                            ...current,
                                                            [key]: event.target.value,
                                                        }))
                                                    }
                                                />
                                            </li>
                                        );
                                    })}
                                </ul>
                                <div className="flex flex-wrap gap-2">
                                    <Button
                                        type="button"
                                        variant="secondary"
                                        disabled={props.busy === "initiative"}
                                        onClick={saveInitiativeDrafts}
                                    >
                                        {t("saveInitiative")}
                                    </Button>
                                    <Button
                                        type="button"
                                        variant="outline"
                                        disabled={props.busy === "order"}
                                        onClick={props.onApplyInitiativeOrder}
                                    >
                                        {t("applyInitiativeOrder")}
                                    </Button>
                                </div>
                            </div>
                        ) : null}

                        {showOrder && encounter.turnState === "running" && acting ? (
                            <div className="flex flex-col gap-1 border-y border-border py-3">
                                <p className="text-xs uppercase tracking-wide text-muted-foreground">
                                    {t("nowActing")}
                                </p>
                                <p className="font-serif text-2xl" aria-current="true">
                                    {acting.name}
                                </p>
                                {upcoming ? (
                                    <p className="text-sm text-muted-foreground">
                                        {t("upNext")}: {upcoming.name}
                                    </p>
                                ) : null}
                                {canRunTable ? (
                                    <div className="flex flex-col gap-2 pt-1">
                                        <div className="flex flex-wrap gap-2">
                                            <Button
                                                type="button"
                                                variant="outline"
                                                disabled={props.busy === "rewind"}
                                                onClick={props.onRewind}
                                            >
                                                {t("rewindTurn")}
                                            </Button>
                                            <Button
                                                type="button"
                                                disabled={props.busy === "advance"}
                                                onClick={props.onAdvance}
                                            >
                                                {t("advanceTurn")}
                                            </Button>
                                        </div>
                                        <ol className="flex flex-col gap-1">
                                            {order.map((entry, index) => (
                                                <li
                                                    key={`${entry.kind}:${entry.id}`}
                                                    className="flex items-center justify-between gap-2 text-sm"
                                                >
                                                    <span>{entry.name}</span>
                                                    <span className="flex gap-1">
                                                        <Button
                                                            type="button"
                                                            variant="ghost"
                                                            className="h-8 px-2"
                                                            aria-label={t("moveUp")}
                                                            disabled={
                                                                index === 0 ||
                                                                props.busy === "order"
                                                            }
                                                            onClick={() =>
                                                                props.onOrder(
                                                                    moveEntry(order, index, -1)
                                                                )
                                                            }
                                                        >
                                                            {t("moveUp")}
                                                        </Button>
                                                        <Button
                                                            type="button"
                                                            variant="ghost"
                                                            className="h-8 px-2"
                                                            aria-label={t("moveDown")}
                                                            disabled={
                                                                index === order.length - 1 ||
                                                                props.busy === "order"
                                                            }
                                                            onClick={() =>
                                                                props.onOrder(
                                                                    moveEntry(order, index, 1)
                                                                )
                                                            }
                                                        >
                                                            {t("moveDown")}
                                                        </Button>
                                                    </span>
                                                </li>
                                            ))}
                                        </ol>
                                    </div>
                                ) : null}
                            </div>
                        ) : null}

                        {showOrder && encounter.turnState === "setup" && canRunTable ? (
                            <div className="flex flex-col gap-2">
                                <p className="text-sm text-muted-foreground">
                                    {t("orderSetup")}
                                </p>
                                <ol className="flex flex-col gap-1">
                                    {order.map((entry, index) => (
                                        <li
                                            key={`${entry.kind}:${entry.id}`}
                                            className="flex items-center justify-between gap-2 text-sm"
                                        >
                                            <span>{entry.name}</span>
                                            <span className="flex gap-1">
                                                <Button
                                                    type="button"
                                                    variant="ghost"
                                                    className="h-8 px-2"
                                                    aria-label={t("moveUp")}
                                                    disabled={index === 0 || props.busy === "order"}
                                                    onClick={() =>
                                                        props.onOrder(moveEntry(order, index, -1))
                                                    }
                                                >
                                                    {t("moveUp")}
                                                </Button>
                                                <Button
                                                    type="button"
                                                    variant="ghost"
                                                    className="h-8 px-2"
                                                    aria-label={t("moveDown")}
                                                    disabled={
                                                        index === order.length - 1 ||
                                                        props.busy === "order"
                                                    }
                                                    onClick={() =>
                                                        props.onOrder(moveEntry(order, index, 1))
                                                    }
                                                >
                                                    {t("moveDown")}
                                                </Button>
                                            </span>
                                        </li>
                                    ))}
                                </ol>
                                <Button
                                    type="button"
                                    disabled={props.busy === "start" || order.length === 0}
                                    onClick={props.onStart}
                                >
                                    {props.busy === "start"
                                        ? t("startingOrder")
                                        : t("startOrder")}
                                </Button>
                            </div>
                        ) : null}

                        {encounter.turnState === "setup" && !canRunTable ? (
                            <p className="text-sm text-muted-foreground">{t("orderSetup")}</p>
                        ) : null}

                        <ul className="flex flex-col gap-3">
                            {props.participants.map((row) => {
                                const stored = selectStoredCharacter(
                                    { characters, tableCharacters },
                                    row.characterId
                                );
                                const access: SheetAccess =
                                    owners[row.characterId] === props.selfUserId
                                        ? "owner"
                                        : canRunTable
                                          ? "gm"
                                          : "read";
                                return (
                                    <li
                                        key={row.characterId}
                                        data-testid="play-participant"
                                        className={`flex flex-col gap-2 rounded-md border p-3 ${
                                            acting?.kind === "character" &&
                                            acting.id === row.characterId
                                                ? "border-primary bg-primary/5"
                                                : "border-border"
                                        }`}
                                    >
                                        <div className="flex flex-wrap items-center justify-between gap-2">
                                            <p className="font-medium">
                                                {stored?.name ?? row.characterId}
                                                {acting?.kind === "character" &&
                                                acting.id === row.characterId
                                                    ? ` · ${t("nowActing")}`
                                                    : ""}
                                            </p>
                                            {canRunTable ? (
                                                <div className="flex flex-wrap items-center gap-2">
                                                    <Button
                                                        type="button"
                                                        variant="outline"
                                                        disabled={
                                                            props.busy ===
                                                            `remove:${row.characterId}`
                                                        }
                                                        onClick={() =>
                                                            props.onRemoveParticipant(
                                                                row.characterId
                                                            )
                                                        }
                                                    >
                                                        {t("removeFromEncounter")}
                                                    </Button>
                                                    {otherOpenEncounters.length > 0 ? (
                                                        <>
                                                            <select
                                                                className="h-9 rounded-md border bg-background px-2 text-sm"
                                                                aria-label={t("moveTo")}
                                                                value={
                                                                    moveTargetByCharacter[
                                                                        row.characterId
                                                                    ] ??
                                                                    otherOpenEncounters[0]!.id
                                                                }
                                                                onChange={(event) =>
                                                                    setMoveTargetByCharacter(
                                                                        (current) => ({
                                                                            ...current,
                                                                            [row.characterId]:
                                                                                event.target.value,
                                                                        })
                                                                    )
                                                                }
                                                            >
                                                                {otherOpenEncounters.map(
                                                                    (target) => (
                                                                        <option
                                                                            key={target.id}
                                                                            value={target.id}
                                                                        >
                                                                            {target.name}
                                                                        </option>
                                                                    )
                                                                )}
                                                            </select>
                                                            <Button
                                                                type="button"
                                                                variant="secondary"
                                                                disabled={
                                                                    props.busy ===
                                                                    `move:${row.characterId}`
                                                                }
                                                                onClick={() =>
                                                                    props.onMoveParticipant(
                                                                        row.characterId,
                                                                        moveTargetByCharacter[
                                                                            row.characterId
                                                                        ] ??
                                                                            otherOpenEncounters[0]!
                                                                                .id
                                                                    )
                                                                }
                                                            >
                                                                {t("moveParticipant")}
                                                            </Button>
                                                        </>
                                                    ) : null}
                                                </div>
                                            ) : null}
                                        </div>
                                        {stored ? (
                                            <SheetAccessProvider access={access}>
                                                <HitPointsControl
                                                    characterId={row.characterId}
                                                    variant="compact"
                                                />
                                            </SheetAccessProvider>
                                        ) : null}
                                    </li>
                                );
                            })}
                            {canRunTable
                                ? missingFromEncounter.map((seat) => {
                                      const stored = selectStoredCharacter(
                                          { characters, tableCharacters },
                                          seat.characterId
                                      );
                                      const label = stored?.name ?? seat.label;
                                      return (
                                          <li
                                              key={seat.characterId}
                                              className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-dashed border-border p-3"
                                          >
                                              <p className="font-medium">{label}</p>
                                              <Button
                                                  type="button"
                                                  variant="outline"
                                                  disabled={
                                                      props.busy === `add:${seat.characterId}`
                                                  }
                                                  onClick={() =>
                                                      props.onReturnParticipant(seat.characterId)
                                                  }
                                              >
                                                  {t("returnToEncounter")}
                                              </Button>
                                          </li>
                                      );
                                  })
                                : null}
                            {visibleFoes.map((foe) => (
                                <CombatantRow
                                    key={foe.id}
                                    t={t}
                                    foe={foe}
                                    canRunTable={canRunTable}
                                    busy={props.busy}
                                    onHp={props.onHp}
                                    onNote={props.onNote}
                                    onDefeat={props.onDefeat}
                                    onRemove={props.onRemoveCombatant}
                                    onRestore={props.onRestoreCombatant}
                                />
                            ))}
                        </ul>

                        {canRunTable && removedFoes.length > 0 ? (
                            <div className="flex flex-col gap-2">
                                <p className="text-sm text-muted-foreground">
                                    {t("removedCombatants")}
                                </p>
                                <ul className="flex flex-col gap-2">
                                    {removedFoes.map((foe) => (
                                        <li
                                            key={foe.id}
                                            className="flex flex-wrap items-center gap-2 text-sm"
                                        >
                                            <span>{foe.name}</span>
                                            <Button
                                                type="button"
                                                size="sm"
                                                variant="outline"
                                                disabled={
                                                    props.busy ===
                                                    `restore-foe:${foe.id}`
                                                }
                                                onClick={() =>
                                                    props.onRestoreCombatant(
                                                        foe.id
                                                    )
                                                }
                                            >
                                                {t("restoreCombatant")}
                                            </Button>
                                        </li>
                                    ))}
                                </ul>
                            </div>
                        ) : null}

                        {canRunTable ? (
                            <form
                                className="flex flex-col gap-2"
                                data-testid="play-add-combatant"
                                onSubmit={(event) => {
                                    event.preventDefault();
                                    const maxHp = Number(foeHp);
                                    if (!foeName.trim() || !Number.isInteger(maxHp) || maxHp < 1) {
                                        return;
                                    }
                                    const named = withCombatantSuffix(
                                        foeName,
                                        visibleFoes.map((foe) => foe.name)
                                    );
                                    props.onAddCombatant(named, maxHp, foeNote.trim());
                                    setFoeName("");
                                    setFoeNote("");
                                }}
                            >
                                <p className="text-sm font-medium">{t("addCombatant")}</p>
                                <Input
                                    value={foeName}
                                    onChange={(event) => setFoeName(event.target.value)}
                                    placeholder={t("combatantName")}
                                    aria-label={t("combatantName")}
                                />
                                <Input
                                    value={foeHp}
                                    onChange={(event) => setFoeHp(event.target.value)}
                                    inputMode="numeric"
                                    aria-label={t("combatantHp")}
                                />
                                <Input
                                    value={foeNote}
                                    onChange={(event) => setFoeNote(event.target.value)}
                                    placeholder={t("combatantNote")}
                                    aria-label={t("combatantNote")}
                                />
                                <Button type="submit" disabled={props.busy === "combatant"}>
                                    {t("addCombatant")}
                                </Button>
                            </form>
                        ) : null}

                        <RollList
                            t={t}
                            testId="play-feed-encounter"
                            title={t("feedEncounter")}
                            rolls={props.rolls.filter(
                                (roll) => roll.playEncounterId === encounter.id
                            )}
                            actorName={rollActorName}
                        />
                    </>
                ) : null}

                {props.past.length > 0 ? (
                    <div className="flex flex-col gap-1">
                        <p className="text-sm text-muted-foreground">
                            {t("pastEncounters")}
                        </p>
                        <ul className="flex flex-col gap-2 text-sm">
                            {props.past.map((past) => (
                                <li
                                    key={past.id}
                                    className="flex flex-wrap items-center gap-2"
                                >
                                    <span>
                                        {past.name} · {kindLabel(t, past.kind)}
                                    </span>
                                    {canRunTable ? (
                                        <Button
                                            type="button"
                                            size="sm"
                                            variant="outline"
                                            disabled={
                                                props.busy === "reopen-encounter"
                                            }
                                            onClick={() =>
                                                props.onReopenEncounter(past.id)
                                            }
                                        >
                                            {t("reopenEncounter")}
                                        </Button>
                                    ) : null}
                                </li>
                            ))}
                        </ul>
                    </div>
                ) : null}

                <RollList
                    t={t}
                    testId="play-feed-session"
                    title={t("feedSession")}
                    rolls={props.rolls}
                    actorName={rollActorName}
                />
            </CardContent>
        </Card>
    );
}

function onOpenEncounter(
    props: { onOpen: (name: string, kind: EncounterKind) => void },
    name: string,
    kind: EncounterKind
) {
    props.onOpen(name, kind);
}

function CombatantRow({
    t,
    foe,
    canRunTable,
    busy,
    onHp,
    onNote,
    onDefeat,
    onRemove,
    onRestore,
}: {
    t: ReturnType<typeof useTranslations<"play">>;
    foe: PlayCombatant;
    canRunTable: boolean;
    busy: string | null;
    onHp: (id: string, hp: number) => void;
    onNote: (id: string, note: string) => void;
    onDefeat: (id: string) => void;
    onRemove: (id: string) => void;
    onRestore: (id: string) => void;
}) {
    const [hp, setHp] = useState(String(foe.hp ?? ""));
    const [note, setNote] = useState(foe.note ?? "");

    useEffect(() => {
        setHp(String(foe.hp ?? ""));
        setNote(foe.note ?? "");
    }, [foe.hp, foe.note]);

    const vitalsVisible = foe.hp !== null && foe.maxHp !== null;

    return (
        <li
            data-testid="play-combatant"
            className={`flex flex-col gap-2 rounded-md border border-border p-3 ${
                foe.status === "defeated" ? "opacity-70" : ""
            }`}
        >
            <div className="flex flex-wrap items-baseline justify-between gap-2">
                <p className="font-medium text-destructive">{foe.name}</p>
                <p className="tabular-nums">
                    {vitalsVisible ? `${foe.hp} / ${foe.maxHp}` : t(foe.status === "defeated" ? "defeated" : "combatantHidden")}
                    {vitalsVisible && foe.status === "defeated"
                        ? ` · ${t("defeated")}`
                        : ""}
                </p>
            </div>
            {vitalsVisible && foe.note ? <p className="text-sm">{foe.note}</p> : null}
            {canRunTable && vitalsVisible ? (
                <div className="flex flex-col gap-2">
                    <label className="flex items-center gap-2 text-sm">
                        {t("combatantHp")}
                        <Input
                            className="h-8 w-20"
                            value={hp}
                            inputMode="numeric"
                            onChange={(event) => setHp(event.target.value)}
                            onBlur={() => {
                                const next = Number(hp);
                                if (
                                    Number.isInteger(next) &&
                                    next >= 0 &&
                                    foe.maxHp !== null &&
                                    next <= foe.maxHp &&
                                    next !== foe.hp
                                ) {
                                    onHp(foe.id, next);
                                }
                            }}
                        />
                    </label>
                    <label className="flex flex-col gap-1 text-sm">
                        {t("combatantNote")}
                        <Input
                            value={note}
                            onChange={(event) => setNote(event.target.value)}
                            onBlur={() => {
                                if (note !== (foe.note ?? "")) onNote(foe.id, note);
                            }}
                        />
                    </label>
                    <div className="flex flex-wrap gap-2">
                        {foe.status === "up" ? (
                            <Button
                                type="button"
                                variant="outline"
                                disabled={busy === `defeat:${foe.id}`}
                                onClick={() => onDefeat(foe.id)}
                            >
                                {t("defeat")}
                            </Button>
                        ) : null}
                        {foe.status === "defeated" ? (
                            <Button
                                type="button"
                                variant="outline"
                                disabled={busy === `restore-foe:${foe.id}`}
                                onClick={() => onRestore(foe.id)}
                            >
                                {t("restoreCombatant")}
                            </Button>
                        ) : null}
                        {foe.status !== "removed" ? (
                            <Button
                                type="button"
                                variant="outline"
                                disabled={busy === `remove-foe:${foe.id}`}
                                onClick={() => onRemove(foe.id)}
                            >
                                {t("removeCombatant")}
                            </Button>
                        ) : null}
                    </div>
                </div>
            ) : null}
        </li>
    );
}

function visibilityLabel(
    t: ReturnType<typeof useTranslations<"play">>,
    visibility: PlayRoll["visibility"]
): string {
    if (visibility === "private") return t("visibilityPrivate");
    if (visibility === "gm") return t("visibilityGm");
    return t("visibilityParty");
}

function RollList({
    t,
    title,
    rolls,
    actorName,
    testId,
}: {
    t: ReturnType<typeof useTranslations<"play">>;
    title: string;
    testId?: string;
    rolls: PlayRoll[];
    actorName: (roll: PlayRoll) => string;
}) {
    return (
        <div
            className="flex flex-col gap-2 rounded-md border border-border/70 bg-muted/20 p-3"
            data-testid={testId}
        >
            <p className="text-sm font-medium">{title}</p>
            {rolls.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t("feedEmpty")}</p>
            ) : (
                <ul className="flex flex-col gap-2 text-sm">
                    {rolls.map((roll) => (
                        <li
                            key={`${title}:${roll.id}`}
                            className="flex flex-wrap items-baseline justify-between gap-2"
                        >
                            <span className="min-w-0">
                                <span className="font-medium">
                                    {actorName(roll)}
                                </span>
                                <span className="text-muted-foreground">
                                    {" · "}
                                    {roll.label}
                                </span>
                            </span>
                            <span className="flex items-center gap-2 tabular-nums">
                                {roll.total !== null ? (
                                    <span className="font-semibold">{roll.total}</span>
                                ) : null}
                                <span className="rounded-full border border-border px-2 py-0.5 text-xs text-muted-foreground">
                                    {visibilityLabel(t, roll.visibility)}
                                </span>
                            </span>
                        </li>
                    ))}
                </ul>
            )}
        </div>
    );
}

type OrderedEntry = PlayTurnEntry & {
    name: string;
    position: number;
    canAct: boolean;
};

function buildOrder(
    turns: PlayTurn[],
    participants: { characterId: string }[],
    foes: PlayCombatant[],
    characterName: (id: string) => string
): OrderedEntry[] {
    if (turns.length > 0) {
        return turns.flatMap((turn): OrderedEntry[] => {
            if (turn.subjectKind === "character" && turn.characterId) {
                return [
                    {
                        kind: "character" as const,
                        id: turn.characterId,
                        name: characterName(turn.characterId),
                        position: turn.position,
                        canAct: true,
                    },
                ];
            }
            if (turn.subjectKind === "combatant" && turn.combatantId) {
                const foe = foes.find((row) => row.id === turn.combatantId);
                if (!foe || foe.status === "removed") return [];
                return [
                    {
                        kind: "combatant" as const,
                        id: foe.id,
                        name: foe.name,
                        position: turn.position,
                        canAct: foe.status === "up",
                    },
                ];
            }
            return [];
        });
    }

    const people = participants
        .map((row) => ({
            kind: "character" as const,
            id: row.characterId,
            name: characterName(row.characterId),
            canAct: true,
        }))
        .sort((a, b) => a.name.localeCompare(b.name));
    const enemies = [...foes]
        .filter((foe) => foe.status !== "removed")
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
        .map((foe) => ({
            kind: "combatant" as const,
            id: foe.id,
            name: foe.name,
            canAct: foe.status === "up",
        }));
    return [...people, ...enemies].map((entry, position) => ({ ...entry, position }));
}

function moveEntry(
    order: OrderedEntry[],
    index: number,
    delta: number
): PlayTurnEntry[] {
    const next = order.map((entry) => ({ kind: entry.kind, id: entry.id }));
    const target = index + delta;
    if (target < 0 || target >= next.length) return next;
    const [item] = next.splice(index, 1);
    next.splice(target, 0, item);
    return next;
}
