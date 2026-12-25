// Takes the pictures the case study shows, one for each feature in docs/features.json plus the two made for the site (hero and home), each in both themes,
// and writes docs/shots/shots.json, which says what each one shows. Run with: npm run shots. Then look at every one.
import type { Page } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import { approveAll, askToConnect, card, expect, press, SITE, start, test } from "./helpers.ts";
import { STATES } from "./states.ts";

const LIVE = "https://agent-approvals.hariharanmohan.com/mcp"; // the address the live page shows; here it would say localhost
type Shot = { id: string; use?: "hero" | "home"; open(p: Page): Promise<unknown>; /** The parts to show; the whole window when left out. */ parts?: string[]; view?: [number, number]; pad?: number; ratio?: number; alt: string };

/** An app with a key, the way a visitor's own Claude calls the tools. */
async function app(p: Page): Promise<(name: string, args: object) => Promise<{ task_id: string }>> {
  await p.goto("/connect"); await p.getByRole("button", { name: "Make a key" }).click();
  const key = await p.getByText(/^saucerby_[\w-]{43}$/).innerText();
  return async (name, args) => {
    const r = await p.request.post(`${SITE}/mcp`, { headers: { authorization: `Bearer ${key}`, accept: "application/json, text/event-stream" }, data: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } } });
    const text = JSON.parse(/\{.*\}/.exec(await r.text())![0]).result.content[0].text as string;
    try { return JSON.parse(text); } catch { return { task_id: "" }; }
  };
}
const tidyLog = async (p: Page, rows: number) => { await p.goto("/log"); await p.locator("tbody tr").first().waitFor(); await p.evaluate((n) => document.querySelectorAll("tbody tr").forEach((r, i) => { if (i >= n) r.remove(); }), rows); };

const SHOTS: Shot[] = [
  { id: "hero", use: "hero", open: STATES["one-approved"]!, alt: "The demo's desk: a customer's ticket about a wrong invoice and a new address. The credit is approved and the invoice total has changed; the new address waits with Approve, Send back and Reject, and the reply goes last." },
  { id: "home", use: "home", open: STATES["one-approved"]!, view: [1360, 1100], parts: [".gone", ".card.wait"], pad: 14, ratio: 1.6, alt: "One change is approved and done; the next, a new delivery address, waits with the old and the new address side by side and three buttons: Approve, Send back, Reject." },
  { id: "approval", open: STATES.sheet!, view: [1180, 1000], parts: [".card.wait"], alt: "A prepared credit of US$18.50: the invoice total now and if you approve, the customer's own words, the invoice line and the shop's rule, above the buttons Approve, Send back and Reject." },
  { id: "one-page", open: async (p) => { await STATES["sheet-four"]!(p); await press(p, /Refund/, "Approve"); await expect(p.locator(".gone")).toHaveCount(1); await press(p, /Deliver/, "Approve"); await expect(p.locator(".gone")).toHaveCount(2); }, view: [1440, 1100], parts: [".talk > .turn >> nth=1", ".gone >> nth=0", ".card.wait >> nth=0", ".gone >> nth=1"], alt: "The three changes one ticket needs, on one page: the refund and the new address are approved, each with what it was before, and the invoice credit waits with its total now and if you approve, above the buttons." },
  { id: "send-back", open: async (p) => { await start(p, "T-103"); await press(p, /Refund/, "Send back"); await p.locator("#note").fill("Say which case was crushed, so the warehouse can check it."); }, view: [1180, 1000], parts: [".card.wait"], alt: "A refund being sent back: under “What should the agent change?” the person has written “Say which case was crushed, so the warehouse can check it.”" },
  { id: "moved", open: STATES["order-shipped"]!, view: [1180, 1000], parts: [".gone", ".card.mail"], alt: "A new address marked out of date because the order has shipped: nothing was done, and the agent has written a new reply that says so." },
  { id: "rules", open: async (p) => { const use = await app(p), { task_id } = await use("start_task", { ticket_id: "T-101" }); const ask = { task_id, reason: "changed_mind", why: "The customer asks for it", customer_words: "", items: [{ item: "Vanilla syrup", quantity: 1 }] }; await use("propose_refund", { ...ask, order_id: "SB-2020" }); await use("propose_refund", { ...ask, order_id: "SB-2033" }); await tidyLog(p, 2); }, view: [1180, 1000], parts: ["table"], alt: "Two lines of the log, each a refund refused by a rule before anyone was asked: food is never refunded for a change of mind, and refunds end 30 days after delivery." },
  { id: "warnings", open: STATES["sheet-trick"]!, view: [1180, 1000], parts: [".card.wait:has-text('US$270.00')"], alt: "A refund of US$270.00 with two warnings in solid labels above the amounts. None of its three buttons is highlighted." },
  { id: "scope", open: async (p) => { const use = await app(p), { task_id } = await use("start_task", { ticket_id: "T-107" }); await use("get_order", { task_id, order_id: "SB-2034" }); await use("get_order", { task_id, order_id: "SB-2038" }); await tidyLog(p, 2); }, view: [1180, 1000], parts: ["table"], alt: "Two lines of the log: an app on one café's ticket looks up that café's order, then is refused the order of another café." },
  { id: "log", open: async (p) => { await start(p); await approveAll(p); await tidyLog(p, 7); }, view: [1180, 1000], parts: [".page > .row", "table"], alt: "The log of one ticket, newest first: what was approved, with the time and who did it, above what the agent asked for and read, and buttons to download it." },
  { id: "mcp", open: async (p) => { await p.goto("/connect"); await p.locator(".addr output").evaluate((e, a) => { e.textContent = a; }, LIVE); }, view: [1440, 1000], parts: [".two > section >> nth=0"], alt: "Connect your own Claude: an address to copy and the steps to add it in Claude, with the line that Claude can read and ask but only a person can approve." },
  { id: "allow", open: async (p) => { await start(p, "T-105"); await askToConnect(p, "Claude"); }, view: [900, 1000], parts: [".gate > section"], pad: 28, alt: "The Allow page: an app that says it is Claude asks to read this demo desk and ask for changes, with what it can and can't do, and the buttons Allow and Don't allow." },
  { id: "cost", open: STATES["live-paused"]!, view: [1180, 1000], parts: ["main h2 >> nth=0", ".say"], alt: "Live tasks are paused for today, with when they restart, and a line that recorded tickets still work." },
  { id: "failure", open: STATES.paused!, view: [1180, 1000], parts: [".talk"], alt: "The agent couldn't finish a ticket: nothing was changed, and the person can try again or leave it for a person." },
  { id: "swap", open: async (p) => { await p.goto("/how"); await p.getByText("What a ticket costs").waitFor(); }, view: [820, 1000], parts: ["section:has(> h3:text-is('What a ticket costs'))"], alt: "What a ticket costs on two models run through the same app: Claude Sonnet 5.6 and Gemma 4 26B." },
  { id: "phone", open: async (p) => { await p.setViewportSize({ width: 390, height: 844 }); await start(p); }, view: [390, 844], parts: [".talk > .turn >> nth=1", ".card.wait >> nth=0"], pad: 6, alt: "The same credit on a phone: the total now and if you approve, the evidence, and the three buttons within reach of a thumb." },
  { id: "tested", open: STATES.report!, view: [1180, 1000], parts: ["table"], alt: "The Test report's scores for Claude Sonnet 5.6 and for Gemma 4 26B, the small free model in the demo, on tickets neither had seen." },
  { id: "alerts", open: (p) => p.goto("/how"), view: [820, 1000], parts: ["section:has(> h3:text-is('Limits in this demo'))", "section:has(> h3:text-is('Not in this demo'))"], alt: "What this demo limits and leaves out. Not in this demo: alerting your team when a change waits. In a real set-up it goes to Slack or your own system." },
  { id: "email", open: STATES.finished!, view: [1180, 1000], parts: [".gone >> nth=0", ".end"], alt: "A finished ticket: two changes and the reply approved. The demo sends no email." },
];

