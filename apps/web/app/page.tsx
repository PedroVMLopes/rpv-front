import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Button } from "@/components/ui/button";
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from "@/components/ui/card";
import { BETA_FEEDBACK_URL } from "@/lib/layout/featureFlags";

export default async function Home() {
    const t = await getTranslations("home");
    const tested = ["wizard", "sheet", "levelUp", "language"] as const;
    const limits = ["local", "scope", "content"] as const;

    return (
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 py-4 md:py-10">
            <header className="flex flex-col gap-3">
                <span className="w-fit rounded-full border border-primary/60 px-3 py-0.5 text-xs font-semibold uppercase tracking-wider text-primary">
                    {t("badge")}
                </span>
                <h1 className="font-serif text-3xl font-bold md:text-4xl">
                    {t("title")}
                </h1>
                <p className="text-muted-foreground">{t("intro")}</p>
                <div className="flex flex-wrap gap-2 pt-1">
                    <Button asChild size="lg">
                        <Link href="/characters/player/create">
                            {t("createCta")}
                        </Link>
                    </Button>
                    <Button asChild size="lg" variant="outline">
                        <Link href="/characters/player">{t("listCta")}</Link>
                    </Button>
                </div>
            </header>

            <div className="grid gap-4 md:grid-cols-2">
                <Card className="gap-3 py-4">
                    <CardHeader className="px-4">
                        <CardTitle>{t("testTitle")}</CardTitle>
                        <CardDescription>{t("testSubtitle")}</CardDescription>
                    </CardHeader>
                    <CardContent className="px-4">
                        <ul className="list-disc space-y-1 pl-5 text-sm">
                            {tested.map((key) => (
                                <li key={key}>{t(`tested.${key}`)}</li>
                            ))}
                        </ul>
                    </CardContent>
                </Card>

                <Card className="gap-3 py-4">
                    <CardHeader className="px-4">
                        <CardTitle>{t("limitsTitle")}</CardTitle>
                        <CardDescription>{t("limitsSubtitle")}</CardDescription>
                    </CardHeader>
                    <CardContent className="px-4">
                        <ul className="list-disc space-y-1 pl-5 text-sm">
                            {limits.map((key) => (
                                <li key={key}>{t(`limits.${key}`)}</li>
                            ))}
                        </ul>
                    </CardContent>
                </Card>
            </div>

            {BETA_FEEDBACK_URL ? (
                <p className="text-sm">
                    {t("feedbackPrompt")}{" "}
                    <a
                        className="font-semibold text-primary underline underline-offset-4"
                        href={BETA_FEEDBACK_URL}
                        target="_blank"
                        rel="noreferrer"
                    >
                        {t("feedbackLink")}
                    </a>
                </p>
            ) : null}
        </div>
    );
}
