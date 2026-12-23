import { randomUUID } from "node:crypto";
import { expect, test as base, type Page } from "@playwright/test";

export { expect };

/** Every test fails on a crash in the page, even if what it looked for was on the screen. */
export const test = base.extend<{ noCrashes: void }>({
  noCrashes: [
    async ({ page }, use) => {
      const crashes: string[] = [];
      page.on("pageerror", (error) => crashes.push(error.message));
      await use();
      expect(crashes, "uncaught errors in the page").toEqual([]);
    },
    { auto: true },
  ],
});

export interface Fan {
  name: string;
  email: string;
  password: string;
}

export function newFan(name: string): Fan {
  return { name, email: `e2e-${randomUUID()}@example.com`, password: "a-long-password-1" };
}

export const scoreBar = (page: Page) => page.getByRole("region", { name: "Score" });
/** "CRR", partnership, … and the pill: only the pill's exact words match. */
export const pill = (page: Page) => scoreBar(page).getByRole("status");

/** Opens the live match and waits until the score is really live. */
export async function openMatch(page: Page): Promise<void> {
  await page.goto("/match/demo");
  await expect(pill(page)).toHaveText("Live");
}

export async function openTab(page: Page, name: "Live" | "Predict" | "Chat" | "Ask AI") {
  await page
    .getByRole("navigation", { name: "Match sections" })
    .getByRole("button", { name })
    .click();
}

/** Fills in the "Join free" sheet that is open now. */
export async function joinFree(page: Page, fan: Fan): Promise<void> {
  const sheet = page.getByRole("dialog", { name: "Join free" });
  await sheet.getByLabel("Your name").fill(fan.name);
  await sheet.getByLabel("Email").fill(fan.email);
  await sheet.getByRole("textbox", { name: "Password" }).fill(fan.password);
  await sheet.getByRole("button", { name: "Join free" }).click();
  await expect(sheet).toBeHidden();
}
