"use client";

import {
    createContext,
    useCallback,
    useContext,
    useLayoutEffect,
    useMemo,
    useState,
    type ReactNode,
} from "react";
import {
    SHEET_TABPANEL_ID,
    type SheetFindTarget,
} from "@/lib/character/sheetFind";

export const SHEET_FIND_HIGHLIGHT_MS = 1200;

export type SheetFindRequest = {
    token: number;
    target: SheetFindTarget;
};

type SheetFindContextValue = {
    request: SheetFindRequest | null;
    goTo: (target: SheetFindTarget) => void;
};

const SheetFindContext = createContext<SheetFindContextValue | null>(null);

export function SheetFindProvider({ children }: { children: ReactNode }) {
    const [request, setRequest] = useState<SheetFindRequest | null>(null);

    const goTo = useCallback((target: SheetFindTarget) => {
        setRequest((current) => ({
            token: (current?.token ?? 0) + 1,
            target,
        }));
    }, []);

    const value = useMemo(
        () => ({
            request,
            goTo,
        }),
        [request, goTo]
    );

    return (
        <SheetFindContext.Provider value={value}>
            {children}
        </SheetFindContext.Provider>
    );
}

export function useSheetFind(): SheetFindContextValue {
    const value = useContext(SheetFindContext);
    if (!value) {
        throw new Error("useSheetFind must be used within SheetFindProvider");
    }
    return value;
}

/** Safe for panels that also render outside the sheet, such as inventory tests. */
export function useSheetFindRequest(): SheetFindRequest | null {
    return useContext(SheetFindContext)?.request ?? null;
}

function prefersReducedMotion(): boolean {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
        return false;
    }

    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Scrolls to the requested place and marks it for the brief highlight.
 * If the node is not in the document yet, the effect waits for a later commit.
 */
export function useSheetFindScroll(request: SheetFindRequest | null): void {
    useLayoutEffect(() => {
        if (!request) {
            return;
        }

        const highlightEl = document.getElementById(request.target.anchorId);
        if (!highlightEl) {
            return;
        }

        const scrollEl =
            request.target.highlight === "tab"
                ? document.getElementById(SHEET_TABPANEL_ID)
                : highlightEl;
        if (!scrollEl) {
            return;
        }

        const reduce = prefersReducedMotion();
        scrollEl.scrollIntoView?.({
            block: "start",
            behavior: reduce ? "auto" : "smooth",
        });

        document.querySelectorAll("[data-sheet-find-hit]").forEach((node) => {
            node.removeAttribute("data-sheet-find-hit");
        });
        highlightEl.setAttribute("data-sheet-find-hit", "true");
        const timer = window.setTimeout(() => {
            highlightEl.removeAttribute("data-sheet-find-hit");
        }, SHEET_FIND_HIGHLIGHT_MS);

        return () => {
            window.clearTimeout(timer);
        };
    }, [request]);
}
