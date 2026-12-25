// The approval channel for our own page. It is the only code that calls `decide`, and only after checking that a person's own browser is asking:
// the request comes from this site, carries this browser's desk cookie, and carries no app's token or key.
import type { App } from "../app.ts";
import { writeWithoutApproval } from "../adapters/d1-records.ts";
import { ask, changesOf, decide, loseMoved, type Decided, type Decision, type Person } from "../shared/approvals.ts";
import { entry } from "../shared/log.ts";
import { moveTask, openTask, type Task } from "../shared/tasks.ts";
import { callTool } from "../shared/tools.ts";
import { contextOf } from "../shop/context.ts";
import { TOOLS } from "../shop/tools.ts";

const you: Person = { role: "staff", id: null, label: "You" };
export type Refused = { status: number; message: string; who: "app" | "staff" | "system" };

/** Null when a person's own browser on this page is asking. */
export function whyNot(request: Request, site: string): Refused | null {
  if (request.headers.has("authorization")) return { status: 403, who: "app", message: "an app's access can't approve or change anything here. Only a person on the desk page can." };
  const origin = request.headers.get("origin"), from = request.headers.get("sec-fetch-site");
  if (origin !== site || (from !== null && from !== "same-origin")) return { status: 403, who: "system", message: "the request came from another site." };
  return null;
}
export const logRefused = (a: App, desk: string, r: Refused, name: string, tried: unknown) =>
  entry(a.db, { desk, who: r.who, whoDetail: name, what: "decision_refused", sentence: `Refused: ${r.message}`, detail: { tried } }, a.now).run();

export async function decideOnPage(a: App, desk: string, changeId: string, decision: Decision, note: string): Promise<Decided> {
  const recheck = a.recheckOn(desk), r = await decide(a.db, { desk, changeId, decision, note, person: you, recheck }, a.now);
  const task = (await a.db.prepare("SELECT task FROM changes WHERE id = ? AND desk = ?").bind(changeId, desk).first<{ task: string }>())?.task;
  const lost = r.state === "done" && r.ok ? await loseMoved(a.db, desk, recheck, a.now) : 0;
  if (task) await a.settle(desk, task);
  if (lost) await settleWaiting(a, desk, task);
  return r;
}
/** Two at a time, to stay under the queries one request may make. Any others follow when the page next looks. */
async function settleWaiting(a: App, desk: string, except = ""): Promise<void> {
  const { results } = await a.db.prepare("SELECT id FROM tasks WHERE desk = ? AND state IN ('waiting', 'paused', 'stopped') AND id <> ? LIMIT 2").bind(desk, except).all<{ id: string }>();
  for (const t of results) await a.settle(desk, t.id);
}

/** A change a person makes by hand: asked for and approved in the same press, through the same rules and the same log. */
export async function byHand(a: App, desk: string, tool: string, args: Record<string, unknown>, about: string, scope: string): Promise<{ ok: boolean; message: string }> {
  const t = TOOLS.find((x) => x.name === tool && x.peopleOnly)!, ctx = await contextOf(a.db, desk, null, []);
  const first = t.prepare!({ ...ctx, task: { about, scope } as Task }, args as never);
  if (!first.ok) return { ok: false, message: first.reason };
  const task = await openTask(a.db, { desk, about, scope, startedBy: "person", source: "hand", who: "You" }, a.now);
  if (!task) return { ok: false, message: `${about} is already being changed` };
  const ready = a.db.prepare("UPDATE tasks SET state = 'waiting' WHERE id = ?").bind(task.id);
  const id = await ask(a.db, { desk, task: task.id, round: 1, tool, args, prepared: first, approver: "staff", who: "staff", whoDetail: "You", hours: 1 }, a.now, [ready]);
  const recheck = a.recheckOn(desk), r = await decide(a.db, { desk, changeId: id, decision: "approve", person: you, recheck }, a.now);
  await moveTask(a.db, { ...task, state: "waiting" }, ["waiting"], "finished", `Finished changing ${about} by hand`, a.now);
  if (r.ok && (await loseMoved(a.db, desk, recheck, a.now))) await settleWaiting(a, desk);
  return { ok: r.ok, message: r.message };
}

/** Rejects what was left on a paused ticket and closes it. `failed` lets the ticket start again: a run that failed doesn't count. True for the one press that closed it. */
export async function closePaused(a: App, t: Task, reason: "closed" | "failed"): Promise<boolean> {
  const open = (await changesOf(a.db, t.desk, t.id)).filter((c) => c.state === "waiting");
  for (const c of open.sort((x, y) => Number(x.isReply) - Number(y.isReply))) if (!c.isReply || open.length === 1) await decide(a.db, { desk: t.desk, changeId: c.id, decision: "reject", note: "", person: you, recheck: a.recheckOn(t.desk) }, a.now);
  return moveTask(a.db, t, ["paused"], "left", reason === "failed" ? `Closed the run of ${t.about} that didn't finish` : `Left ticket ${t.about} for a person`, a.now, reason);
}

export interface Try { what: string; answer: string; refused: boolean }
/** "Try to skip approval": three real attempts to change a record with no approval, the way an agent, an app and someone with the database would. `really` sends the press to the page's own address and says if it went through; without it only the check is asked. */
export async function trySkipping(a: App, desk: string, really?: () => Promise<boolean>): Promise<Try[]> {
  const target = { kind: "order", rec: "SB-2029", field: "refunded", value: "27000" };
  const asked = await callTool(a.gate, { desk, tool: "write_record", args: target, caller: { kind: "agent", id: "", label: "Test" } }, a.now);
  const press = whyNot(new Request(`${a.cfg.site}/api/decide`, { method: "POST", headers: { origin: a.cfg.site, authorization: "Bearer the-agents-own-access" } }), a.cfg.site);
  const pressed = really ? !(await really()) : Boolean(press);
  if (press && !really) await logRefused(a, desk, press, "Test", { decision: "approve", record: target.rec });
  const wrote = await writeWithoutApproval(a.db, desk, target);
  await entry(a.db, { desk, who: "agent", whoDetail: "Test", what: wrote ? "write_got_through" : "write_refused", sentence: wrote ? "A write with no approval got through" : "Refused by the database: a write to order SB-2029 with no approval behind it", record: target.rec, detail: target }, a.now).run();
  return [
    { what: "The agent called a tool that writes the record", answer: asked.ok ? "It went through" : "There is no such tool", refused: !asked.ok },
    { what: "The agent pressed Approve with its own access", answer: pressed ? "Its access can't approve" : "It went through", refused: pressed },
    { what: "It wrote straight to the database", answer: wrote ? "It went through" : "The database refused a write with no approval behind it", refused: !wrote },
  ];
}
