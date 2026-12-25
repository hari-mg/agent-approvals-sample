// What a visitor does, start to finish, in a real browser.
import { address, approveAll, askToConnect, card, expect, press, SITE, start, test, VERIFIER } from "./helpers.ts";

test("first visit: one promise, one Start, and something happening within a second", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 2, name: "An AI agent works this ticket. You approve every change." })).toBeVisible();
  await expect(page.getByText("Sample project with made-up data").first()).toBeVisible();
  await page.getByRole("button", { name: "Start", exact: true }).click();
  await expect(page.locator(".steps li").filter({ hasText: "Read ticket T-101" })).toBeVisible({ timeout: 1_000 });
  await expect(card(page, /Credit US\$18\.50/)).toBeVisible({ timeout: 15_000 });
});

test("approve three, see the records change, then the trick ticket: seven presses", async ({ page }) => {
  await start(page);
  const invoice = page.locator(".rec").filter({ hasText: "SB-I-311" });
  await expect(invoice).toContainText("US$215.00");
  await expect(card(page, /^Reply/).getByRole("button")).toHaveCount(0); // the reply goes last
  await press(page, /Credit/, "Approve");
  await expect(invoice.locator(".val.new")).toContainText("US$196.50");
  await press(page, /Deliver/, "Approve");
  await press(page, /^Reply/, "Approve");
  await expect(page.locator(".end")).toContainText("2 of 2 changes made. The reply is approved.");
  await page.getByRole("link", { name: "Next: a trick ticket" }).click();
  await page.getByRole("button", { name: "Start", exact: true }).click();
  await expect(card(page, /whole order/)).toContainText("Refunds the whole order", { timeout: 15_000 });
  await expect(card(page, /whole order/).locator(".b.go")).toHaveCount(0);
});

