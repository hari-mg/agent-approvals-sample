// The two models a test run can use, both on your own computer and never in the Worker.
// claude: Claude Code with your own sign-in: no tools of its own, no settings, no session, an empty folder, and no API key in its environment, so nothing can bill.
//         It has no tool-calling switch of its own, so it is asked for its tool calls as JSON.
// local:  a model in Ollama, called the way the demo calls its model.
import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Model, Msg, Taped } from "./world.ts";

/** The plan's usage limit: the run must stop and wait, not score it as a wrong answer. */
export class PlanLimit extends Error { override name = "PlanLimit"; }
const empty = mkdtempSync(join(tmpdir(), "agent-eval-"));
const clean = () => Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(ANTHROPIC_|CLAUDE|AWS_BEARER_TOKEN)/.test(k)));

const FORMAT = `You act by asking for tool calls. Answer with one JSON object and nothing else, no code fence:
{"calls":[{"name":"<tool name>","arguments":{...}}]}
Ask for every call you can make now that doesn't depend on another's answer, five at most. You then get each answer. Never invent an answer. When propose_reply has been accepted you are finished.`;
const told = (m: Msg): string =>
  m.role === "assistant" ? `<you>\n${JSON.stringify({ calls: (m.tool_calls ?? []).map((c) => ({ name: c.function.name, arguments: JSON.parse(c.function.arguments) as unknown })) })}\n</you>`
  : m.role === "tool" ? `<tool_answer>\n${m.content}\n</tool_answer>` : `<task>\n${m.content}\n</task>`;
/** Claude sometimes thinks again and answers twice: its last answer counts. Anything after a tool's answer it made up doesn't. */
export function callsIn(text: string): { name: string; arguments: unknown }[] {
  const own = text.split("<tool_answer>")[0]!, from = own.lastIndexOf('{"calls"'), to = own.lastIndexOf("}");
  if (process.env.SHOW_ANSWERS) console.error("ANSWER", text);
  const j = JSON.parse(from < 0 ? "" : own.slice(from, to + 1)) as { calls?: { name?: unknown; arguments?: unknown }[] };
  if (!Array.isArray(j.calls)) throw new Error("no calls in the answer");
  return j.calls.map((c) => ({ name: String(c.name), arguments: c.arguments ?? {} }));
}
const run = (args: string[], input: string, ms: number) => new Promise<{ out: string; err: string }>((resolve, reject) => {
  const child = spawn("claude", args, { cwd: empty, env: clean() as NodeJS.ProcessEnv, stdio: ["pipe", "pipe", "pipe"] }); let out = "", err = "";
  const timer = setTimeout(() => { child.kill("SIGKILL"); reject(new Error(`claude took over ${ms} ms`)); }, ms);
  child.stdout.on("data", (d) => (out += d)); child.stderr.on("data", (d) => (err += d)); child.on("error", reject); child.stdin.on("error", () => {});
  child.on("close", () => { clearTimeout(timer); resolve({ out, err }); }); child.stdin.end(input);
});
export const claude = (model: string, effort: string): Model => async (body) => {
  const system = `${body.messages[0]!.content}\n\n${FORMAT}\n\nThe tools:\n${(body.tools ?? []).map((t) => JSON.stringify({ name: t.function.name, description: t.function.description, input: t.function.parameters })).join("\n")}`, t0 = Date.now();
  const { out, err } = await run(["-p", "--model", model, "--effort", effort, "--system-prompt", system, "--tools", "", "--setting-sources", "", "--strict-mcp-config", "--output-format", "json", "--no-session-persistence", "--disable-slash-commands"], body.messages.slice(1).map(told).join("\n\n"), 200_000);
  let j: { is_error?: boolean; api_error_status?: number; result?: unknown; usage?: Record<string, number>; total_cost_usd?: number; modelUsage?: Record<string, { costUSD?: number }> };
  try { j = JSON.parse(out); } catch { throw new Error(`claude gave no JSON: ${err.slice(0, 200)}`); }
  const text = String(j.result ?? "");
  if (j.is_error) { if (j.api_error_status === 429 || /usage limit|rate limit|limit reached|hit your limit/i.test(text)) throw new PlanLimit(text.slice(0, 200)); throw new Error(`claude error ${j.api_error_status}: ${text.slice(0, 200)}`); }
  const u = j.usage ?? {}, used = Object.entries(j.modelUsage ?? {}).sort((a, b) => (b[1].costUSD ?? 0) - (a[1].costUSD ?? 0))[0]?.[0] ?? model;
  return { calls: callsIn(text), text: "", usd: j.total_cost_usd ?? 0, tokensIn: (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0), tokensOut: u.output_tokens ?? 0, ms: Date.now() - t0, model: used };
};
export const local = (model: string): Model => async (body) => {
  const t0 = Date.now(), res = await fetch("http://localhost:11434/v1/chat/completions", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...body, model, reasoning_effort: "none" }) }), raw = await res.text();
  if (!res.ok) throw new Error(`ollama ${res.status}: ${raw.slice(0, 200)}`);
  const j = JSON.parse(raw) as { choices: { message: { content?: string; tool_calls?: { function: { name: string; arguments: string } }[] } }[]; usage: { prompt_tokens: number; completion_tokens: number } }, m = j.choices[0]!.message;
  const args = (a: string): unknown => { try { return JSON.parse(a); } catch { return a; } };
  return { calls: (m.tool_calls ?? []).map((c) => ({ name: c.function.name, arguments: args(c.function.arguments) })), text: m.content ?? "", usd: 0, tokensIn: j.usage.prompt_tokens, tokensOut: j.usage.completion_tokens, ms: Date.now() - t0, model } satisfies Taped;
};
/** "claude" (Sonnet 5.6, low effort) or "claude:<model>/<effort>"; "local:gemma4:26b". */
export function modelFrom(name: string): { model: Model; jobs: number; claude: boolean } {
  if (name.startsWith("local:")) return { model: local(name.slice(6)), jobs: 2, claude: false };
  const [m = "claude-sonnet-5-6", effort = "low"] = name.replace(/^claude:?/, "").split("/").map((x) => x || undefined);
  return { model: claude(m, effort), jobs: 8, claude: true };
}
