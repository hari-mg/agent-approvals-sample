import { describe, expect, it } from "vitest";
import prices from "../../config/prices.json" with { type: "json" };
import { BadOutput, ModelGone, QuotaExceeded } from "../../src/errors.ts";
import type { ChatModel, ChatReply, ChatRequest } from "../../src/ports/model.ts";
import { progressOf, step, type AgentDeps } from "../../src/shared/agent.ts";
import { changesOf, decide } from "../../src/shared/approvals.ts";
import { used } from "../../src/shared/limits.ts";
import { nextStep } from "../../src/shared/next-step.ts";
import { openTask, settle, taskOf } from "../../src/shared/tasks.ts";
import { callTool } from "../../src/shared/tools.ts";
import { AGENT_SPECS, goOn, opening, recordedStep, SYSTEM, type Recording } from "../../src/shop/agent.ts";
import { shopGate } from "../../src/shop/context.ts";
import { db, desk, logOf, newId, now, recordsOf } from "../shared/helpers.ts";

const say = { why: "One case arrived crushed.", customer_words: "arrived crushed" };
const C = (name: string, args: object = {}) => ({ name, arguments: args });
const REFUND = C("propose_refund", { order_id: "SB-2038", items: [{ item: "12 oz cups, case", quantity: 1 }], reason: "damaged", ...say });
const REPLY = C("propose_reply", { message: "Hi Imke, sorry. US$41.00 is refunded.\nSaucerby Café Supply", then: "close" });
const GEMMA = "workers-ai:@cf/google/gemma-4-26b-a4b-it";
type Turn = ReturnType<typeof C>[] | Error | string;

/** A model that follows a script, and remembers what it was sent. */
function scripted(turns: Turn[], id = GEMMA) {
  const seen: ChatRequest[] = []; let n = 0;
  const model: ChatModel = { id, async chat(req) {
    seen.push(structuredClone(req)); const t = turns[Math.min(n++, turns.length - 1)]!;
    if (t instanceof Error) throw t;
    const r: ChatReply = { text: typeof t === "string" ? t : "", toolCalls: typeof t === "string" ? [] : t.map((c, i) => ({ id: `c${n}_${i}`, ...c })), usage: { inputTokens: 1000, outputTokens: 60 }, latencyMs: 900 };
    return r;
  } };
  return { model, seen };
}
async function setup(turns: Turn[], o: { standby?: ChatModel; limits?: Partial<AgentDeps["limits"]>; dayMax?: number; recording?: Recording; period?: string } = {}) {
  const { desk: d } = await desk(), s = scripted(turns), gate = shopGate(db, { toolCalls: 20, changesPerRound: 5, appCallsPerHour: 60, changeHours: 24 }, "x"), recordings: Record<string, Recording> = o.recording ? { "T-103": o.recording } : {};
  const t = (await openTask(db, { desk: d, about: "T-103", scope: "C-04", startedBy: "page", source: o.recording ? "recorded" : "live" }, now()))!, period = o.period ?? newId("day");
  const deps = async (): Promise<AgentDeps> => ({
    db, models: () => [s.model, ...(o.standby ? [o.standby] : [])], system: SYSTEM, tools: AGENT_SPECS, opening, limits: { callsFirstRound: 10, callsExtraRound: 6, taskNeurons: 250, maxOutputTokens: 700, ...o.limits },
    call: (task, tool, args) => callTool(gate, { desk: d, taskId: task.id, tool, args, caller: { kind: "agent", id: "", label: "test" } }, now()),
    changes: (task) => changesOf(db, d, task.id), recorded: recordedStep(recordings, await changesOf(db, d, t.id)),
    neurons: (id, u) => { const p = (prices.chat as Record<string, { input: number; output: number }>)[id.replace("workers-ai:", "")]!; return (u.inputTokens * p.input + u.outputTokens * p.output) / 1e6; },
    budget: { period, what: "neurons", max: o.dayMax ?? 1350 },
  });
  const go = async (n = 1) => { for (let i = 0; i < n; i++) await step(await deps(), d, t.id, now()); return (await taskOf(db, d, t.id))!; };
  const press = async (i: number, decision: "reject" | "send_back" | "approve", note = "") => { const c = (await changesOf(db, d)).filter((x) => x.state === "waiting")[i]!; await decide(db, { desk: d, changeId: c.id, decision, note, person: { role: "staff", id: null, label: "You" }, recheck: async () => ({ ok: true, writes: (await db.prepare("SELECT kind, rec, field, after, before FROM change_writes WHERE change_id = ?").bind(c.id).all<never>()).results }) }, now()); return settle(db, d, t.id, { next: nextStep, goOn: goOn(recordings, async () => live), maxRounds: 3, quietMinutes: 10 }, now()); };
  let live = true;
  return { d, t, go, press, seen: s.seen, period, noLive: () => { live = false; } };
}

