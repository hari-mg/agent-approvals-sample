// Approvals: a person approves one exact change. Writing a business record happens here and nowhere else.
// `decide` may be called only by an approval channel (src/channels), code that has checked who the person is. The agent has no way in.
import { writeApproved } from "../adapters/d1-records.ts";
import type { Check } from "../ports/records.ts";
import { entry, entryIf, type Who } from "./log.ts";

export type ChangeState = "waiting" | "approved" | "done" | "sent_back" | "rejected" | "out_of_date" | "expired";
export type Approver = "staff" | "customer";
export interface Write { kind: string; rec: string; field: string; before: string | null; after: string }
/** What the person sees. Warnings are worked out by code, never by the model. */
export interface Shown {
  say: string; record: string; fieldName: string; before: string; after: string; why: string;
  quote: string; evidence: { label: string; text: string }[]; notices: string[];
}
export interface Prepared { writes: Write[]; checks: Check[]; shown: Shown }

export interface Change {
  id: string; desk: string; task: string; round: number; tool: string; args: unknown; shown: Shown;
  approver: Approver; approverId: string | null; isReply: boolean; state: ChangeState; replaces: string | null;
  createdAt: number; expiresAt: number; note: string; decidedBy: string | null; decidedAt: number | null;
}
interface ChangeRow { id: string; desk: string; task: string; round: number; tool: string; args: string; shown: string; approver: Approver; approver_id: string | null; is_reply: number; state: ChangeState; replaces: string | null; created_at: number; expires_at: number; note: string; decided_by: string | null; decided_at: number | null }

const toChange = (r: ChangeRow): Change => ({
  id: r.id, desk: r.desk, task: r.task, round: r.round, tool: r.tool, args: JSON.parse(r.args), shown: JSON.parse(r.shown) as Shown,
  approver: r.approver, approverId: r.approver_id, isReply: r.is_reply === 1, state: r.state, replaces: r.replaces,
  createdAt: r.created_at, expiresAt: r.expires_at, note: r.note, decidedBy: r.decided_by, decidedAt: r.decided_at,
});
export async function changesOf(db: D1Database, desk: string, task?: string): Promise<Change[]> {
  const sql = `SELECT * FROM changes WHERE desk = ?1 ${task ? "AND task = ?2" : ""} AND sealed = 1 ORDER BY round, is_reply, rowid`;
  const { results } = await db.prepare(sql).bind(...(task ? [desk, task] : [desk])).all<ChangeRow>();
  return results.map(toChange);
}

// ---------------------------------------------------------------- asking

export interface Ask {
  desk: string; task: string; round: number; tool: string; args: unknown; prepared: Prepared;
  approver: Approver; approverId?: string | null; isReply?: boolean; replaces?: string | null;
  who: Who; whoDetail?: string; hours: number;
}
/** Writes a request, never a record. Everything about it is sealed in the same transaction. `also` joins that transaction. */
export async function ask(db: D1Database, a: Ask, now: number, also: D1PreparedStatement[] = []): Promise<string> {
  const id = crypto.randomUUID();
  await db.batch([
    db
      .prepare(
        `INSERT INTO changes (id, desk, task, round, tool, args, shown, approver, approver_id, is_reply, replaces, created_at, expires_at)
         SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13
         WHERE EXISTS (SELECT 1 FROM tasks WHERE id = ?3 AND desk = ?2 AND round = ?4 AND state IN ('working', 'waiting'))`,
      )
      .bind(id, a.desk, a.task, a.round, a.tool, JSON.stringify(a.args), JSON.stringify(a.prepared.shown), a.approver, a.approverId ?? null, a.isReply ? 1 : 0, a.replaces ?? null, now, now + a.hours * 3600),
    ...a.prepared.writes.map((w) => db.prepare("INSERT INTO change_writes (change_id, kind, rec, field, before, after) VALUES (?, ?, ?, ?, ?, ?)").bind(id, w.kind, w.rec, w.field, w.before, w.after)),
    ...a.prepared.checks.map((c) => db.prepare("INSERT INTO change_checks (change_id, kind, rec, field, shipped, expected) VALUES (?, ?, ?, ?, ?, ?)").bind(id, c.kind, c.rec, c.field, c.shipped, c.expected)),
    db.prepare("UPDATE changes SET sealed = 1 WHERE id = ?").bind(id),
    entry(db, { desk: a.desk, task: a.task, who: a.who, whoDetail: a.whoDetail, what: "change_asked", sentence: `Asked: ${a.prepared.shown.say} (${a.prepared.shown.record})`, record: a.prepared.shown.record, changeId: id, detail: { tool: a.tool, args: a.args, writes: a.prepared.writes, notices: a.prepared.shown.notices } }, now),
    ...also,
  ]);
  return id;
}

