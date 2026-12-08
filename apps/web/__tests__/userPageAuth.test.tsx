/**
 * @jest-environment jsdom
 */
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import type { Session, User } from "@supabase/supabase-js";
import UserPage from "../app/user/page";
import { MIN_PASSWORD_LENGTH } from "../components/account/AccountSyncSection";
import enMessages from "../messages/en.json";
import ptMessages from "../messages/pt-BR.json";
import { useAuthStore } from "../store/useAuthStore";
import { useSyncStatusStore } from "../store/useSyncStatusStore";

const mockRefresh = jest.fn();
const mockToast = {
    success: jest.fn(),
    info: jest.fn(),
    error: jest.fn(),
};

jest.mock("next/navigation", () => ({
    useRouter: () => ({ refresh: mockRefresh }),
    usePathname: () => "/user",
    useParams: () => ({}),
}));
jest.mock("../i18n/locale", () => ({
    setUserLocale: jest.fn(() => Promise.resolve()),
}));
jest.mock("sonner", () => ({
    toast: {
        success: (...args: unknown[]) => mockToast.success(...args),
        info: (...args: unknown[]) => mockToast.info(...args),
        error: (...args: unknown[]) => mockToast.error(...args),
    },
}));

const account = enMessages.user.account;
const initialAuthStore = useAuthStore.getState();

function renderPage(locale: "en" | "pt-BR" = "en") {
    return render(
        <NextIntlClientProvider
            locale={locale}
            messages={locale === "en" ? enMessages : ptMessages}
        >
            <UserPage />
        </NextIntlClientProvider>
    );
}

function makeUser(): User {
    return {
        id: "11111111-1111-4111-8111-111111111111",
        email: "hero@example.com",
        user_metadata: {},
        app_metadata: {},
        aud: "authenticated",
        created_at: "2026-01-01T00:00:00.000Z",
    } as User;
}

function setGuest(overrides: Partial<ReturnType<typeof useAuthStore.getState>> = {}) {
    act(() => {
        useAuthStore.setState({
            status: "guest",
            isConfigured: true,
            hasInitialized: true,
            ...overrides,
        });
    });
}

function setAuthenticated(
    overrides: Partial<ReturnType<typeof useAuthStore.getState>> = {}
) {
    const user = makeUser();
    act(() => {
        useAuthStore.setState({
            status: "authenticated",
            isConfigured: true,
            hasInitialized: true,
            user,
            session: { access_token: "t", user } as Session,
            profile: { id: user.id, displayName: "Hero", email: user.email ?? null },
            soloWorkspace: {
                profileId: user.id,
                displayName: "Hero",
                campaignId: "c",
                sessionId: "s",
                created: false,
                fromCache: false,
            },
            ...overrides,
        });
    });
}

beforeEach(() => {
    act(() => {
        useAuthStore.setState(initialAuthStore, true);
        useSyncStatusStore.getState().reset("guest");
    });
    mockToast.success.mockReset();
    mockToast.info.mockReset();
    mockToast.error.mockReset();
});

describe("/user page: preferences", () => {
    it("keeps the title, theme switcher and language switcher", () => {
        setGuest();
        renderPage();

        expect(
            screen.getByRole("heading", { level: 1, name: enMessages.user.title })
        ).toBeInTheDocument();
        expect(
            screen.getByRole("heading", { level: 2, name: enMessages.user.preferences })
        ).toBeInTheDocument();
        expect(
            screen.getByRole("button", { name: enMessages.common.themeDark })
        ).toBeInTheDocument();
        expect(screen.getAllByRole("combobox").length).toBeGreaterThanOrEqual(1);
    });

    it("renders the account section in Portuguese too", () => {
        setGuest();
        renderPage("pt-BR");

        expect(
            screen.getByRole("heading", { level: 2, name: ptMessages.user.account.title })
        ).toBeInTheDocument();
        expect(
            screen.getByRole("tab", { name: ptMessages.user.account.guest.signInTab })
        ).toBeInTheDocument();
    });
});

