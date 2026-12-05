import type { SystemKey } from "@/presets";
import { listDndSheetDestinations } from "./destinations.dnd";
import type { SheetDestination, SheetFindContext } from "./types";

const destinationsBySystem: Partial<
    Record<SystemKey, (ctx: SheetFindContext) => SheetDestination[]>
> = {
    dnd: listDndSheetDestinations,
};

/**
 * Places on the sheet for `system`. An unknown system gets an empty list
 * until it registers its own destinations next to the D&D file.
 */
export function listSheetDestinations(
    system: SystemKey,
    ctx: SheetFindContext
): SheetDestination[] {
    return destinationsBySystem[system]?.(ctx) ?? [];
}
