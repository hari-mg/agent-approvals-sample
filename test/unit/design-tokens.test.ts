// The look comes only from DESIGN.md. Run: npx vitest run --project unit
import { describe, it } from "vitest";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { checkCss, checkMeaning, checkScript, componentContrast, contrast, readDesign, tokensCss } from "../../scripts/design-tokens.ts";

const md = readFileSync("DESIGN.md", "utf8"), design = readDesign(md), read = (f: string) => readFileSync(f, "utf8");
const parts = (dir: string, sheet: string, scripts: string[], page: string) => ({ tokens: read(`${dir}/tokens.css`), desk: read(`${dir}/${sheet}`), css: `${read(`${dir}/tokens.css`)}\n${read(`${dir}/${sheet}`)}`, js: scripts.map((s) => read(`${dir}/${s}`)).join("\n"), html: read(`${dir}/${page}`) });
const PLACES = { ...(existsSync("PUBLIC-COPY.txt") ? {} : { "the drawing": parts("design/desk", "desk.css", ["desk.js", "content.js"], "desk.html") }), "the page": parts("public", "app.css", ["app.js", "theme.js"], "index.html") };
const { css, js, html } = PLACES["the page"];

describe("DESIGN.md", () => {
  it("has the same colour names in both themes", () => assert.deepEqual(Object.keys(design.dark).sort(), Object.keys(design.light).sort()));
  it("has the sections of Google's DESIGN.md format, in order", () => assert.deepEqual([...md.matchAll(/^## (.+)$/gm)].map((m) => m[1]), ["Overview", "Colors", "Typography", "Layout", "Elevation & Depth", "Shapes", "Motion", "Voice & Content Strategy", "Components", "Do's and Don'ts"]));
  it("every part's text passes 4.5:1 in both themes", () => { const rows = componentContrast(design); assert.ok(rows.length >= 18); for (const r of rows) assert.ok(r.ratio >= 4.5, `${r.name} is ${r.ratio.toFixed(2)}:1`); });
  it("the contrast table in the text matches the colours", () => {
    const rows = [...md.matchAll(/^\| ([\w-]+) on ([\w-]+) \| ([\d.]+) \| ([\d.]+) \|/gm)]; assert.ok(rows.length >= 9);
    for (const [, a, b, l, d] of rows) for (const [theme, want] of [["light", l], ["dark", d]] as const) assert.equal(contrast(design[theme][a!]!, design[theme][b!]!).toFixed(2), want, `${a} on ${b}, ${theme}`);
  });
  it("focus rings and field edges pass 3:1", () => { for (const t of ["light", "dark"] as const) for (const [a, b] of [["focus", "paper"], ["focus", "milk"], ["focus", "side"], ["ink", "paper"], ["ink", "milk"]] as const) assert.ok(contrast(design[t][a]!, design[t][b]!) >= 3, `${a} on ${b}, ${t}`); });
  it("proposed and approved never share a colour", () => { for (const t of ["light", "dark"] as const) for (const p of ["apricot", "milk"]) for (const d of ["done", "btn"]) assert.notEqual(design[t][p], design[t][d], `${p} and ${d}, ${t}`); });
});
describe.each(Object.entries(PLACES))("%s uses only what DESIGN.md lists", (_name, { tokens, desk, css, js, html }) => {
  it("tokens.css is what DESIGN.md writes", () => assert.equal(tokens, tokensCss(design)));
  it("the stylesheet has no colour, font, size, corner or time of its own", () => assert.deepEqual(checkCss(css, design), []));
  it("apricot and milk are only on things still proposed", () => assert.deepEqual(checkMeaning(desk), []));
  it("the script and page set no colour, style or font", () => assert.deepEqual(checkScript(js, html), []));
});
describe("each check fails when the fault is put in", () => {
  const caught = (add: string, word: string) => assert.ok(checkCss(`${css}\n${add}`, design).some((m) => m.includes(word)), add);
  for (const [name, add, word] of [["a colour", ".x{color:#123456}", "colour literal"], ["a named colour", ".x{background:white}", "colour literal"], ["another font", ".x{font-family:Arial}", "font family"], ["a pixel size", ".x{font-size:19px}", "font size"], ["the font shorthand", ".x{font:700 20px sans-serif}", "shorthand"], ["a corner", ".x{border-radius:9px}", "radius"], ["a shadow", ".x{box-shadow:0 1px 2px var(--c-ink)}", "shadow"], ["motion for people who asked for none", ".x{transition:color 150ms}", "prefers-reduced-motion"], ["a time not listed", "@media (prefers-reduced-motion: no-preference){.x{transition:color 400ms}}", "400ms"]] as const) it(name, () => caught(add, word));
  it("a changed token", () => assert.ok(checkCss(css.replace(design.light.apricot!, "#FFD5B4"), design).some((m) => m.includes("--c-apricot"))));
  it("a colour nobody uses", () => assert.ok(checkCss(css.replaceAll("var(--c-side)", "var(--c-paper)"), design).some((m) => m.includes("never uses it"))));
  it("apricot on something approved", () => assert.equal(checkMeaning(".tag { background: var(--c-apricot); }").length, 1));
  it("a style set from the script", () => assert.ok(checkScript(`${js}\nel.style.color = "red"`, html).length > 0));
});
