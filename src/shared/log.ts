// The log. Entries are only ever added; the database refuses edits and deletes.
export type Who = "agent" | "app" | "customer" | "staff" | "system";
export interface Entry {
  desk: string; task?: string; who: Who; whoDetail?: string;
  what: string; sentence: string; record?: string; changeId?: string | null; detail?: unknown; neurons?: number;
}
export interface LogRow { seq: number; time: number; task: string; who: Who; whoDetail: string; what: string; sentence: string; record: string; changeId: string | null; detail: string; neurons: number }

const COLUMNS = "desk, time_utc, task, who, who_detail, what, sentence, record, change_id, detail, neurons";
const values = (e: Entry, now: number) =>
  [e.desk, now, e.task ?? "", e.who, e.whoDetail ?? "", e.what, e.sentence, e.record ?? "", e.changeId ?? null, JSON.stringify(e.detail ?? {}), e.neurons ?? 0] as const;

/** A statement, not a write, so a change and its entry can go into one transaction. */
export function entry(db: D1Database, e: Entry, now: number): D1PreparedStatement {
  return db.prepare(`INSERT INTO log (${COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(...values(e, now));
}
/** The same, written only if the change is in that state and was decided at this moment. */
export function entryIf(db: D1Database, e: Entry & { changeId: string }, state: string, now: number): D1PreparedStatement {
  return db
    .prepare(`INSERT INTO log (${COLUMNS}) SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11 WHERE EXISTS (SELECT 1 FROM changes WHERE id = ?9 AND state = ?12 AND decided_at = ?2)`)
    .bind(...values(e, now), state);
}

export async function readLog(db: D1Database, desk: string, limit = 2000): Promise<LogRow[]> {
  const { results } = await db
    .prepare("SELECT seq, time_utc AS time, task, who, who_detail AS whoDetail, what, sentence, record, change_id AS changeId, detail, neurons FROM log WHERE desk = ? ORDER BY seq DESC LIMIT ?")
    .bind(desk, limit)
    .all<LogRow>();
  return results;
}
