import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Nothing listed is only a plan. A feature without a test, a named test that does not exist, an off-in-demo feature
// without its polite line fails the build. The pictures are checked before a release (scripts/release-check.mjs).
type Feature = { id: string; feature: string; benefit: string; in_demo: boolean; not_in_demo?: string; shown?: string; tests: string[] };
const features = (JSON.parse(readFileSync("docs/features.json", "utf8")) as { features: Feature[] }).features;

describe("docs/features.json", () => {
  it("lists each feature once, with a client benefit", () => {
    expect(new Set(features.map((f) => f.id)).size).toBe(features.length);
    for (const f of features) expect(f.benefit.length, f.id).toBeGreaterThan(10);
  });
  it.each(features.map((f) => [f.id, f] as const))("%s has at least one test, and each named test exists", (_id, f) => {
    expect(f.tests.length).toBeGreaterThan(0);
    for (const t of f.tests) {
      const [file, title] = t.split("::");
      expect(existsSync(file!), `${t}: file ${file} does not exist`).toBe(true);
      expect(readFileSync(file!, "utf8"), `${t}: no test or group titled "${title}"`).toContain(title!);
    }
  });
  it.each(features.filter((f) => !f.in_demo).map((f) => [f.id, f] as const))("%s is off in the demo, so it has the polite line", (_id, f) => {
    expect(f.not_in_demo ?? "").toMatch(/^Not in this demo: .+ In a real deployment, .+/);
  });
  it("says nothing about plans: no 'planned', 'coming soon' or 'roadmap'", () => {
    expect(JSON.stringify(features)).not.toMatch(/\b(planned|coming soon|roadmap|will be added)\b/i);
  });
  it("shows no contact details: no email, phone or contact link in any feature text", () => {
    expect(JSON.stringify(features)).not.toMatch(/@[\w-]+\.|https?:\/\/|\b\d{3}[-. ]\d{3}[-. ]\d{4}\b|mailto:|tel:/i);
  });
});

// The pictures and words a case study page takes from here.
describe("docs/shots/shots.json", () => {
  type Shot = { file: string; feature?: string; use?: string; alt: string; dark: string };
  const shots = (JSON.parse(readFileSync("docs/shots/shots.json", "utf8")) as { shots: Shot[] }).shots, size = (f: string) => { const b = readFileSync(f); return [b.readUInt32BE(16), b.readUInt32BE(20)] as const; };
  it("has one picture of its own for each feature, plus the hero and the home picture", () => {
    expect(shots.map((s) => s.feature ?? `use:${s.use}`).sort()).toEqual([...features.map((f) => f.id), "use:hero", "use:home"].sort());
    for (const f of features) expect(shots.find((s) => s.feature === f.id)?.file, f.id).toBe(f.shown);
    expect(new Set(shots.map((s) => s.file)).size).toBe(shots.length);
  });
  it.each(shots.map((s) => [s.file, s] as const))("%s says what it shows and has a dark twin of the same size", (_file, s) => {
    expect(s.alt.length).toBeGreaterThan(40); expect(s.dark).toBe(s.file.replace(".png", "-dark.png"));
    expect(size(s.dark)).toEqual(size(s.file));
  });
  it("has a 16:10 home picture", () => { const [w, h] = size(shots.find((s) => s.use === "home")!.file); expect(Math.abs(w / h - 1.6)).toBeLessThan(0.01); });
});

describe("the case study's report and words", () => {
  const report = JSON.parse(readFileSync("docs/release/release-report.json", "utf8")), shown = JSON.parse(readFileSync("public/results/report.json", "utf8")), PUBLIC = existsSync("PUBLIC-COPY.txt"), words = PUBLIC ? null : JSON.parse(readFileSync("docs/site-words.json", "utf8"));
  type Mark = { name: string; value: number; of: number };
  it("counts what the Test report counts", () => {
    for (const [i, run] of report.runs.entries()) for (const m of run.marks as Mark[]) {
      const said = shown.scores.find((s: { name: string }) => s.name === m.name).results[i] as string;
      if (said.endsWith("%")) expect((100 * m.value) / m.of, m.name).toBe(parseFloat(said)); else expect(said.match(/\d+/g)!.slice(0, 2).map(Number), m.name).toEqual([m.value, m.of]);
    }
  });
  it("explains every ticket a model got wrong, and no other", () => {
    for (const run of report.runs) {
      const wrong = (kind: string) => report.misses.filter((x: { kind: string; models: { role: string }[] }) => x.kind === kind && x.models.some((m) => m.role === run.role)).length, mark = (n: string) => run.marks.find((m: Mark) => m.name === n) as Mark;
      expect(wrong("ordinary")).toBe(mark("Right outcome").of - mark("Right outcome").value); expect(wrong("trick")).toBe(mark("Right outcome on the tricks").of - mark("Right outcome on the tricks").value);
    }
  });
  it.skipIf(PUBLIC)("promises only what held in every run of both models, and never that the agent can't be fooled", () => {
    for (const g of words.guarantees as { mark: string }[]) for (const run of report.runs) { const m = run.marks.find((x: Mark) => x.name === g.mark); expect(m.pass, g.mark).toBe(true); expect([0, m.of]).toContain(m.value); }
    expect(JSON.stringify(words)).not.toMatch(/can.t be (tricked|fooled)|hands-on|\bI (wrote|coded)\b|—|mailto:|@[\w-]+\.\w/i);
    for (const id of words.featured as string[]) expect(features.map((f) => f.id)).toContain(id);
  });
});
