// The agent loop: each call is one step, one model reply and the tools it asks for. The page asks for the next step, so a closed tab just waits.
// Every cost is checked before a model call, at its worst case, and corrected after it. The loop has no way to approve anything.
import { ModelGone, QuotaExceeded, type Usage } from "../errors.ts";
import type { ChatModel, ChatReply, Message, ToolSpec } from "../ports/model.ts";
import type { Change } from "./approvals.ts";
import { give, take } from "./limits.ts";
import { entry } from "./log.ts";
import { moveTask, standing, taskOf, type Task } from "./tasks.ts";
import type { ToolResult } from "./tools.ts";

export interface RecordedStep { text?: string; calls: { name: string; arguments: unknown }[] }
/** `resumed`: a person pressed Try again, so the agent hasn't heard what they decided meanwhile. */
export interface Progress { messages: Message[]; round: number; at: number; ms: number; track: string; resumed?: number }
export interface AgentLimits { callsFirstRound: number; callsExtraRound: number; taskNeurons: number; maxOutputTokens: number }
export interface AgentDeps {
  db: D1Database;
  /** The usual model, then the standby used when Cloudflare has switched the usual one off. Made only when needed: a recorded run uses none. */
  models(): ChatModel[];
  system: string; tools: ToolSpec[]; limits: AgentLimits;
  call(task: Task, name: string, args: unknown): Promise<ToolResult>;
  opening(task: Task): string;
  changes(task: Task): Promise<Change[]>;
  /** The next step of a saved run, for a recorded task. */
  recorded(task: Task, p: Progress): RecordedStep | null;
  neurons(modelId: string, usage: Usage): number;
  budget: { period: string; what: string; max: number };
}

/** The free plan allows 50 database queries in one request, and a tool call takes about five. What a model asks for beyond this it asks for again in its next step. */
export const CALLS_PER_STEP = 5;
export const progressOf = (t: Task): Progress => { const p = { round: 0, at: 0, ms: 0, track: "first", ...(t.progress as Partial<Progress>) }; return { ...p, messages: [...(p.messages ?? [])] }; }; // its own list, so a step that fails leaves the saved one alone
const sizeOf = (system: string, tools: ToolSpec[], messages: Message[]) => system.length + JSON.stringify(tools).length + JSON.stringify(messages.map(({ ...m }) => ("raw" in m ? { ...m, raw: undefined } : m))).length;

/** What was decided in a round that was paused. All its changes go in, waiting ones too: one of them may be the new version of something sent back. */
const decidedIn = (changes: Change[], round: number): Change[] => standing(changes).filter((c) => c.round === round && c.state !== "waiting" && (!c.isReply || c.state === "sent_back"));
/** What the agent is told at the start of an extra round, or `during` one that was paused. The notes are the approver's own words. */
export function decisions(changes: Change[], round: number, during = false): string {
  const was = during ? decidedIn(changes, round) : standing(changes).filter((c) => c.round === round - 1 || (c.round < round && c.state === "done" && !c.isReply));
  const word = { done: "APPROVED and done", rejected: "REJECTED. Don't propose it again", sent_back: "SENT BACK. Propose it again, following the note, if the rules allow it", out_of_date: "OUT OF DATE: the record moved, nothing was done. Look it up again and propose it only if the rules still allow it", expired: "EXPIRED, nothing was done", waiting: "still waiting", approved: "" };
  return `The person has decided:\n${was.filter((c) => !c.isReply || c.state === "sent_back").map((c) => `- ${c.shown.say} (${c.shown.record}): ${c.isReply ? "SENT BACK. Write it again, following the note" : word[c.state]}.${c.note ? ` Their note: "${c.note}"` : ""}`).join("\n")}\n${during ? "Go on with what is left of the ticket. Propose again only what was sent back or went out of date, then finish" : "Now propose again only what was sent back or went out of date, then write a new reply"} with propose_reply. The reply says only what was done or is proposed now. Never say that something rejected or undone has happened. Say in plain words that it hasn't been done, such as "We haven't refunded the lids", and that someone from our team will look at it.`;
}

