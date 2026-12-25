// The approval design's own tests, in Cloudflare's own local database (D1).
import { describe, expect, it } from "vitest";
import { ask, decide, expireOld, type Decision, type Person, type Prepared, type Recheck, type Write } from "../../src/shared/approvals.ts";
import type { Check } from "../../src/ports/records.ts";
import { db, desk, logOf, newId, now, raw, recordsOf, stateOf, valueOf } from "./helpers.ts";

const staff: Person = { role: "staff", id: null, label: "You" };
const w = (rec: string, field: string, after: string, before: string | null = null, kind = "order"): Write => ({ kind, rec, field, before, after });
const c = (rec: string, field: string, expected: string | null, shipped = expected, kind = "order"): Check => ({ kind, rec, field, shipped, expected });
const prepared = (writes: Write[], checks: Check[]): Prepared => ({ writes, checks, shown: { say: "Refund US$10.00", record: writes[0]?.rec ?? "none", fieldName: "Refunded", before: "0", after: "10", why: "", quote: "", evidence: [], notices: [] } });
const REFUND = prepared([w("O1", "refunded", "1000", "0")], [c("O1", "refunded", "0"), c("O1", "status", "packing")]);
const REPLY = prepared([w("T1", "reply", "Hi", null, "ticket")], [c("T1", "reply", null, null, "ticket")]);

type Opt = Partial<Parameters<typeof ask>[1]> & { at?: number };
/** Asks while the task is working, then opens the sheet, as the real flow does. */
async function asked(d: { desk: string; task: string }, p: Prepared, o: Opt = {}): Promise<string> {
  const was = (await db.prepare("SELECT state FROM tasks WHERE id = ?").bind(d.task).first<{ state: string }>())!.state;
  await db.prepare("UPDATE tasks SET state = 'working' WHERE id = ?").bind(d.task).run();
  const id = await ask(db, { ...d, round: 1, tool: "propose_refund", args: {}, prepared: p, approver: "staff", who: "agent", hours: 24, ...o }, o.at ?? now());
  await db.prepare("UPDATE tasks SET state = ? WHERE id = ?").bind(was, d.task).run();
  return id;
}
const same = (p: Prepared): Recheck => async () => ({ ok: true, writes: p.writes });
const press = (d: string, changeId: string, o: { decision?: Decision; person?: Person; p?: Prepared; recheck?: Recheck; at?: number; note?: string } = {}) =>
  decide(db, { desk: d, changeId, decision: o.decision ?? "approve", note: o.note, person: o.person ?? staff, recheck: o.recheck ?? same(o.p ?? REFUND) }, o.at ?? now());

/** The attempt changes no record, and leaves a line in the desk's log. */
async function refused(d: string, attempt: () => Promise<unknown>, logged = true) {
  const before = await recordsOf(d), lines = (await logOf(d)).length;
  const got = (await attempt()) as { ok?: boolean } | boolean;
  expect(typeof got === "boolean" ? got : got.ok).toBe(false);
  expect(await recordsOf(d)).toEqual(before);
  if (logged) expect((await logOf(d)).length).toBeGreaterThan(lines);
}

