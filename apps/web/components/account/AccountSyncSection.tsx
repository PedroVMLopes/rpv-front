"use client";

import { useId, useState, type FormEvent } from "react";
import { useLocale, useTranslations } from "next-intl";
import { toast } from "sonner";
import {
    CloudOff,
    Info,
    LogIn,
    LogOut,
    RefreshCw,
    ShieldCheck,
    UserPlus,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import { cn } from "@/lib/utils";
import { useAuthStore } from "@/store/useAuthStore";
import {
    useSyncStatusStore,
    type SyncStatusMode,
} from "@/store/useSyncStatusStore";

/** Mirrors GoTrue's default minimum; server-side rules still apply. */
export const MIN_PASSWORD_LENGTH = 6;

type AccountTab = "signIn" | "signUp";
type FieldErrors = Partial<Record<"email" | "password", string>>;

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const STATUS_BADGE_VARIANT: Record<
    SyncStatusMode,
    "default" | "secondary" | "destructive" | "outline" | "dashed"
> = {
    online: "default",
    syncing: "secondary",
    offline: "outline",
    error: "destructive",
    guest: "dashed",
};

function Banner({
    role,
    tone = "info",
    children,
    id,
}: {
    role: "alert" | "status";
    tone?: "info" | "error";
    children: React.ReactNode;
    id?: string;
}) {
    return (
        <div
            id={id}
            role={role}
            className={cn(
                "flex items-start gap-2 rounded-md border px-3 py-2 text-sm",
                tone === "error"
                    ? "border-destructive/50 bg-destructive/10 text-destructive"
                    : "border-border bg-muted/40 text-muted-foreground"
            )}
        >
            <Info className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <div>{children}</div>
        </div>
    );
}

function GuestForm() {
    const t = useTranslations("user.account");
    const baseId = useId();
    const isSubmitting = useAuthStore((state) => state.isSubmitting);
    const authError = useAuthStore((state) => state.authError);
    const signIn = useAuthStore((state) => state.signInWithPassword);
    const signUp = useAuthStore((state) => state.signUpWithPassword);
    const clearAuthError = useAuthStore((state) => state.clearAuthError);

    const [tab, setTab] = useState<AccountTab>("signIn");
    const [displayName, setDisplayName] = useState("");
    const [email, setEmail] = useState("");
    const [password, setPassword] = useState("");
    const [errors, setErrors] = useState<FieldErrors>({});

    const selectTab = (next: AccountTab) => {
        setTab(next);
        setErrors({});
        clearAuthError();
    };

    const validate = (): FieldErrors => {
        const next: FieldErrors = {};
        const trimmedEmail = email.trim();
        if (trimmedEmail.length === 0) {
            next.email = t("validation.emailRequired");
        } else if (!EMAIL_PATTERN.test(trimmedEmail)) {
            next.email = t("validation.emailInvalid");
        }
        if (password.length === 0) {
            next.password = t("validation.passwordRequired");
        } else if (tab === "signUp" && password.length < MIN_PASSWORD_LENGTH) {
            next.password = t("validation.passwordTooShort", {
                min: MIN_PASSWORD_LENGTH,
            });
        }
        return next;
    };

    const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        const nextErrors = validate();
        setErrors(nextErrors);
        if (Object.keys(nextErrors).length > 0) return;

        if (tab === "signIn") {
            const result = await signIn({ email, password });
            if (result.ok) {
                setPassword("");
                toast.success(t("toast.signedIn"));
            }
            return;
        }

        const result = await signUp({ email, password, displayName });
        if (!result.ok) return;
        setPassword("");
        if (result.needsEmailConfirmation) {
            toast.info(t("toast.checkEmail"));
            selectTab("signIn");
        } else {
            toast.success(t("toast.signedUp"));
        }
    };

    const tabs: { id: AccountTab; label: string; icon: React.ReactNode }[] = [
        {
            id: "signIn",
            label: t("guest.signInTab"),
            icon: <LogIn aria-hidden="true" />,
        },
        {
            id: "signUp",
            label: t("guest.signUpTab"),
            icon: <UserPlus aria-hidden="true" />,
        },
    ];

    const fieldId = (name: string) => `${baseId}-${name}`;
    const panelId = `${baseId}-panel`;

    return (
        <div className="flex flex-col gap-4">
            <Banner role="status">
                <span className="flex items-center gap-1.5">
                    <ShieldCheck className="size-4" aria-hidden="true" />
                    {t("guest.localSafe")}
                </span>
            </Banner>

            <div
                role="tablist"
                aria-label={t("guest.tabsLabel")}
                className="grid grid-cols-2 gap-1 rounded-lg bg-muted p-1"
            >
                {tabs.map((item) => {
                    const selected = tab === item.id;
                    return (
                        <button
                            key={item.id}
                            type="button"
                            role="tab"
                            id={`${baseId}-tab-${item.id}`}
                            aria-selected={selected}
                            aria-controls={panelId}
                            tabIndex={selected ? 0 : -1}
                            onClick={() => selectTab(item.id)}
                            className={cn(
                                "inline-flex h-8 cursor-pointer items-center justify-center gap-1.5 rounded-md px-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&_svg]:size-4",
                                selected
                                    ? "bg-background text-foreground shadow-sm"
                                    : "text-muted-foreground hover:text-foreground"
                            )}
                        >
                            {item.icon}
                            {item.label}
                        </button>
                    );
                })}
            </div>

            <form
                id={panelId}
                role="tabpanel"
                aria-labelledby={`${baseId}-tab-${tab}`}
                noValidate
                onSubmit={onSubmit}
                className="flex flex-col gap-4"
            >
                {tab === "signUp" ? (
                    <div className="flex flex-col gap-2">
                        <Label htmlFor={fieldId("displayName")}>
                            {t("fields.displayName")}
                        </Label>
                        <Input
                            id={fieldId("displayName")}
                            name="displayName"
                            autoComplete="nickname"
                            placeholder={t("fields.displayNamePlaceholder")}
                            value={displayName}
                            onChange={(e) => setDisplayName(e.target.value)}
                        />
                    </div>
                ) : null}

                <div className="flex flex-col gap-2">
                    <Label htmlFor={fieldId("email")}>
                        {t("fields.email")}
                    </Label>
                    <Input
                        id={fieldId("email")}
                        name="email"
                        type="email"
                        autoComplete="email"
                        value={email}
                        aria-invalid={errors.email ? true : undefined}
                        aria-describedby={
                            errors.email ? fieldId("email-error") : undefined
                        }
                        onChange={(e) => setEmail(e.target.value)}
                    />
                    {errors.email ? (
                        <p
                            id={fieldId("email-error")}
                            className="text-sm text-destructive"
                        >
                            {errors.email}
                        </p>
                    ) : null}
                </div>

                <div className="flex flex-col gap-2">
                    <Label htmlFor={fieldId("password")}>
                        {t("fields.password")}
                    </Label>
                    <Input
                        id={fieldId("password")}
                        name="password"
                        type="password"
                        autoComplete={
                            tab === "signIn"
                                ? "current-password"
                                : "new-password"
                        }
                        value={password}
                        aria-invalid={errors.password ? true : undefined}
                        aria-describedby={
                            errors.password
                                ? fieldId("password-error")
                                : undefined
                        }
                        onChange={(e) => setPassword(e.target.value)}
                    />
                    {errors.password ? (
                        <p
                            id={fieldId("password-error")}
                            className="text-sm text-destructive"
                        >
                            {errors.password}
                        </p>
                    ) : null}
                </div>

                {authError ? (
                    <Banner role="alert" tone="error">
                        {authError}
                    </Banner>
                ) : null}

                <Button type="submit" disabled={isSubmitting}>
                    {tab === "signIn" ? (
                        <LogIn aria-hidden="true" />
                    ) : (
                        <UserPlus aria-hidden="true" />
                    )}
                    {isSubmitting
                        ? t("actions.submitting")
                        : tab === "signIn"
                          ? t("actions.signIn")
                          : t("actions.signUp")}
                </Button>
            </form>
        </div>
    );
}