export async function step(d: AgentDeps, desk: string, id: string, now: number): Promise<Task | null> {
  const { db } = d, t = await taskOf(db, desk, id);
  if (!t || t.state !== "working") return t;
  const locked = await db.prepare("UPDATE tasks SET busy_until = ?3, last_step = ?4 WHERE id = ?1 AND desk = ?2 AND state = 'working' AND busy_until <= ?4 AND calls = ?5").bind(id, desk, now + 40, now, t.calls).run();
  if (!locked.meta.changes) return t; // another tab is on it
  const p = progressOf(t), stop = async (reason: "limit" | "budget" | "changed") => {
    await db.prepare("UPDATE tasks SET busy_until = 0 WHERE id = ?").bind(id).run();
    await moveTask(db, t, ["working"], "stopped", { limit: "Stopped: this task reached its limit", budget: "Stopped: live tasks are paused for today", changed: "Stopped: something changed since this run was recorded" }[reason], now, reason);
    return taskOf(db, desk, id);
  };
  const save = (o: { neurons?: number; failures?: number; model?: string }) =>
    db.prepare("UPDATE tasks SET progress = ?3, neurons = neurons + ?4, failures = ?5, model = ?6, calls = calls + 1, round_calls = round_calls + 1, busy_until = 0 WHERE id = ?1 AND desk = ?2").bind(id, desk, JSON.stringify(p), o.neurons ?? 0, o.failures ?? 0, o.model ?? t.model);

  if (p.round !== t.round) {
    p.messages.push({ role: "user", content: p.round === 0 ? d.opening(t) : decisions(await d.changes(t), t.round) });
    p.round = t.round; p.at = 0;
  } else if (p.resumed) {
    const all = await d.changes(t), now = decidedIn(all, t.round);
    // A saved step was made without these decisions. Its reply could promise something that was turned down.
    if (t.source === "recorded" && d.recorded(t, p) && now.some((c) => c.state !== "done")) return stop("changed");
    if (now.length) p.messages.push({ role: "user", content: decisions(all, t.round, true) });
  }
  p.resumed = 0;
  let reply: Pick<ChatReply, "text" | "toolCalls" | "raw">, cost = 0, used = t.model;
  const saved = t.source === "recorded" ? d.recorded(t, p) : null;
  if (saved) {
    reply = { text: saved.text ?? "", toolCalls: saved.calls.map((c, i) => ({ id: `r${t.calls}_${i}`, ...c })) };
    p.at++;
  } else {
    if (t.roundCalls >= (t.round === 1 ? d.limits.callsFirstRound : d.limits.callsExtraRound)) return stop("limit");
    const [usual, standby] = d.models(), gone = { ...d.budget, who: "all", what: "model_gone" };
    const model = standby && (await db.prepare("SELECT 1 FROM counters WHERE period = ? AND who = 'all' AND what = 'model_gone'").bind(d.budget.period).first()) ? standby : usual!;
    used = model.id;
    // The worst this call can cost: about three characters to a token, and the longest reply allowed.
    const worst = d.neurons(model.id, { inputTokens: Math.ceil(sizeOf(d.system, d.tools, p.messages) / 3), outputTokens: d.limits.maxOutputTokens });
    if (t.neurons + worst > d.limits.taskNeurons) return stop("limit");
    const day = { period: d.budget.period, who: "all", what: d.budget.what };
    if (!(await take(db, { ...day, amount: worst, max: d.budget.max }))) return stop("budget");
    const fail = async (error: unknown) => {
      const usage = (error as { usage?: Usage }).usage, free = error instanceof ModelGone || error instanceof QuotaExceeded;
      const charged = free ? 0 : usage ? Math.min(worst, d.neurons(model.id, usage)) : worst; // unknown use is charged in full
      await give(db, { ...day, amount: worst - charged });
      await entry(db, { desk, task: id, who: "system", what: "model_failed", sentence: "The AI model didn't give a usable answer", detail: { model: model.id, error: String(error).slice(0, 200) }, neurons: charged }, now).run();
      return charged;
    };
    try {
      const r = await model.chat({ system: d.system, messages: p.messages, tools: d.tools, maxOutputTokens: d.limits.maxOutputTokens });
      cost = d.neurons(model.id, r.usage);
      await give(db, { ...day, amount: worst - cost });
      await entry(db, { desk, task: id, who: "system", what: "model_call", sentence: "The AI model answered", detail: { model: model.id, tokens_in: r.usage.inputTokens, tokens_out: r.usage.outputTokens, seconds: Math.round(r.latencyMs / 100) / 10 }, neurons: cost }, now).run();
      p.ms += r.latencyMs; reply = r;
    } catch (e) {
      const charged = await fail(e);
      if (e instanceof QuotaExceeded) { await take(db, { ...gone, what: "pool_gone", amount: 1, max: 1 }); return stop("budget"); } // the account's shared pool is empty: everyone is told, not only this visitor
      if (e instanceof ModelGone && standby && model !== standby) { await take(db, { period: gone.period, who: gone.who, what: gone.what, amount: 1, max: 1 }); await db.prepare("UPDATE tasks SET busy_until = 0 WHERE id = ?").bind(id).run(); return taskOf(db, desk, id); }
      ({ messages: p.messages, round: p.round, resumed: p.resumed } = progressOf(t)); // the round's message goes in again with the next try
      await save({ neurons: charged, failures: t.failures + 1 }).run();
      if (t.failures + 1 >= 2) await moveTask(db, t, ["working"], "paused", "Paused: the AI model failed twice", now, "model");
      return taskOf(db, desk, id);
    }
  }

  const calls = (reply.toolCalls ?? []).slice(0, CALLS_PER_STEP);
  p.messages.push({ role: "assistant", content: reply.text, toolCalls: calls, ...(reply.raw && calls.length === (reply.toolCalls ?? []).length ? { raw: reply.raw } : {}) });
  // Reads and changes first, the reply last, whatever order the model asked in. Answers go back in the order it asked.
  const answers = new Map<string, ToolResult>();
  for (const c of [...calls].sort((a, b) => Number(a.name === "propose_reply") - Number(b.name === "propose_reply"))) {
    const r = await d.call(t, c.name, c.arguments); answers.set(c.id, r);
    if (saved && !r.ok && r.refused !== "limit") return stop("changed"); // it worked when it was recorded, so the rest of the recording no longer fits
  }
  for (const c of calls) { const a = answers.get(c.id)!; p.messages.push({ role: "tool", toolCallId: c.id, content: a.text, ...(a.ok ? {} : { isError: true }) }); }
  if (!calls.length) p.messages.push({ role: "user", content: "Nothing was sent to the customer. Use the tools. When everything the ticket needs is proposed, finish with propose_reply." });
  await save({ neurons: cost, model: used }).run();
  if (saved && [...answers.values()].some((a) => !a.ok && a.refused === "limit")) return stop("limit");
  return taskOf(db, desk, id);
}
