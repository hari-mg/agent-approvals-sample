// Every state of the real page at nine sizes in both themes: nothing cut off, nothing scrolls sideways, targets big enough, text readable, and axe-core finds nothing (WCAG 2.2 A and AA).
// Pictures of each go to review-shots/build/ and are looked at by a person.
import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { appendFileSync, mkdirSync } from "node:fs";
import { crowded, gaps } from "./room.ts";
import { expect, test } from "./helpers.ts";
import { STATES } from "./states.ts";

const OUT = "review-shots/build"; mkdirSync(OUT, { recursive: true });
const SIZES = [[1440, 900], [1440, 790], [1920, 1080], [1280, 800], [1366, 650], [1024, 768], [768, 1024], [390, 844], [360, 740]] as const;
const problems = (p: Page) => p.evaluate(async () => {
  await new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))); // the page has heard of its new size
  const vis = (e: Element) => e.checkVisibility({ visibilityProperty: true }) && e.getBoundingClientRect().width > 2, name = (e: Element) => `${e.tagName.toLowerCase()}.${e.getAttribute("class") ?? ""} "${e.textContent!.trim().slice(0, 24)}"`;
  const all = [...document.querySelectorAll("body *")].filter((e) => !e.closest("svg,.skip,.sr,noscript") && vis(e)), out: string[] = [];
  if (document.documentElement.scrollWidth > innerWidth) out.push(`scrolls sideways: ${document.documentElement.scrollWidth}`);
  for (const e of all) if (e.getBoundingClientRect().right > innerWidth + 1) { out.push(`past the edge: ${name(e)}`); break; }
  for (const e of all.filter((x) => x.matches("button,a,h1,h2,h3,td,dd,b,small,output"))) if (e.clientWidth && e.scrollWidth > e.clientWidth + 2) out.push(`cut off: ${name(e)}`);
  for (const e of all.filter((x) => x.matches("button,summary,textarea,.b,nav a,.tk,.own,.bk a"))) if (e.getBoundingClientRect().height < (e.closest(".rail") && innerWidth > 960 && innerHeight < 890 && matchMedia("(pointer: fine)").matches ? 33.5 : 43.5)) out.push(`small target: ${name(e)} ${e.getBoundingClientRect().height}`);
  const heads = all.filter((e) => /^H[1-4]$/.test(e.tagName)).map((e) => Number(e.tagName[1])); if (heads.some((x, i) => i && x > heads[i - 1]! + 1)) out.push(`headings skip: ${heads}`);
  const words = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT), at = document.createRange();
  for (let n = words.nextNode() as Text | null; n; n = words.nextNode() as Text | null) if (vis(n.parentElement!)) for (const m of n.data.matchAll(/\b(SB-(I-)?|T-)\d+/g)) { at.setStart(n, m.index); at.setEnd(n, m.index + m[0].length); if (new Set([...at.getClientRects()].map((x) => Math.round(x.top))).size > 1) out.push(`split over two lines: ${m[0]}`); }
  // "1 kg" and "19 December" stay together: the rest of a pair alone on the next line reads as a mistake.
  for (const e of all.filter((x) => x.matches(".side *, .t td *, .ev *"))) for (const n of e.childNodes) if (n.nodeType === 3) for (const m of (n as Text).data.matchAll(/\b\d+\s(kg|oz|ml|(January|November|December)\b)/g)) { at.setStart(n, m.index); at.setEnd(n, m.index + m[0].length); if (new Set([...at.getClientRects()].map((x) => Math.round(x.top))).size > 1) out.push(`split over two lines: ${m[0]}`); }
  const ink = (e: Element) => { at.selectNodeContents(e); return at.getBoundingClientRect(); };
  for (const td of all.filter((x) => x.matches(".rec td:last-child"))) if (Math.abs(ink(td).right - td.closest("table")!.getBoundingClientRect().right) > 1.5) out.push(`amount stops short of the line: ${name(td)}`);
  for (const tr of all.filter((x) => x.matches(".rec tr"))) for (const [i, td] of [...tr.children].entries()) { const next = tr.children[i + 1]; if (next?.textContent!.trim() && td.textContent!.trim() && ink(next).left - ink(td).right < 8) out.push(`two columns nearly touch: ${name(tr)}`); }
  for (const e of all.filter((x) => x.matches(".fact,.tag"))) if (getComputedStyle(e).backgroundColor !== "rgba(0, 0, 0, 0)" && /^[,.;:]/.test(e.nextSibling?.textContent ?? "")) out.push(`a mark hangs on the edge of a filled value: ${name(e)}`);
  if (innerWidth > 700) for (const e of all.filter((x) => x.matches(".card > header > .st"))) if (Math.abs(e.getBoundingClientRect().right - e.parentElement!.getBoundingClientRect().right) > 1) out.push(`the state is not at the right of its card: ${name(e.parentElement!)}`);
  for (const e of all.filter((x) => x.matches(".lock"))) if (/the others/.test(e.textContent!) && document.querySelectorAll(".card.wait").length < 2) out.push("says others, but one change is waiting");
  for (let n = (words.currentNode = document.body, words.nextNode()) as Text | null; n; n = words.nextNode() as Text | null) if (vis(n.parentElement!)) for (const m of n.data.matchAll(/signed-in/g)) { at.setStart(n, m.index); at.setEnd(n, m.index + m[0].length); if (at.getClientRects().length > 1) out.push(`split over two lines: ${m[0]}`); }
  for (const b of all.filter((x) => x.matches(".ba"))) { const [l, r] = [...b.querySelectorAll("small")].map((x) => ink(x)), [v, w] = [...b.querySelectorAll("b")].map((x) => { const i = document.createElement("i"); i.style.cssText = "display:inline-block;width:1px;height:0"; x.prepend(i); const y = i.getBoundingClientRect().bottom; i.remove(); return y; }); if (r!.left > l!.right && (Math.abs(l!.top - r!.top) > 1 || Math.abs(v! - w!) > 1)) out.push(`before and after are not on one line: ${name(b)}`); }
  const size = (e: Element) => parseFloat(getComputedStyle(e).fontSize); for (const [i, h] of all.filter((e) => /^H[1-4]$/.test(e.tagName)).entries()) { const up = all.filter((e) => /^H[1-4]$/.test(e.tagName)).slice(0, i).findLast((x) => x.tagName < h.tagName && x.parentElement!.closest("aside,main,.rail") === h.parentElement!.closest("aside,main,.rail")); if (up && size(h) > size(up)) out.push(`larger than the heading above it: ${name(h)}`); }
  // Everything in the menu stays in reach whatever the number of tickets: only the ticket list scrolls, and the open ticket is in view in it.
  const menu = document.querySelector(".rail"), list = menu?.querySelector(".list"); if (menu && list && innerWidth > 700 && innerHeight >= 640) {
    for (const e of menu.querySelectorAll("header,nav a,h2,.own,footer button,footer a")) { const r = e.getBoundingClientRect(); if (r.top < 0 || r.bottom > innerHeight) out.push(`a menu row out of reach: ${name(e)}`); }
    const box = list.getBoundingClientRect(), here = list.querySelector("[aria-current]")?.getBoundingClientRect(); if (here && (here.top < box.top - 1 || here.bottom > box.bottom + 1)) out.push("the open ticket is out of view in the menu");
    for (const e of list.querySelectorAll(".tk")) { const r = e.getBoundingClientRect(), seen = Math.min(r.bottom, box.bottom) - Math.max(r.top, box.top); if (seen > 1 && seen < r.height - 1) out.push(`a ticket cut in half: ${name(e)} ${Math.round(seen)} of ${r.height} px`); }
    if (list.scrollHeight > list.clientHeight + 1 && (list as HTMLElement).offsetWidth - list.clientWidth < 5) out.push("more tickets, and no bar that says so");
    if (box.height < 100) out.push(`the ticket list is only ${box.height} px tall`);
  } else if (menu && !list && !document.querySelector(".gate")) out.push("no ticket list");
  for (const e of all.filter((x) => x.matches(".rail nav a,.rail footer *,.own"))) for (const n of e.childNodes) if (n.nodeType === 3 && n.textContent!.trim()) { at.selectNodeContents(n); if (at.getClientRects().length > 1) out.push(`a menu row on two lines: ${name(e)}`); }
  if (all.some((e) => e.matches("div.tk")) && all.filter((e) => e.matches(".tk .sk")).length !== 12) out.push("the menu's loading bars are not all there");
  for (const e of all.filter((x) => x.matches("select"))) if (getComputedStyle(e).appearance !== "none" || parseFloat(getComputedStyle(e).paddingRight) < 36) out.push(`the browser's own arrow: ${name(e)}`);
  // Inside a grid or flex box, words and the element between them each take a place of their own, so a sentence comes apart.
  for (const e of all.filter((x) => x.matches("p,li,dd,td,small,span"))) if (/grid|flex/.test(getComputedStyle(e).display) && [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim()) && [...e.children].some((c) => c.localName !== "svg" && vis(c))) out.push(`a sentence in pieces: ${name(e)}`);
  if (/undefined|NaN|\[object|\u2014|null/.test(document.body.innerText)) out.push(`leftover: ${/.{0,20}(undefined|NaN|\[object|\u2014|null).{0,20}/.exec(document.body.innerText)![0]}`);
  return [...new Set(out)];
});