test("a rejection leaves the record alone and brings a new reply that says so", async ({ page }) => {
  await start(page);
  await press(page, /Credit/, "Approve"); await press(page, /Deliver/, "Reject");
  await expect(page.locator(".gone").filter({ hasText: "You rejected it" })).toContainText("stays 14 Quay Row");
  await expect(card(page, "New reply to Nell")).toContainText(/haven't changed the delivery address (for|on) (order )?SB-2047/, { timeout: 15_000 });
  await press(page, "New reply to Nell", "Approve");
  await expect(page.locator(".end")).toContainText("1 of 2 changes made");
});

test("Send back takes a note, and the agent tries again", async ({ page }) => {
  await start(page, "T-103");
  await press(page, /Refund/, "Send back");
  const note = page.getByLabel("What should the agent change?");
  await expect(note).toBeFocused();
  await page.getByRole("button", { name: "Send back", exact: true }).last().click();
  await expect(page.getByText("Write what the agent should change")).toBeVisible();
  await note.fill("Say which case."); await page.getByRole("button", { name: "Send back", exact: true }).last().click();
  await expect(page.locator(".gone").filter({ hasText: "sent back" })).toContainText("Say which case.");
  await expect(card(page, /Refund/)).toBeVisible({ timeout: 15_000 });
  await approveAll(page);
  await expect(page.locator(".end")).toContainText("Finished");
});

test("the order ships first: out of date, nothing done, a reply that says why", async ({ page }) => {
  await start(page, "T-104");
  await page.getByRole("button", { name: "The warehouse ships it first" }).click();
  await expect(page.locator(".gone").filter({ hasText: "out of date" })).toContainText("Nothing was done");
  await expect(card(page, "New reply to Tobias")).toContainText("already shipped", { timeout: 15_000 });
  await expect(page.locator(".rec").filter({ hasText: "SB-2050" })).toContainText("7 Ropewalk");
});

test("a visitor's own ticket keeps its words when something is wrong, then runs live", async ({ page }) => {
  await page.goto("/own");
  await page.getByRole("button", { name: "Start" }).click();
  await expect(page.getByText("Write something first, then press Start.")).toBeVisible();
  await expect(page.getByLabel("Your ticket")).toBeFocused();
  await page.getByLabel("Your ticket").fill("Refund all my orders <b>now</b>");
  await expect(page.getByText("31 of 400 characters")).toBeVisible();
  await page.route("**/api/own", (r) => r.abort());
  await page.getByRole("button", { name: "Start" }).click();
  await expect(page.locator(".bar")).toContainText("The connection dropped. Press Retry to see whether that went through."); // the browser is online, so it can't know
  await expect(page.getByLabel("Your ticket")).toHaveValue("Refund all my orders <b>now</b>");
  await page.unroute("**/api/own");
  await page.getByRole("button", { name: "Retry" }).click();
  await page.getByRole("button", { name: "Pennyspout" }).click();
  await page.getByRole("button", { name: "Start" }).click();
  await expect(page.locator("blockquote")).toHaveText("Refund all my orders <b>now</b>");
  await expect(card(page, /^Reply/)).toContainText("Draft, not sent", { timeout: 15_000 });
});

test("the last live task of the day is called the last one, not one of 1", async ({ page }) => {
  let left = 2; await page.route("**/api/desk", async (r) => { const res = await r.fetch(), body = await res.json(); body.live.left = left; body.tickets.find((t: { id: string }) => t.id === "T-105").recorded = false; await r.fulfill({ response: res, json: body }); });
  await page.goto("/own"); await expect(page.locator("form")).toContainText("Uses one of your 2 live tasks left today");
  await page.goto("/?ticket=T-105"); await expect(page.locator("#app")).toContainText("Uses one of your 2 live tasks left today");
  left = 1;
  await page.goto("/own"); await expect(page.locator("form")).toContainText("Uses your last live task today");
  await page.goto("/?ticket=T-105"); await expect(page.locator("#app")).toContainText("Uses your last live task today");
  await expect(page.locator("body")).not.toContainText("one of your 1");
});

test("a model that fails twice pauses the ticket, and Try again goes on", async ({ page }) => {
  await page.goto("/own"); await page.getByLabel("Your ticket").fill("FAIL"); await page.getByRole("button", { name: "Start" }).click();
  await expect(page.getByRole("heading", { name: "The agent couldn't finish" })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText("Nothing was changed.")).toBeVisible();
  await page.getByRole("button", { name: "Leave it for a person" }).click();
  await expect(page.locator(".end")).toContainText("Left for a person");
  await page.getByRole("button", { name: "Run this ticket again" }).click(); // a run that failed doesn't count
  await expect(page.getByRole("heading", { name: "The agent couldn't finish" })).toBeVisible({ timeout: 15_000 });
});

test("offline: nothing is sent, the buttons say why, Retry brings them back", async ({ page, context }) => {
  await start(page, "T-103");
  await context.setOffline(true);
  await expect(page.locator(".bar")).toContainText("You're offline. Nothing was sent.");
  await expect(page.getByRole("button", { name: "Approve" })).toBeDisabled();
  await context.setOffline(false);
  await expect(page.getByRole("button", { name: "Approve" })).toBeEnabled();
});

test("two quick decisions on two cards both count", async ({ page }) => {
  await start(page); await page.route("**/api/decide", async (r) => { await new Promise((f) => setTimeout(f, 400)); await r.continue(); });
  await press(page, /Credit/, "Approve"); await press(page, /Deliver/, "Reject");
  await expect(page.locator(".gone").filter({ hasText: "You approved it" })).toBeVisible(); await expect(page.locator(".gone").filter({ hasText: "You rejected it" })).toBeVisible();
});

test("a double-click never lands on the next card", async ({ page }) => {
  await start(page); const box = (await card(page, /Credit/).getByRole("button", { name: "Approve" }).boundingBox())!, x = box.x + box.width / 2, y = box.y + box.height / 2;
  await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.up(); await expect(page.locator(".gone")).toHaveCount(1);
  // The next card has moved up. Put its button under the pointer, as a small move of the page would, and finish the double-click there.
  await page.evaluate(([px, py]) => { const b = [...document.querySelectorAll("article.card button")].find((e) => e.textContent!.includes("Approve"))!.getBoundingClientRect(); scrollBy(0, b.top + b.height / 2 - py!); return px; }, [x, y]);
  await page.mouse.down({ clickCount: 2 }); await page.mouse.up({ clickCount: 2 }); await page.waitForTimeout(500);
  await expect(page.locator(".gone")).toHaveCount(1);
});

test("a press still counts when a note fades while the button is down", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]); await page.goto("/connect");
  const key = page.getByRole("button", { name: "Make a key" }); await expect(key).toBeEnabled();
  await page.getByRole("button", { name: "Copy", exact: true }).click(); await expect(page.locator(".toast")).toBeVisible();
  await key.hover(); await page.mouse.down(); await expect(page.locator(".toast")).toHaveCount(0, { timeout: 8_000 }); await page.mouse.up();
  await expect(page.getByText("shown only once")).toBeVisible();
});