describe("the agent", () => {
  it("handles a ticket to a sheet, changes nothing, and logs what each call cost", async () => {
    const s = await setup([[C("get_ticket", { ticket_id: "T-103" })], [C("get_order", { order_id: "SB-2038" }), C("get_shop_rules")], [REPLY, REFUND]]);
    expect((await s.go()).state).toBe("working");
    const t = await s.go(2);
    expect(t).toMatchObject({ state: "waiting", calls: 3, model: GEMMA });
    expect((await changesOf(db, s.d)).map((c) => c.tool)).toEqual(["propose_refund", "propose_reply"]); // the reply goes last even when asked for first
    expect(await recordsOf(s.d)).toEqual([]);
    expect(t.neurons).toBeCloseTo(3 * (1000 * 9091 + 60 * 27273) / 1e6, 3);
    expect(await used(db, s.period, "all", "neurons")).toBeCloseTo(t.neurons, 3);
    expect((await logOf(s.d)).filter((l) => l.what === "model_call")).toHaveLength(3);
    expect(s.seen[2]!.messages.map((m) => m.role)).toEqual(["user", "assistant", "tool", "assistant", "tool", "tool"]);
  });
  it("runs one step at a time, even with two tabs open", async () => {
    const s = await setup([[C("get_shop_rules")]]);
    await Promise.all([s.go(), s.go(), s.go()]);
    expect(s.seen.length).toBe(1);
  });
  it("is told what was decided, and writes a new round", async () => {
    const s = await setup([[REFUND, REPLY], [REFUND, REPLY]]);
    await s.go();
    expect(await s.press(0, "send_back", "Say which case")).toMatchObject({ state: "working", round: 2 });
    expect((await s.go()).state).toBe("waiting");
    const told = s.seen[1]!.messages.at(-1)!;
    expect(told).toMatchObject({ role: "user", content: expect.stringMatching(/Refund US\$41\.00, one case \(SB-2038\): SENT BACK.*Say which case/) });
    expect((await changesOf(db, s.d)).filter((c) => c.round === 2)).toHaveLength(2);
  });
  it("is nudged when it only talks, and stops at its limit", async () => {
    const s = await setup(["I will refund that."], { limits: { callsFirstRound: 3 } });
    expect(await s.go(4)).toMatchObject({ state: "stopped", stopReason: "limit", calls: 3 });
    expect(s.seen[1]!.messages.at(-1)!.content).toMatch(/Use the tools/);
  });
  it("never makes a call that could pass the task's or the day's budget", async () => {
    const a = await setup([[C("get_shop_rules")]], { limits: { taskNeurons: 20 } });
    expect(await a.go()).toMatchObject({ state: "stopped", stopReason: "limit" });
    const b = await setup([[C("get_shop_rules")]], { dayMax: 20 });
    expect(await b.go()).toMatchObject({ state: "stopped", stopReason: "budget" });
    expect([a.seen.length, b.seen.length]).toEqual([0, 0]);
  });
  it("tries once more after a failure, pauses after two, and charges both", async () => {
    const s = await setup([new BadOutput("empty", { inputTokens: 1000, outputTokens: 0 }), new Error("network")]);
    expect(await s.go()).toMatchObject({ state: "working", failures: 1 });
    const t = await s.go();
    expect(t).toMatchObject({ state: "paused", stopReason: "model", failures: 2 });
    expect(t.neurons).toBeGreaterThan(9.091 + 20);
    expect(s.seen[1]!.messages).toHaveLength(1);
    const ok = await setup([new Error("network"), [C("get_shop_rules")]]);
    expect(await ok.go(2)).toMatchObject({ state: "working", failures: 0 });
  });
  it("moves to the standby when the usual model is switched off, for the rest of the day", async () => {
    const standby = scripted([[REFUND, REPLY]], "workers-ai:@cf/zai-org/glm-4.7-flash"), s = await setup([new ModelGone("410")], { standby: standby.model });
    expect(await s.go(2)).toMatchObject({ state: "waiting", model: "workers-ai:@cf/zai-org/glm-4.7-flash" });
    const next = await setup([new ModelGone("410")], { standby: standby.model, period: s.period });
    await next.go();
    expect(next.seen).toHaveLength(0);
  });
  it("stops when Cloudflare says the day's allocation is used up", async () => expect(await (await setup([new QuotaExceeded("4006")])).go()).toMatchObject({ state: "stopped", stopReason: "budget", neurons: 0 }));
});

