import { expect, type BrowserContext, type Page } from "@playwright/test";
import type { E2eUser } from "./api";

/** Pin the UI language so selectors can use English labels. */
export async function newPlayerContext(
    browser: import("@playwright/test").Browser,
    baseURL: string
): Promise<BrowserContext> {
    const context = await browser.newContext({
        baseURL,
        locale: "en-US",
        permissions: ["clipboard-read", "clipboard-write"],
        ...(process.env.E2E_VIDEO === "1"
            ? {
                  recordVideo: {
                      dir: process.env.E2E_VIDEO_DIR ?? "test-results/videos",
                      size: { width: 1280, height: 720 },
                  },
                  viewport: { width: 1280, height: 720 },
              }
            : {}),
    });
    await context.addCookies([
        { name: "NEXT_LOCALE", value: "en", url: baseURL },
    ]);
    return context;
}

/** Sign in through the real Account form (`/user`). */
export async function signInThroughUi(page: Page, user: E2eUser): Promise<void> {
    await page.goto("/user");
    await page.getByLabel("Email", { exact: true }).fill(user.email);
    await page.getByLabel("Password", { exact: true }).fill(user.password);
    await page.getByRole("button", { name: "Sign in", exact: true }).last().click();
    await expect(
        page.getByRole("button", { name: "Sign out" })
    ).toBeVisible();
}
