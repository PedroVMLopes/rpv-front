"use client";

import { useMemo } from "react";
import { Check } from "lucide-react";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import type { CreationMacroGroup, CreationStepGraph } from "@/lib/character/creationSteps";
import type { PendingDecision } from "@/lib/character/pendingDecisions";

type CharacterCreationSidebarProps = {
    graph: CreationStepGraph;
    activeStepId: string;
    pendingDecisions: PendingDecision[];
    onStepSelect: (stepId: string, focusKey?: string) => void;
};

function humanizeStepId(stepId: string): string {
    return stepId
        .split("-")
        .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
        .join(" ");
}

function useStepLabel() {
    const t = useTranslations("characterCreation");

    return (
        labelKey: string,
        stepId: string,
        labelValues?: Record<string, string | number>
    ) => {
        try {
            return t(labelKey as never, labelValues as never);
        } catch {
            return humanizeStepId(stepId);
        }
    };
}

function macroIsComplete(
    macro: CreationMacroGroup,
    graph: CreationStepGraph,
    activeIndex: number
): boolean {
    const lastId = macro.stepIds[macro.stepIds.length - 1];

    if (!lastId || activeIndex < 0) {
        return false;
    }

    const lastIndex = graph.getStepIndex(lastId);
    return lastIndex >= 0 && lastIndex < activeIndex;
}

function PendingMark({ count }: { count: number }) {
    if (count <= 0) {
        return null;
    }

    return (
        <span className="inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-foreground">
            <span className="size-2 rounded-full bg-primary-text" aria-hidden />
            {count}
        </span>
    );
}

export function CharacterCreationSidebar({
    graph,
    activeStepId,
    pendingDecisions,
    onStepSelect,
}: CharacterCreationSidebarProps) {
    const t = useTranslations("characterCreation");
    const labelFor = useStepLabel();

    const pendingCountByMacro = useMemo(() => {
        const counts = new Map<string, number>();

        for (const decision of pendingDecisions) {
            const macroId = graph.getMacroGroupForStep(decision.stepId);

            if (!macroId) {
                continue;
            }

            counts.set(macroId, (counts.get(macroId) ?? 0) + 1);
        }

        return counts;
    }, [graph, pendingDecisions]);

    const activeMacroId = graph.getMacroGroupForStep(activeStepId);
    const activeIndex = graph.getStepIndex(activeStepId);

    function renderStepButton(stepId: string) {
        const step = graph.getStep(stepId);

        if (!step) {
            return null;
        }

        const isActive = stepId === activeStepId;

        return (
            <button
                key={stepId}
                type="button"
                onClick={() => onStepSelect(stepId)}
                className={cn(
                    "min-h-11 rounded-md px-2 py-2 text-left text-sm hover:bg-muted/60",
                    isActive &&
                        "bg-primary text-primary-foreground hover:bg-primary/90"
                )}
            >
                {labelFor(step.labelKey, stepId, step.labelValues)}
            </button>
        );
    }

    return (
        <div
            data-testid="character-creation-sidebar"
            className="flex h-full min-h-0 flex-col gap-4 bg-muted/20 p-4 md:min-w-[16rem] md:max-w-[18rem] md:overflow-y-auto md:border-r"
        >
            <nav aria-label={t("navigation.stepsNav")} className="flex flex-col gap-2">
                {graph.macroGroups.map((macro) => {
                    const macroPending = pendingCountByMacro.get(macro.id) ?? 0;
                    const isActiveMacro = macro.id === activeMacroId;
                    const hasMultipleSteps = macro.stepIds.length > 1;

                    if (macro.stepIds.length === 0) {
                        return null;
                    }

                    if (!hasMultipleSteps) {
                        const stepId = macro.stepIds[0]!;
                        const step = graph.getStep(stepId);

                        if (!step) {
                            return null;
                        }

                        const isActive = stepId === activeStepId;

                        return (
                            <div
                                key={macro.id}
                                className="flex items-center justify-between gap-2"
                            >
                                <button
                                    type="button"
                                    onClick={() => onStepSelect(stepId)}
                                    className={cn(
                                        "min-h-11 flex-1 rounded-md px-2 py-2 text-left text-sm hover:bg-muted/60",
                                        isActive &&
                                            "bg-primary text-primary-foreground hover:bg-primary/90"
                                    )}
                                >
                                    {labelFor(
                                        step.labelKey,
                                        stepId,
                                        step.labelValues
                                    )}
                                </button>
                                <span className="inline-flex shrink-0 items-center gap-1.5">
                                    {macroIsComplete(macro, graph, activeIndex) ? (
                                        <Check
                                            className="size-4 shrink-0 text-primary-text"
                                            aria-hidden
                                        />
                                    ) : null}
                                    <PendingMark count={macroPending} />
                                </span>
                            </div>
                        );
                    }

                    return (
                        <div key={macro.id} className="flex flex-col gap-0.5">
                            <div
                                className={cn(
                                    "flex min-h-11 items-center justify-between gap-2 rounded-md px-2 py-2 text-sm font-semibold",
                                    isActiveMacro && "text-foreground"
                                )}
                            >
                                <span className="inline-flex min-w-0 items-center gap-1.5">
                                    {macroIsComplete(macro, graph, activeIndex) ? (
                                        <Check
                                            className="size-4 shrink-0 text-primary-text"
                                            aria-hidden
                                        />
                                    ) : null}
                                    <span className="truncate">
                                        {labelFor(macro.labelKey, macro.id)}
                                    </span>
                                </span>
                                <PendingMark count={macroPending} />
                            </div>
                            <div className="flex flex-col gap-0.5 pl-3">
                                {macro.stepIds.map((stepId) =>
                                    renderStepButton(stepId)
                                )}
                            </div>
                        </div>
                    );
                })}
            </nav>

            {pendingDecisions.length > 0 ? (
                <div className="mt-auto flex flex-col gap-2 border-t pt-3">
                    <p className="text-xs font-semibold uppercase tracking-wide text-foreground/70">
                        {t("navigation.pendingTitle", {
                            count: pendingDecisions.length,
                        })}
                    </p>
                    <ul className="flex max-h-40 flex-col gap-1 overflow-y-auto">
                        {pendingDecisions.map((decision) => (
                            <li key={decision.id}>
                                <button
                                    type="button"
                                    className="min-h-11 w-full rounded-md px-2 py-2 text-left text-sm text-foreground/70 hover:bg-muted/60"
                                    onClick={() =>
                                        onStepSelect(
                                            decision.stepId,
                                            decision.focusKey
                                        )
                                    }
                                >
                                    {decision.label}
                                </button>
                            </li>
                        ))}
                    </ul>
                </div>
            ) : null}

        </div>
    );
}