describe("what must succeed", () => {
  it("the first approval of an untouched record writes exactly what was asked, and logs it", async () => {
    const d = await desk(), id = await asked(d, REFUND);
    expect(await press(d.desk, id)).toMatchObject({ ok: true, state: "done" });
    expect(await recordsOf(d.desk)).toEqual([{ kind: "order", rec: "O1", field: "refunded", value: "1000", change_id: id }]);
    expect((await logOf(d.desk)).map((l) => l.what)).toEqual(["change_asked", "change_done"]);
  });
  it("a change across two records writes both, or neither", async () => {
    const d = await desk(), move = prepared([w("S1", "holder", "free", "ann", "slot"), w("S2", "holder", "ann", "free", "slot")], [c("S1", "holder", "ann", "ann", "slot"), c("S2", "holder", "free", "free", "slot")]);
    const first = await asked(d, move), second = await asked(d, prepared([w("S2", "holder", "bob", "free", "slot")], [c("S2", "holder", "free", "free", "slot")]));
    expect((await press(d.desk, first, { p: move })).ok).toBe(true);
    expect([await valueOf(d.desk, "S1", "holder"), await valueOf(d.desk, "S2", "holder")]).toEqual(["free", "ann"]);
    await refused(d.desk, () => press(d.desk, second, { recheck: async () => ({ ok: true, writes: [w("S2", "holder", "bob", "free", "slot")] }) }));
    expect(await stateOf(second)).toBe("out_of_date");
  });
  for (const [name, decision] of [["rejected", "reject"], ["sent back", "send_back"]] as const) {
    it(`a new reply can go after a change was ${name}, with no replacement`, async () => {
      const d = await desk(), id = await asked(d, REFUND), old = await asked(d, REPLY, { isReply: true });
      expect((await press(d.desk, id, { decision, note: "No" })).ok).toBe(true);
      expect(await stateOf(old)).toBe("out_of_date");
      await refused(d.desk, () => press(d.desk, old, { p: REPLY }));
      expect((await press(d.desk, await asked(d, REPLY, { isReply: true }), { p: REPLY })).ok).toBe(true);
    });
  }
  it("a new reply waits for the replacement, then can go", async () => {
    const d = await desk(), id = await asked(d, REFUND);
    await press(d.desk, id, { decision: "send_back", note: "Say why" });
    const again = await asked(d, REFUND, { replaces: id }), reply = await asked(d, REPLY, { isReply: true });
    await refused(d.desk, () => press(d.desk, reply, { p: REPLY }));
    expect(await stateOf(reply)).toBe("waiting");
    expect((await press(d.desk, again)).ok).toBe(true);
    expect((await press(d.desk, reply, { p: REPLY })).ok).toBe(true);
  });
  it("the right customer can approve their own change", async () => {
    const d = await desk(), id = await asked(d, REFUND, { approver: "customer", approverId: "c1" });
    expect((await press(d.desk, id, { person: { role: "customer", id: "c1", label: "Customer" } })).ok).toBe(true);
  });
  it("a closed desk can be cleaned up, and only then", async () => {
    const d = await desk(), id = await asked(d, REFUND);
    await press(d.desk, id);
    for (const t of ["records", "changes", "log"]) expect(await raw(`DELETE FROM ${t} WHERE desk = ?`, d.desk)).toBe(false);
    await db.prepare("UPDATE desks SET expires_at = 1 WHERE id = ?").bind(d.desk).run();
    for (const t of ["records", "log"]) expect(await raw(`DELETE FROM ${t} WHERE desk = ?`, d.desk)).toBe(true);
    for (const t of ["change_writes", "change_checks"]) expect(await raw(`DELETE FROM ${t} WHERE change_id = ?`, id)).toBe(true);
    expect(await raw("DELETE FROM changes WHERE desk = ?", d.desk)).toBe(true);
  });
});

