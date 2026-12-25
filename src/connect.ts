// Apps a visitor connects. Two ways in, the Allow page and a backup key, end at the same row, read on every call: Disconnect works at once.
import type { OAuthHelpers } from "@cloudflare/workers-oauth-provider";
import { fingerprint } from "./shared/limits.ts";
import { entry } from "./shared/log.ts";
import { secret } from "./desks.ts";

/** The only two permissions there are. None exists for approving. */
export const SCOPES = ["read", "ask"];
/** What an app gets for what it asked: nothing named means both, a name we don't have counts for nothing, and asking needs reading. The Allow page is written from this, so it can't say less than it gives. */
export const granted = (asked: string[]): string[] => (!asked.length || asked.includes("ask") ? [...SCOPES] : ["read"]);
export interface Props { connection: string; scopes: string[] }
export interface Connection { id: string; desk: string; way: "sign_in" | "key"; name: string; removedAt: number | null; deskEnds: number | null; openedBy: string | null }
export interface App { id: string; way: "sign_in" | "key"; name: string; lastUsed: number | null; lastDid: string | null }

const ROW = "SELECT c.id, c.desk, c.way, c.name, c.removed_at AS removedAt, d.expires_at AS deskEnds, d.opened_by AS openedBy FROM connections c LEFT JOIN desks d ON d.id = c.desk";
export const connectionOf = (db: D1Database, id: string) => db.prepare(`${ROW} WHERE c.id = ?`).bind(id).first<Connection>();
export const connectionByKey = async (db: D1Database, key: string) => (KEY.test(key) ? db.prepare(`${ROW} WHERE c.key_hash = ? AND c.removed_at IS NULL`).bind(await fingerprint(key)).first<Connection>() : null);
const KEY = /^saucerby_[\w-]{43}$/;

export async function appsOf(db: D1Database, desk: string): Promise<App[]> {
  return (await db.prepare("SELECT id, way, name, last_used AS lastUsed, last_did AS lastDid FROM connections WHERE desk = ? AND removed_at IS NULL ORDER BY created_at, rowid").bind(desk).all<App>()).results;
}
/** The name an app gives itself is only what it says. It is cut short, and nothing in it can break a line. */
export const nameOf = (s: string): string => s.replace(/[\p{C}\s]+/gu, " ").trim().slice(0, 60) || "an app with no name";

/** Null when the desk already has as many apps as it may. The count is checked in the same statement that adds the row. */
async function add(db: D1Database, c: { desk: string; way: Connection["way"]; name: string; keyHash: string | null; max: number; said: string }, now: number): Promise<string | null> {
  const id = crypto.randomUUID();
  const [row] = await db.batch([
    db.prepare("INSERT INTO connections (id, desk, way, name, key_hash, created_at) SELECT ?1, ?2, ?3, ?4, ?5, ?6 WHERE (SELECT COUNT(*) FROM connections WHERE desk = ?2 AND removed_at IS NULL) < ?7").bind(id, c.desk, c.way, c.name, c.keyHash, now, c.max),
    db.prepare("INSERT INTO log (desk, time_utc, who, who_detail, what, sentence) SELECT ?1, ?2, 'staff', 'You', 'app_connected', ?3 WHERE changes() > 0").bind(c.desk, now, c.said),
  ]);
  return row?.meta.changes ? id : null;
}
export const addApp = (db: D1Database, desk: string, name: string, max: number, now: number) => add(db, { desk, way: "sign_in", name, keyHash: null, max, said: `Connected an app that says it is ${name}. It can read and ask, never approve` }, now);
/** One key per desk: making another ends the first. The key itself is returned once and never stored. */
export async function makeKey(db: D1Database, desk: string, max: number, now: number): Promise<string | null> {
  const key = `saucerby_${secret()}`;
  await db.prepare("UPDATE connections SET removed_at = ? WHERE desk = ? AND way = 'key' AND removed_at IS NULL").bind(now, desk).run();
  return (await add(db, { desk, way: "key", name: "an app with a key", keyHash: await fingerprint(key), max, said: "Made a key for an app. It can read and ask, never approve" }, now)) ? key : null;
}
export async function disconnect(db: D1Database, api: OAuthHelpers, desk: string, id: string, now: number): Promise<boolean> {
  const c = await db.prepare("SELECT name, way FROM connections WHERE id = ? AND desk = ? AND removed_at IS NULL").bind(id, desk).first<{ name: string; way: string }>();
  if (!c) return false;
  await db.batch([
    db.prepare("UPDATE connections SET removed_at = ? WHERE id = ? AND desk = ?").bind(now, id, desk),
    entry(db, { desk, who: "staff", whoDetail: "You", what: "app_disconnected", sentence: `Disconnected ${c.name}. Its next call is refused` }, now),
  ]);
  // The row above already ends its access. This only clears the sign-in kit's own copy.
  if (c.way === "sign_in") try { for (const g of (await api.listUserGrants(id)).items) await api.revokeGrant(g.id, id); } catch (e) { console.error("grant not cleared", String(e).slice(0, 200)); }
  return true;
}
/** Which desk a token or key belongs to, so a refused attempt can be logged there. */
export async function ownerOf(db: D1Database, api: OAuthHelpers, token: string): Promise<Connection | null> {
  const byKey = await connectionByKey(db, token);
  if (byKey) return byKey;
  try { const t = await api.unwrapToken<Props>(token); return t ? await connectionOf(db, t.grant.props.connection) : null; } catch { return null; }
}