describe("/user page: i18n parity", () => {
    function keys(value: unknown, prefix = ""): string[] {
        if (value === null || typeof value !== "object") return [prefix];
        return Object.entries(value as Record<string, unknown>).flatMap(([k, v]) =>
            keys(v, prefix ? `${prefix}.${k}` : k)
        );
    }

    it("has symmetric user.account keys in en and pt-BR", () => {
        expect(keys(ptMessages.user.account).sort()).toEqual(
            keys(enMessages.user.account).sort()
        );
    });
});

describe("/user page: unconfigured", () => {
    it("shows the notice and no auth form", () => {
        setGuest({ isConfigured: false });
        renderPage();

        expect(screen.getByText(account.unconfigured.title)).toBeInTheDocument();
        expect(screen.getByText(account.unconfigured.body)).toBeInTheDocument();
        expect(screen.queryByRole("tablist")).not.toBeInTheDocument();
        expect(screen.queryByLabelText(account.fields.email)).not.toBeInTheDocument();
        // Preferences still work.
        expect(
            screen.getByRole("heading", { level: 2, name: enMessages.user.preferences })
        ).toBeInTheDocument();
    });
});

describe("/user page: loading", () => {
    it("shows a status while the session is being restored", () => {
        act(() => {
            useAuthStore.setState({ status: "loading", isConfigured: true });
        });
        renderPage();

        expect(screen.getByRole("status")).toHaveTextContent(account.loading);
        expect(screen.queryByRole("tablist")).not.toBeInTheDocument();
    });
});

