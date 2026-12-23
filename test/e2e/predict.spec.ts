import { expect, joinFree, newFan, openMatch, openTab, test } from "./support/fan";

/** §12 point 6: predict. */

test("a guess made before joining is saved right after, and is still there after a reload", async ({
  page,
}) => {
  await openMatch(page);
  await openTab(page, "Predict");
  const predict = page.getByRole("region", { name: "Predict", exact: true });
  const guess = predict.getByRole("button", { name: "6 to 10" });
  const yourOvers = page.getByRole("region", { name: "Your overs" });

  await guess.click();
  await joinFree(page, newFan("Vikram"));

  // If the over started while joining, the app says "Too late" and offers the next one.
  await expect(async () => {
    if (await yourOvers.isHidden()) await guess.click({ timeout: 1_000 });
    await expect(yourOvers).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  await expect(yourOvers.getByRole("listitem")).toHaveText([/Over \d+ · 6 to 10 runs/]);

  await page.reload();
  await openTab(page, "Predict");
  await expect(yourOvers.getByRole("listitem")).toHaveText([/Over \d+ · 6 to 10 runs/]);
});