describe("what must change nothing", () => {
  it("approving from another desk", async () => {
    const a = await desk(), b = await desk(), id = await asked(a, REFUND);
    await refused(b.desk, () => press(b.desk, id));
    expect([await recordsOf(a.desk), await stateOf(id)]).toEqual([[], "waiting"]);
  });
  it("approving as the wrong kind of person", async () => {
    const d = await desk(), id = await asked(d, REFUND);
    await refused(d.desk, () => press(d.desk, id, { person: { role: "customer", id: null, label: "Customer" } }));
  });
  it("approving as another customer", async () => {
    const d = await desk(), id = await asked(d, REFUND, { approver: "customer", approverId: "c1" });
    await refused(d.desk, () => press(d.desk, id, { person: { role: "customer", id: "c2", label: "Customer" } }));
  });
  it("pressing Approve twice, one after the other and at the same moment", async () => {
    const d = await desk(), id = await asked(d, REFUND);
    const both = await Promise.all([press(d.desk, id), press(d.desk, id)]);
    expect(both.filter((r) => r.ok)).toHaveLength(1);
    await refused(d.desk, () => press(d.desk, id));
    expect((await logOf(d.desk)).filter((l) => l.what === "change_done")).toHaveLength(1);
  });
  it("approving and rejecting at the same moment: one wins, and the log has one decision", async () => {
    for (let i = 0; i < 5; i++) {
      const d = await desk(), id = await asked(d, REFUND);
      const both = await Promise.all([press(d.desk, id), press(d.desk, id, { decision: "reject" })]);
      expect(both.filter((r) => r.ok)).toHaveLength(1);
      const state = await stateOf(id);
      expect((await recordsOf(d.desk)).length).toBe(state === "done" ? 1 : 0);
      expect((await logOf(d.desk)).filter((l) => ["change_done", "change_rejected"].includes(l.what as string))).toHaveLength(1);
    }
  });
  it("approving after it expired", async () => {
    const d = await desk("waiting", 48), id = await asked(d, REFUND, { at: now() - 25 * 3600 });
    await refused(d.desk, () => press(d.desk, id));
    expect(await stateOf(id)).toBe("expired");
  });
  it("approving on a desk that has closed", async () => {
    const d = await desk(), id = await asked(d, REFUND);
    await db.prepare("UPDATE desks SET expires_at = ? WHERE id = ?").bind(now() - 1, d.desk).run();
    await refused(d.desk, () => press(d.desk, id), false);
  });
  it("approving after a value it writes has moved", async () => {
    const d = await desk(), first = await asked(d, REFUND), second = await asked(d, REFUND);
    await press(d.desk, first);
    await refused(d.desk, () => press(d.desk, second));
    expect(await stateOf(second)).toBe("out_of_date");
  });
  it("approving after a value only a rule relied on has moved, even if the code check misses it", async () => {
    const d = await desk(), id = await asked(d, REFUND), ship = prepared([w("O1", "status", "shipped", "packing")], [c("O1", "status", "packing")]);
    await press(d.desk, await asked(d, ship), { p: ship });
    await refused(d.desk, () => press(d.desk, id));
    expect(await stateOf(id)).toBe("out_of_date");
  });
  it("approving when the shop's rules no longer allow it, or would now write something else", async () => {
    const d = await desk(), a = await asked(d, REFUND), b = await asked(d, REFUND);
    await refused(d.desk, () => press(d.desk, a, { recheck: async () => ({ ok: false, reason: "It has shipped." }) }));
    await refused(d.desk, () => press(d.desk, b, { recheck: async () => ({ ok: true, writes: [w("O1", "refunded", "9900")] }) }));
    expect([await stateOf(a), await stateOf(b)]).toEqual(["out_of_date", "out_of_date"]);
  });
  it("approving a rejected change, or a made-up one", async () => {
    const d = await desk(), id = await asked(d, REFUND);
    await press(d.desk, id, { decision: "reject" });
    await refused(d.desk, () => press(d.desk, id));
    await refused(d.desk, () => press(d.desk, "made-up"));
  });
  it("approving a change with nothing to write", async () => {
    const d = await desk(), nothing = prepared([], []);
    await refused(d.desk, async () => press(d.desk, await asked(d, nothing), { p: nothing }));
  });
  it("deciding anything while the agent is still working", async () => {
    const d = await desk("working"), id = await asked(d, REFUND);
    for (const decision of ["approve", "reject", "send_back"] as const) await refused(d.desk, () => press(d.desk, id, { decision }));
    expect(await stateOf(id)).toBe("waiting");
  });
  it("the reply before its facts, and an old reply after another change is prepared", async () => {
    const d = await desk(), id = await asked(d, REFUND), reply = await asked(d, REPLY, { isReply: true });
    await refused(d.desk, () => press(d.desk, reply, { p: REPLY }));
    await asked(d, REFUND, { tool: "second" });
    expect(await stateOf(reply)).toBe("out_of_date");
    expect(await stateOf(id)).toBe("waiting");
  });
  it.each(["reject", "send_back"] as const)("the reply before its facts: %s waits too, so what is sent back later is never dropped", async (decision) => {
    const d = await desk(), id = await asked(d, REFUND), reply = await asked(d, REPLY, { isReply: true });
    expect(await press(d.desk, reply, { p: REPLY, decision, note: "Shorter" })).toMatchObject({ ok: false, message: expect.stringContaining("decide the others first") }); expect(await stateOf(reply)).toBe("waiting");
    expect((await press(d.desk, id, { decision: "send_back", note: "Two cases" })).ok).toBe(true); expect(await stateOf(reply)).toBe("out_of_date");
  });
  it("an old reply after a change expired or went out of date", async () => {
    const d = await desk("waiting", 48), id = await asked(d, REFUND, { at: now() - 25 * 3600 }), reply = await asked(d, REPLY, { isReply: true });
    expect(await expireOld(db, d.desk, now())).toBe(1);
    expect([await stateOf(id), await stateOf(reply)]).toEqual(["expired", "out_of_date"]);
    await refused(d.desk, () => press(d.desk, reply, { p: REPLY }));
  });
  it("asking on a finished task, another desk's task, or an old round", async () => {
    const a = await desk("finished"), b = await desk("working"), base = { round: 1, tool: "t", args: {}, prepared: REFUND, approver: "staff" as const, who: "agent" as const, hours: 24 };
    await expect(ask(db, { ...base, ...a }, now())).rejects.toThrow();
    await expect(ask(db, { ...base, desk: a.desk, task: b.task }, now())).rejects.toThrow();
    await expect(ask(db, { ...base, ...b, round: 2 }, now())).rejects.toThrow();
    expect((await db.prepare("SELECT 1 FROM changes WHERE desk IN (?, ?)").bind(a.desk, b.desk).all()).results).toEqual([]);
  });
});

