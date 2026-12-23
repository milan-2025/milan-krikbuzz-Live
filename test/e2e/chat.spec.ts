import { randomUUID } from "node:crypto";
import { devices } from "@playwright/test";
import { expect, joinFree, newFan, openMatch, openTab, test } from "./support/fan";

/** §12 point 6: chat. */

test("a message reaches another fan in the stand, live", async ({ page, browser, baseURL }) => {
  // Another phone, not signed in: anyone can read.
  const other = await browser.newContext({ ...devices["Pixel 7"], baseURL });
  const reader = await other.newPage();
  await openMatch(reader);
  await openTab(reader, "Chat");
  const readerLog = reader.getByRole("log", { name: /Messages in Stand/ });
  await expect(readerLog).toBeVisible();

  await openMatch(page);
  await openTab(page, "Chat");
  await page.getByRole("button", { name: "Join free to chat" }).click();
  await joinFree(page, newFan("Meera"));

  const box = page.getByRole("textbox", { name: "Message" });
  const send = page.getByRole("button", { name: "Send", exact: true });

  // Moderation says why, and keeps the text so the fan can change it.
  await box.fill("Call me on 9876543210");
  await send.click();
  await expect(page.getByText("Phone numbers aren't allowed in chat.")).toBeVisible();
  await expect(box).toHaveValue("Call me on 9876543210");

  // Unique, so a retry never finds an earlier run's message. Letters only: a long number looks
  // like a phone number to moderation.
  const tag = randomUUID().replace(/[^a-f]/g, "");
  const text = `What a catch at deep midwicket! ${tag}`;
  await box.fill(text);
  await send.click();

  const own = page.getByRole("log").getByRole("listitem").filter({ hasText: text });
  await expect(own).toContainText("You");
  await expect(box).toHaveValue("");

  const received = readerLog.getByRole("listitem").filter({ hasText: text });
  await expect(received).toContainText("Meera");
  await expect(received).toHaveCount(1);
  // The stand's batch brings the sender's own message back: it must not show twice.
  await expect(own).toHaveCount(1);
  await other.close();
});