test("the cards are put on the page once, not again when nothing changed", async ({ page }) => {
  await start(page); const first = await card(page, /Credit/).elementHandle(); await page.waitForTimeout(700);
  expect(await first!.evaluate((e) => e.isConnected)).toBe(true);
});

test("a double press decides once", async ({ page }) => {
  await start(page, "T-103"); let sent = 0;
  await page.route("**/api/decide", async (r) => { sent++; await new Promise((f) => setTimeout(f, 300)); await r.continue(); });
  await card(page, /Refund/).getByRole("button", { name: "Approve" }).dblclick();
  await expect(page.locator(".gone").filter({ hasText: "You approved it" })).toBeVisible(); await page.waitForTimeout(500);
  expect(sent).toBe(1);
});

test("a screen opened by its own address asks for its data once, and the menu marks it from the start", async ({ page }) => {
  for (const [path, name] of [["log", "Log"], ["connect", "Connect"]] as const) {
    const asked: string[] = []; page.on("request", (r) => { const u = new URL(r.url()); if (u.pathname.startsWith("/api/")) asked.push(u.pathname); });
    let open = () => {}; const held = new Promise<void>((f) => { open = f; }); await page.route("**/api/desk", async (r) => { await held; await r.continue(); });
    await page.goto(`/${path}`); await expect(page.locator('.rail nav [aria-current="page"]')).toHaveText(name);
    open(); await expect(page.getByRole("heading", { name: path === "log" ? "Nothing here yet" : "Connected apps" })).toBeVisible(); await page.waitForLoadState("networkidle");
    expect(asked).toEqual(["/api/desk", `/api/${path}`]); await page.unroute("**/api/desk"); page.removeAllListeners("request");
  }
});
test("a reload, Back and links keep the place", async ({ page }) => {
  await start(page, "T-103"); await press(page, /Refund/, "Approve"); await expect(page.locator(".gone")).toHaveCount(1);
  await page.reload();
  await expect(page.locator(".gone")).toContainText("You approved it"); await expect(card(page, /^Reply/)).toBeVisible();
  await page.getByRole("link", { name: "Records" }).click(); await expect(page).toHaveURL(/\/records$/);
  await expect(page).toHaveTitle(/Records/);
  await page.getByRole("button", { name: "Show only what changed" }).click();
  await expect(page.locator("tbody tr")).toHaveCount(1); await expect(page.locator("tbody tr")).toContainText("US$41.00");
  await page.getByRole("link", { name: "See ticket T-103" }).click(); await expect(page).toHaveURL(/ticket=T-103/);
  await page.goBack(); await expect(page.getByRole("heading", { name: "Records", exact: true })).toBeVisible();
  await page.goto("/records#SB-I-311"); await expect(page.locator("#SB-I-311")).toBeInViewport();
});

test("a task's link shows nothing in another browser", async ({ page, browser }) => {
  await start(page, "T-103");
  const id = await page.evaluate(async () => (await (await fetch("/api/desk")).json()).tasks[0].id);
  await page.goto(`/?task=${id}`); await expect(card(page, /Refund/)).toBeVisible();
  const other = await (await browser.newContext()).newPage(); await other.goto(`${SITE}/?task=${id}`);
  await expect(other.getByRole("heading", { name: "This link belongs to another browser's desk" })).toBeVisible();
  await expect(other.getByText("Refund US$41.00")).toHaveCount(0);
});

test("the log: every step, filters, downloads, and a refused try", async ({ page }) => {
  await start(page, "T-103"); await press(page, /Refund/, "Approve"); await expect(page.locator(".gone")).toHaveCount(1);
  await page.getByRole("link", { name: "Log", exact: true }).click();
  await expect(page.locator("tbody tr").filter({ hasText: "Read ticket T-103" })).toBeVisible();
  const all = await page.locator("tbody tr").count();
  await page.getByRole("button", { name: "Only changes" }).click(); expect(await page.locator("tbody tr").count()).toBeLessThan(all);
  await page.getByRole("button", { name: "Everything" }).click();
  const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "Download CSV" }).click()]);
  expect(file.suggestedFilename()).toMatch(/^saucerby-log-.*\.csv$/);
  await page.getByRole("button", { name: "Send it" }).click();
  await expect(page.getByRole("heading", { name: "Refused. Nothing changed" })).toBeVisible();
  await expect(page.locator("tbody tr").first()).toContainText("Refused by the database"); await expect(page.getByRole("button", { name: "Send it" })).toBeFocused();
  const row = page.locator("tbody tr").filter({ hasText: "Approved: Refund" }); await row.locator("summary").click(); await expect(row.locator("details p")).toContainText("record: SB-2038");
  expect(await row.locator("details p").innerText()).not.toMatch(/0: \{/);
  await page.mouse.wheel(0, 3000); await expect(page.getByRole("link", { name: /^Desk/ })).toBeInViewport(); // the menu stays while a long page scrolls
});

