"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { AlertTriangle, CloudOff, Loader2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { useSyncStatusStore } from "@/store/useSyncStatusStore";

type SyncStatusBadgeProps = {
    className?: string;
};

/** Small colored dot used as the status glyph. */
function StatusDot({ className }: { className: string }) {
    return (
        <span
            aria-hidden
            className={cn("inline-block size-1.5 shrink-0 rounded-full", className)}
        />
    );
}

/**
 * Compact sync indicator for the navbar and the player sheet.
 *
 * Priority: unresolved conflicts > guest > offline > error > syncing > synced.
 * The label is driven only by `useSyncStatusStore`; it never knows how sync
 * is performed (system-agnostic).
 */
export function SyncStatusBadge({ className }: SyncStatusBadgeProps) {
    const t = useTranslations("syncBadge");
    const mode = useSyncStatusStore((state) => state.mode);
    const pendingCount = useSyncStatusStore((state) => state.pendingCount);
    const conflicts = useSyncStatusStore((state) => state.conflicts);
    const dismissConflict = useSyncStatusStore(
        (state) => state.dismissConflict
    );
    const clearConflicts = useSyncStatusStore((state) => state.clearConflicts);
    const [dialogOpen, setDialogOpen] = useState(false);

    const conflictCount = conflicts.length;
    useEffect(() => {
        if (conflictCount === 0) setDialogOpen(false);
    }, [conflictCount]);

    const baseClass = "gap-1.5 font-medium";

    if (conflictCount > 0) {
        const current = conflicts[0];
        const label =
            conflictCount > 1
                ? t("conflictCount", { count: conflictCount })
                : t("conflict");
        const ariaLabel =
            conflictCount > 1
                ? t("conflictAriaCount", { count: conflictCount })
                : t("conflictAria");

        return (
            <>
                <button
                    type="button"
                    onClick={() => setDialogOpen(true)}
                    aria-label={ariaLabel}
                    aria-haspopup="dialog"
                    data-sync-mode="conflict"
                    className={cn(
                        "inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-md border border-amber-500/50 bg-amber-500/15 px-2 py-0.5 text-xs font-medium text-amber-900 transition-colors hover:bg-amber-500/25 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 dark:text-amber-100",
                        className
                    )}
                >
                    <AlertTriangle className="size-3" aria-hidden />
                    <span>{label}</span>
                </button>

                <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
                    <DialogContent className="sm:max-w-xl">
                        <DialogHeader>
                            <DialogTitle>{t("dialog.title")}</DialogTitle>
                            <DialogDescription>
                                {t("dialog.description")}
                            </DialogDescription>
                        </DialogHeader>

                        {conflictCount > 1 ? (
                            <p className="text-xs font-medium text-muted-foreground">
                                {t("dialog.position", {
                                    index: 1,
                                    count: conflictCount,
                                })}
                            </p>
                        ) : null}

                        <div className="grid gap-3 sm:grid-cols-2">
                            <section
                                aria-label={t("dialog.localLabel")}
                                className="flex min-w-0 flex-col gap-1 rounded-lg border-2 border-amber-500/40 bg-amber-500/10 p-3"
                            >
                                <h3 className="text-xs font-semibold uppercase tracking-wide">
                                    {t("dialog.localLabel")}
                                </h3>
                                <p
                                    data-testid="sync-conflict-local"
                                    className="max-h-48 overflow-y-auto whitespace-pre-wrap break-words text-sm"
                                >
                                    {current.localBody || t("dialog.emptyBody")}
                                </p>
                            </section>
                            <section
                                aria-label={t("dialog.serverLabel")}
                                className="flex min-w-0 flex-col gap-1 rounded-lg border-2 bg-card p-3 text-card-foreground"
                            >
                                <h3 className="text-xs font-semibold uppercase tracking-wide">
                                    {t("dialog.serverLabel")}
                                </h3>
                                <p
                                    data-testid="sync-conflict-server"
                                    className="max-h-48 overflow-y-auto whitespace-pre-wrap break-words text-sm"
                                >
                                    {current.serverBody || t("dialog.emptyBody")}
                                </p>
                            </section>
                        </div>

                        <p className="text-sm text-muted-foreground">
                            {t("dialog.preserved")}
                        </p>

                        <DialogFooter className="gap-2 sm:gap-2">
                            {conflictCount > 1 ? (
                                <Button
                                    type="button"
                                    variant="ghost"
                                    onClick={() => clearConflicts()}
                                >
                                    {t("dialog.dismissAll")}
                                </Button>
                            ) : null}
                            <Button
                                type="button"
                                onClick={() => dismissConflict(current.id)}
                            >
                                {t("dialog.dismiss")}
                            </Button>
                        </DialogFooter>
                    </DialogContent>
                </Dialog>
            </>
        );
    }

    if (mode === "guest") {
        return (
            <Badge
                asChild
                variant="dashed"
                className={cn(baseClass, "hover:text-foreground", className)}
            >
                <Link
                    href="/user"
                    aria-label={t("guestAria")}
                    data-sync-mode="guest"
                >
                    <StatusDot className="bg-muted-foreground/60" />
                    {t("guest")}
                </Link>
            </Badge>
        );
    }

    if (mode === "offline") {
        return (
            <Badge
                variant="outline"
                role="status"
                data-sync-mode="offline"
                className={cn(baseClass, className)}
            >
                <CloudOff aria-hidden />
                {pendingCount > 0
                    ? t("offlinePending", { count: pendingCount })
                    : t("offline")}
            </Badge>
        );
    }

    if (mode === "error") {
        return (
            <Badge
                variant="outline"
                role="status"
                data-sync-mode="error"
                className={cn(
                    baseClass,
                    "border-destructive/50 text-destructive",
                    className
                )}
            >
                <StatusDot className="bg-destructive" />
                {pendingCount > 0
                    ? t("errorPending", { count: pendingCount })
                    : t("error")}
            </Badge>
        );
    }

    if (mode === "syncing" || pendingCount > 0) {
        return (
            <Badge
                variant="outline"
                role="status"
                data-sync-mode="syncing"
                className={cn(baseClass, className)}
            >
                <Loader2 className="animate-spin" aria-hidden />
                {t("syncing")}
            </Badge>
        );
    }

    return (
        <Badge
            variant="outline"
            role="status"
            data-sync-mode="online"
            className={cn(baseClass, className)}
        >
            <StatusDot className="bg-emerald-500" />
            {t("synced")}
        </Badge>
    );
}

export default SyncStatusBadge;
