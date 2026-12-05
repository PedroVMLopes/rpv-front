"use client";

import { Maximize2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

type CreationChoiceRowProps = {
    selected: boolean;
    disabled?: boolean;
    title: string;
    meta?: string;
    description?: string;
    onSelect: () => void;
    onExpand?: () => void;
    expandLabel: string;
    testId?: string;
};

export function CreationChoiceRow({
    selected,
    disabled = false,
    title,
    meta,
    description,
    onSelect,
    onExpand,
    expandLabel,
    testId,
}: CreationChoiceRowProps) {
    return (
        <div
            data-testid={testId}
            className={cn(
                "flex items-start gap-2 rounded-xl border bg-card p-3 text-card-foreground transition-colors md:flex-col",
                selected ? "border-[3px] border-primary" : "border-border",
                disabled && !selected && "opacity-40"
            )}
        >
            <div className="flex w-full min-w-0 items-start gap-2">
                <button
                    type="button"
                    disabled={disabled}
                    aria-pressed={selected}
                    className="min-w-0 flex-1 text-left disabled:cursor-not-allowed"
                    onClick={onSelect}
                >
                    <span className="font-serif font-semibold leading-tight">
                        {title}
                    </span>
                    {meta ? (
                        <span className="mt-0.5 block text-xs leading-snug line-clamp-1 md:line-clamp-none">
                            {meta}
                        </span>
                    ) : null}
                </button>
                {onExpand ? (
                    <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="size-11 shrink-0"
                        aria-label={expandLabel}
                        onClick={onExpand}
                    >
                        <Maximize2 className="size-4" aria-hidden />
                    </Button>
                ) : null}
            </div>
            {description ? (
                <span className="hidden text-xs leading-snug opacity-80 md:block">
                    {description}
                </span>
            ) : null}
        </div>
    );
}
