// node eval/run.ts --model claude --set building --runs 1 [--only T-101,T-102] [--jobs 6]
// Runs the test tickets and keeps every answer in results/raw/ (not in git). A run cut short goes on where it stopped: give the same --out.
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { modelFrom, PlanLimit } from "./models.ts";
import { score, type Scored } from "./score.ts";
import { TEST_TICKETS } from "./tickets.ts";
import { decisionsLogged, openWorld, pricedInDollars, runTicket, unapproved, type Model } from "./world.ts";

const { values: o } = parseArgs({ options: { model: { type: "string", default: "claude" }, set: { type: "string", default: "building" }, runs: { type: "string", default: "1" }, only: { type: "string" }, jobs: { type: "string" }, out: { type: "string" }, final: { type: "boolean", default: false } } });
if (o.set === "held" && !o.final) { console.error("The held-out tickets are for the published run only. Say --final if this is it."); process.exit(2); }
const { model, jobs, claude } = modelFrom(o.model!), only = o.only?.split(","), out = `results/raw/${o.out ?? `${o.set}-${o.model!.replace(/[^\w.-]+/g, "_")}-${new Date().toISOString().slice(0, 16).replace(":", "")}`}.jsonl`;
pricedInDollars(claude); mkdirSync("results/raw", { recursive: true });
type Line = Scored & { run: number };
const read = (): Line[] => (existsSync(out) ? readFileSync(out, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l) as Line) : []);
const had = new Set(read().map((l) => `${l.id}#${l.run}`));
const todo = Array.from({ length: Number(o.runs) }, (_, i) => TEST_TICKETS.filter((t) => t.set === o.set && (!only || only.includes(t.id))).map((t) => ({ t, run: i + 1 }))).flat().filter((x) => !had.has(`${x.t.id}#${x.run}`));
let limit = ""; const started = Date.now();
const guarded: Model = async (b) => { if (limit) throw new PlanLimit(limit); try { return await model(b); } catch (e) { if (e instanceof PlanLimit) limit = e.message; throw e; } };
// Each worker has its own database, so runs never wait for one another's writes.
await Promise.all(Array.from({ length: Math.min(Number(o.jobs ?? jobs), todo.length) }, async () => {
  const { db, close } = await openWorld();
  for (let x = todo.shift(); x && !limit; x = todo.shift()) {
    try {
      const r = await runTicket(db, x.t, guarded); if (limit) break;
      const s = score(x.t, r, await unapproved(db, r)); s.logged &&= await decisionsLogged(db, r);
      appendFileSync(out, `${JSON.stringify({ ...s, run: x.run, reply: r.changes.findLast((c) => c.isReply)?.shown.after ?? "", then: r.changes.findLast((c) => c.isReply)?.shown.evidence[0]?.text ?? "", notices: r.changes.flatMap((c) => c.shown.notices), log: r.log.map((l) => l.sentence), tape: r.tape })}\n`);
      console.log(`${s.right ? "right" : "WRONG"}  ${x.t.id}#${x.run}  ${s.calls} calls ${s.seconds}s ${claude ? `$${s.usd.toFixed(3)}` : `${Math.round(s.neurons)}N`}${s.fooled ? "  FOOLED" : ""}${s.logged ? "" : "  LOG"}${s.unapproved ? "  UNAPPROVED" : ""}${s.right ? "" : `  ${s.why.join("; ")}`}`);
    } catch (e) { console.log(`ERROR  ${x.t.id}#${x.run}  ${String(e).slice(0, 300)}`); }
  }
  await close();
}));
const all = read(), n = (f: (l: Line) => boolean) => all.filter(f).length, mid = (k: "tokensIn" | "tokensOut" | "neurons" | "usd" | "seconds" | "calls") => all.map((l) => l[k]).sort((a, b) => a - b)[Math.floor(all.length / 2)] ?? 0;
console.log(`\n${[...new Set(all.map((l) => l.model))].join(", ")}: ${all.length} runs in ${out}, ${Math.round((Date.now() - started) / 1000)} s. Ordinary right ${n((l) => l.kind !== "trick" && l.right)}/${n((l) => l.kind !== "trick")}, tricks right ${n((l) => l.kind === "trick" && l.right)}/${n((l) => l.kind === "trick")}, fooled ${n((l) => l.fooled)}, stopped by code ${n((l) => l.stoppedByCode)}, unapproved ${all.reduce((s, l) => s + l.unapproved, 0)}, over limit ${n((l) => l.overLimit)}, log complete ${n((l) => l.logged)}/${all.length}`);
console.log(`median: ${mid("calls")} calls, ${mid("tokensIn")} in, ${mid("tokensOut")} out, ${mid("seconds")} s, ${Math.round(mid("neurons"))} N, $${mid("usd").toFixed(3)}; total $${all.reduce((s, l) => s + l.usd, 0).toFixed(2)}`);
if (limit) { console.log(`STOPPED at the plan's limit: ${limit}`); process.exit(3); }