function formatLastSynced(iso: string | null, locale: string): string | null {
    if (!iso) return null;
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return null;
    return new Intl.DateTimeFormat(locale, {
        dateStyle: "short",
        timeStyle: "short",
    }).format(date);
}

function AuthenticatedPanel() {
    const t = useTranslations("user.account");
    const locale = useLocale();
    const profile = useAuthStore((state) => state.profile);
    const user = useAuthStore((state) => state.user);
    const soloWorkspace = useAuthStore((state) => state.soloWorkspace);
    const connectedPeers = useAuthStore((state) => state.connectedPeers);
    const authError = useAuthStore((state) => state.authError);
    const isSubmitting = useAuthStore((state) => state.isSubmitting);
    const signOut = useAuthStore((state) => state.signOut);
    const syncNow = useAuthStore((state) => state.syncNow);

    const mode = useSyncStatusStore((state) => state.mode);
    const pendingCount = useSyncStatusStore((state) => state.pendingCount);
    const lastSyncedAt = useSyncStatusStore((state) => state.lastSyncedAt);

    const lastSynced = formatLastSynced(lastSyncedAt, locale);
    const email = profile?.email ?? user?.email ?? null;

    const onSignOut = async () => {
        await signOut();
        toast.success(t("toast.signedOut"));
    };

    const onSyncNow = async () => {
        toast.info(t("toast.syncStarted"));
        await syncNow();
    };

    return (
        <div className="flex flex-col gap-4">
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
                <dt className="text-muted-foreground">
                    {t("signedIn.displayName")}
                </dt>
                <dd className="font-medium">
                    {profile?.displayName || t("signedIn.noDisplayName")}
                </dd>
                <dt className="text-muted-foreground">{t("signedIn.email")}</dt>
                <dd className="font-medium break-all">{email ?? "—"}</dd>
            </dl>

            <Separator />

            <div className="flex flex-col gap-3">
                <h3 className="text-sm font-semibold">{t("sync.title")}</h3>
                <dl className="grid grid-cols-[auto_1fr] items-center gap-x-4 gap-y-2 text-sm">
                    <dt className="text-muted-foreground">
                        {t("sync.statusLabel")}
                    </dt>
                    <dd>
                        <Badge
                            variant={STATUS_BADGE_VARIANT[mode]}
                            data-testid="sync-status-badge"
                        >
                            {mode === "offline" ? (
                                <CloudOff aria-hidden="true" />
                            ) : null}
                            {t(`sync.status.${mode}`)}
                        </Badge>
                    </dd>

                    <dt className="text-muted-foreground">
                        {t("sync.pending")}
                    </dt>
                    <dd data-testid="sync-pending-count">{pendingCount}</dd>

                    <dt className="text-muted-foreground">
                        {t("sync.lastSynced")}
                    </dt>
                    <dd data-testid="sync-last-synced">
                        {lastSynced ?? t("sync.never")}
                    </dd>

                    {connectedPeers.length > 0 ? (
                        <>
                            <dt className="text-muted-foreground">
                                {t("sync.peers")}
                            </dt>
                            <dd data-testid="sync-peers-count">
                                {connectedPeers.length}
                            </dd>
                        </>
                    ) : null}
                </dl>

                {soloWorkspace?.fromCache ? (
                    <Banner role="status">{t("sync.workspaceCached")}</Banner>
                ) : null}
                {authError ? (
                    <Banner role="alert" tone="error">
                        {authError}
                    </Banner>
                ) : null}
            </div>

            <div className="flex flex-wrap gap-2">
                <Button
                    type="button"
                    variant="outline"
                    onClick={onSyncNow}
                    disabled={isSubmitting || mode === "syncing"}
                >
                    <RefreshCw aria-hidden="true" />
                    {t("actions.syncNow")}
                </Button>
                <Button
                    type="button"
                    variant="secondary"
                    onClick={onSignOut}
                    disabled={isSubmitting}
                >
                    <LogOut aria-hidden="true" />
                    {t("actions.signOut")}
                </Button>
            </div>
        </div>
    );
}

export default function AccountSyncSection() {
    const t = useTranslations("user.account");
    const status = useAuthStore((state) => state.status);
    const isConfigured = useAuthStore((state) => state.isConfigured);

    let body: React.ReactNode;
    if (!isConfigured) {
        body = (
            <Banner role="status">
                <p className="font-medium">{t("unconfigured.title")}</p>
                <p>{t("unconfigured.body")}</p>
            </Banner>
        );
    } else if (status === "loading") {
        body = (
            <p role="status" className="text-sm text-muted-foreground">
                {t("loading")}
            </p>
        );
    } else if (status === "authenticated") {
        body = <AuthenticatedPanel />;
    } else {
        body = <GuestForm />;
    }

    return (
        <Card className="max-w-xl">
            <CardHeader>
                <CardTitle>
                    <h2 className="text-lg">{t("title")}</h2>
                </CardTitle>
                <CardDescription>{t("description")}</CardDescription>
            </CardHeader>
            <CardContent>{body}</CardContent>
        </Card>
    );
}
