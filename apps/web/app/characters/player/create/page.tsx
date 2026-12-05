"use client";

import { presets, SystemKey } from "@/presets";
import { createDynamicSchema } from "@/lib/schema/zodDynamic";
import { applyChoiceValidation } from "@/lib/character/choiceValidation";
import { applyAbilityScoreValidation } from "@/lib/character/abilityScoreGeneration";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { useCharacterStore } from "@/store/useCharacterStore";
import { useContentLocale } from "@/store/useContentLocale";
import { PlayerCharacterForm } from "@/components/characters/PlayerCharacterForm";
import { CreationPageChrome } from "@/components/characters/creation/CreationPageChrome";
import { useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { resolveInitialStepId } from "@/lib/character/creationSteps";
import { resolveCreationGraph } from "@/lib/character/characterCreationSteps";

export default function CreatePlayer() {
    const t = useTranslations("characterCreation");
    const addCharacter = useCharacterStore((state) => state.addCharacter);
    const contentLocale = useContentLocale((state) => state.contentLocale);
    const router = useRouter();
    const searchParams = useSearchParams();

    const [system, setSystem] = useState<SystemKey>("dnd");
    const type = "player";

    const presetData = presets[system].presetData;

    const schema = useMemo(
        () =>
            applyAbilityScoreValidation(
                applyChoiceValidation(
                    createDynamicSchema(presetData.characters.schema, type),
                    contentLocale,
                    system
                ),
                presetData.statConfig
            ),
        [presetData.characters.schema, presetData.statConfig, type, contentLocale, system]
    );
    const baseFields = useMemo(
        () => [
            ...presetData.characters.fields.common,
            ...(presetData.characters.fields[type] || []),
        ],
        [presetData.characters.fields, type]
    );

    const form = useForm({
        resolver: zodResolver(schema),
        defaultValues: {},
    });

    const initialStepId = useMemo(() => {
        const raw = searchParams.get("step");

        if (!raw) {
            return undefined;
        }

        const graph = resolveCreationGraph(form.getValues(), system, contentLocale);

        return resolveInitialStepId(raw, graph);
    }, [searchParams, form, system, contentLocale]);

    const initialFocusKey = useMemo(() => {
        const raw = searchParams.get("focus");
        return raw && raw.trim().length > 0 ? raw : undefined;
    }, [searchParams]);

    const returnTo = useMemo(() => {
        const next = searchParams.get("next");
        if (next && next.startsWith("/join/") && !next.startsWith("//")) {
            return next;
        }
        return "/characters/player";
    }, [searchParams]);

    function handleSave(data: Record<string, unknown>) {
        addCharacter(data, type, system);
        router.push(returnTo);
    }

    return (
        <div className="flex flex-col gap-3">
            <CreationPageChrome
                title={t("page.createTitle")}
                cancelHref={returnTo}
                system={system}
                onSystemChange={setSystem}
            />
            <PlayerCharacterForm
                mode="create"
                system={system}
                form={form}
                baseFields={baseFields}
                statConfig={presetData.statConfig}
                contentLocale={contentLocale}
                onSave={handleSave}
                initialStepId={initialStepId}
                initialFocusKey={initialFocusKey}
            />
        </div>
    );
}