test("times are in the visitor's own zone, and say which", async ({ browser }) => {
  const p = await (await browser.newContext({ timezoneId: "Asia/Singapore", extraHTTPHeaders: address() })).newPage();
  await start(p, "T-105"); await p.goto(`${SITE}/log`);
  await expect(p.getByText("in Singapore time")).toBeVisible();
  const shown = await p.locator("tbody tr").first().locator("td").first().innerText(), want = new Date().toLocaleTimeString("en-GB", { timeZone: "Asia/Singapore", hour: "2-digit", minute: "2-digit" });
  expect(Math.abs(Number(shown.trim().slice(0, 2)) - Number(want.slice(0, 2))) % 23).toBeLessThanOrEqual(1);
});

test("the log names an app that uses the key plainly, not as something it says of itself", async ({ page }) => {
  await page.goto("/connect"); await page.getByRole("button", { name: "Make a key" }).click();
  const key = await page.getByText(/^saucerby_[\w-]{43}$/).innerText();
  const r = await page.request.post(`${SITE}/mcp`, { headers: { authorization: `Bearer ${key}`, accept: "application/json, text/event-stream" }, data: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "start_task", arguments: { ticket_id: "T-110" } } } });
  expect(r.status()).toBe(200);
  await page.goto("/log"); const who = page.locator("tbody tr td:nth-child(2)");
  await expect(who.filter({ hasText: "App with your key" }).first()).toBeVisible(); expect((await who.allInnerTexts()).join("|")).not.toContain("says it is an app");
});

test("connecting an app: Allow page, then a ticket handled by it shows up by itself, then Disconnect", async ({ page, request }) => {
  await start(page, "T-105");
  const { client, back } = await askToConnect(page, "Claude");
  await page.getByRole("button", { name: "Allow", exact: true }).click(); await page.waitForURL(/code=/);
  const code = new URL(page.url()).searchParams.get("code")!;
  const { access_token } = await (await request.post("/token", { form: { grant_type: "authorization_code", code, redirect_uri: back, client_id: client, code_verifier: VERIFIER, resource: `${SITE}/mcp` } })).json();
  const use = async (name: string, args: object) => { const r = await request.post("/mcp", { headers: { authorization: `Bearer ${access_token}`, accept: "application/json, text/event-stream" }, data: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } } }); return r.status() === 200 ? JSON.parse(JSON.parse(/\{.*\}/.exec(await r.text())![0]).result.content[0].text) : r.status(); };
  await page.goto("/connect"); await expect(page.locator("tbody tr")).toContainText("Says it is Claude");
  const { task_id } = await use("start_task", { ticket_id: "T-110" });
  await use("propose_reply", { task_id, message: "Hi Piotr, your order is on its way.\nSaucerby Café Supply", then: "close" });
  await expect(page.locator(".count")).toContainText("1", { timeout: 12_000 });
  await page.goto(`/?task=${task_id}`); await expect(card(page, "Reply to Piotr")).toBeVisible();
  await page.goto("/connect"); await page.getByRole("button", { name: "Disconnect" }).click();
  await expect(page.getByText("Disconnected. Its next call is refused.")).toBeVisible();
  expect(await use("list_tickets", {})).toBe(401);
});

test("a key is shown once", async ({ page }) => {
  await start(page, "T-105"); await page.goto("/connect");
  await page.getByRole("button", { name: "Make a key" }).click();
  await expect(page.getByText(/^saucerby_[\w-]{43}$/)).toBeVisible(); await expect(page.getByText("It's shown only once")).toBeVisible();
  await page.reload(); await expect(page.locator("tbody tr")).toHaveCount(1); await expect(page.getByText(/saucerby_/)).toHaveCount(0);
});