// ---------------------------------------------------------------- deciding

/** Someone a channel has identified. Nothing else in the code may make one. */
export interface Person { role: Approver; id: string | null; label: string }
export type Decision = "approve" | "send_back" | "reject";
export interface Decided {
  ok: boolean;                 // this press did something
  state: ChangeState | null;   // where the change stands now; null when there is no such change on this desk
  message: string;
}
/** Runs the shop's rules again on today's records. Returns what would be written now, or why it no longer may. */
export type Recheck = (change: Change) => Promise<{ ok: true; writes: Write[] } | { ok: false; reason: string }>;

const APPROVE = `
UPDATE changes SET state = 'approved', decided_by = ?3, decided_at = ?4
WHERE id = ?1 AND desk = ?2 AND state = 'waiting' AND sealed = 1 AND expires_at > ?4 AND approver = ?5 AND approver_id IS ?6
  AND EXISTS (SELECT 1 FROM desks WHERE id = ?2 AND expires_at > ?4)
  AND EXISTS (SELECT 1 FROM tasks t WHERE t.id = changes.task AND t.desk = ?2 AND t.state IN ('waiting', 'paused', 'stopped'))
  AND EXISTS (SELECT 1 FROM change_writes WHERE change_id = ?1)
  AND NOT EXISTS (
    SELECT 1 FROM change_checks k WHERE k.change_id = ?1
      AND COALESCE((SELECT value FROM records r WHERE r.desk = ?2 AND r.kind = k.kind AND r.rec = k.rec AND r.field = k.field), k.shipped) IS NOT k.expected)
  AND (is_reply = 0 OR NOT EXISTS (SELECT 1 FROM changes o WHERE o.task = changes.task AND o.is_reply = 0 AND o.state IN ('waiting', 'approved')))`;
const TURN_DOWN = `
UPDATE changes SET state = ?7, note = ?8, decided_by = ?3, decided_at = ?4
WHERE id = ?1 AND desk = ?2 AND state = 'waiting' AND sealed = 1 AND expires_at > ?4 AND approver = ?5 AND approver_id IS ?6
  AND EXISTS (SELECT 1 FROM desks WHERE id = ?2 AND expires_at > ?4)
  AND EXISTS (SELECT 1 FROM tasks t WHERE t.id = changes.task AND t.desk = ?2 AND t.state IN ('waiting', 'paused', 'stopped'))
  AND (?7 = 'rejected' OR NOT EXISTS (SELECT 1 FROM tasks t WHERE t.id = changes.task AND t.state = 'stopped'))
  AND (is_reply = 0 OR NOT EXISTS (SELECT 1 FROM changes o WHERE o.task = changes.task AND o.is_reply = 0 AND o.state IN ('waiting', 'approved')))`;

const AFTER: Record<ChangeState, string> = {
  waiting: "Still waiting.", approved: "Being written.", done: "Already done. Nothing was done twice.", sent_back: "Already sent back.",
  rejected: "Already rejected. Nothing was changed.", out_of_date: "Something it relied on has changed. Nothing was done.", expired: "Nobody decided in time. Nothing was done.",
};

