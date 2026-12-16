import { expect, test } from "@playwright/test";
import { createE2eUser, seedPlayerCharacter } from "./support/api";
import { newPlayerContext, signInThroughUi } from "./support/ui";

test("seeded user signs in and sees the pulled character", async ({
    browser,
    baseURL,
}) => {
    const owner = await createE2eUser("smoke");
    const hero = await seedPlayerCharacter(owner, "Seeded Hero");
    const context = await newPlayerContext(browser, baseURL!);
    const page = await context.newPage();
    await signInThroughUi(page, owner);
    await page.goto("/characters/player");
    await expect(page.getByText(hero.name).first()).toBeVisible({
        timeout: 60_000,
    });
    await context.close();
});