describe("someone writing to the database directly", () => {
  const put = "INSERT INTO records (desk, kind, rec, field, value, change_id) VALUES (?, 'order', ?, 'refunded', ?, ?)";
  it("can't write a record with no approval, a used one, or one that differs from what was approved", async () => {
    const d = await desk(), id = await asked(d, REFUND);
    expect(await raw(put, d.desk, "O1", "1000", id)).toBe(false);
    await db.prepare("UPDATE changes SET state = 'approved' WHERE id = ?").bind(id).run();
    for (const [rec, value, dk] of [["O9", "1000", d.desk], ["O1", "9900", d.desk], ["O1", "1000", "another"]] as const) expect(await raw(put, dk, rec, value, id)).toBe(false);
    expect(await raw(put, d.desk, "O1", "1000", id)).toBe(true); // exactly the approved write: the rule is what stops the others
    await db.prepare("UPDATE changes SET state = 'done' WHERE id = ?").bind(id).run();
    expect(await raw(put, d.desk, "O2", "1000", id)).toBe(false);
    expect(await raw("UPDATE records SET value = '9900' WHERE desk = ?", d.desk)).toBe(false);
    expect(await raw("INSERT OR REPLACE INTO records (desk, kind, rec, field, value, change_id) VALUES (?, 'order', 'O1', 'refunded', '9900', ?)", d.desk, id)).toBe(false);
  });
  it("can't add to, edit, delete, re-aim or reopen a change", async () => {
    const d = await desk(), id = await asked(d, REFUND);
    const tries: [string, ...unknown[]][] = [
      ["INSERT INTO change_writes (change_id, kind, rec, field, after) VALUES (?, 'order', 'O9', 'refunded', '9900')", id],
      ["INSERT INTO change_checks (change_id, kind, rec, field) VALUES (?, 'x', 'x', 'x')", id],
      ["UPDATE change_writes SET after = '9900' WHERE change_id = ?", id], ["UPDATE change_checks SET expected = 'x' WHERE change_id = ?", id],
      ["DELETE FROM change_writes WHERE change_id = ?", id], ["DELETE FROM change_checks WHERE change_id = ?", id], ["DELETE FROM changes WHERE id = ?", id],
      ["UPDATE changes SET shown = '{}' WHERE id = ?", id], ["UPDATE changes SET args = '{}' WHERE id = ?", id], ["UPDATE changes SET approver = 'customer' WHERE id = ?", id], ["UPDATE changes SET expires_at = expires_at + 9 WHERE id = ?", id],
      ["UPDATE changes SET state = 'done' WHERE id = ?", id], ["UPDATE changes SET sealed = 0 WHERE id = ?", id],
      ["INSERT INTO changes (id, desk, task, round, tool, args, shown, approver, state, created_at, expires_at) VALUES ('n', ?, 't', 1, 't', '{}', '{}', 'staff', 'approved', 1, 9999999999)", d.desk],
      ["INSERT OR REPLACE INTO changes (id, desk, task, round, tool, args, shown, approver, created_at, expires_at) VALUES (?, 'x', 't', 1, 't', '{}', '{}', 'staff', 1, 9999999999)", id],
    ];
    for (const [sql, ...args] of tries) expect(await raw(sql, ...args), sql).toBe(false);
    await press(d.desk, id);
    for (const s of ["waiting", "approved", "rejected"]) expect(await raw("UPDATE changes SET state = ? WHERE id = ?", s, id)).toBe(false);
  });
  it("can't edit, delete or overwrite the log, or log a change as done when it isn't", async () => {
    const d = await desk(), id = await asked(d, REFUND), seq = (await logOf(d.desk))[0]!.seq;
    for (const [sql, ...args] of [["UPDATE log SET sentence = 'x' WHERE desk = ?", d.desk], ["DELETE FROM log WHERE desk = ?", d.desk], ["INSERT OR REPLACE INTO log (seq, desk, time_utc, who, what, sentence) VALUES (?, 'x', 1, 'system', 'x', 'x')", seq], ["INSERT INTO log (desk, time_utc, who, what, sentence, change_id) VALUES (?, 1, 'system', 'change_done', 'x', ?)", d.desk, id]] as [string, ...unknown[]][]) expect(await raw(sql, ...args), sql).toBe(false);
  });
  it("gets through if the last guard is removed on purpose, so these tests can fail", async () => {
    const { sql } = (await db.prepare("SELECT sql FROM sqlite_master WHERE name = 'record_needs_approval_insert'").first<{ sql: string }>())!;
    await db.prepare("DROP TRIGGER record_needs_approval_insert").run();
    const d = await desk(), id = newId("none");
    const through = await raw(put, d.desk, "O1", "9900", id);
    await db.prepare(sql).run();
    expect(through).toBe(true);
    expect(await raw(put, d.desk, "O2", "9900", id)).toBe(false);
  });
});
