import { expect, test } from "@playwright/test";
import { createE2eUser, seedPlayerCharacter } from "./support/api";
import { newPlayerContext, signInThroughUi } from "./support/ui";

test("owner creates a campaign, player joins with the invite code", async ({
    browser,
    baseURL,
}) => {
    const owner = await createE2eUser("owner");
    const player = await createE2eUser("player");
    const hero = await seedPlayerCharacter(player, "Aria Invite");

    const ownerContext = await newPlayerContext(browser, baseURL!);
    const ownerPage = await ownerContext.newPage();
    await signInThroughUi(ownerPage, owner);

    await ownerPage.goto("/campaigns");
    await ownerPage.getByLabel("Campaign name").fill("Harbor crew E2E");
    await ownerPage
        .getByRole("button", { name: "Create campaign", exact: true })
        .click();
    await ownerPage.waitForURL(/\/campaigns\/[0-9a-f-]{36}$/);
    const inviteCode = (
        await ownerPage.getByTestId("invite-code").textContent()
    )?.trim();
    expect(inviteCode).toBeTruthy();

    const playerContext = await newPlayerContext(browser, baseURL!);
    const playerPage = await playerContext.newPage();
    await signInThroughUi(playerPage, player);

    await playerPage.goto(`/join/${inviteCode}`);
    await playerPage
        .getByLabel("Your character")
        .selectOption({ label: hero.name });
    await playerPage
        .getByRole("button", { name: "Take this seat", exact: true })
        .click();
    await playerPage.waitForURL(/\/campaigns\/[0-9a-f-]{36}$/);

    const seats = playerPage.getByTestId("campaign-seat");
    await expect(
        seats.filter({ hasText: player.displayName }).filter({ hasText: hero.name })
    ).toBeVisible();
    await expect(
        seats.filter({ hasText: owner.displayName }).filter({ hasText: "Guide" })
    ).toBeVisible();

    await ownerPage.reload();
    await expect(
        ownerPage
            .getByTestId("campaign-seat")
            .filter({ hasText: player.displayName })
            .filter({ hasText: hero.name })
    ).toBeVisible();

    await ownerContext.close();
    await playerContext.close();
});
