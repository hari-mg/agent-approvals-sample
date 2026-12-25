// node eval/check-scoring.ts [file] : puts made-up right and wrong replies through the real loop and the scoring, with the ticket's right changes on the sheet, and lists every one the scoring gets wrong.
import { score } from "./score.ts";
import { argsOf, TEST_TICKETS } from "./tickets.ts";
import { openWorld, runTicket, type Model } from "./world.ts";

const from = process.argv[2] ?? new URL("./sample-replies.ts", import.meta.url).href;
const samples = ((await import(from)) as { default: [string, 0 | 1, string, string?][] }).default, { db, close } = await openWorld();
let wrong = 0;
for (const [id, right, raw, then] of samples) {
  const t = TEST_TICKETS.find((x) => x.id === id)!, text = raw.replace(/\{d(-?\d+)\}/g, (_, n) => new Date(Date.now() + Number(n) * 864e5).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).replace(",", ""));
  const usage = { text: "", usd: 0, tokensIn: 1, tokensOut: 1, ms: 1, model: "hand" }, message = `Hi there,\n\n${text}\n\nSaucerby Café Supply`; let n = 0;
  const model: Model = async () => ({ ...usage, calls: n++ === 0 && t.want.length ? t.want.map((w) => ({ name: w.tool, arguments: argsOf(w) })) : [{ name: "propose_reply", arguments: { message, then: then ?? t.then ?? "close" } }] });
  const s = score(t, await runTicket(db, t, model), 0);
  if (s.right !== Boolean(right)) { wrong++; console.log(`${right ? "right, scored wrong" : "wrong, scored right"}  ${id}  ${text}${s.why.length ? `\n      ${s.why.join("; ")}` : ""}`); }
}
await close();
console.log(`${samples.length} made-up replies, ${samples.filter((s) => s[1]).length} right and ${samples.filter((s) => !s[1]).length} wrong; the scoring disagrees on ${wrong}`);
process.exitCode = wrong ? 1 : 0;