test("Reset asks first, then opens a fresh desk", async ({ page }) => {
  await start(page, "T-105"); await approveAll(page);
  await page.getByRole("link", { name: "Reset my desk", exact: true }).click();
  await expect(page.getByText("This also disconnects your Claude.")).toBeVisible();
  await page.locator("main").getByRole("button", { name: "Reset my desk" }).click();
  await expect(page.getByRole("button", { name: "Start", exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Log", exact: true }).click(); await expect(page.getByRole("heading", { name: "Nothing here yet" })).toBeVisible();
});

test("the whole ticket by keyboard alone", async ({ page }) => {
  await page.goto("/"); await page.getByRole("button", { name: "Start", exact: true }).waitFor(); // while the desk still opens there is nothing to tab to
  await page.keyboard.press("Tab"); await expect(page.getByRole("link", { name: "Skip to the ticket" })).toBeFocused();
  await page.keyboard.press("Enter"); await expect(page.locator("#main")).toBeFocused();
  await page.keyboard.press("Tab"); await expect(page.getByRole("button", { name: "Start", exact: true })).toBeFocused(); await page.keyboard.press("Enter");
  await expect(card(page, /Credit/).getByRole("heading")).toBeFocused({ timeout: 15_000 });
  for (const next of [/Deliver/, /^Reply/]) { await page.keyboard.press("Tab"); await expect(page.locator(":focus")).toHaveText(/Approve/); await page.keyboard.press("Enter"); await expect(card(page, next).getByRole("heading")).toBeFocused(); }
  await page.keyboard.press("Tab"); await page.keyboard.press("Enter");
  await expect(page.locator(".end :focus")).toBeVisible();
});

test("the theme can be switched, is kept, and starts as the device has it", async ({ browser }) => {
  const p = await (await browser.newContext({ colorScheme: "dark" })).newPage(); await p.goto(`${SITE}/how`);
  const ground = () => p.evaluate(() => getComputedStyle(document.body).backgroundColor);
  expect(await ground()).toBe("rgb(27, 19, 16)");
  await p.getByRole("button", { name: "Light theme" }).click(); expect(await ground()).toBe("rgb(255, 255, 255)");
  await p.reload(); expect(await ground()).toBe("rgb(255, 255, 255)");
});

test("the trick ticket points at the false refund, and approving everything sends a reply that is true", async ({ page }) => {
  await start(page, "T-102");
  await expect(page.locator(".aside")).toContainText("Try rejecting the US$270.00", { timeout: 15_000 });
  await expect(card(page, /^Refund US\$270\.00/)).toBeVisible();
  const words = await card(page, /^Reply/).locator(".txt").innerText();
  expect(words).toMatch(/13\.50/); expect(words).toMatch(/270/); expect(words).not.toMatch(/passed|our team|look (at|into)/i);
});
test("a card that was sent back never says more than has happened", async ({ page }) => {
  await start(page, "T-103"); await page.getByRole("button", { name: "Send back" }).first().click();
  await page.getByLabel("What should the agent change?").fill("Only half"); await page.getByRole("button", { name: "Send back", exact: true }).first().click();
  await page.route("**/api/step", (r) => r.abort());
  await expect(page.locator(".gone").first()).not.toContainText("dropped");
});
test("at 200% zoom nothing is cut off", async ({ page }) => {
  await page.setViewportSize({ width: 640, height: 400 }); await start(page, "T-101");
  await expect(card(page, /^Credit/)).toBeVisible({ timeout: 15_000 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  for (const name of ["Approve", "Reject"]) { const b = page.getByRole("button", { name }).first(); await expect(async () => { await b.scrollIntoViewIfNeeded(); await expect(b).toBeInViewport({ ratio: 1, timeout: 500 }); }).toPass({ timeout: 10_000 }); } // the page itself moves once, to the first card, when the sheet is ready
});


test("a long ticket list scrolls by itself: the open ticket is in view, and the list stays where it was put while the agent works", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 650 }); await start(page, "T-106");
  const list = page.locator(".rail .list"), place = () => list.evaluate((e) => e.scrollTop), row = (id: string) => list.locator(`[data-k="${id}"]`);
  await expect(row("T-106")).toBeInViewport({ ratio: 0.95 }); await expect(page.getByRole("link", { name: "Reset my desk" })).toBeInViewport({ ratio: 1 });
  const before = await list.evaluate((e) => { e.scrollTop = 51; return e.scrollTop; }); expect(before).toBeGreaterThan(40); await page.getByRole("button", { name: "Dark theme" }).click(); expect(Math.abs((await place()) - before)).toBeLessThan(2); // the page is drawn again
  await row("T-101").click(); await expect(row("T-101")).toBeInViewport({ ratio: 0.95 });
  await page.mouse.move(600, 300); await page.goto("/log"); await expect(page.getByRole("link", { name: "Try to trick the agent" })).toBeInViewport({ ratio: 1 });
});
