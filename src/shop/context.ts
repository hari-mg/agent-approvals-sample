import { openRecords } from "../adapters/d1-records.ts";
import { tracked } from "../ports/records.ts";
import type { Change } from "../shared/approvals.ts";
import type { Task } from "../shared/tasks.ts";
import type { Gate, Limits } from "../shared/tools.ts";
import type { Ticket } from "./data.ts";
import { openShop, type Shop } from "./shop.ts";
import { TOOLS, type Ctx } from "./tools.ts";

export async function shopOf(db: D1Database, desk: string): Promise<Shop> {
  const [d, own] = await db.batch([
    db.prepare("SELECT created_at FROM desks WHERE id = ?").bind(desk),
    db.prepare("SELECT id, customer, body FROM own_tickets WHERE desk = ? ORDER BY created_at, id").bind(desk),
  ]);
  const opened = (d!.results[0] as { created_at: number } | undefined)?.created_at;
  if (opened === undefined) throw new Error("no such desk");
  return openShop(opened, (own!.results as { id: string; customer: string; body: string }[]).map((t): Ticket => ({ ...t, title: "Your own ticket", brief: "Your own ticket" })));
}
/** What the shop's tools see for one call: today's records on this desk, remembering every value a rule looks at. */
export async function contextOf(db: D1Database, desk: string, task: Task | null, changes: Change[]): Promise<Ctx> {
  const shop = await shopOf(db, desk);
  return { shop, task, changes, records: tracked(await openRecords(db, desk, shop.shipped)) };
}
export const shopGate = (db: D1Database, limits: Limits, origin: string): Gate<Ctx> => ({ db, tools: TOOLS, limits, context: (d, t, c) => contextOf(db, d, t, c), link: (_d, task) => `${origin}/?task=${task}` });
