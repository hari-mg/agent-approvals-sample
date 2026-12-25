// Puts the parts together for one request: the shop's gate, the agent, the limits and what follows a decision.
import prices from "../config/prices.json" with { type: "json" };
import { createChatModel } from "./adapters/models.ts";
import type { Config } from "./config.ts";
import type { Usage } from "./errors.ts";
import { callOverMcp } from "./mcp.ts";
import { step, type AgentDeps } from "./shared/agent.ts";
import { changesOf, type Change, type Recheck } from "./shared/approvals.ts";
import { dayUtc, resetText, take, used } from "./shared/limits.ts";
import { nextStep } from "./shared/next-step.ts";
import { settle, taskOf, type Task } from "./shared/tasks.ts";
import { callTool, recheck, type Caller, type Gate, type ToolResult } from "./shared/tools.ts";
import { AGENT_SPECS, goOn, opening, recordedStep, SYSTEM, type Recording } from "./shop/agent.ts";
import { contextOf, shopGate } from "./shop/context.ts";
import recordings from "./shop/recordings.json" with { type: "json" };
import { AGENT_TOOLS, TOOLS, type Ctx } from "./shop/tools.ts";

export const RECORDINGS = recordings as unknown as Record<string, Recording>;
/** A model with no price in config/prices.json is an error, never a free call. */
export function neuronsOf(modelId: string, u: Usage): number {
  const p = (prices.chat as Record<string, { input: number; output: number }>)[modelId.slice(modelId.indexOf(":") + 1)];
  if (!p) throw new Error(`no price for ${modelId} in config/prices.json`);
  return (u.inputTokens * p.input + u.outputTokens * p.output) / 1_000_000;
}
export const usdOf = (neurons: number): number => (neurons / 1000) * prices.usd_per_1000_neurons;

export interface Live { left: number; max: number; paused: string; used: string; standby: boolean }
export interface App {
  cfg: Config; db: D1Database; now: number; gate: Gate<Ctx>; visitor: string;
  live(): Promise<Live>;
  takeLive(): Promise<boolean>;
  recheckOn(desk: string): Recheck;
  settle(desk: string, task: string): Promise<Task | null>;
  step(desk: string, task: string): Promise<Task | null>;
  /** Why this ticket can't be sent back, or "" when it can. */
  noSendBack(t: Task, live: Live): string;
}

const MODEL_NAME: Record<string, string> = { "@cf/google/gemma-4-26b-a4b-it": "Gemma 4 26B", "@cf/zai-org/glm-4.7-flash": "GLM 4.7 Flash", "@cf/openai/gpt-oss-20b": "gpt-oss-20b", "@cf/ibm-granite/granite-4.0-h-micro": "Granite 4.0 Micro" };
export const modelName = (id: string): string => { const n = id.slice(id.indexOf(":") + 1); return MODEL_NAME[n] ?? n; };
const hasLive = (t: Task) => t.source === "live" || t.progress.live === 1;

