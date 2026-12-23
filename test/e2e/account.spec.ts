import { expect, joinFree, newFan, test } from "./support/fan";

/** §12 point 6: sign up. */

test("a fan joins, stays signed in after a reload, signs out and signs back in", async ({
  page,
}) => {
  const fan = newFan("Asha");
  const account = page.getByRole("button", { name: "Asha , account" });
  await page.goto("/");
  await page.getByRole("banner").getByRole("link", { name: "Sign in" }).click();
  const signIn = page.getByRole("dialog", { name: "Sign in" });
  await signIn.getByRole("button", { name: "Join free" }).click();
  await joinFree(page, fan);
  await expect(account).toBeVisible();

  await page.reload();
  await account.click();
  await expect(page.getByText(fan.email)).toBeVisible();
  await page.getByRole("button", { name: "Sign out" }).click();

  await page.getByRole("banner").getByRole("link", { name: "Sign in" }).click();
  await signIn.getByLabel("Email").fill(fan.email);
  await signIn.getByRole("textbox", { name: "Password" }).fill("not-the-password");
  await signIn.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(signIn.getByRole("alert")).toBeVisible();

  await signIn.getByRole("textbox", { name: "Password" }).fill(fan.password);
  await signIn.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(account).toBeVisible();
});
