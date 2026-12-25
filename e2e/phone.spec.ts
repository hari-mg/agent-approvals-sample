// The same ticket on a phone: Android (Chromium) and iPhone (WebKit, Safari's engine).
import { approveAll, card, expect, press, start, test } from "./helpers.ts";

test("start, reject one, approve the rest, and see the records", async ({ page }) => {
  await start(page); await press(page, /Credit/, "Approve"); await press(page, /Deliver/, "Reject");
  await card(page, "New reply to Nell").waitFor(); await approveAll(page);
  await expect(page.locator(".end")).toContainText("1 of 2 changes made"); await expect(page.locator(".end")).toBeInViewport();
  await page.goto("/records#SB-I-311"); await expect(page.locator("#SB-I-311")).toContainText("US$196.50"); await expect(page.locator("#SB-I-311")).toBeInViewport();
});

test("the menu is a screen of its own, and Back returns", async ({ page }) => {
  await page.goto("/"); await expect(page.getByRole("navigation", { name: "Main" })).toBeHidden();
  await page.getByRole("link", { name: "Tickets" }).click(); await expect(page).toHaveURL(/\/tickets$/);
  await expect(page.getByText("Sample project with made-up data").first()).toBeVisible();
  await page.getByRole("link", { name: "Log", exact: true }).click(); await expect(page.getByRole("heading", { name: "Log", exact: true })).toBeVisible();
  await page.goBack(); await expect(page.getByRole("link", { name: /T-103/ })).toBeVisible();
  await page.getByRole("link", { name: /T-103/ }).click(); await expect(page.getByRole("button", { name: "Start", exact: true })).toBeVisible();
});

test("a long send-back note and one's own ticket fit, and nothing zooms", async ({ page }) => {
  await start(page, "T-103"); await press(page, /Refund/, "Send back"); await page.getByLabel("What should the agent change?").fill("Refund the case and please say which of the three cases it was. ".repeat(3).slice(0, 200));
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(await page.locator("#note").evaluate((e) => parseFloat(getComputedStyle(e).fontSize))).toBeGreaterThanOrEqual(16); // iPhones zoom in on smaller fields
  await page.getByRole("button", { name: "Send back", exact: true }).last().click(); await expect(page.getByText("Prepared again for")).toBeVisible({ timeout: 15_000 });
});
