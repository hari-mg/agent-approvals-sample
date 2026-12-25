// A desk is one visitor's private copy of the shop: opened when something first happens, closed 24 hours after its last use, then deleted.
// The browser holds a random key in a cookie scripts can't read. The database holds only its fingerprint.
import { dayUtc, fingerprint } from "./shared/limits.ts";

export interface Desk { id: string; createdAt: number; lastUsed: number; expiresAt: number }
/** `expired`: this browser had a desk that has closed or been deleted. `new`: it never had one, or asked for a fresh one. */
export type DeskState = { state: "new" | "expired"; desk: null } | { state: "live"; desk: Desk };

export const secret = (): string => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const cookieName = (site: string) => (site.startsWith("https:") ? "__Host-desk" : "desk");
export const cookieOf = (request: Request, site: string): string => {
  const name = cookieName(site);
  return (request.headers.get("cookie") ?? "").split(/;\s*/).find((c) => c.startsWith(`${name}=`))?.slice(name.length + 1) ?? "";
};
/** Kept for 30 days, so a visitor who comes back is told their desk was cleared instead of finding it silently gone. */
export const setCookie = (site: string, value: string): string => `${cookieName(site)}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${value ? 30 * 86_400 : 0}${site.startsWith("https:") ? "; Secure" : ""}`;

export async function deskOf(db: D1Database, cookie: string, now: number): Promise<DeskState> {
  if (!cookie) return { state: "new", desk: null };
  const d = await db.prepare("SELECT id, created_at AS createdAt, last_used AS lastUsed, expires_at AS expiresAt FROM desks WHERE session_hash = ?").bind(await fingerprint(cookie)).first<Desk>();
  return d && d.expiresAt > now ? { state: "live", desk: d } : { state: "expired", desk: null };
}
export async function openDesk(db: D1Database, now: number, hours: number, visitor = ""): Promise<{ desk: Desk; cookie: string }> {
  await sweep(db, now, 2);
  const cookie = secret(), desk: Desk = { id: crypto.randomUUID(), createdAt: now, lastUsed: now, expiresAt: now + hours * 3600 };
  await db.prepare("INSERT INTO desks (id, session_hash, created_at, last_used, expires_at, opened_by) VALUES (?, ?, ?, ?, ?, ?)").bind(desk.id, await fingerprint(cookie), now, now, desk.expiresAt, visitor).run();
  return { desk, cookie };
}
/** Moves the closing time along, at most once in five minutes to save writes. A closed desk can't be brought back. `visitor`: the browser using it now, whose share its apps count to; a visitor has a new key each day. */
export async function touch(db: D1Database, id: string, now: number, hours: number, visitor = ""): Promise<void> {
  await db.prepare("UPDATE desks SET last_used = ?2, expires_at = ?2 + ?3, opened_by = CASE WHEN ?4 = '' THEN opened_by ELSE ?4 END WHERE id = ?1 AND expires_at > ?2 AND (last_used <= ?2 - 300 OR (?4 <> '' AND opened_by <> ?4))").bind(id, now, hours * 3600, visitor).run();
}
export async function closeDesk(db: D1Database, id: string, now: number): Promise<void> {
  await db.prepare("UPDATE desks SET expires_at = ?2 WHERE id = ?1 AND expires_at > ?2").bind(id, now).run();
}

/** Deletes every row of the desks that closed longest ago. The database refuses it for a desk that is still live. */
export async function sweep(db: D1Database, now: number, most: number): Promise<number> {
  const { results } = await db.prepare("SELECT id FROM desks WHERE expires_at <= ? ORDER BY expires_at LIMIT ?").bind(now, most).all<{ id: string }>();
  let gone = 0;
  for (const { id } of results) {
    const its = "change_id IN (SELECT id FROM changes WHERE desk = ?)";
    try {
      await db.batch([
        ...["change_checks", "change_writes"].map((t) => db.prepare(`DELETE FROM ${t} WHERE ${its}`).bind(id)),
        ...["records", "changes", "log", "tasks", "own_tickets", "connections"].map((t) => db.prepare(`DELETE FROM ${t} WHERE desk = ?`).bind(id)),
        db.prepare("DELETE FROM desks WHERE id = ?").bind(id),
      ]);
      gone++;
    } catch (e) { console.error("a closed desk couldn't be deleted", String(e).slice(0, 200)); } // the daily check reports a desk that stays
  }
  if (results.length) await db.prepare("DELETE FROM counters WHERE period < ?").bind(dayUtc(now - 2 * 86_400)).run();
  return gone;
}
