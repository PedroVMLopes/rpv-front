"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
    filterCampaignIndex,
    itemsInSection,
    type CampaignIndexItem,
    type CampaignIndexSection,
} from "@/lib/play/campaignIndex";

function IndexRow(props: {
    item: CampaignIndexItem;
    onOpenReading: (item: CampaignIndexItem) => void;
}) {
    return (
        <li>
            <button
                type="button"
                className="flex w-full min-w-0 flex-col items-start gap-0.5 rounded-md px-2 py-1.5 text-left hover:bg-accent/60 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
                data-testid="campaign-index-item"
                data-kind={props.item.kind}
                data-section={props.item.section}
                aria-label={props.item.name}
                onClick={() => props.onOpenReading(props.item)}
            >
                <span className="w-full truncate text-sm font-medium">
                    {props.item.name}
                </span>
                {props.item.summary ? (
                    <span className="w-full truncate text-xs text-muted-foreground">
                        {props.item.summary}
                    </span>
                ) : null}
            </button>
        </li>
    );
}

function IndexSection(props: {
    title: string;
    testId: string;
    children: ReactNode;
}) {
    return (
        <section
            className="flex flex-col gap-1"
            data-testid={props.testId}
            aria-label={props.title}
        >
            <h2 className="px-2 text-xs font-medium text-muted-foreground">
                {props.title}
            </h2>
            {props.children}
        </section>
    );
}

function PartySection(props: {
    sheetHref: string | null;
    seats: { characterId: string; label: string; userId?: string }[];
    presentIds: ReadonlySet<string>;
}) {
    const t = useTranslations("play");
    return (
        <IndexSection title={t("partyTitle")} testId="campaign-index-party">
            {props.sheetHref ? (
                <Button asChild variant="secondary" size="sm" className="mx-2">
                    <Link href={props.sheetHref}>{t("yourSheet")}</Link>
                </Button>
            ) : null}
            {props.seats.length > 0 ? (
                <ul className="flex flex-col gap-1 px-2 text-sm">
                    {props.seats.map((seat) => {
                        const here = seat.userId
                            ? props.presentIds.has(seat.userId)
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
                                        here ? t("seatPresent") : t("seatAway")
                                    }
                                />
                                <span>{seat.label}</span>
                            </li>
                        );
                    })}
                </ul>
            ) : (
                <p className="px-2 text-sm text-muted-foreground">
                    {t("indexPartyEmpty")}
                </p>
            )}
        </IndexSection>
    );
}

export default function CampaignIndex(props: {
    canRunTable: boolean;
    items: CampaignIndexItem[];
    query: string;
    onQueryChange: (query: string) => void;
    onOpenReading: (item: CampaignIndexItem) => void;
    queue?: ReactNode;
    sheetHref: string | null;
    seats: { characterId: string; label: string; userId?: string }[];
    presentIds: ReadonlySet<string>;
}) {
    const t = useTranslations("play");
    const filtered = filterCampaignIndex(props.items, props.query);
    const searching = props.query.trim().length > 0;
    const noMatches = searching && filtered.length === 0;

    function rows(section: CampaignIndexSection) {
        return itemsInSection(filtered, section);
    }

    const live = rows("live");
    const shelf = rows("shelf");
    const revealed = rows("revealed");

    const party = (
        <PartySection
            sheetHref={props.sheetHref}
            seats={props.seats}
            presentIds={props.presentIds}
        />
    );

    const npcs = (
        <IndexSection title={t("indexNpcs")} testId="campaign-index-npcs">
            <p
                className="px-2 text-sm text-muted-foreground"
                data-testid="campaign-index-npcs-empty"
            >
                {t("indexNpcsEmpty")}
            </p>
        </IndexSection>
    );

    return (
        <div className="flex flex-col gap-4" data-testid="campaign-index">
            <label className="flex flex-col gap-1 px-0.5 text-sm">
                <span className="sr-only">{t("indexSearch")}</span>
                <Input
                    value={props.query}
                    onChange={(event) => props.onQueryChange(event.target.value)}
                    placeholder={t("indexSearchPlaceholder")}
                    aria-label={t("indexSearch")}
                    data-testid="campaign-index-search"
                />
            </label>

            {noMatches ? (
                <p
                    className="px-2 text-sm text-muted-foreground"
                    data-testid="campaign-index-empty-search"
                >
                    {t("indexSearchEmpty")}
                </p>
            ) : null}

            {props.canRunTable ? (
                <>
                    {!searching || live.length > 0 ? (
                        <IndexSection
                            title={t("indexLive")}
                            testId="campaign-index-live"
                        >
                            {live.length === 0 ? (
                                <p className="px-2 text-sm text-muted-foreground">
                                    {t("indexLiveEmpty")}
                                </p>
                            ) : (
                                <ul className="flex flex-col">
                                    {live.map((item) => (
                                        <IndexRow
                                            key={`live:${item.id}`}
                                            item={item}
                                            onOpenReading={props.onOpenReading}
                                        />
                                    ))}
                                </ul>
                            )}
                        </IndexSection>
                    ) : null}

                    {props.queue ? (
                        <IndexSection
                            title={t("planTitle")}
                            testId="campaign-index-queue"
                        >
                            {props.queue}
                        </IndexSection>
                    ) : null}

                    {!searching || shelf.length > 0 ? (
                        <IndexSection
                            title={t("indexShelf")}
                            testId="campaign-index-shelf"
                        >
                            {shelf.length === 0 ? (
                                <p className="px-2 text-sm text-muted-foreground">
                                    {t("indexShelfEmpty")}
                                </p>
                            ) : (
                                <ul className="flex flex-col">
                                    {shelf.map((item) => (
                                        <IndexRow
                                            key={`shelf:${item.kind}:${item.id}`}
                                            item={item}
                                            onOpenReading={props.onOpenReading}
                                        />
                                    ))}
                                </ul>
                            )}
                        </IndexSection>
                    ) : null}

                    {npcs}
                    {party}
                </>
            ) : (
                <>
                    {party}
                    <IndexSection
                        title={t("revealedTitle")}
                        testId="campaign-index-revealed"
                    >
                        {revealed.length === 0 && !searching ? (
                            <p className="px-2 text-sm text-muted-foreground">
                                {t("revealedEmpty")}
                            </p>
                        ) : (
                            <ul className="flex flex-col">
                                {revealed.map((item) => (
                                    <IndexRow
                                        key={`revealed:${item.kind}:${item.id}`}
                                        item={item}
                                        onOpenReading={props.onOpenReading}
                                    />
                                ))}
                            </ul>
                        )}
                    </IndexSection>
                    {npcs}
                </>
            )}
        </div>
    );
}