describe("/user page: guest", () => {
    it("shows accessible Sign in / Create account tabs and the local-safe note", async () => {
        setGuest();
        const user = userEvent.setup();
        renderPage();

        const tablist = screen.getByRole("tablist", { name: account.guest.tabsLabel });
        const signInTab = within(tablist).getByRole("tab", {
            name: account.guest.signInTab,
        });
        const signUpTab = within(tablist).getByRole("tab", {
            name: account.guest.signUpTab,
        });
        expect(signInTab).toHaveAttribute("aria-selected", "true");
        expect(signUpTab).toHaveAttribute("aria-selected", "false");
        expect(screen.getByRole("tabpanel")).toHaveAccessibleName(
            account.guest.signInTab
        );
        expect(screen.getByText(account.guest.localSafe)).toBeInTheDocument();
        expect(
            screen.queryByLabelText(account.fields.displayName)
        ).not.toBeInTheDocument();

        await user.click(signUpTab);

        expect(signUpTab).toHaveAttribute("aria-selected", "true");
        expect(signInTab).toHaveAttribute("aria-selected", "false");
        expect(screen.getByLabelText(account.fields.displayName)).toBeInTheDocument();
        expect(screen.getByRole("tabpanel")).toHaveAccessibleName(
            account.guest.signUpTab
        );
    });

    it("validates required fields client-side before calling the store", async () => {
        const signIn = jest.fn();
        setGuest({ signInWithPassword: signIn });
        const user = userEvent.setup();
        renderPage();

        await user.click(
            screen.getByRole("button", { name: account.actions.signIn })
        );

        expect(screen.getByText(account.validation.emailRequired)).toBeInTheDocument();
        expect(
            screen.getByText(account.validation.passwordRequired)
        ).toBeInTheDocument();
        expect(screen.getByLabelText(account.fields.email)).toHaveAttribute(
            "aria-invalid",
            "true"
        );
        expect(signIn).not.toHaveBeenCalled();

        await user.type(screen.getByLabelText(account.fields.email), "not-an-email");
        await user.type(screen.getByLabelText(account.fields.password), "secret12");
        await user.click(
            screen.getByRole("button", { name: account.actions.signIn })
        );

        expect(screen.getByText(account.validation.emailInvalid)).toBeInTheDocument();
        expect(signIn).not.toHaveBeenCalled();
    });

    it("signs in with trimmed credentials and confirms with a toast", async () => {
        const signIn = jest.fn(() => Promise.resolve({ ok: true }));
        setGuest({ signInWithPassword: signIn });
        const user = userEvent.setup();
        renderPage();

        await user.type(
            screen.getByLabelText(account.fields.email),
            "hero@example.com"
        );
        await user.type(screen.getByLabelText(account.fields.password), "secret12");
        await user.click(
            screen.getByRole("button", { name: account.actions.signIn })
        );

        await waitFor(() =>
            expect(signIn).toHaveBeenCalledWith({
                email: "hero@example.com",
                password: "secret12",
            })
        );
        await waitFor(() =>
            expect(mockToast.success).toHaveBeenCalledWith(account.toast.signedIn)
        );
        expect(screen.getByLabelText(account.fields.password)).toHaveValue("");
    });

    it("renders the server error in an alert and clears it when switching tabs", async () => {
        const signIn = jest.fn(() => {
            act(() => {
                useAuthStore.setState({ authError: "Invalid login credentials" });
            });
            return Promise.resolve({ ok: false, error: "Invalid login credentials" });
        });
        setGuest({ signInWithPassword: signIn });
        const user = userEvent.setup();
        renderPage();

        await user.type(screen.getByLabelText(account.fields.email), "a@b.co");
        await user.type(screen.getByLabelText(account.fields.password), "wrong");
        await user.click(
            screen.getByRole("button", { name: account.actions.signIn })
        );

        expect(await screen.findByRole("alert")).toHaveTextContent(
            "Invalid login credentials"
        );
        expect(mockToast.success).not.toHaveBeenCalled();

        await user.click(screen.getByRole("tab", { name: account.guest.signUpTab }));
        expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });

    it("sign-up enforces the password length and sends the optional display name", async () => {
        const signUp = jest.fn(() => Promise.resolve({ ok: true }));
        setGuest({ signUpWithPassword: signUp });
        const user = userEvent.setup();
        renderPage();

        await user.click(screen.getByRole("tab", { name: account.guest.signUpTab }));
        await user.type(screen.getByLabelText(account.fields.displayName), "Newbie");
        await user.type(screen.getByLabelText(account.fields.email), "new@example.com");
        await user.type(screen.getByLabelText(account.fields.password), "123");
        await user.click(
            screen.getByRole("button", { name: account.actions.signUp })
        );

        expect(
            screen.getByText(`Use at least ${MIN_PASSWORD_LENGTH} characters.`)
        ).toBeInTheDocument();
        expect(signUp).not.toHaveBeenCalled();

        await user.clear(screen.getByLabelText(account.fields.password));
        await user.type(screen.getByLabelText(account.fields.password), "secret12");
        await user.click(
            screen.getByRole("button", { name: account.actions.signUp })
        );

        await waitFor(() =>
            expect(signUp).toHaveBeenCalledWith({
                email: "new@example.com",
                password: "secret12",
                displayName: "Newbie",
            })
        );
        await waitFor(() =>
            expect(mockToast.success).toHaveBeenCalledWith(account.toast.signedUp)
        );
    });

    it("asks to confirm the e-mail and returns to the sign-in tab when confirmation is required", async () => {
        const signUp = jest.fn(() =>
            Promise.resolve({ ok: true, needsEmailConfirmation: true })
        );
        setGuest({ signUpWithPassword: signUp });
        const user = userEvent.setup();
        renderPage();

        await user.click(screen.getByRole("tab", { name: account.guest.signUpTab }));
        await user.type(screen.getByLabelText(account.fields.email), "new@example.com");
        await user.type(screen.getByLabelText(account.fields.password), "secret12");
        await user.click(
            screen.getByRole("button", { name: account.actions.signUp })
        );

        await waitFor(() =>
            expect(mockToast.info).toHaveBeenCalledWith(account.toast.checkEmail)
        );
        expect(
            screen.getByRole("tab", { name: account.guest.signInTab })
        ).toHaveAttribute("aria-selected", "true");
    });

    it("disables the submit button while a request is in flight", () => {
        setGuest({ isSubmitting: true });
        renderPage();

        expect(
            screen.getByRole("button", { name: account.actions.submitting })
        ).toBeDisabled();
    });
});

