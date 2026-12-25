// npm run check:release : every check there is, on one clean commit. Only this writes .release-check/passed.json, which a
// release gate can ask for before a deploy or a change to the live database. Parts that don't depend on each other run side by side.
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
const git = (...a) => spawnSync("git", a, { encoding: "utf8" }).stdout.trim();
const stop = (why) => { console.error(`Release check FAILED: ${why}. Nothing may be released.`); process.exit(1); };
rmSync(".release-check", { recursive: true, force: true });
if (git("status", "--porcelain")) stop("there are uncommitted changes, and the proof must name a clean commit");
const head = git("rev-parse", "HEAD");
const run = (name, cmd, env = {}) => new Promise((done) => {
  let out = ""; const p = spawn(cmd, { shell: true, env: { ...process.env, ...env } });
  for (const s of [p.stdout, p.stderr]) s.on("data", (d) => (out += d));
  p.on("close", (code) => { const last = out.trim().split("\n").filter((l) => /passed|failed|noticed|missed|checked|disagrees|Ready|gaps/i.test(l)).slice(-2).join(" | "); console.log(`${code === 0 ? "ok    " : "FAILED"} ${name}: ${last}`); if (code) console.log(out.slice(-3000)); done(code === 0); });
});
const half = (n, port) => run(`browser tests ${n}/2`, `npm run test:e2e -- --shard=${n}/2 --output=test-results/${n}`, { E2E_PORT: port });
const stages = [
  () => [run("types", "npm run typecheck"), run("unit and Worker tests", "npm test"), run("test tickets", "node eval/check-tickets.ts"), run("scoring", "node eval/check-scoring.ts"), run("gaps", "node scripts/release-check.mjs")],
  () => [half(1, "8788"), half(2, "8798")],
  () => [1, 2, 3].map((n) => run(`rules broken on purpose ${n}/3`, `node scripts/break-approvals.mjs ${n}/3`)),
];
for (const stage of stages) if ((await Promise.all(stage())).includes(false)) stop("see above");
if (git("status", "--porcelain") || git("rev-parse", "HEAD") !== head) stop("the files or the commit changed while checking");
mkdirSync(".release-check", { recursive: true });
writeFileSync(".release-check/passed.json", JSON.stringify({ head, at: new Date().toISOString() }, null, 2) + "\n");
console.log(`Release check passed on ${head.slice(0, 7)}.`);
