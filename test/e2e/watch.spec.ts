import { expect, openMatch, pill, scoreBar, test } from "./support/fan";

/** §12 point 6: watch live without login. */

test("a fan opens the live match from Home and the score moves, with no login", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("link", { name: "Watch live" }).click();
  await expect(page).toHaveURL(/\/match\/demo$/);
  await expect(pill(page)).toHaveText("Live");

  // A new ball arrives by itself: no reload, no sign-in sheet.
  const newest = page.getByRole("region", { name: "Commentary" }).getByRole("listitem").first();
  const before = await newest.innerText();
  await expect(newest).not.toHaveText(before, { useInnerText: true, timeout: 15_000 });
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // Nothing sticks out sideways on a phone.
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
});

test("going offline says so and stops the score; coming back catches up without a reload", async ({
  page,
  context,
}) => {
  await openMatch(page);
  const commentary = page.getByRole("region", { name: "Commentary" });

  await context.setOffline(true);
  await expect(pill(page)).toHaveText("Offline");
  const frozen = await scoreBar(page).innerText();
  const ballsBefore = await commentary.getByRole("listitem").count();
  // Longer than two balls: the match moves on, this phone must not.
  await page.waitForTimeout(7_000);
  expect(await scoreBar(page).innerText()).toBe(frozen);

  await context.setOffline(false);
  await expect(pill(page)).toHaveText("Live");
  await expect
    .poll(() => commentary.getByRole("listitem").count())
    .toBeGreaterThanOrEqual(ballsBefore + 2);
});
