import { expect, joinFree, newFan, openMatch, openTab, test } from "./support/fan";

/** §12 point 6: ask. The server runs the mock AI, so no test spends real AI credit. */

test("a question asked before joining is answered from the match's data", async ({ page }) => {
  await openMatch(page);
  await openTab(page, "Ask AI");
  const ask = page.getByRole("region", { name: "Ask AI" });
  const box = ask.getByRole("textbox", { name: "Your question" });

  await box.fill("What's the score?");
  await ask.getByRole("button", { name: "Join & ask" }).click();
  await joinFree(page, newFan("Ravi"));

  const answers = ask.getByRole("log", { name: "Questions and answers" });
  await expect(answers).toContainText("What's the score?");
  await expect(answers).toContainText("From stored ball data");

  // Something the data can't know gets a refusal, not a guess.
  await box.fill("Will it rain?");
  await ask.getByRole("button", { name: "Ask", exact: true }).click();
  await expect(answers).toContainText("I can only answer questions about this match's stored data");
});
