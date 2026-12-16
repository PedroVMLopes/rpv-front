import { expect, test, type Page } from "@playwright/test";
import {
    createCampaignViaApi,
    createE2eUser,
    joinCampaignViaApi,
    seedPlayerCharacter,
} from "./support/api";
import { newPlayerContext, signInThroughUi } from "./support/ui";

async function openSession(page: Page, name: string) {
    const card = page.getByTestId("play-session-card");
    await card.getByLabel("Name", { exact: true }).fill(name);
    await card.getByRole("button", { name: "Open session", exact: true }).click();
    await expect(
        card.getByRole("button", { name: "Close session" })
    ).toBeVisible();
}

test("enemy hit points stay hidden from players; a party roll reaches the feed", async ({
    browser,
    baseURL,
}) => {
    const owner = await createE2eUser("guide");
    const player = await createE2eUser("hero");
    const hero = await seedPlayerCharacter(player, "Aria Combat");
    const { campaignId, inviteCode } = await createCampaignViaApi(
        owner,
        "Combat E2E"
    );
    await joinCampaignViaApi(player, inviteCode, hero.id);

    const ownerContext = await newPlayerContext(browser, baseURL!);
    const ownerPage = await ownerContext.newPage();
    await signInThroughUi(ownerPage, owner);
    await ownerPage.goto(`/campaigns/${campaignId}`);

    await openSession(ownerPage, "Combat night");
    const ownerEncounter = ownerPage.getByTestId("play-encounter-card");
    await ownerEncounter.getByLabel("Encounter name").fill("North gate");
    await ownerEncounter
        .getByRole("button", { name: "Open encounter", exact: true })
        .click();

    const addFoe = ownerEncounter.getByTestId("play-add-combatant");
    await addFoe.getByLabel("Name", { exact: true }).fill("Goblin Boss");
    await addFoe.getByLabel("Hit points").fill("12");
    await addFoe.getByLabel("Note").fill("Carries the gate key");
    await addFoe.getByRole("button", { name: "Add enemy", exact: true }).click();
    await expect(ownerEncounter.getByText("12 / 12")).toBeVisible();

    const playerContext = await newPlayerContext(browser, baseURL!);
    const playerPage = await playerContext.newPage();
    await signInThroughUi(playerPage, player);
    await playerPage.goto(`/campaigns/${campaignId}`);

    const foe = playerPage
        .getByTestId("play-combatant")
        .filter({ hasText: "Goblin Boss" });
    await expect(foe).toBeVisible();
    await expect(foe).toContainText("Hidden");
    await expect(foe).not.toContainText("12");
    await expect(foe).not.toContainText("Carries the gate key");

    await playerPage.goto(`/campaigns/${campaignId}/characters/${hero.id}`);
    await playerPage.getByRole("button", { name: "Open dice roller" }).click();
    await playerPage.getByRole("button", { name: "d20", exact: true }).click();
    await playerPage.getByRole("button", { name: "17", exact: true }).click();

    await ownerPage.getByRole("button", { name: "Refresh table" }).click();
    await expect(
        ownerPage.getByTestId("play-feed-session").getByText("17", { exact: true })
    ).toBeVisible();

    await ownerContext.close();
    await playerContext.close();
});
