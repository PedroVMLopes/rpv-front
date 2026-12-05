"use client";

import type { ReactNode } from "react";
import { Maximize2, MoreHorizontal } from "lucide-react";
import { useTranslations } from "next-intl";
import { sheetInset } from "@/components/characters/PlayerSheet/playerSheetSurfaces";
import { Button } from "@/components/ui/button";
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type {
    ContentSummaryModel,
    ContentUseActionSpec,
} from "@/lib/content/contentDetail.types";
import { cn } from "@/lib/utils";

type ContentSummaryCardProps = {
    model: ContentSummaryModel;
    expandLabel: string;
    onExpand: () => void;
    onUse?: (useAction: ContentUseActionSpec) => void;
    /** Trailing controls (e.g. unequipped item's equip menu). */
    headerActions?: ReactNode;
    /** Status under the title, such as an equipped marker. */
    belowTitle?: ReactNode;
};

const INLINE_USE_LIMIT = 2;

function resolveUseActions(
    model: ContentSummaryModel
): ContentUseActionSpec[] {
    if (model.useActions && model.useActions.length > 0) {
        return model.useActions;
    }
    return model.useAction ? [model.useAction] : [];
}

function useActionKey(action: ContentUseActionSpec, index: number): string {
    return `${action.role ?? action.kind}-${index}`;
}

export function ContentSummaryCard({
    model,
    expandLabel,
    onExpand,
    onUse,
    headerActions,
    belowTitle,
}: ContentSummaryCardProps) {
    const t = useTranslations("contentDetail");
    const subtitle = model.badges.map((badge) => badge.label).join(" · ");
    const useActions = resolveUseActions(model);
    const showUse = useActions.length > 0 && Boolean(onUse);
    const inlineActions = showUse ? useActions.slice(0, INLINE_USE_LIMIT) : [];
    const overflowActions = showUse ? useActions.slice(INLINE_USE_LIMIT) : [];

    return (
        <div
            className={cn(
                "flex items-center gap-2 rounded-lg px-2 py-1.5",
                sheetInset
            )}
        >
            <div className="flex min-w-0 flex-1 flex-col">
                <button
                    type="button"
                    className="flex min-w-0 rounded-md py-0.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    aria-label={expandLabel}
                    onClick={onExpand}
                >
                    <span className="min-w-0">
                        <span className="flex min-w-0 items-center gap-1">
                            <span className="truncate text-sm font-semibold">
                                {model.title}
                            </span>
                            <Maximize2
                                className="size-3.5 shrink-0 opacity-60"
                                aria-hidden
                            />
                        </span>
                        {subtitle ? (
                            <span className="block truncate text-xs text-card-foreground/70">
                                {subtitle}
                            </span>
                        ) : null}
                    </span>
                </button>
                {belowTitle ? <div>{belowTitle}</div> : null}
            </div>
            <div className="flex shrink-0 items-end gap-1">
                {inlineActions.map((action, index) => (
                    <div
                        key={useActionKey(action, index)}
                        className="flex w-20 flex-col items-center gap-0.5"
                    >
                        {action.captionKey ? (
                            <span className="text-[10px] leading-none text-card-foreground/70">
                                {t(action.captionKey)}
                            </span>
                        ) : null}
                        <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            className="h-8 w-full px-1.5 text-xs font-semibold tabular-nums"
                            disabled={action.disabled}
                            onClick={() => onUse?.(action)}
                        >
                            {action.label}
                        </Button>
                    </div>
                ))}
            {overflowActions.length > 0 ? (
                <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                        <Button
                            type="button"
                            variant="ghost"
                            size="icon-sm"
                            className="shrink-0"
                            aria-label={t("moreUses")}
                        >
                            <MoreHorizontal className="size-4" aria-hidden />
                        </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                        {overflowActions.map((action, index) => (
                            <DropdownMenuItem
                                key={useActionKey(action, index + INLINE_USE_LIMIT)}
                                disabled={action.disabled}
                                onSelect={() => onUse?.(action)}
                            >
                                {action.label}
                            </DropdownMenuItem>
                        ))}
                    </DropdownMenuContent>
                </DropdownMenu>
            ) : null}
            </div>
            {headerActions}
        </div>
    );
}