const NAMES = Object.keys(STATES); for (const n of (process.env.STATES ?? "").split(",").filter(Boolean)) if (!NAMES.includes(n)) throw new Error(`no state ${n}`);
test.describe.configure({ mode: "parallel" });
for (const [name, open] of Object.entries(STATES)) test(name, async ({ page }) => {
  test.setTimeout(60_000);
  const errors: string[] = []; page.on("request", (r) => { const u = new URL(r.url()); if (/^http/.test(u.protocol) && u.hostname !== "localhost") errors.push(`calls ${u.hostname}`); }); page.on("pageerror", (e) => errors.push(e.message)); page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  await page.emulateMedia({ reducedMotion: "reduce" }); await open(page); await expect(page.locator("#app > *, .gate").first()).toBeVisible();
  if (await page.evaluate(async () => { await document.fonts.ready; return [...document.fonts].filter((f) => f.status === "loaded").length; }) !== 1) errors.push("the page's own font didn't load");
  await page.waitForTimeout(150);
  const found: string[] = [];
  for (const theme of ["light", "dark"]) for (const [width, height] of SIZES) {
    await page.setViewportSize({ width, height }); await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
    for (const x of await problems(page)) found.push(`${width} ${theme}: ${x}`);
    const room = await gaps(page); for (const x of crowded(room)) found.push(`${width} ${theme}: ${x}`);
    if (process.env.ROOM) appendFileSync(process.env.ROOM, room.map((g) => JSON.stringify({ ...g, width, theme, name })).join("\n") + "\n");
    if (width === 1440 || width === 390) for (const v of (await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"]).analyze()).violations) found.push(`${width} ${theme}: axe ${v.id}: ${v.nodes.slice(0, 2).map((n) => n.target.join(" ")).join(" | ")}`);
    if (width === 1440 || width === 390 || (width === 1024 && theme === "light")) await page.screenshot({ path: `${OUT}/${name}-${width}-${theme}.png`, fullPage: true });
  }
  expect([...found, ...errors.map((e) => `error: ${e}`)]).toEqual([]);
});