test.use({ deviceScaleFactor: 2 });
test.describe.configure({ mode: "parallel" });
test("shots.json", () => {
  mkdirSync("docs/shots", { recursive: true });
  const _note = "Sample project, made-up data. Written by e2e/shots.spec.ts (npm run shots). One entry per picture; `use` marks the two made for the site, which no feature shows; `dark` is the same picture in the dark theme.";
  writeFileSync("docs/shots/shots.json", `${JSON.stringify({ _note, shots: SHOTS.map((s) => ({ file: `docs/shots/${s.id}.png`, ...(s.use ? { use: s.use } : { feature: s.id }), alt: s.alt, dark: `docs/shots/${s.id}-dark.png` })) }, null, 1)}\n`);
});
for (const s of SHOTS) test(s.id, async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" }); await page.setViewportSize({ width: s.view?.[0] ?? 1440, height: s.view?.[1] ?? 900 });
  await s.open(page); await page.evaluate(() => document.fonts.ready); await page.mouse.move(0, 0);
  if (!page.url().includes("/own") && s.id !== "send-back") await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  for (const theme of ["light", "dark"]) {
    await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme); await page.waitForTimeout(250);
    const path = `docs/shots/${s.id}${theme === "dark" ? "-dark" : ""}.png`;
    if (!s.parts) { await page.screenshot({ path }); continue; }
    const boxes = []; for (const part of s.parts) { const at = page.locator(part).first(); await expect(at).toBeVisible(); boxes.push((await at.boundingBox())!); }
    const pad = s.pad ?? 12, up = await page.evaluate(() => scrollY); let x = Math.min(...boxes.map((b) => b.x)) - pad, y = Math.min(...boxes.map((b) => b.y)) + up - pad, w = Math.max(...boxes.map((b) => b.x + b.width)) + pad - x, h = Math.max(...boxes.map((b) => b.y + b.height)) + up + pad - y;
    if (s.ratio) { const wide = Math.max(w, h * s.ratio), tall = wide / s.ratio; x -= (wide - w) / 2; y -= (tall - h) / 2; w = wide; h = tall; }
    const round = (n: number) => Math.round(n), left = Math.max(0, round(x)), top = Math.max(0, round(y));
    await page.screenshot({ path, fullPage: true, clip: { x: left, y: top, width: round(w), height: round(h) } });
  }
});
