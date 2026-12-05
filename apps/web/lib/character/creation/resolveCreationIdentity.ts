import type { Locale } from "@rpv/domain";
import { contentRepo } from "@/lib/content/contentRepository";
import type { SystemKey } from "@/presets";

export type CreationIdentity = {
    name: string | null;
    race: string | null;
    characterClass: string | null;
    background: string | null;
};

function readText(value: unknown): string | undefined {
    if (typeof value !== "string") {
        return undefined;
    }

    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : undefined;
}

export function resolveCreationIdentity(
    formValues: Record<string, unknown>,
    system: SystemKey,
    contentLocale: Locale
): CreationIdentity {
    const repo = contentRepo(system);
    const name = readText(formValues.name) ?? null;
    const raceSlug = readText(formValues.race);
    const subraceSlug = readText(formValues.subrace);
    const classSlug = readText(formValues.characterClass);
    const subclassSlug = readText(formValues.subclass);
    const backgroundSlug = readText(formValues.background);

    const race = raceSlug ? repo.getRace(raceSlug, contentLocale) : undefined;
    const subrace = subraceSlug
        ? repo.getSubrace(subraceSlug, contentLocale)
        : undefined;
    const characterClass = classSlug
        ? repo.getClass(classSlug, contentLocale)
        : undefined;
    const subclass = subclassSlug
        ? repo.getSubclass(subclassSlug, contentLocale)
        : undefined;
    const background = backgroundSlug
        ? repo.getBackground(backgroundSlug, contentLocale)
        : undefined;

    const raceName = race?.name ?? raceSlug ?? null;
    const subraceName = subrace?.name ?? null;
    const raceLabel =
        raceName && subraceName ? `${raceName} · ${subraceName}` : raceName;

    const className = characterClass?.name ?? classSlug ?? null;
    const subclassName = subclass?.name ?? null;
    const classLabel =
        className && subclassName
            ? `${className} · ${subclassName}`
            : className;

    return {
        name,
        race: raceLabel,
        characterClass: classLabel,
        background: background?.name ?? backgroundSlug ?? null,
    };
}
