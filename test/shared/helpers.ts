import { env } from "cloudflare:workers";

export const db = env.DB;
export const now = () => Math.floor(Date.now() / 1000);
let n = 0;
export const newId = (p = "x") => `${p}-${++n}-${crypto.randomUUID().slice(0, 8)}`;

/** A live desk with one task in the state asked for. */
export async function desk(state = "waiting", hours = 1): Promise<{ desk: string; task: string }> {
  const d = newId("desk"), t = newId("task"), at = now();
  await db.batch([
    db.prepare("INSERT INTO desks (id, session_hash, created_at, last_used, expires_at) VALUES (?, ?, ?, ?, ?)").bind(d, d, at, at, at + hours * 3600),
    db.prepare("INSERT INTO tasks (id, desk, about, scope, started_by, source, state, created_at, last_step) VALUES (?, ?, 'T1', 'C1', 'page', 'live', ?, ?, ?)").bind(t, d, state, at, at),
  ]);
  return { desk: d, task: t };
}
/** Everything a refused attempt must leave alone. */
export const recordsOf = async (d: string) => (await db.prepare("SELECT kind, rec, field, value, change_id FROM records WHERE desk = ? ORDER BY 1, 2, 3").bind(d).all()).results;
export const valueOf = async (d: string, rec: string, field: string) => (await db.prepare("SELECT value FROM records WHERE desk = ? AND rec = ? AND field = ?").bind(d, rec, field).first<{ value: string }>())?.value ?? null;
export const stateOf = async (id: string) => (await db.prepare("SELECT state FROM changes WHERE id = ?").bind(id).first<{ state: string }>())?.state ?? null;
export const logOf = async (d: string) => (await db.prepare("SELECT * FROM log WHERE desk = ? ORDER BY seq").bind(d).all<Record<string, unknown>>()).results;
/** Runs raw SQL as someone with the database connection would. True only if it changed something. */
export async function raw(sql: string, ...args: unknown[]): Promise<boolean> {
  try { return (await db.prepare(sql).bind(...args).run()).meta.changes > 0; } catch { return false; }
}
