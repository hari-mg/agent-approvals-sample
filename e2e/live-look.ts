// node e2e/live-look.ts https://agent-approvals.hariharanmohan.com <folder for pictures>
// After a deploy: a desk with more tickets than fit, then each page, at real widths in both themes. Measures, and takes the pictures to look at.
// Nothing is measured or photographed while a loading bar shows. No live model call: the extra tickets are started through /mcp.
// Run it once: a few runs a day use up this address's share of the demo until 00:00 UTC, for anyone on the same network.
import { createHash } from "node:crypto"; import { mkdirSync, readFileSync } from "node:fs";
import { chromium, type Page } from "@playwright/test"; import { crowded, gaps } from "./room.ts";
const [SITE, OUT] = process.argv.slice(2); if (!SITE || !OUT) { console.error("Give the address and a folder for the pictures."); process.exit(2); }
mkdirSync(OUT, { recursive: true });
const faults: string[] = [], WIDE = [[1440, 790], [1366, 650], [1024, 768], [768, 1024], [390, 844]], THREE = [[1440, 790], [1024, 768], [390, 844]];
const sum = (b: ArrayBuffer | Buffer) => createHash("sha256").update(new Uint8Array(b)).digest("hex");
for (const f of ["app.js", "app.css", "tokens.css"]) { const same = sum(await (await fetch(`${SITE}/${f}`)).arrayBuffer()) === sum(readFileSync(new URL(`../public/${f}`, import.meta.url))); console.log(f, same ? "same as this folder" : "DIFFERENT"); if (!same) faults.push(`${f} is not this folder's`); }
const b = await chromium.launch({ ignoreDefaultArgs: ["--hide-scrollbars"] }), c = await b.newContext({ reducedMotion: "reduce", viewport: { width: 1440, height: 790 } });
const open = async (path: string) => { const p = await c.newPage(); p.on("pageerror", (e) => faults.push(e.message)); p.on("console", (m) => { if (m.type() === "error") faults.push(m.text()); }); p.on("request", (r) => { const u = new URL(r.url()); if (/^http/.test(u.protocol) && u.origin !== new URL(SITE).origin) faults.push(`calls ${u.host}`); }); await p.goto(SITE + path); return p; };
const loaded = async (p: Page) => { await p.waitForFunction(() => !document.querySelector(".sk") && !!document.querySelector("main h1, main h2, .rail a.tk"), null, { timeout: 20_000 }); await p.evaluate(() => document.fonts.ready); };
const look = async (p: Page, name: string, sizes: number[][], menu = false) => {
  for (const t of ["light", "dark"]) for (const [w, h] of sizes) {
    await p.setViewportSize({ width: w!, height: h! }); await p.evaluate((x) => { document.documentElement.dataset.theme = x; }, t); await p.waitForTimeout(150); await loaded(p);
    const at = `${name} ${w} ${t}`; for (const x of crowded(await gaps(p))) faults.push(`${at}: ${x}`);
    if (await p.evaluate(() => document.documentElement.scrollWidth - innerWidth) > 0) faults.push(`${at}: scrolls sideways`);
    if (menu && w! > 700) {
      const m = await p.evaluate(() => { const l = document.querySelector(".rail .list")!, x = l.getBoundingClientRect(), a = l.querySelector("[aria-current]")?.getBoundingClientRect(); return { tickets: l.querySelectorAll("a.tk").length, tall: l.clientHeight, holds: l.scrollHeight, footer: Math.max(...[...document.querySelectorAll(".rail footer button,.rail footer a")].map((e) => Math.round(e.getBoundingClientRect().bottom))), inView: !!a && a.top >= x.top - 1 && a.bottom <= x.bottom + 1 }; });
      console.log(at, h, JSON.stringify(m)); if (m.holds <= m.tall) faults.push(`${at}: the list fits, so this proves nothing`); if (m.footer > h!) faults.push(`${at}: the menu's last row is out of reach`); if (!m.inView) faults.push(`${at}: the open ticket is out of view`);
      await p.getByRole("link", { name: "Reset my desk", exact: true }).click({ trial: true, timeout: 3000 }).catch(() => faults.push(`${at}: Reset my desk can't be pressed`));
    }
    await p.screenshot({ path: `${OUT}/${name}-${w}-${t}.png` });
  }
};
try {
  const p = await open("/connect"); await loaded(p);
  const bar = await p.locator("main .bar").first().innerText({ timeout: 500 }).catch(() => ""); if (/paused for today|share of today/.test(bar)) throw new Error(`Stopped before looking. The page says: ${bar.trim()}`);
  await p.getByRole("button", { name: "Make a key" }).click(); const key = await p.getByText(/^saucerby_[\w-]{43}$/).innerText();
  for (const id of ["T-107", "T-108", "T-109", "T-110"]) { const r = await p.request.post(`${SITE}/mcp`, { headers: { authorization: `Bearer ${key}`, accept: "application/json, text/event-stream" }, data: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "start_task", arguments: { ticket_id: id } } } }); const said = await r.text(); if (!r.ok() || /"isError":true/.test(said)) throw new Error(`Stopped before looking. ${id} didn't start: ${said.slice(0, 200)}`); }
  await p.goto(`${SITE}/?ticket=T-110`); await loaded(p); await look(p, "menu", WIDE, true); await p.close();
  const pages = ["tickets", "records", "log", "connect", "report", "how", "own"]; for (let i = 0; i < pages.length; i += 3) await Promise.all(pages.slice(i, i + 3).map(async (s) => { const q = await open(`/${s}`); await loaded(q); await look(q, s, THREE); await q.close(); }));
  // Last, the row this is about, pressed for real on the full desk in a low window: the desk goes back to its six tickets.
  const r = await open("/?ticket=T-110"); await r.setViewportSize({ width: 1366, height: 650 }); await loaded(r); const full = await r.locator(".rail a.tk").count(); if (full !== 10) faults.push(`the desk had ${full} tickets before the reset, not 10`); await r.getByRole("link", { name: "Reset my desk", exact: true }).click(); await r.locator("main").getByRole("button", { name: "Reset my desk" }).click();
  await r.waitForFunction(() => !document.querySelector(".sk") && document.querySelectorAll(".rail a.tk").length === 6, null, { timeout: 15_000 }).then(() => console.log("Reset my desk, pressed: back to 6 tickets"), () => faults.push("Reset my desk didn't clear the desk"));
} catch (e) { faults.push(String(e).slice(0, 300)); }
console.log(faults.length ? ["FAULTS", ...new Set(faults)].join("\n") : "no faults"); await b.close(); process.exit(faults.length ? 1 : 0);
