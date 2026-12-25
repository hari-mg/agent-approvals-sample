import { describe, expect, it } from "vitest";
import { ask, decide, type Prepared } from "../../src/shared/approvals.ts";
import { nextStep } from "../../src/shared/next-step.ts";
import { moveTask, openTask, settle, taskOf, tasksOf, type GoOn } from "../../src/shared/tasks.ts";
import { db, desk, logOf, now } from "./helpers.ts";

const page = (d: string, about = "T-1") => ({ desk: d, about, scope: "C1", startedBy: "page" as const, source: "live" as const });
const P: Prepared = { writes: [{ kind: "order", rec: "O1", field: "refunded", before: "0", after: "5" }], checks: [], shown: { say: "Refund", record: "O1", fieldName: "Refunded", before: "0", after: "5", why: "", quote: "", evidence: [], notices: [] } };
const rules = (go: GoOn = "work", maxRounds = 3) => ({ next: nextStep, goOn: async () => go, maxRounds, quietMinutes: 10 });
/** A task with one change and a reply on the sheet. */
async function sheet(go = "waiting") {
  const { desk: d } = await desk(), t = (await openTask(db, page(d), now()))!, base = { desk: d, task: t.id, round: 1, tool: "t", args: {}, approver: "staff" as const, who: "agent" as const, hours: 24 };
  const change = await ask(db, { ...base, prepared: P }, now());
  const reply = await ask(db, { ...base, prepared: { ...P, writes: [{ kind: "ticket", rec: "T-1", field: "reply", before: null, after: "Hi" }] }, isReply: true }, now());
  await moveTask(db, t, ["working"], go as "waiting", "Ready", now());
  const press = (id: string, decision: "approve" | "reject" | "send_back", w = P.writes) => decide(db, { desk: d, changeId: id, decision, person: { role: "staff", id: null, label: "You" }, recheck: async () => ({ ok: true, writes: w }) }, now());
  return { d, t, change, reply, press };
}

describe("tasks", () => {
  it("opens once per ticket, even when pressed twice at the same moment, and logs it", async () => {
    const { desk: d } = await desk();
    const both = await Promise.all([openTask(db, page(d), now()), openTask(db, page(d), now())]);
    expect(both.filter(Boolean)).toHaveLength(1);
    expect((await logOf(d)).filter((l) => l.what === "task_started")).toHaveLength(1);
    expect(await openTask(db, page(d, "T-2"), now())).not.toBeNull();
  });
  it("can't be read from another desk", async () => {
    const a = await desk(), b = await desk(), t = (await openTask(db, page(a.desk), now()))!;
    expect(await taskOf(db, b.desk, t.id)).toBeNull();
    expect((await tasksOf(db, b.desk)).map((x) => x.id)).not.toContain(t.id);
  });
  it("finishes when the reply is approved, and the log says so once", async () => {
    const s = await sheet();
    await s.press(s.change, "approve");
    expect((await settle(db, s.d, s.t.id, rules(), now()))?.state).toBe("waiting");
    expect((await s.press(s.reply, "approve", [{ kind: "ticket", rec: "T-1", field: "reply", before: null, after: "Hi" }])).ok).toBe(true);
    const [a] = await Promise.all([settle(db, s.d, s.t.id, rules(), now()), settle(db, s.d, s.t.id, rules(), now())]);
    expect(a?.state).toBe("finished");
    expect((await logOf(s.d)).filter((l) => l.what === "task_finished")).toHaveLength(1);
    expect(await openTask(db, page(s.d), now())).not.toBeNull(); // the ticket is free again; the shop decides if it may run twice
  });
  it("starts one new round after a send back, and only one", async () => {
    const s = await sheet();
    await s.press(s.change, "send_back");
    await Promise.all([settle(db, s.d, s.t.id, rules(), now()), settle(db, s.d, s.t.id, rules(), now())]);
    expect(await taskOf(db, s.d, s.t.id)).toMatchObject({ state: "working", round: 2, roundCalls: 0 });
  });
  it("waits for the app when the round is the app's to write", async () => {
    const s = await sheet();
    await s.press(s.change, "reject");
    expect(await settle(db, s.d, s.t.id, rules("pause"), now())).toMatchObject({ state: "paused", round: 2 });
    expect((await settle(db, s.d, s.t.id, rules("pause"), now()))?.state).toBe("paused");
  });
  it("is left for a person when nothing can write the round, or the extra rounds are used", async () => {
    for (const r of [rules("no"), rules("work", 1)]) {
      const s = await sheet();
      await s.press(s.change, "reject");
      expect((await settle(db, s.d, s.t.id, r, now()))?.state).toBe("left");
    }
  });
  it("can't be sent back once it has stopped, but can be rejected and is then left", async () => {
    const s = await sheet("stopped");
    expect((await s.press(s.change, "send_back")).ok).toBe(false);
    expect((await s.press(s.change, "reject")).ok).toBe(true);
    expect((await settle(db, s.d, s.t.id, rules("no"), now()))?.state).toBe("left");
  });
  it("pauses after ten minutes without a step", async () => {
    const { desk: d } = await desk(), t = (await openTask(db, page(d), now() - 601))!;
    expect((await settle(db, d, t.id, rules(), now()))?.state).toBe("paused");
    const u = (await openTask(db, page(d, "T-2"), now() - 500))!;
    expect((await settle(db, d, u.id, rules(), now()))?.state).toBe("working");
  });
  it("never moves again once finished or left", async () => {
    const { desk: d } = await desk(), t = (await openTask(db, page(d), now()))!;
    expect(await moveTask(db, t, ["working"], "left", "Left for a person", now())).toBe(true);
    expect(await moveTask(db, t, ["working", "paused", "waiting", "stopped"], "working", "x", now())).toBe(false);
  });
});
