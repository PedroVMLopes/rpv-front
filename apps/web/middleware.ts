import { NextResponse, type NextRequest } from "next/server";
import {
    PLAY_FEATURES_ENABLED,
    PLAY_FEATURE_ROUTE_PREFIXES,
} from "@/lib/layout/featureFlags";

export function middleware(request: NextRequest) {
    if (PLAY_FEATURES_ENABLED) {
        return NextResponse.next();
    }

    const { pathname } = request.nextUrl;
    const hidden = PLAY_FEATURE_ROUTE_PREFIXES.some(
        (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
    );

    if (!hidden) {
        return NextResponse.next();
    }

    const url = request.nextUrl.clone();
    url.pathname = "/characters";
    url.search = "";
    return NextResponse.redirect(url);
}

export const config = {
    matcher: [
        "/campaigns/:path*",
        "/join/:path*",
        "/encounters/:path*",
        "/Iniciatives/:path*",
        "/characters/enemy/:path*",
        "/characters/npc/:path*",
        "/forge/:path*",
        "/tests/:path*",
    ],
};
