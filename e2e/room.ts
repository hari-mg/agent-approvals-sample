// Room inside every control and box, measured from the marks a person sees (letters, drawn icons, inner boxes) to the visible edge.
import type { Page } from "@playwright/test";
/** The least room in px (DESIGN.md, Shapes). A menu row may hold the count, a chip of its own. A line with nothing on the other sides is a rule between rows, not a box. */
export const ROOM = { control: { side: 12, end: 5 }, row: { side: 12, end: 3.5 }, chip: { side: 8, end: 3 }, box: { side: 12, end: 8 }, rule: { side: 4, end: 4 } } as const;
export const crowded = (all: Gap[]) => [...new Set(all.filter((g) => g.px < ROOM[g.kind][g.side === "left" || g.side === "right" ? "side" : "end"] - 0.3).map((g) => `no room: ${g.what} "${g.text}" ${g.side} ${g.px} px, needs ${ROOM[g.kind][g.side === "left" || g.side === "right" ? "side" : "end"]}`))];
export type Gap = { what: string; kind: "control" | "row" | "chip" | "box" | "rule"; side: "left" | "right" | "top" | "bottom"; px: number; text: string };

export const gaps = (page: Page): Promise<Gap[]> => page.evaluate(() => {
  type R = { left: number; right: number; top: number; bottom: number };
  const clear = (c: string) => c === "transparent" || /, 0\)$/.test(c) || /\/ 0\)$/.test(c);
  const vis = (e: Element) => e.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && e.getBoundingClientRect().width > 2;
  const ground = (e: Element | null): string => { for (; e; e = e.parentElement) { const c = getComputedStyle(e).backgroundColor; if (!clear(c)) return c; } return "none"; };
  /** The sides on which this element has an edge a person can see. */
  const edges = (e: Element) => { const s = getComputedStyle(e), filled = !clear(s.backgroundColor) && s.backgroundColor !== ground(e.parentElement); return (["left", "right", "top", "bottom"] as const).filter((x) => filled || (parseFloat(s.getPropertyValue(`border-${x}-width`)) > 0 && !clear(s.getPropertyValue(`border-${x}-color`)))); };
  const out: any[] = [];
  for (const e of document.querySelectorAll("#app *, #toast *, .gate, .gate *")) {
    if (e.closest("svg,.sr,.skip,.sk,.node") || !vis(e)) continue;
    const sides = edges(e); if (!sides.length) continue;
    const s = getComputedStyle(e), b = e.getBoundingClientRect(), inner: R = { left: b.left + parseFloat(s.borderLeftWidth), right: b.right - parseFloat(s.borderRightWidth), top: b.top + parseFloat(s.borderTopWidth), bottom: b.bottom - parseFloat(s.borderBottomWidth) };
    const marks: R[] = [], add = (r: DOMRect, grow = 0) => { if (r.width || r.height) marks.push({ left: r.left - grow, right: r.right + grow, top: r.top - grow, bottom: r.bottom + grow }); };
    const walk = (n: Node) => { for (const k of n.childNodes) {
      if (k.nodeType === 3 && k.textContent!.trim()) { const r = document.createRange(); r.selectNodeContents(k); for (const x of r.getClientRects()) add(x); }
      if (k.nodeType !== 1) continue; const c = k as Element; if (c.classList.contains("sr") || !vis(c)) continue;
      if (c.localName === "svg") { for (const d of c.querySelectorAll("path,circle,rect,line,polyline,polygon,ellipse")) add(d.getBoundingClientRect(), 0.8); continue; }
      // Rows scrolled out of sight don't count: the box that scrolls stands for what is in it, up to its scrollbar.
      if (/auto|scroll/.test(getComputedStyle(c).overflowY) && c.scrollHeight > c.clientHeight + 1) { const x = c.getBoundingClientRect(); add(new DOMRect(x.x, x.y, c.clientWidth - parseFloat(getComputedStyle(c).paddingRight), x.height)); continue; }
      if (edges(c).length > 1) add(c.getBoundingClientRect()); else walk(c);
    } };
    if (e.matches("textarea,input,select")) { const f = parseFloat; marks.push({ left: inner.left + f(s.paddingLeft), right: inner.right - f(s.paddingRight), top: inner.top + f(s.paddingTop), bottom: inner.bottom - f(s.paddingBottom) }); } else walk(e);
    if (!marks.length) continue;
    const kind = sides.length < 3 ? "rule" : e.matches(".rail nav a") ? "row" : e.matches("button,a,textarea,input,select,output") ? "control" : e.getBoundingClientRect().height < (e.matches(".tag,.fact") ? 90 : 34) && e.matches("span,b,em,small,mark") ? "chip" : "box";
    const what = `${e.localName}${[...e.classList].map((c) => `.${c}`).join("")}${e.classList.length ? "" : ` in ${e.parentElement!.className || e.parentElement!.localName}`}`;
    for (const side of sides) if (!(e.scrollHeight > e.clientHeight + 1 && /auto|scroll/.test(s.overflowY) && side === "bottom")) out.push({ what, kind, side, px: Math.round(10 * (side === "left" ? Math.min(...marks.map((m) => m.left)) - inner.left : side === "right" ? inner.right - Math.max(...marks.map((m) => m.right)) : side === "top" ? Math.min(...marks.map((m) => m.top)) - inner.top : inner.bottom - Math.max(...marks.map((m) => m.bottom)))) / 10, text: e.textContent!.trim().slice(0, 28) });
  }
  return out;
});
