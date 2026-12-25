// Tasks: one piece of work on one ticket. A task's id is a handle, not a permission: every call names the desk too.
import { changesOf, type Change } from "./approvals.ts";
import { entry, type Who } from "./log.ts";
import type { NextStep, Round, TaskState } from "./next-step.ts";

export type StartedBy = "page" | "app" | "person";
export type Source = "recorded" | "live" | "app" | "hand";
export interface Task {
  id: string; desk: string; about: string; scope: string; startedBy: StartedBy; starter: string; source: Source;
  state: TaskState; stopReason: string; round: number; roundCalls: number; calls: number; toolCalls: number; neurons: number;
  failures: number; model: string; progress: Record<string, unknown>; createdAt: number; lastStep: number; endedAt: number | null;
}
const COLUMNS = `id, desk, about, scope, started_by AS startedBy, starter, source, state, stop_reason AS stopReason, round, round_calls AS roundCalls, calls,
  tool_calls AS toolCalls, neurons, failures, model, progress, created_at AS createdAt, last_step AS lastStep, ended_at AS endedAt`;
type Row = Omit<Task, "progress"> & { progress: string };
const toTask = (r: Row): Task => ({ ...r, progress: JSON.parse(r.progress) as Record<string, unknown> });
const LOG = "INSERT INTO log (desk, time_utc, task, who, who_detail, what, sentence, record, detail)";

export interface NewTask { desk: string; about: string; scope: string; startedBy: StartedBy; starter?: string; source: Source; model?: string; who?: string }
/** Null when a task on this ticket is already open: a database rule decides that, so two presses at once can't open two. */
export async function openTask(db: D1Database, t: NewTask, now: number): Promise<Task | null> {
  const id = crypto.randomUUID(), who: Who = t.startedBy === "app" ? "app" : "staff";
  try {
    await db.batch([
      db
        .prepare("INSERT INTO tasks (id, desk, about, scope, started_by, starter, source, model, created_at, last_step) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
        .bind(id, t.desk, t.about, t.scope, t.startedBy, t.starter ?? "", t.source, t.model ?? "", now, now),
      entry(db, { desk: t.desk, task: id, who, whoDetail: t.who ?? "", what: "task_started", sentence: t.source === "hand" ? `Changed ${t.about} by hand` : `Started ticket ${t.about}`, record: t.about, detail: { source: t.source, model: t.model ?? "" } }, now),
    ]);
  } catch (e) {
    if (/UNIQUE/i.test(String(e))) return null;
    throw e;
  }
  return taskOf(db, t.desk, id);
}
export async function taskOf(db: D1Database, desk: string, id: string): Promise<Task | null> {
  const r = await db.prepare(`SELECT ${COLUMNS} FROM tasks WHERE id = ? AND desk = ?`).bind(id, desk).first<Row>();
  return r && toTask(r);
}
export async function tasksOf(db: D1Database, desk: string): Promise<Task[]> {
  return (await db.prepare(`SELECT ${COLUMNS} FROM tasks WHERE desk = ? ORDER BY created_at, rowid`).bind(desk).all<Row>()).results.map(toTask);
}

const NAMES: Record<TaskState, string> = { working: "task_working", paused: "task_paused", waiting: "task_waiting", finished: "task_finished", stopped: "task_stopped", left: "task_left" };
/** Moves a task only if it is still where the caller last saw it. The log line is written only if it moved. */
export async function moveTask(db: D1Database, t: Task, from: TaskState[], to: TaskState, sentence: string, now: number, reason = "", round = t.round): Promise<boolean> {
  const marks = from.map((_, i) => `?${i + 9}`).join(", ");
  const [moved] = await db.batch([
    db
      .prepare(
        `UPDATE tasks SET state = ?3, stop_reason = ?4, last_step = ?5, ended_at = CASE WHEN ?3 IN ('finished', 'left') THEN ?5 ELSE NULL END,
           round_calls = CASE WHEN round = ?6 THEN round_calls ELSE 0 END, round = ?6
         WHERE id = ?1 AND desk = ?2 AND round = ?7 AND state <> ?8 AND state IN (${marks})`,
      )
      .bind(t.id, t.desk, to, reason, now, round, t.round, round === t.round ? to : "", ...from),
    db.prepare(`${LOG} SELECT ?, ?, ?, 'system', '', ?, ?, ?, ? WHERE changes() > 0`).bind(t.desk, now, t.id, NAMES[to], sentence, t.about, JSON.stringify({ reason, round })),
  ]);
  return (moved?.meta.changes ?? 0) > 0;
}

/** Who can write another round: our agent or a recording ("work"), the visitor's own app when it calls again ("pause"), or no one. */
export type GoOn = "work" | "pause" | "no";
export interface SettleOptions { next: NextStep; goOn: (t: Task, changes: Change[]) => Promise<GoOn>; maxRounds: number; quietMinutes: number }
/** The changes that still count: one that was sent back or went out of date and was then prepared again is settled by its replacement. */
export const standing = (changes: Change[]): Change[] => { const again = new Set(changes.map((c) => c.replaces)); return changes.filter((c) => !again.has(c.id)); };
/** What a task's current round holds, for the rules of what follows. */
export const roundOf = (t: Task, changes: Change[]): Round => { const r = standing(changes.filter((c) => c.task === t.id && c.round === t.round)); return { others: r.filter((c) => !c.isReply).map((c) => c.state), reply: r.findLast((c) => c.isReply)?.state ?? null, state: t.state }; };
/** Brings a task to where its decisions say it should be. Safe to run at any time and twice at once, so a lost request never leaves a task stuck. */
export async function settle(db: D1Database, desk: string, id: string, o: SettleOptions, now: number): Promise<Task | null> {
  const t = await taskOf(db, desk, id);
  if (!t || t.state === "finished" || t.state === "left") return t;
  if (t.state === "working") {
    if (now - t.lastStep < o.quietMinutes * 60) return t;
    await moveTask(db, t, ["working"], "paused", `Paused: no step for ${o.quietMinutes} minutes`, now, "quiet");
    return taskOf(db, desk, id);
  }
  const all = await changesOf(db, desk, id), next = o.next(roundOf(t, all));
  if (next === "stay") return t;
  if (next === "finished") await moveTask(db, t, [t.state], "finished", `Finished ticket ${t.about}`, now);
  else {
    const go = next === "new_round" && t.round < o.maxRounds ? await o.goOn(t, all) : "no";
    if (next === "left" || go === "no") await moveTask(db, t, [t.state], "left", `Left ticket ${t.about} for a person`, now, t.stopReason);
    else await moveTask(db, t, [t.state], go === "work" ? "working" : "paused", go === "work" ? "The agent starts again with the decisions" : "Waiting for the app to go on", now, go === "work" ? "" : "app", t.round + 1);
  }
  return taskOf(db, desk, id);
}
