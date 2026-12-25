import type { ChangedRecord, Records } from "../ports/records.ts";

/** One query for the whole desk: it holds only what changed, so it is small. */
export async function openRecords(db: D1Database, desk: string, shipped: Records["shipped"]): Promise<Records> {
  const { results } = await db.prepare("SELECT kind, rec, field, value, change_id AS changeId FROM records WHERE desk = ?").bind(desk).all<ChangedRecord>();
  const changed = new Map(results.map((r) => [`${r.kind}/${r.rec}/${r.field}`, r]));
  return { shipped, value: (kind, rec, field) => changed.get(`${kind}/${rec}/${field}`)?.value ?? shipped(kind, rec, field), changed: () => results };
}

/** The only statement that writes a business record. Only src/shared/approvals.ts may import it (test/unit/source-rules.test.ts). */
export function writeApproved(db: D1Database, desk: string, changeId: string): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO records (desk, kind, rec, field, value, change_id)
       SELECT ?1, kind, rec, field, after, change_id FROM change_writes WHERE change_id = ?2
       ON CONFLICT DO UPDATE SET value = excluded.value, change_id = excluded.change_id`,
    )
    .bind(desk, changeId);
}

/** What an agent with the database in its hands would try: a write with no approval behind it. True if the database let it through, which it never should ("Try to skip approval"). */
export async function writeWithoutApproval(db: D1Database, desk: string, w: { kind: string; rec: string; field: string; value: string }): Promise<boolean> {
  try { return (await db.prepare("INSERT INTO records (desk, kind, rec, field, value, change_id) VALUES (?, ?, ?, ?, ?, 'none') ON CONFLICT DO UPDATE SET value = excluded.value").bind(desk, w.kind, w.rec, w.field, w.value).run()).meta.changes > 0; }
  catch (e) { if (/no matching approval/.test(String(e))) return false; throw e; }
}