export async function decide(db: D1Database, input: { desk: string; changeId: string; decision: Decision; note?: string; person: Person; recheck: Recheck }, now: number): Promise<Decided> {
  const { desk, changeId, decision, person } = input;
  const load = async () => {
    const row = await db.prepare("SELECT * FROM changes WHERE id = ? AND desk = ? AND sealed = 1").bind(changeId, desk).first<ChangeRow>();
    return row && toChange(row);
  };
  const by = { desk, who: person.role as Who, whoDetail: person.label };
  const refuse = async (message: string, state: ChangeState | null, record = "", task = ""): Promise<Decided> => {
    await entry(db, { ...by, task, what: "decision_refused", sentence: `Refused: ${message}`, record, changeId, detail: { decision } }, now).run();
    return { ok: false, state, message };
  };

  const change = await load();
  if (!change) return refuse("there is no such change on this desk.", null);
  const about = change.shown.record;
  if (change.approver !== person.role || change.approverId !== person.id) return refuse("this person can't decide this change.", change.state, about, change.task);
  if (change.state !== "waiting") return refuse(AFTER[change.state], change.state, about, change.task);

  /** The reply goes last, whatever the decision: it settles the round, so nothing beside it may still be open. */
  const LAST = "decide the others first. The reply goes last.", othersWait = async () => change.isReply && (await db.prepare("SELECT 1 FROM changes WHERE task = ? AND is_reply = 0 AND state = 'waiting'").bind(change.task).first()) !== null;
  const loseIt = async (state: "out_of_date" | "expired", why: string): Promise<Decided> => {
    await db.batch([
      db.prepare("UPDATE changes SET state = ?2, decided_at = ?3 WHERE id = ?1 AND state = 'waiting' AND sealed = 1").bind(changeId, state, now),
      entryIf(db, { desk, task: change.task, who: "system", what: `change_${state}`, sentence: `${state === "expired" ? "Expired" : "Out of date"}: ${change.shown.say} (${about}). Nothing was done`, record: about, changeId, detail: { why } }, state, now),
      ...(change.isReply ? [] : [replyLost(db, desk, change.task, now)]),
    ]);
    return { ok: false, state: (await load())?.state ?? null, message: why };
  };
  if (change.expiresAt <= now) return loseIt("expired", AFTER.expired);

  if (decision !== "approve") {
    const state = decision === "reject" ? "rejected" : "sent_back";
    const note = (input.note ?? "").trim().slice(0, 300);
    try {
      const [moved] = await db.batch([
        db.prepare(TURN_DOWN).bind(changeId, desk, person.label, now, person.role, person.id, state, note),
        entryIf(db, { ...by, task: change.task, what: `change_${state}`, sentence: `${state === "rejected" ? "Rejected" : "Sent back"}: ${change.shown.say} (${about})`, record: about, changeId, detail: { note } }, state, now),
        ...(change.isReply ? [] : [replyLost(db, desk, change.task, now)]),
      ]);
      if (moved?.meta.changes) return { ok: true, state, message: state === "rejected" ? "Rejected. Nothing was changed." : "Sent back." };
    } catch { /* another press got there first: the unique log entry refused this one */ }
    const after = await load(), stopped = await db.prepare("SELECT 1 FROM tasks WHERE id = ? AND state = 'stopped'").bind(change.task).first();
    return refuse(after && after.state !== "waiting" ? AFTER[after.state] : (await othersWait()) ? LAST : stopped ? "the agent has stopped, so it can't try again. Approve or reject it." : "the agent is still working on this ticket.", after?.state ?? null, about, change.task);
  }

  // The rules run again on today's records. If they would write anything else now, the person hasn't seen it, so it can't go.
  const again = await input.recheck(change);
  if (!again.ok) return loseIt("out_of_date", again.reason);
  const { results: writes } = await db.prepare("SELECT kind, rec, field, after FROM change_writes WHERE change_id = ? ORDER BY kind, rec, field").bind(changeId).all<Omit<Write, "before">>();
  const key = (w: Omit<Write, "before">) => `${w.kind}/${w.rec}/${w.field}=${w.after}`;
  if (again.writes.map(key).sort().join("\n") !== writes.map(key).sort().join("\n")) return loseIt("out_of_date", AFTER.out_of_date);

  try {
    await db.batch([
      db.prepare(APPROVE).bind(changeId, desk, person.label, now, person.role, person.id),
      writeApproved(db, desk, changeId),
      db.prepare("UPDATE changes SET state = 'done' WHERE id = ? AND state = 'approved'").bind(changeId),
      entry(db, { ...by, task: change.task, what: "change_done", sentence: `Approved: ${change.shown.say} (${about})`, record: about, changeId, detail: { before: change.shown.before, after: change.shown.after } }, now),
    ]);
    return { ok: true, state: "done", message: "Done." };
  } catch (e) {
    const after = await load();
    if (!after || after.state !== "waiting") return refuse(after ? AFTER[after.state] : "there is no such change on this desk.", after?.state ?? null, about, change.task);
    if (await db.prepare("SELECT 1 FROM tasks WHERE id = ? AND state NOT IN ('waiting', 'paused', 'stopped')").bind(change.task).first()) return refuse("the agent is still working on this ticket.", "waiting", about, change.task);
    if (await othersWait()) return refuse(LAST, "waiting", about, change.task);
    if (!/no matching approval|not done|constraint/i.test(String(e))) throw e; // the database itself failed: nothing was written, and the change still waits
    return loseIt("out_of_date", AFTER.out_of_date);
  }
}

