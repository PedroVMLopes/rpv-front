"use client";

import { useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from "@/components/ui/card";
import type { RestKind } from "@/lib/character/applyRest";
import {
    selectStoredCharacter,
    useCharacterStore,
} from "@/store/useCharacterStore";

type Seat = { characterId: string; label: string };

type GuideRestPanelProps = {
    rosterSeats: Seat[];
    busy: string | null;
    onBusy: (key: string | null) => void;
    onError: (message: string | null) => void;
};

export default function GuideRestPanel(props: GuideRestPanelProps) {
    const t = useTranslations("play");
    const characters = useCharacterStore((state) => state.characters);
    const tableCharacters = useCharacterStore((state) => state.tableCharacters);
    const applyRest = useCharacterStore((state) => state.applyRest);

    const seats = useMemo(() => {
        return props.rosterSeats.filter((seat) =>
            Boolean(
                selectStoredCharacter(
                    { characters, tableCharacters },
                    seat.characterId
                )
            )
        );
    }, [characters, props.rosterSeats, tableCharacters]);

    const [selected, setSelected] = useState<Record<string, boolean>>({});

    const selectedIds = seats
        .filter((seat) => selected[seat.characterId])
        .map((seat) => seat.characterId);

    function setAll(value: boolean) {
        const next: Record<string, boolean> = {};
        for (const seat of seats) {
            next[seat.characterId] = value;
        }
        setSelected(next);
    }

    function runRest(kind: RestKind) {
        if (selectedIds.length === 0) return;
        props.onBusy(`rest:${kind}`);
        props.onError(null);
        try {
            for (const id of selectedIds) {
                applyRest(id, kind);
            }
        } finally {
            props.onBusy(null);
        }
    }

    if (seats.length === 0) return null;

    return (
        <Card>
            <CardHeader>
                <CardTitle className="font-serif text-2xl">
                    {t("guideRestTitle")}
                </CardTitle>
                <CardDescription>{t("guideRestHint")}</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
                <div className="flex flex-wrap gap-2">
                    <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => setAll(true)}
                    >
                        {t("guideRestSelectAll")}
                    </Button>
                    <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => setAll(false)}
                    >
                        {t("guideRestSelectNone")}
                    </Button>
                </div>
                <ul className="flex flex-col gap-2">
                    {seats.map((seat) => {
                        const stored = selectStoredCharacter(
                            { characters, tableCharacters },
                            seat.characterId
                        );
                        const label = stored?.name?.trim()
                            ? stored.name
                            : seat.label;
                        return (
                            <li key={seat.characterId}>
                                <label className="flex items-center gap-2 text-sm">
                                    <input
                                        type="checkbox"
                                        checked={Boolean(
                                            selected[seat.characterId]
                                        )}
                                        onChange={(event) =>
                                            setSelected((prev) => ({
                                                ...prev,
                                                [seat.characterId]:
                                                    event.target.checked,
                                            }))
                                        }
                                    />
                                    <span>{label}</span>
                                </label>
                            </li>
                        );
                    })}
                </ul>
                <div className="flex flex-col gap-2 sm:flex-row">
                    <Button
                        type="button"
                        disabled={
                            selectedIds.length === 0 ||
                            props.busy === "rest:short_rest" ||
                            props.busy === "rest:long_rest"
                        }
                        onClick={() => runRest("short_rest")}
                    >
                        {t("guideRestShort")}
                    </Button>
                    <Button
                        type="button"
                        variant="secondary"
                        disabled={
                            selectedIds.length === 0 ||
                            props.busy === "rest:short_rest" ||
                            props.busy === "rest:long_rest"
                        }
                        onClick={() => runRest("long_rest")}
                    >
                        {t("guideRestLong")}
                    </Button>
                </div>
            </CardContent>
        </Card>
    );
}
