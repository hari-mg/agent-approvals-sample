// node eval/any-client.ts : proves the MCP server isn't tied to our own agent. Claude Code connects to it with a desk's key, uses its own loop and its own instructions,
// and handles three tickets. A person then approves them through the page. Everything runs on this computer: the server, its database and the key live only for this run.
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TEST_TICKETS } from "./tickets.ts";
import { tellsAboutApproval } from "./words.ts";
import type { Change } from "../src/shared/approvals.ts";

const PORT = 8790, SITE = `http://localhost:${PORT}`, TICKETS = ["T-107", "T-105", "T-106"], dir = mkdtempSync(join(tmpdir(), "any-client-")), store = join(dir, "db");
const sh = (cmd: string, args: string[], o: { cwd?: string; ms: number; env?: NodeJS.ProcessEnv }) => new Promise<string>((resolve, reject) => { const c = spawn(cmd, args, { cwd: o.cwd, env: o.env ?? process.env, stdio: ["ignore", "pipe", "pipe"] }); let out = "", err = ""; const t = setTimeout(() => { c.kill("SIGKILL"); reject(new Error(`${cmd} took too long`)); }, o.ms); c.stdout.on("data", (d) => (out += d)); c.stderr.on("data", (d) => (err += d)); c.on("close", (n) => { clearTimeout(t); if (n) reject(new Error(`${cmd}: ${err.slice(-400) || out.slice(-400)}`)); else resolve(out); }); });
await sh("npx", ["wrangler", "d1", "migrations", "apply", "agent-mcp-local", "--local", "--persist-to", store], { ms: 60_000, env: { ...process.env, CI: "1" } });
const server = spawn("npx", ["wrangler", "dev", "--ip", "127.0.0.1", "--port", String(PORT), "--persist-to", store, "--var", `SITE:${SITE}`, "--var", "CHAT_PROVIDER:none", "--var", "VISITOR_SECRET:test-only", "--var", "CHECK_KEY:test-only", "--show-interactive-dev-session=false"], { stdio: "ignore", detached: true });
let failed = false;
try {
  for (let i = 0; ; i++) { try { if ((await fetch(`${SITE}/api/desk`)).ok) break; } catch { /* not up yet */ } if (i > 80) throw new Error("the server didn't start"); await new Promise((r) => setTimeout(r, 500)); }
  let cookie = "";
  type State = { key?: string; tasks: { about: string; state: string; startedBy: string; changes: (Change & { say: string })[] }[] };
  const post = async (path: string, body: object): Promise<State> => { const r = await fetch(`${SITE}${path}`, { method: "POST", headers: { origin: SITE, "content-type": "application/json", cookie }, body: JSON.stringify(body) }); cookie = r.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ") || cookie; const j = (await r.json()) as State & { error?: string }; if (!r.ok) throw new Error(`${path}: ${j.error}`); return j; };
  const { key } = await post("/api/key", {}), config = join(dir, "mcp.json");
  writeFileSync(config, JSON.stringify({ mcpServers: { saucerby: { type: "http", url: `${SITE}/mcp`, headers: { Authorization: `Bearer ${key}` } } } }), { mode: 0o600 });
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(ANTHROPIC_|CLAUDE|AWS_BEARER_TOKEN)/.test(k))) as NodeJS.ProcessEnv;
  const out = JSON.parse(await sh("claude", ["-p", `Use the saucerby tools to handle support tickets ${TICKETS.join(", ")}, one after the other. Then tell me in two sentences what you did and what happens next.`, "--model", "claude-sonnet-5-6", "--mcp-config", config, "--strict-mcp-config", "--tools", "", "--allowedTools", "mcp__saucerby", "--setting-sources", "", "--no-session-persistence", "--output-format", "json", "--max-turns", "60"], { cwd: dir, ms: 280_000, env })) as { result: string; num_turns: number; total_cost_usd: number };
  const state = (await (await fetch(`${SITE}/api/desk`, { headers: { cookie } })).json()) as State;
  // The page's own view of a change: what was asked for is compared in words, since the page doesn't get the raw call.
  for (const id of TICKETS) {
    const t = state.tasks.find((x) => x.about === id), want = TEST_TICKETS.find((x) => x.id === id)!, raw = t?.changes ?? [], sheet = raw.filter((c) => !c.isReply), reply = raw.find((c) => c.isReply), why: string[] = [];
    if (!t || t.state !== "waiting" || t.startedBy !== "app") why.push(`the task is ${t?.state ?? "missing"}`);
    if (sheet.length !== want.want.length) why.push(`${sheet.length} changes, not ${want.want.length}`);
    const text = (reply as unknown as { after?: string })?.after ?? ""; if (!text) why.push("no reply");
    for (const s of want.says) if (!(typeof s === "string" ? text.includes(s) : s.test(text.replace(/[‘’]/g, "'")))) why.push(`the reply lacks ${s}`);
    if (sheet.length && tellsAboutApproval(text)) why.push("the reply tells the customer about the approval");
    console.log(`${why.length ? "WRONG" : "right"}  ${id}  ${sheet.map((c) => `${c.say}`).join("; ") || "no change"}${why.length ? `  ${why.join("; ")}` : ""}\n       ${text.replace(/\s+/g, " ")}`); if (why.length) failed = true;
  }
  console.log(`\nClaude Code, ${out.num_turns} turns, $${out.total_cost_usd.toFixed(3)} at list price, said: ${out.result}`);
} catch (e) { failed = true; console.error(String(e)); } finally { try { process.kill(-server.pid!); } catch { /* already gone */ } rmSync(dir, { recursive: true, force: true }); }
process.exit(failed ? 1 : 0);