export function appOf(env: Env, db: D1Database, cfg: Config, visitor: string, now: number): App {
  const vars = env as unknown as Record<string, unknown>, day = dayUtc(now), gate = shopGate(db, { toolCalls: cfg.toolCalls, changesPerRound: cfg.changesPerRound, appCallsPerHour: cfg.appCallsPerHour, changeHours: cfg.changeHours }, cfg.site);
  const agent: Caller = { kind: "agent", id: "", label: "" };
  const callAsAgent = (desk: string, task: Task) => {
    const direct = (tool: string, args: unknown): Promise<ToolResult> => callTool(gate, { desk, taskId: task.id, tool, args, caller: { ...agent, label: task.source === "recorded" ? "Recorded run" : "Live" } }, now);
    return (tool: string, args: unknown) => (cfg.toolsVia === "mcp" ? callOverMcp({ tools: AGENT_TOOLS, asksTask: false, call: direct }, tool, args) : direct(tool, args));
  };

  const live = async (): Promise<Live> => {
    const { results } = await db.prepare("SELECT who, what, amount FROM counters WHERE period = ? AND who IN ('all', ?)").bind(day, visitor).all<{ who: string; what: string; amount: number }>();
    const of = (who: string, what: string) => results.find((r) => r.who === who && r.what === what)?.amount ?? 0;
    const left = Math.max(0, cfg.liveTasks - of(visitor, "live_tasks")), spent = of("all", "neurons") + cfg.liveStart > cfg.budget || of("all", "pool_gone") > 0;
    return { left, max: cfg.liveTasks, paused: spent ? `Live tasks are paused for today. They restart in ${resetText(now)}. Recorded tickets still work.` : "", used: left ? "" : `You've used today's ${cfg.liveTasks} live tasks. They reset in ${resetText(now)}. Recorded tickets still work.`, standby: of("all", "model_gone") > 0 };
  };
  const takeLive = () => take(db, { period: day, who: visitor, what: "live_tasks", amount: 1, max: cfg.liveTasks });
  /** A ticket that needs the live agent after a decision uses one of the visitor's live tasks, once for the whole ticket. */
  const claimLive = async (t: Task): Promise<boolean> => {
    if ((await live()).paused) return false;
    if (hasLive(t)) return true;
    const mine = await db.prepare("UPDATE tasks SET progress = json_set(progress, '$.live', 1) WHERE id = ? AND json_extract(progress, '$.live') IS NULL").bind(t.id).run();
    if (!mine.meta.changes || (await takeLive())) return true;
    await db.prepare("UPDATE tasks SET progress = json_remove(progress, '$.live') WHERE id = ?").bind(t.id).run();
    return false;
  };
  const depsFor = async (desk: string, task: Task): Promise<AgentDeps> => ({
    db, system: SYSTEM, tools: AGENT_SPECS, opening, models: () => [createChatModel(vars), ...(vars.CHAT_STANDBY_MODEL ? [createChatModel({ ...vars, CHAT_MODEL: vars.CHAT_STANDBY_MODEL })] : [])],
    limits: { callsFirstRound: cfg.callsFirstRound, callsExtraRound: cfg.callsExtraRound, taskNeurons: cfg.taskNeurons, maxOutputTokens: cfg.maxOutputTokens },
    call: (t, tool, args) => callAsAgent(desk, t)(tool, args), changes: (t) => changesOf(db, desk, t.id),
    recorded: recordedStep(RECORDINGS, task.source === "recorded" && task.round > 1 ? await changesOf(db, desk, task.id) : []), neurons: neuronsOf, budget: { period: day, what: "neurons", max: cfg.budget },
  });
  return {
    cfg, db, now, gate, visitor, live, takeLive,
    recheckOn: (desk) => async (change: Change) => recheck(TOOLS, await contextOf(db, desk, await taskOf(db, desk, change.task), await changesOf(db, desk, change.task)), change),
    settle: (desk, task) => settle(db, desk, task, { next: nextStep, goOn: goOn(RECORDINGS, claimLive), maxRounds: cfg.maxRounds, quietMinutes: cfg.quietMinutes }, now),
    async step(desk, task) { const t = await taskOf(db, desk, task); return t && t.state === "working" ? step(await depsFor(desk, t), desk, task, now) : t; },
    noSendBack: (t, l) =>
      t.state === "stopped" ? "Off: the agent has stopped"
      : t.round >= cfg.maxRounds ? "Off: the agent has used its extra tries"
      : t.startedBy === "app" ? ""
      : l.paused ? "Off: live tasks are paused today"
      : !hasLive(t) && l.left === 0 ? `Off: you've used today's ${cfg.liveTasks} live tasks` : "",
  };
}
export const rowsUsed = (db: D1Database, now: number) => used(db, dayUtc(now), "all", "rows");
/** What a visitor is told when no more can be saved today, or "" while it can. Each visitor has a share, so nobody can use up the day for the others. */
export async function fullFor(db: D1Database, cfg: Config, visitor: string, now: number): Promise<string> {
  const { results } = await db.prepare("SELECT who, amount FROM counters WHERE period = ? AND what = 'rows' AND who IN ('all', ?)").bind(dayUtc(now), visitor).all<{ who: string; amount: number }>(), of = (who: string) => results.find((r) => r.who === who)?.amount ?? 0;
  if (of("all") >= cfg.rowsPerDay) return `Approvals are paused for today. They restart in ${resetText(now)}. You can still watch the recorded runs.`;
  return visitor && of(visitor) >= cfg.rowsPerVisitor ? `You've used your share of today's demo. Approvals restart in ${resetText(now)}. You can still watch the recorded runs.` : "";
}
/** A run that ended by itself with nothing changed doesn't count: the ticket can run again. */
export const canRunAgain = (t: Task, changes: Change[]): boolean => t.state === "left" && ["failed", "limit", "budget", "changed"].includes(t.stopReason) && !changes.some((c) => c.task === t.id && c.state === "done");
export const MONEY = ["propose_refund", "propose_invoice_credit"];
/** The order on the sheet: money first, then the rest, the reply last. */
export const sheetOrder = <T extends { round: number; isReply: boolean; tool: string }>(list: T[]): T[] => { const rank = (c: T) => (c.isReply ? 2 : MONEY.includes(c.tool) ? 0 : 1); return [...list].sort((a, b) => a.round - b.round || rank(a) - rank(b)); };