describe("a recorded run", () => {
  const recording: Recording = { ticket: "T-103", model: "m", date: "2026-12-22", seconds: 9, usd: 0.01, neurons: null, steps: [{ calls: [C("get_ticket", { ticket_id: "T-103" })] }, { calls: [REFUND, REPLY] }], endings: { "propose_refund:SB-2038": [{ calls: [C("propose_reply", { message: "Hi Imke, we haven't refunded it yet.", then: "pass_to_staff" })] }] } };
  it("replays real calls on this desk with no model, and its approvals are real", async () => {
    const s = await setup([[C("get_shop_rules")]], { recording });
    expect((await s.go(2)).state).toBe("waiting");
    expect(s.seen).toHaveLength(0);
    await s.press(0, "approve");
    expect(await s.press(0, "approve")).toMatchObject({ state: "finished", neurons: 0 });
    expect(await recordsOf(s.d)).not.toEqual([]);
  });
  it("uses its saved ending after a rejection, without a model", async () => {
    const s = await setup([[C("get_shop_rules")]], { recording });
    await s.go(2); s.noLive();
    expect(await s.press(0, "reject")).toMatchObject({ state: "working", round: 2 });
    expect((await s.go()).state).toBe("waiting");
    expect((await changesOf(db, s.d)).at(-1)!.shown.after).toMatch(/haven't refunded/);
    expect(s.seen).toHaveLength(0);
  });
  it("goes on live after a send back, with the whole conversation, or is left for a person when it can't", async () => {
    const s = await setup([[REFUND, REPLY]], { recording });
    await s.go(2);
    await s.press(0, "send_back", "Why?");
    expect((await s.go()).state).toBe("waiting");
    expect(s.seen[0]!.messages.map((m) => m.role)).toEqual(["user", "assistant", "tool", "assistant", "tool", "tool", "user"]);
    const u = await setup([[REPLY]], { recording });
    await u.go(2); u.noLive();
    expect((await u.press(0, "send_back", "Why?"))!.state).toBe("left");
  });
  it("keeps nothing of a run it doesn't own", async () => expect(progressOf({ progress: {} } as never)).toMatchObject({ messages: [], round: 0 }));
});

describe("found while trying to break it", () => {
  const recording = (steps: Recording["steps"]): Recording => ({ ticket: "T-103", model: "m", date: "x", seconds: 9, usd: 0.01, neurons: null, steps, endings: {} });
  const resume = async (s: Awaited<ReturnType<typeof setup>>) => { await db.prepare("UPDATE tasks SET state = 'paused' WHERE id = ?").bind(s.t.id).run(); await s.press(0, "reject"); await db.prepare("UPDATE tasks SET state = 'working', busy_until = 0, progress = json_set(progress, '$.resumed', 1) WHERE id = ?").bind(s.t.id).run(); };
  it("after a pause, the agent is told what was decided meanwhile, and only once", async () => {
    const s = await setup([[REFUND], new Error("network"), [C("get_shop_rules")], [REPLY]]); await s.go(); await resume(s);
    await s.go(); await s.go(); await s.go(); // one failure in between: the message isn't lost, and isn't there twice
    const last = s.seen.at(-1)!.messages.filter((m) => m.role === "user").map((m) => String(m.content));
    expect(last.filter((m) => /REJECTED/.test(m))).toHaveLength(1); expect(last.join()).toMatch(/Refund US\$41\.00, one case \(SB-2038\): REJECTED[\s\S]*Say in plain words that it hasn't been done/);
  });
  it("a recorded run stops when a saved step no longer fits, instead of playing a reply that isn't true", async () => {
    const s = await setup([[C("get_shop_rules")]], { recording: recording([{ calls: [REFUND] }, { calls: [REPLY] }]) }); await s.go(); await resume(s);
    expect(await s.go()).toMatchObject({ state: "stopped", stopReason: "changed" }); expect((await changesOf(db, s.d)).some((c) => c.isReply)).toBe(false);
    const many = { ...REFUND, arguments: { ...REFUND.arguments, items: [{ item: "12 oz cups, case", quantity: 9 }] } }, r = await setup([[C("get_shop_rules")]], { recording: recording([{ calls: [many, REPLY] }]) });
    expect(await r.go()).toMatchObject({ state: "stopped", stopReason: "changed" }); expect(await changesOf(db, r.d)).toEqual([]);
  });
});

describe("found by the last review", () => {
  const MOVE = C("propose_address_change", { order_id: "SB-2052", new_address: "9 Tanner's Steps", ...say }), DOWN = new Error("network");
  const resume = (id: string) => db.prepare("UPDATE tasks SET state = 'working', failures = 0, busy_until = 0, progress = json_set(progress, '$.resumed', 1) WHERE id = ?").bind(id).run();
  const told = (s: { seen: ChatRequest[] }) => s.seen.at(-1)!.messages.filter((m) => m.role === "user").map((m) => String(m.content));
  it("a change sent back in a pause and prepared again is done once, and the ticket finishes", async () => {
    const s = await setup([[REFUND, MOVE], DOWN, DOWN, [REFUND, REPLY]]);
    expect(await s.go(3)).toMatchObject({ state: "paused" }); await s.press(0, "send_back", "Say which case"); await resume(s.t.id); expect((await s.go()).state).toBe("waiting");
    const all = await changesOf(db, s.d), again = all.filter((c) => c.tool === "propose_refund")[1]!; expect(again.replaces).toBe(all[0]!.id);
    for (const _ of [0, 1]) expect(await s.press(0, "approve")).toMatchObject({ state: "waiting", round: 1 }); // the refund and the address: no second round behind a reply that is ready
    expect(await s.press(0, "approve")).toMatchObject({ state: "finished", round: 1 }); expect((await changesOf(db, s.d)).filter((c) => c.state === "waiting")).toEqual([]);
  });
  it("after a second pause, the agent hears of the replacement only, never to propose it again", async () => {
    const s = await setup([[REFUND, MOVE], DOWN, DOWN, [REFUND], DOWN, DOWN, [REPLY]], { limits: { taskNeurons: 1000 } });
    await s.go(3); await s.press(0, "send_back", "Say which case"); await resume(s.t.id); expect((await s.go(3)).state).toBe("paused");
    await s.press(0, "approve"); expect(await s.press(0, "approve")).toMatchObject({ state: "paused", round: 1 }); await resume(s.t.id); await s.go();
    expect(told(s).at(-1)).toMatch(/Refund US\$41\.00.*APPROVED and done/); expect(told(s).at(-1)).not.toMatch(/SENT BACK/);
  });
  it("isn't told to propose again what already waits in a new version", async () => {
    const s = await setup([[REFUND, MOVE], DOWN, DOWN, [REFUND], DOWN, DOWN, [REPLY]], { limits: { taskNeurons: 1000 } });
    await s.go(3); await s.press(0, "send_back", "Say which case"); await resume(s.t.id); await s.go(3); const before = told(s).length; await resume(s.t.id); expect((await s.go()).state).toBe("waiting");
    expect(told(s).slice(before).join()).not.toMatch(/SENT BACK|The person has decided/);
  });
  it("a reply written after a send back settles the round, whether the change came again or not", async () => {
    const s = await setup([[REFUND, MOVE], DOWN, DOWN, [REPLY]]); await s.go(3); await s.press(0, "send_back", "Are you sure?"); await resume(s.t.id); await s.go();
    expect(await s.press(0, "approve")).toMatchObject({ state: "waiting", round: 1 }); expect(await s.press(0, "reject")).toMatchObject({ state: "left", round: 1 });
  });
  it("a live round of a recorded ticket is told what was decided in a pause, and goes on", async () => {
    const recording: Recording = { ticket: "T-103", model: "m", date: "x", seconds: 9, usd: 0.01, neurons: null, steps: [{ calls: [REFUND, REPLY] }], endings: {} };
    const s = await setup([[REFUND], DOWN, DOWN, [REPLY]], { recording }); await s.go(); expect(await s.press(0, "send_back", "Why?")).toMatchObject({ round: 2 });
    expect((await s.go(3)).state).toBe("paused"); await s.press(0, "reject"); await resume(s.t.id);
    expect((await s.go()).state).toBe("waiting"); expect(told(s).at(-1)).toMatch(/REJECTED/);
  });
});