describe("/user page: authenticated", () => {
    it("shows the profile, sync status, counters and last synced time", () => {
        setAuthenticated();
        act(() => {
            const sync = useSyncStatusStore.getState();
            sync.setMode("syncing");
            sync.setPendingCount(3);
            sync.setLastSyncedAt("2026-02-03T10:15:00.000Z");
        });
        renderPage();

        expect(screen.getByText("Hero")).toBeInTheDocument();
        expect(screen.getByText("hero@example.com")).toBeInTheDocument();
        expect(screen.getByTestId("sync-status-badge")).toHaveTextContent(
            account.sync.status.syncing
        );
        expect(screen.getByTestId("sync-pending-count")).toHaveTextContent("3");
        const lastSynced = screen.getByTestId("sync-last-synced");
        expect(lastSynced).not.toHaveTextContent(account.sync.never);
        expect(lastSynced.textContent).toMatch(/2026|26/);
        expect(screen.queryByRole("tablist")).not.toBeInTheDocument();
    });

    it.each(["online", "offline", "error", "guest"] as const)(
        "labels the %s sync status",
        (mode) => {
            setAuthenticated();
            act(() => useSyncStatusStore.getState().setMode(mode));
            renderPage();

            expect(screen.getByTestId("sync-status-badge")).toHaveTextContent(
                account.sync.status[mode]
            );
        }
    );

    it("shows 'never' before the first sync and hides peers when nobody else is online", () => {
        setAuthenticated();
        act(() => useSyncStatusStore.getState().setMode("online"));
        renderPage();

        expect(screen.getByTestId("sync-last-synced")).toHaveTextContent(
            account.sync.never
        );
        expect(screen.queryByTestId("sync-peers-count")).not.toBeInTheDocument();
    });

    it("shows the connected peers count when greater than zero", () => {
        setAuthenticated({
            connectedPeers: [
                { userId: "p1", displayName: "A", onlineAt: "2026-01-01T00:00:00Z" },
                { userId: "p2", displayName: "B", onlineAt: "2026-01-01T00:00:01Z" },
            ],
        });
        renderPage();

        expect(screen.getByTestId("sync-peers-count")).toHaveTextContent("2");
    });

    it("explains when the cached workspace is being used and surfaces errors", () => {
        setAuthenticated({
            soloWorkspace: {
                profileId: "p",
                displayName: "Hero",
                campaignId: "c",
                sessionId: "s",
                created: false,
                fromCache: true,
            },
            authError: "Could not prepare your workspace",
        });
        renderPage();

        expect(screen.getByText(account.sync.workspaceCached)).toBeInTheDocument();
        expect(screen.getByRole("alert")).toHaveTextContent(
            "Could not prepare your workspace"
        );
    });

    it("Sync now triggers a sync", async () => {
        const syncNow = jest.fn(() => Promise.resolve());
        setAuthenticated({ syncNow });
        act(() => useSyncStatusStore.getState().setMode("online"));
        const user = userEvent.setup();
        renderPage();

        await user.click(
            screen.getByRole("button", { name: account.actions.syncNow })
        );

        await waitFor(() => expect(syncNow).toHaveBeenCalledTimes(1));
        expect(mockToast.info).toHaveBeenCalledWith(account.toast.syncStarted);
    });

    it("Sign out calls the store and confirms that local data is kept", async () => {
        const signOut = jest.fn(() => Promise.resolve());
        setAuthenticated({ signOut });
        const user = userEvent.setup();
        renderPage();

        await user.click(
            screen.getByRole("button", { name: account.actions.signOut })
        );

        await waitFor(() => expect(signOut).toHaveBeenCalledTimes(1));
        await waitFor(() =>
            expect(mockToast.success).toHaveBeenCalledWith(account.toast.signedOut)
        );
    });

    it("falls back to the guest form after signing out", async () => {
        const signOut = jest.fn(() => {
            act(() => {
                useAuthStore.setState({
                    status: "guest",
                    user: null,
                    session: null,
                    profile: null,
                    soloWorkspace: null,
                });
            });
            return Promise.resolve();
        });
        setAuthenticated({ signOut });
        const user = userEvent.setup();
        renderPage();

        await user.click(
            screen.getByRole("button", { name: account.actions.signOut })
        );

        expect(await screen.findByRole("tablist")).toBeInTheDocument();
        expect(screen.queryByText("hero@example.com")).not.toBeInTheDocument();
    });
});
