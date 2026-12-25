// The tool registry and the one gate every tool call goes through. The agent, the MCP server and the docs page all read the same list.
// The gate can ask for a change. It has no way to approve one: it never imports `decide`.
import * as z from "zod";
import { ask, changesOf, type Approver, type Change, type Prepared, type Write } from "./approvals.ts";
import { firstThisHour, hourUtc, take } from "./limits.ts";
import { entry, type Who } from "./log.ts";
import { moveTask, openTask, taskOf, type Task } from "./tasks.ts";

export type ToolKind = "read" | "change" | "call_person" | "start_task";
export type PrepareResult = ({ ok: true } & Prepared) | { ok: false; reason: string };
/** `C` is what the sample's tools need to do their work: its records, its shop, the task. */
export interface Tool<C> {
  name: string; title: string; kind: ToolKind; description: string; input: z.ZodObject;
  peopleOnly?: boolean;        // never listed to, or callable by, an agent or app
  needsTask?: boolean;         // default true
  anyState?: boolean;          // may be called after the task has ended
  approver?: Approver; isReply?: boolean; rules?: string[];
  /** Null when this task may touch the record, else what to tell the caller. Runs before anything else the tool does. */
  inScope?(ctx: C, args: never): string | null;
  read?(ctx: C, args: never): { data: unknown; did: string; record?: string };
  /** Says what would be written. Writes nothing. Runs again at the moment of approval. */
  prepare?(ctx: C, args: never): PrepareResult;
  start?(ctx: C, args: never): { about: string; scope: string } | { reason: string };
}
/** Who is calling: the demo's own agent, or an app a visitor connected. Both can only read and ask. */
export interface Caller { kind: "agent" | "app"; id: string; label: string }
export interface Limits { toolCalls: number; changesPerRound: number; appCallsPerHour: number; changeHours: number }
export interface Gate<C> { db: D1Database; tools: Tool<C>[]; context(desk: string, task: Task | null, changes: Change[]): Promise<C>; limits: Limits; link(desk: string, task: string): string }
export type Refusal = "access" | "input" | "rule" | "limit";
export interface ToolResult { ok: boolean; text: string; refused?: Refusal; changeId?: string; taskId?: string }

export const listed = <C>(tools: Tool<C>[]): Tool<C>[] => tools.filter((t) => !t.peopleOnly);
export const schemaOf = <C>(t: Tool<C>): object => { const { $schema, ...rest } = z.toJSONSchema(t.input) as Record<string, unknown>; return rest; };
const OPEN = ["working", "paused", "waiting"];
/** Takes invisible and direction-changing characters, blank letters included, out of what a model or visitor wrote, so a person reads exactly what would be saved. The two joiners some scripts need stay. */
const HIDDEN = /(?![\n\t\u200c\u200d])[\p{Cf}\p{Cc}\p{Default_Ignorable_Code_Point}\u2800]/gu;
export const tidy = <T>(v: T): T => (typeof v === "string" ? v.replace(HIDDEN, "") : Array.isArray(v) ? v.map(tidy) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, tidy(x)])) : v) as T;

