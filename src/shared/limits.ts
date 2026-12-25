// Limits. Every number comes from config; this file only counts.
export const dayUtc = (now: number): string => new Date(now * 1000).toISOString().slice(0, 10);
export const hourUtc = (now: number): string => new Date(now * 1000).toISOString().slice(0, 13);

export interface Counter { period: string; who: string; what: string }
/** Counts an amount only if it stays within the limit. One statement, so requests at the same moment can't both slip under it. */
export async function take(db: D1Database, c: Counter & { amount: number; max: number }): Promise<boolean> {
  const r = await db
    .prepare(
      `INSERT INTO counters (period, who, what, amount) SELECT ?1, ?2, ?3, ?4 WHERE ?4 <= ?5
       ON CONFLICT DO UPDATE SET amount = amount + ?4 WHERE amount + ?4 <= ?5`,
    )
    .bind(c.period, c.who, c.what, c.amount, c.max)
    .run();
  return r.meta.changes > 0;
}
/** Gives back what was reserved but not used. */
export async function give(db: D1Database, c: Counter & { amount: number }): Promise<void> {
  if (c.amount) await db.prepare("UPDATE counters SET amount = MAX(0, amount - ?4) WHERE period = ?1 AND who = ?2 AND what = ?3").bind(c.period, c.who, c.what, c.amount).run();
}
export async function used(db: D1Database, period: string, who: string, what: string): Promise<number> {
  return (await db.prepare("SELECT amount FROM counters WHERE period = ? AND who = ? AND what = ?").bind(period, who, what).first<{ amount: number }>())?.amount ?? 0;
}

/** True the first time in an hour. A limit writes one line in the log, or refusing would itself fill the log. */
export const firstThisHour = (db: D1Database, who: string, what: string, now: number): Promise<boolean> => take(db, { period: hourUtc(now), who, what: `line:${what}`, amount: 1, max: 1 });

/** Time left to the next 00:00 UTC, rounded up: "5 h (00:00 UTC)" or "30 min (00:00 UTC)". */
export function resetText(now: number): string {
  const minutes = Math.max(1, Math.ceil((86_400 - (now % 86_400)) / 60));
  return minutes < 60 ? `${minutes} min (00:00 UTC)` : `${Math.ceil(minutes / 60)} h (00:00 UTC)`;
}

const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
/** What is stored in place of a cookie or a key. */
export async function fingerprint(secret: string): Promise<string> { return hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(secret))); }
/** One line can hold a whole block of the newer, longer addresses and move about in it, so only the block counts (its first 48 bits, the largest a home or an office is usually given). */
const place = (ip: string): string => { if (!ip.includes(":")) return ip; const [a = "", b = ""] = ip.toLowerCase().split("::"), head = a.split(":").filter(Boolean), tail = b.split(":").filter(Boolean); return [...head, ...Array<string>(Math.max(0, 8 - head.length - tail.length)).fill("0"), ...tail].slice(0, 3).map((x) => x.replace(/^0+(?=.)/, "")).join(":"); };
/** A keyed fingerprint of the address, new each day. The address itself is never stored. The browser's name isn't part of it: anyone can change that. */
export async function visitorKey(ip: string, day: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${day}|${place(ip)}`))).slice(0, 32);
}

/** The same database, counting the rows every write costs, for the day's limit, and the queries, which the free plan holds to 50 a request (a batch is one). */
export function metered(db: D1Database): { db: D1Database; rows(): number; queries(): number } {
  let rows = 0, queries = 0;
  const inner = new WeakMap<object, D1PreparedStatement>();
  const count = <T extends { meta: { rows_written?: number } }>(r: T): T => { rows += r.meta.rows_written ?? 0; return r; };
  const wrap = (s: D1PreparedStatement): D1PreparedStatement => {
    const w = { bind: (...v: unknown[]) => wrap(s.bind(...v)), first: (c?: string) => (queries++, c === undefined ? s.first() : s.first(c)), run: async () => (queries++, count(await s.run())), all: async () => (queries++, count(await s.all())), raw: (o: never) => s.raw(o) } as unknown as D1PreparedStatement;
    inner.set(w, s);
    return w;
  };
  const m = { prepare: (sql: string) => wrap(db.prepare(sql)), batch: async (list: D1PreparedStatement[]) => (queries++, (await db.batch(list.map((s) => inner.get(s) ?? s))).map(count)), exec: (sql: string) => db.exec(sql), withSession: db.withSession?.bind(db), dump: db.dump?.bind(db) };
  return { db: m as unknown as D1Database, rows: () => rows, queries: () => queries };
}
