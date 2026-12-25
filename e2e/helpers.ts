import { test as base, expect, type Page } from "@playwright/test";
export const SITE = `http://localhost:${process.env.E2E_PORT || 8788}`;
export { expect };

let n = 0;
/** Each test is a visitor of its own: limits count by address, so each comes from its own. On Cloudflare the address is set by Cloudflare, not by the browser. */
export const address = () => ({ "cf-connecting-ip": `test-${process.pid}-${Date.now()}-${++n}` });
export const test = base.extend({ extraHTTPHeaders: async ({}, use) => use(address()) });

export const card = (p: Page, name: string | RegExp) => p.locator("article.card").filter({ has: p.getByRole("heading", { name }) });
export const press = (p: Page, name: string | RegExp, button: "Approve" | "Send back" | "Reject") => card(p, name).getByRole("button", { name: button }).click();
/** Starts a ticket and waits until its sheet is ready. */
export async function start(p: Page, ticket = "T-101"): Promise<void> {
  await p.goto(`/?ticket=${ticket}`);
  await p.getByRole("button", { name: "Start", exact: true }).click();
  await expect(p.locator("article.mail")).toBeVisible({ timeout: 15_000 });
}
export const approveAll = async (p: Page) => { while (await p.getByRole("button", { name: "Approve" }).count()) { const before = await p.locator("article.card").count(); await p.getByRole("button", { name: "Approve" }).first().click(); await expect(p.locator("article.card")).toHaveCount(before - 1); } };
/** Goes to the Allow page the way an app does: registers itself, then sends the visitor there. */
export const VERIFIER = "v".repeat(50);
export async function askToConnect(p: Page, name: string): Promise<{ client: string; back: string }> {
  const back = `${SITE}/how`, reg = await (await p.request.post("/register", { data: { client_name: name, redirect_uris: [back], token_endpoint_auth_method: "none" } })).json();
  const sum = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(VERIFIER))), challenge = btoa(String.fromCharCode(...sum)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, "");
  await p.goto(`/authorize?${new URLSearchParams({ response_type: "code", client_id: reg.client_id, redirect_uri: back, scope: "read ask", state: "x", code_challenge: challenge, code_challenge_method: "S256", resource: `${SITE}/mcp` })}`);
  await expect(p.getByRole("heading", { name: "Let this app read your demo desk and ask for changes?" })).toBeVisible();
  return { client: reg.client_id, back };
}