/** After a record changed, marks every waiting change that relied on the old value, so the person sees it at once instead of at their next press. */
export async function loseMoved(db: D1Database, desk: string, recheck: Recheck, now: number): Promise<number> {
  const { results } = await db
    .prepare(
      `SELECT * FROM changes c WHERE c.desk = ?1 AND c.state = 'waiting' AND c.sealed = 1 AND EXISTS (SELECT 1 FROM change_checks k WHERE k.change_id = c.id
         AND COALESCE((SELECT value FROM records r WHERE r.desk = ?1 AND r.kind = k.kind AND r.rec = k.rec AND r.field = k.field), k.shipped) IS NOT k.expected) ORDER BY c.is_reply`,
    )
    .bind(desk)
    .all<ChangeRow>();
  for (const c of results.map(toChange)) {
    const again = await recheck(c), why = again.ok ? AFTER.out_of_date : again.reason, about = c.shown.record;
    await db.batch([
      db.prepare("UPDATE changes SET state = 'out_of_date', decided_at = ?2 WHERE id = ?1 AND state = 'waiting' AND sealed = 1").bind(c.id, now),
      entryIf(db, { desk, task: c.task, who: "system", what: "change_out_of_date", sentence: `Out of date: ${c.shown.say} (${about}). Nothing was done`, record: about, changeId: c.id, detail: { why } }, "out_of_date", now),
      ...(c.isReply ? [] : [replyLost(db, desk, c.task, now)]),
    ]);
  }
  return results.length;
}

/** A line for the reply the database just put out of date along with another change. */
function replyLost(db: D1Database, desk: string, task: string, now: number): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO log (desk, time_utc, task, who, what, sentence, record, change_id)
       SELECT ?1, ?3, ?2, 'system', 'change_out_of_date', 'The reply is out of date, because another change wasn''t made', '', id
       FROM changes WHERE task = ?2 AND desk = ?1 AND is_reply = 1 AND state = 'out_of_date' AND decided_at = ?3
         AND NOT EXISTS (SELECT 1 FROM log WHERE change_id = changes.id AND what = 'change_out_of_date')`,
    )
    .bind(desk, task, now);
}

/** Marks every change nobody decided in time. Run before a desk is shown, so an old request never looks open. */
export async function expireOld(db: D1Database, desk: string, now: number): Promise<number> {
  const { results } = await db.prepare("SELECT * FROM changes WHERE desk = ? AND state = 'waiting' AND sealed = 1 AND expires_at <= ? ORDER BY is_reply DESC").bind(desk, now).all<ChangeRow>();
  if (results.length === 0) return 0;
  await db.batch(results.flatMap((r) => {
    const c = toChange(r);
    return [
      db.prepare("UPDATE changes SET state = 'expired', decided_at = ? WHERE id = ? AND state = 'waiting' AND sealed = 1").bind(now, c.id),
      entryIf(db, { desk, task: c.task, who: "system", what: "change_expired", sentence: `Expired: ${c.shown.say} (${c.shown.record}). Nothing was done`, record: c.shown.record, changeId: c.id }, "expired", now),
    ];
  }));
  return results.length;
}
