"use server";

import { cookies, headers } from "next/headers";
import { DEFAULT_LOCALE, isLocale, type Locale } from "@rpv/domain";

/**
 * The UI language is a user preference persisted in a cookie (no URL prefix).
 * It is intentionally independent from the content language, which is a property
 * of the content itself.
 */
const UI_LOCALE_COOKIE = "NEXT_LOCALE";

function resolveLocaleFromAcceptLanguage(header: string | null): Locale {
    const preferred = (header ?? "")
        .split(",")
        .map((part) => part.split(";")[0]?.trim().toLowerCase() ?? "");

    for (const tag of preferred) {
        if (tag === "pt" || tag.startsWith("pt-")) {
            return "pt-BR";
        }
        if (tag === "en" || tag.startsWith("en-")) {
            return "en";
        }
    }

    return DEFAULT_LOCALE;
}

export async function getUserLocale(): Promise<Locale> {
    const store = await cookies();
    const value = store.get(UI_LOCALE_COOKIE)?.value;

    if (isLocale(value)) {
        return value;
    }

    return resolveLocaleFromAcceptLanguage((await headers()).get("accept-language"));
}

export async function setUserLocale(locale: Locale): Promise<void> {
    const store = await cookies();
    store.set(UI_LOCALE_COOKIE, locale);
}
