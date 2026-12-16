import { expect, test, type Page } from "@playwright/test";
import {
    createCampaignViaApi,
    createE2eUser,
    joinCampaignViaApi,
    seedPlayerCharacter,
} from "./support/api";
import { newPlayerContext, signInThroughUi } from "./support/ui";

async function openEncounter(page: Page, name: string) {
    const card = page.getByTestId("play-encounter-card");
    await card.getByLabel("Encounter name").fill(name);
    await card
        .getByRole("button", { name: /^Open (another )?encounter$/i })
        .click();
    await expect(card.getByRole("tab", { name: new RegExp(name) })).toHaveAttribute(
        "aria-selected",
        "true"
    );
}

test("two open encounters, moving a character, closing and reopening, restoring an enemy", async ({
    browser,
    baseURL,
}) => {
    const owner = await createE2eUser("guide");
    const player = await createE2eUser("hero");
    const hero = await seedPlayerCharacter(player, "Aria Parallel");
    const { campaignId, inviteCode } = await createCampaignViaApi(
        owner,
        "Parallel E2E"
    );
    await joinCampaignViaApi(player, inviteCode, hero.id);

    const ownerContext = await newPlayerContext(browser, baseURL!);
    const ownerPage = await ownerContext.newPage();
    ownerPage.on("dialog", (dialog) => void dialog.accept());
    await signInThroughUi(ownerPage, owner);
    await ownerPage.goto(`/campaigns/${campaignId}`);

    const session = ownerPage.getByTestId("play-session-card");
    await session.getByLabel("Name", { exact: true }).fill("Parallel night");
    await session.getByRole("button", { name: "Open session", exact: true }).click();
    await expect(
        session.getByRole("button", { name: "Close session" })
    ).toBeVisible();

    const encounter = ownerPage.getByTestId("play-encounter-card");
    await openEncounter(ownerPage, "North gate");
    await expect(
        encounter.getByTestId("play-participant").filter({ hasText: hero.name })
    ).toBeVisible();

    const addFoe = encounter.getByTestId("play-add-combatant");
    await addFoe.getByLabel("Name", { exact: true }).fill("Gate Warden");
    await addFoe.getByLabel("Hit points").fill("9");
    await addFoe.getByRole("button", { name: "Add enemy", exact: true }).click();
    await expect(
        encounter.getByTestId("play-combatant").filter({ hasText: "Gate Warden" })
    ).toContainText("9 / 9");

    await openEncounter(ownerPage, "Cellar");
    await expect(encounter.getByRole("tab")).toHaveCount(2);

    await encounter.getByRole("tab", { name: /North gate/ }).click();
    const removeFromEncounter = encounter.getByRole("button", {
        name: "Remove from encounter",
    });
    await expect(removeFromEncounter).toHaveCount(1);
    const heroRow = encounter
        .getByTestId("play-participant")
        .filter({ hasText: hero.name });
    await heroRow.getByLabel("Move to…").selectOption({ label: "Cellar" });
    await heroRow.getByRole("button", { name: "Move", exact: true }).click();

    await encounter.getByRole("tab", { name: /Cellar/ }).click();
    await expect(removeFromEncounter).toHaveCount(1);
    await expect(
        encounter.getByTestId("play-participant").filter({ hasText: hero.name })
    ).toBeVisible();
    await encounter.getByRole("tab", { name: /North gate/ }).click();
    await expect(removeFromEncounter).toHaveCount(0);
    await encounter.getByRole("tab", { name: /Cellar/ }).click();

    const playerContext = await newPlayerContext(browser, baseURL!);
    const playerPage = await playerContext.newPage();
    await signInThroughUi(playerPage, player);
    await playerPage.goto(`/campaigns/${campaignId}`);
    await expect(
        playerPage.getByTestId("play-encounter-card").getByRole("tab", { name: /Cellar/ })
    ).toBeVisible();

    await encounter.getByRole("tab", { name: /North gate/ }).click();
    await encounter
        .getByTestId("play-combatant")
        .filter({ hasText: "Gate Warden" })
        .getByRole("button", { name: "Remove", exact: true })
        .click();
    await expect(encounter.getByTestId("play-combatant")).toHaveCount(0);
    await encounter.getByRole("button", { name: "Restore" }).click();
    await expect(
        encounter.getByTestId("play-combatant").filter({ hasText: "Gate Warden" })
    ).toContainText("9 / 9");

    await encounter.getByRole("button", { name: "Close encounter" }).click();
    await expect(encounter.getByRole("tab")).toHaveCount(1);
    await expect(encounter.getByRole("tab", { name: /Cellar/ })).toBeVisible();

    await encounter.getByRole("button", { name: "Reopen encounter" }).click();
    await expect(encounter.getByRole("tab")).toHaveCount(2);
    await expect(encounter.getByRole("tab", { name: /North gate/ })).toBeVisible();

    await ownerContext.close();
    await playerContext.close();
});
