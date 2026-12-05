"use client";

import { createContext, useContext, type ReactNode } from "react";

export type SheetAccess = "owner" | "gm" | "read";

const SheetAccessContext = createContext<SheetAccess>("owner");

export function SheetAccessProvider({
    access,
    children,
}: {
    access: SheetAccess;
    children: ReactNode;
}) {
    return (
        <SheetAccessContext.Provider value={access}>
            {children}
        </SheetAccessContext.Provider>
    );
}

export function useSheetAccess(): SheetAccess {
    return useContext(SheetAccessContext);
}

export function useSheetCapabilities() {
    const access = useSheetAccess();
    const owner = access === "owner";
    const gm = access === "gm";
    return {
        access,
        canEditBuild: owner,
        canEditInventory: owner,
        canEditNotes: owner,
        canRest: owner,
        canEditResources: owner,
        canEditVitals: owner || gm,
        canEditConditions: owner || gm,
        canUndo: owner,
        canEditDeathSaves: owner,
        canEditExhaustion: owner,
        canEditConcentration: owner,
    };
}
