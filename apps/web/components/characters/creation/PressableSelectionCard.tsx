"use client";

import type { ReactNode } from "react";
import { Check } from "lucide-react";
import { cn } from "@/lib/utils";

type PressableSelectionCardProps = {
    selected: boolean;
    disabled?: boolean;
    onClick: () => void;
    children: ReactNode;
    className?: string;
    "aria-label"?: string;
    "data-testid"?: string;
};

export function selectionCardClassName(
    selected: boolean,
    disabled = false
): string {
    return cn(
        "rounded-xl border bg-card p-3 text-left text-card-foreground transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
        disabled
            ? "cursor-not-allowed opacity-50"
            : selected
              ? "cursor-pointer border-[3px] border-primary shadow-xs"
              : "cursor-pointer border-border hover:bg-card-hover hover:shadow-xs"
    );
}

export function PressableSelectionCard({
    selected,
    disabled = false,
    onClick,
    children,
    className,
    "aria-label": ariaLabel,
    "data-testid": dataTestId,
}: PressableSelectionCardProps) {
    return (
        <button
            type="button"
            aria-pressed={selected}
            aria-label={ariaLabel}
            data-testid={dataTestId}
            disabled={disabled}
            onClick={onClick}
            className={cn(
                "flex items-center gap-2",
                selectionCardClassName(selected, disabled),
                className
            )}
        >
            {selected ? (
                <Check className="size-4 shrink-0 text-primary" aria-hidden />
            ) : null}
            {children}
        </button>
    );
}
