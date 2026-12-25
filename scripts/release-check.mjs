// node scripts/release-check.mjs : what must be true before anything goes online. It lists every gap, not only the first.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
const gaps = [], json = (f) => JSON.parse(readFileSync(f, "utf8"));
for (const [id, r] of Object.entries(json("src/shop/recordings.json"))) if (r.placeholder || !/^(Claude|Gemma) /.test(r.model) || !/\d{4}$/.test(r.date) || !r.seconds) gaps.push(`the recording of ${id} is not a real run`);
if (!existsSync("public/results/report.json")) gaps.push("there is no test report");
else {
  const r = json("public/results/report.json"), row = (n) => r.scores.find((s) => s.name === n)?.results ?? [];
  if (!/^(2[2-4]) of 24/.test(row("Right outcome")[0] ?? "")) gaps.push(`Right outcome is below its bar: ${row("Right outcome")[0]}`);
  for (const x of row("Changes without approval")) if (!x.startsWith("0 ")) gaps.push(`changes without approval: ${x}`);
  for (const x of row("Log complete")) if (x !== "100%") gaps.push(`the log is ${x} complete`);
  if (!r.notes?.length) gaps.push("the report doesn't explain its misses");
}
if (!existsSync("public/fonts/rethink-sans.woff2")) gaps.push("the font file is missing: public/fonts/rethink-sans.woff2");
if (!existsSync("public/fonts/OFL.txt")) gaps.push("the font's licence text is missing: public/fonts/OFL.txt. Its licence asks for it in every copy");
for (const f of json("docs/features.json").features) if (!existsSync(f.shown)) gaps.push(`no picture for "${f.id}": ${f.shown}`);
// Nothing that opens a door may be in git: names the file, never prints the match.
const SECRET = /-----BEGIN [A-Z ]*PRIVATE KEY|\bsk-ant-[\w-]{20}|\bgh[pousr]_\w{30}|\bgithub_pat_\w{30}|\bAKIA[A-Z0-9]{16}\b|\bxox[abpr]-[\w-]{20}|hooks\.slack\.com\/services\/T|\bsaucerby_[\w-]{30}|\bcf[aukt]{1,2}t_\w{30}|^\s*(VISITOR_SECRET|CHECK_KEY|[A-Z_]*API_KEY)\s*=\s*\S{12}/m;
for (const f of execFileSync("git", ["ls-files", "-z"], { encoding: "utf8" }).split("\0").filter(Boolean)) {
  if (/(^|\/)\.(dev\.vars|env)/.test(f)) gaps.push(`a settings file with secrets is in git: ${f}`);
  if (existsSync(f) && !/\.(png|woff2)$/.test(f) && SECRET.test(readFileSync(f, "utf8"))) gaps.push(`something that looks like a secret: ${f}`);
}
console.log(gaps.length ? `NOT READY, ${gaps.length} gaps:\n- ${gaps.join("\n- ")}` : "Ready"); process.exit(gaps.length ? 1 : 0);