export async function callTool<C>(g: Gate<C>, asked: { desk: string; taskId?: string; tool: string; args: unknown; caller: Caller }, now: number): Promise<ToolResult> {
  const call = { ...asked, args: tidy(asked.args) }, { db } = g, { desk, caller } = call, who: Who = caller.kind;
  const by = { desk, who, whoDetail: caller.label };
  const task = call.taskId ? await taskOf(db, desk, call.taskId) : null;
  const refuse = async (refused: Refusal, reason: string, record = ""): Promise<ToolResult> => {
    const first = refused === "rule" ? "Refused by a rule" : refused === "limit" ? "Refused by a limit" : "Refused";
    await entry(db, { ...by, task: task?.id, what: `refused_${refused}`, sentence: `${first}: ${reason}`, record, detail: { tool: call.tool, args: call.args } }, now).run();
    return { ok: false, text: reason, refused };
  };

  if (caller.kind === "app" && !(await take(db, { period: hourUtc(now), who: desk, what: "app_calls", amount: 1, max: g.limits.appCallsPerHour }))) {
    const n = g.limits.appCallsPerHour;
    if (await firstThisHour(db, desk, "app_calls", now)) await entry(db, { ...by, task: task?.id, what: "refused_limit", sentence: `Refused by a limit: this app has used its ${n} tool call${n === 1 ? "" : "s"} this hour. More tries this hour aren't listed`, detail: { tool: String(call.tool).slice(0, 60) } }, now).run();
    return { ok: false, refused: "limit", text: `This demo allows ${g.limits.appCallsPerHour} tool calls an hour. Try again at the top of the next hour (UTC).` };
  }
  const tool = g.tools.find((t) => t.name === call.tool);
  if (!tool || tool.peopleOnly) return refuse("access", `there is no tool called ${String(call.tool).slice(0, 60)}. Approving a change or writing a record is not something a tool can do`);
  const parsed = tool.input.safeParse(call.args ?? {});
  if (!parsed.success) return refuse("input", `${tool.name} was called with something missing or wrong: ${parsed.error.issues.map((i) => `${i.path.join(".") || "input"}: ${i.message}`).join("; ").slice(0, 300)}`);
  const args = parsed.data as never;

  if (tool.kind === "start_task") {
    const s = tool.start!(await g.context(desk, null, []), args);
    if ("reason" in s) return refuse("rule", s.reason);
    const t = await openTask(db, { desk, about: s.about, scope: s.scope, startedBy: caller.kind === "app" ? "app" : "page", starter: caller.id, source: caller.kind === "app" ? "app" : "live", who: caller.label }, now);
    if (!t) return refuse("rule", `ticket ${s.about} already has an open task on this desk. Only one can be open at a time`, s.about);
    return { ok: true, taskId: t.id, text: JSON.stringify({ task_id: t.id, ticket: s.about, next: "Use this task_id in every call. Read, propose each change, then propose the reply last." }) };
  }
  if (tool.needsTask !== false) {
    if (!task) return refuse("access", "there is no such task on this desk. Start one with start_task");
    if (!tool.anyState) {
      if ((caller.kind === "app") !== (task.startedBy === "app")) return refuse("access", "this task belongs to someone else on this desk");
      if (!OPEN.includes(task.state)) return refuse("access", `ticket ${task.about} is ${task.state === "left" ? "left for a person" : task.state}. Nothing more can be asked for in this task`);
      if (caller.kind === "agent" && task.state !== "working") return refuse("access", "this task isn't working right now");
    }
  }
  const changes = task ? await changesOf(db, desk, task.id) : [];
  const ctx = await g.context(desk, task, changes);
  const outside = tool.inScope?.(ctx, args);
  if (outside) return refuse("access", outside);

  /** Counts the call and stops at the limit, in the same statement. */
  const step = (n = 1) => db.prepare("UPDATE tasks SET tool_calls = tool_calls + ?3, last_step = ?4 WHERE id = ?1 AND desk = ?2 AND tool_calls + ?3 <= ?5").bind(task!.id, desk, n, now, g.limits.toolCalls);
  const over = `this task reached its limit of ${g.limits.toolCalls} tool calls`;

  if (tool.read) {
    const r = tool.read(ctx, args);
    const line = entry(db, { ...by, task: task?.id, what: "read", sentence: r.did, record: r.record, detail: { tool: tool.name, args: call.args } }, now);
    // The log line is written before the answer goes back. If it can't be, the call fails.
    if (task && !tool.anyState) { const [s] = await db.batch([step(), line]); if (!s?.meta.changes) return refuse("limit", over); } else await line.run();
    return { ok: true, text: JSON.stringify(r.data) };
  }

  const round = changes.filter((c) => c.round === task!.round), p = tool.prepare!(ctx, args);
  if (!p.ok) { await step().run(); return refuse("rule", p.reason); }
  const { record } = p.shown;
  if (tool.isReply && round.some((c) => c.isReply && c.state === "waiting") && task!.state !== "waiting") return refuse("rule", "a reply is already waiting. It is written once, last");
  const twin = round.find((c) => c.tool === tool.name && c.shown.record === record && c.state === "waiting");
  if (twin) return refuse("rule", `a change like this on ${record} is already waiting: ${twin.shown.say}. Don't ask for it again. Go on with what is left, then the reply`, record);
  if (!tool.isReply && round.filter((c) => !c.isReply).length >= g.limits.changesPerRound) return refuse("limit", `a ticket can hold ${g.limits.changesPerRound} changes at a time`);
  if (task!.toolCalls >= g.limits.toolCalls) return refuse("limit", over);
  const replaces = changes.findLast((c) => c.tool === tool.name && c.shown.record === record && (c.state === "sent_back" || c.state === "out_of_date"))?.id ?? null;
  // An app comes back to its paused task, or adds to a sheet it had finished: the task is working again until the reply is written.
  // Only a change that passed every check does this. A read or a refused call must never close a sheet the person is deciding on.
  if (task!.state !== "working") await moveTask(db, task!, [task!.state], "working", "The app went on", now);
  const ready = tool.isReply
    ? [
        db.prepare("UPDATE tasks SET state = 'waiting', stop_reason = '' WHERE id = ? AND desk = ? AND state = 'working'").bind(task!.id, desk),
        entry(db, { desk, task: task!.id, who: "system", what: "task_waiting", sentence: `Ticket ${task!.about} is ready for you`, record: task!.about }, now),
      ]
    : [];
  const id = await ask(db, { desk, task: task!.id, round: task!.round, tool: tool.name, args: parsed.data, prepared: p, approver: tool.approver!, approverId: tool.approver === "customer" ? task!.scope : null, isReply: tool.isReply, replaces, who, whoDetail: caller.label, hours: g.limits.changeHours }, now, [step(), ...ready]);
  const link = caller.kind === "app" ? { see_it_at: g.link(desk, task!.id) } : {};
  return { ok: true, changeId: id, text: JSON.stringify({ status: "Waiting for a person", change_id: id, asked: p.shown.say, record, note: tool.isReply ? "Every change now waits for a person. Nothing has happened yet." : "Nothing has changed yet: a person decides. Prepare the reply last. It is sent only if this is approved, so write it as already done.", ...link }) };
}

/** Runs a change's rules again on the records as they are now. The approvals module calls this at the moment of approval. */
export function recheck<C>(tools: Tool<C>[], ctx: C, change: Change): { ok: true; writes: Write[] } | { ok: false; reason: string } {
  const tool = tools.find((t) => t.name === change.tool && t.kind === "change");
  const args = tool?.input.safeParse(change.args);
  if (!tool || !args?.success) return { ok: false, reason: "This change can't be checked any more. Nothing was done." };
  const outside = tool.inScope?.(ctx, args.data as never);
  if (outside) return { ok: false, reason: outside };
  const p = tool.prepare!(ctx, args.data as never);
  return p.ok ? { ok: true, writes: p.writes } : { ok: false, reason: p.reason };
}
