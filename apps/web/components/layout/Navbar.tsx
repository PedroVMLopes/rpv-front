"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { FaGear, FaUser } from "react-icons/fa6";
import { SyncStatusBadge } from "@/components/sync/SyncStatusBadge";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { PLAY_FEATURES_ENABLED } from "@/lib/layout/featureFlags";
import { cn } from "@/lib/utils";

function isRouteActive(pathname: string, href: string): boolean {
    if (href === "/") {
        return pathname === "/";
    }

    return pathname === href || pathname.startsWith(`${href}/`);
}

function navLinkClassName(active: boolean): string {
    return cn(
        "text-sm font-medium transition-colors",
        active ? "text-primary-text" : "text-foreground/70 hover:text-foreground"
    );
}

export default function Navbar() {
    const pathname = usePathname();
    const t = useTranslations("nav");

    const isHomeActive = isRouteActive(pathname, "/");
    const isCharactersActive = isRouteActive(pathname, "/characters");
    const isEncountersActive = isRouteActive(pathname, "/encounters");
    const isCampaignsActive =
        isRouteActive(pathname, "/campaigns") ||
        isRouteActive(pathname, "/join");
    const isUserActive = isRouteActive(pathname, "/user");

    return (
        <header className="flex w-full items-center justify-between gap-4">
            <nav
                className="flex min-w-0 items-center gap-3 sm:gap-4"
                aria-label="Main"
            >
                <Link
                    href="/"
                    className={cn(
                        "text-xl font-bold tracking-tight transition-colors",
                        isHomeActive
                            ? "text-primary-text"
                            : "text-foreground hover:text-primary-text"
                    )}
                >
                    RPV
                </Link>

                <Separator
                    orientation="vertical"
                    className="h-5 w-px bg-foreground/40 data-[orientation=vertical]:h-5"
                />

                <Link
                    href="/characters"
                    className={navLinkClassName(isCharactersActive)}
                >
                    {t("characters")}
                </Link>

                {PLAY_FEATURES_ENABLED ? (
                    <>
                        <Link
                            href="/campaigns"
                            className={navLinkClassName(isCampaignsActive)}
                        >
                            {t("campaigns")}
                        </Link>
                        <Link
                            href="/encounters"
                            className={navLinkClassName(isEncountersActive)}
                        >
                            {t("encounters")}
                        </Link>
                    </>
                ) : null}
            </nav>

            <div className="flex shrink-0 items-center gap-1">
                <SyncStatusBadge className="mr-1 max-sm:hidden" />
                <Button
                    asChild
                    variant="ghost"
                    size="icon"
                    className={cn(isUserActive && "text-primary-text")}
                >
                    <Link href="/user" aria-label={t("settings")}>
                        <FaGear className="size-4" />
                    </Link>
                </Button>
                <Button
                    asChild
                    variant="ghost"
                    size="icon"
                    className={cn(isUserActive && "text-primary-text")}
                >
                    <Link href="/user" aria-label={t("user")}>
                        <FaUser className="size-4" />
                    </Link>
                </Button>
            </div>
        </header>
    );
}
