// The whole Worker: the MCP route and the direct route agree, live runs work end to end, the team is told, and the daily check does its job.
import { claims, mayGoStale, promiseBroken, tellsAboutApproval } from "../../eval/words.ts";
import { env, SELF } from "cloudflare:test";
import { afterAll, describe, expect, it } from "vitest";
import { callOverMcp } from "../../src/mcp.ts";
import { changesOf } from "../../src/shared/approvals.ts";
import { openTask } from "../../src/shared/tasks.ts";
import { callTool } from "../../src/shared/tools.ts";
import { RECORDINGS } from "../../src/app.ts";
import { shopGate } from "../../src/shop/context.ts";
import { AGENT_TOOLS } from "../../src/shop/tools.ts";
import { db, desk, logOf, now, recordsOf } from "../shared/helpers.ts";
import { app, most, said, signIn, SITE, Visitor } from "./browser.ts";

afterAll(() => console.log(`most database queries in one request: ${most.queries} (${most.path})`));

it("gives the same answers over MCP as by a direct call, wrong calls included", async () => {
  const gate = shopGate(db, { toolCalls: 20, changesPerRound: 5, appCallsPerHour: 60, changeHours: 24 }, SITE), seen: unknown[][] = [];
  for (const via of ["direct", "mcp"]) {
    const { desk: d } = await desk(), t = (await openTask(db, { desk: d, about: "T-106", scope: "C-04", startedBy: "page", source: "live" }, now()))!, all: unknown[] = [];
    const direct = (tool: string, args: unknown) => callTool(gate, { desk: d, taskId: t.id, tool, args, caller: { kind: "agent", id: "", label: "" } }, now());
    const calls = [{ name: "find_customer_records", arguments: {} }, { name: "get_order", arguments: { order_id: "SB-2029" } }, { name: "get_order", arguments: {} }, { name: "propose_refund", arguments: "not an object" }, { name: "mark_shipped", arguments: { order_id: "SB-2052" } }, ...RECORDINGS["T-106"]!.steps.flatMap((s) => s.calls)];
    for (const c of calls) { const { changeId, text, ...r } = via === "mcp" ? await callOverMcp({ tools: AGENT_TOOLS, asksTask: false, call: direct }, c.name, c.arguments) : await direct(c.name, c.arguments); all.push([c.name, r, text.replace(changeId ?? "-", "id")]); }
    all.push((await changesOf(db, d, t.id)).map((c) => c.shown), (await logOf(d)).filter((l) => l.task === t.id).map((l) => l.sentence));
    seen.push(all);
  }
  expect(seen[1]).toEqual(seen[0]);
});

/** Steps a ticket until the agent has nothing left to do. */
const toTheEnd = async (v: Visitor, id: string) => { for (let i = 0; i < 8 && (await v.on(id)).state === "working"; i++) await v.post("/api/step", { task: (await v.on(id)).id }); };

describe("each ready ticket", () => {
  for (const id of Object.keys(RECORDINGS)) for (const live of [false, true]) it(`${id} ${live ? "live" : "recorded"}: reaches the sheet, approves one by one, and changes only what was approved`, async () => {
    const v = new Visitor(); let t = (await v.run(id, live)).body.tasks[0];
    expect(t.state).toBe("waiting");
    const n = t.changes.length;
    for (let i = 0; i < n; i++) { const r = await v.decide(id, 0, "approve"); expect(r.body.done, r.body.error).toBe("Done."); }
    t = await v.on(id);
    expect(t.state).toBe("finished");
    const approved = (await changesOf(db, await v.desk())).filter((c) => c.state === "done").map((c) => c.id), wrote = await recordsOf(await v.desk());
    expect(wrote.length).toBeGreaterThan(0);
    for (const r of wrote) expect(approved).toContain(r.change_id);
  });
  for (const [id, r] of Object.entries(RECORDINGS)) for (const e of Object.keys(r.endings).filter((x) => !x.includes(":moved"))) it(`${id}: turning down ${e} ends in a new reply from the recording`, async () => {
    const v = new Visitor(); await v.run(id);
    const lost = e.split("+");
    while ((await v.on(id)).changes.some((c: { state: string; isReply: boolean }) => c.state === "waiting" && !c.isReply)) {
      const c = (await v.on(id)).changes.find((x: { state: string }) => x.state === "waiting");
      await v.decide(id, 0, lost.some((l) => l.endsWith(c.record)) ? "reject" : "approve");
    }
    expect(await v.on(id)).toMatchObject({ state: "working", round: 2 });
    await toTheEnd(v, id);
    expect(await v.on(id)).toMatchObject({ state: "waiting", neurons: 0 });
    expect((await v.decide(id, 0, "approve")).body.tasks[0].state).toBe("finished");
  });
});

/** Every recording must be a real one that reads right on any later day. */
it("the recordings are real runs, name no day, and never speak of the approval", () => {
  expect(Object.keys(RECORDINGS).sort()).toEqual(["T-101", "T-102", "T-103", "T-104", "T-105", "T-106"]);
  for (const [id, r] of Object.entries(RECORDINGS)) {
    expect(r, id).not.toHaveProperty("placeholder"); expect(r.model, id).toMatch(/^(Claude|Gemma) /); expect(r.date, id).toMatch(/^\d{1,2} \w+ 20\d\d$/); expect(r.seconds, id).toBeGreaterThan(0);
    const text = JSON.stringify([r.steps, r.endings]);
    expect(text, id).not.toMatch(/\b(Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day\b|\b(January|February|March|April|June|July|August|September|October|November|December)\b/);
    expect(text, id).not.toMatch(/waiting for|for approval|we've requested/i);
  }
});
it("T-104 after the warehouse ships it: writes that it has shipped, with no way to change it", async () => {
  const v = new Visitor(); await v.run("T-104"); await v.post("/api/ship", { order: "SB-2050" });
  await toTheEnd(v, "T-104");
  expect((await v.on("T-104")).changes.at(-1)).toMatchObject({ isReply: true, state: "waiting", after: expect.stringMatching(/shipped/) });
});
it("an approval that moves a record puts another ticket's waiting change on it out of date at once", async () => {
  const v = new Visitor(); await v.run("T-103");
  const c = await app((await v.post("/api/key")).body.key), use = async (name: string, args: object) => JSON.parse(((await c.callTool({ name, arguments: args as Record<string, unknown> })) as { content: { text: string }[] }).content[0]!.text);
  const { task_id } = await use("start_task", { ticket_id: "T-106" }); // the same café wrote both tickets
  const asked = RECORDINGS["T-103"]!.steps.flatMap((s) => s.calls).find((x) => x.name === "propose_refund")!;
  await use("propose_refund", { ...(asked.arguments as object), task_id });
  expect((await v.on("T-106")).changes[0].state).toBe("waiting");
  await v.decide("T-103", 0, "approve");
  expect((await v.on("T-106")).changes[0]).toMatchObject({ state: "out_of_date", lost: expect.stringMatching(/\w/) });
});
it("pauses after the model fails twice, and says nothing was changed", async () => {
  const v = new Visitor(); await v.post("/api/own", { customer: "C-06", body: "FAIL please" });
  const id = (await v.on("T-201")).id;
  for (let i = 0; i < 3; i++) await v.post("/api/step", { task: id }); // it reads the ticket first, then fails twice
  expect(await v.on("T-201")).toMatchObject({ state: "paused", stopReason: "model", changes: [] });
});
it("tells the team when changes wait, with a link that holds no secret", async () => {
  const v = new Visitor(); await v.run("T-106");
  const c = await app((await v.post("/api/key")).body.key), { task_id } = JSON.parse(((await c.callTool({ name: "start_task", arguments: { ticket_id: "T-110" } })) as { content: { text: string }[] }).content[0]!.text);
  await c.callTool({ name: "propose_reply", arguments: { task_id, message: "Hi Piotr, it is on its way.\nSaucerby Café Supply", then: "close" } });
  await expect.poll(async () => JSON.stringify(await (await fetch("http://team.test/hook")).json())).toMatch(new RegExp(`1 change is waiting for your approval on ticket T-110: ${SITE}/\\?task=${task_id}`));
  expect(JSON.stringify(await (await fetch("http://team.test/hook")).json())).toMatch(/4 changes are waiting for your approval on ticket T-106/);
});
describe("the daily check", () => {
  const check = (key?: string) => SELF.fetch(`${SITE}/api/check`, { method: "POST", headers: key ? { "x-check-key": key } : {} });
  it("needs its own key", async () => { for (const k of [undefined, "", "wrong"]) expect((await check(k)).status).toBe(403); });
  it("deletes closed desks, tries the model on its own budget, and fails loudly about a desk that stayed", async () => {
    const v = new Visitor(); await v.run("T-105"); const d = await v.desk(); await v.post("/api/reset");
    const r = (await (await check(env.CHECK_KEY)).json()) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(r).toMatchObject({ ok: true, desks: { closed_over_a_day_ago: 0 }, model: { ok: true } });
    expect(await db.prepare("SELECT 1 FROM desks WHERE id = ?").bind(d).first()).toBeNull();
  });
});
describe("signing in writes to a key store that is small on the free plan, so it is counted", () => {
  const day = new Date().toISOString().slice(0, 10), spend = (who: string, amount: number) => db.prepare("INSERT INTO counters (period, who, what, amount) VALUES (?, ?, 'sign_ins', ?) ON CONFLICT DO UPDATE SET amount = excluded.amount").bind(day, who, amount).run();
  const routes = (v: Visitor) => [v.post("/register", { client_name: "x", redirect_uris: ["https://a.example/cb"] }), v.send("/token", { method: "POST", body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: "a:b:c", client_id: "x" }) }), v.get("/authorize?client_id=x"), v.send("/authorize", { method: "POST", body: new URLSearchParams({ handle: "x", answer: "allow" }) })];
  const stored = async () => (await env.OAUTH_KV.list()).keys.length;
  it("one visitor can't use up everyone's: at their own limit every way in is closed to them, and open to the next visitor", async () => {
    const v = new Visitor(), before = await stored();
    for (let i = 0; i < 60; i++) await v.send("/token", { method: "POST", body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: "a:b:c", client_id: "x" }) });
    const told = await Promise.all(routes(v)); expect(told.map((r) => r.status)).toEqual([429, 429, 429, 429]);
    expect(told[0]!.body.error_description).toMatch(/limit of sign-ins for today/); expect(String(told[2]!.body)).toMatch(/Paused for today/); expect(await stored()).toBe(before);
    expect((await signIn(new Visitor())).page.status).toBe(200);
  });
  it("and at the day's limit it stops for everyone, before anything is stored, while the desk and the backup key still work", async () => {
    await spend("all", 300); const v = new Visitor(), before = await stored();
    expect((await Promise.all(routes(v))).map((r) => r.status)).toEqual([429, 429, 429, 429]); expect(await stored()).toBe(before);
    expect((await v.run("T-106")).status).toBe(200); expect(said(await (await app((await v.post("/api/key")).body.key)).callTool({ name: "list_tickets", arguments: {} }))).toContain("T-101");
    await spend("all", 0);
  });
});
describe("every recorded reply is true, whatever the person decides", () => {
  const cases = Object.keys(RECORDINGS).flatMap((id) => { const n = RECORDINGS[id]!.steps.flatMap((x) => x.calls).filter((c) => /^propose_(?!reply)/.test(c.name)).length; return Array.from({ length: 2 ** n }, (_, i) => [id, Array.from({ length: n }, (_, k) => (i >> k) & 1 ? "reject" : "approve")] as const); });
  it.each(cases)("%s: %j", async (id, how) => {
    const v = new Visitor(); await v.run(id); const list = (await v.on(id)).changes.filter((c: { isReply: boolean }) => !c.isReply);
    for (const [i, c] of list.entries()) await v.post("/api/decide", { change: c.id, decision: how[i], note: "" });
    let t = await v.on(id); for (let i = 0; i < 6 && t.state === "working"; i++) { await v.post("/api/step", { task: t.id }); t = await v.on(id); }
    expect(t.state).toBe("waiting");
    const reply = t.changes.findLast((c: { isReply: boolean; state: string }) => c.isReply && c.state === "waiting"), made = t.changes.filter((c: { isReply: boolean; state: string }) => !c.isReply && c.state === "done");
    const kind = (say: string) => (/^Refund/.test(say) ? "propose_refund" : /^Credit/.test(say) ? "propose_invoice_credit" : "propose_address_change");
    expect(claims(reply.after, made.map((c: { say: string }) => ({ tool: kind(c.say), shown: c })))).toEqual([]);
    expect(tellsAboutApproval(reply.after)).toBe(false); expect(mayGoStale(id, reply.after)).toBe(false);
    expect(promiseBroken(reply.after, reply.evidence.find((e: { label: string }) => e.label === "Then").text)).toBe(false);
    // What was done is said to be done: the exact amount, or the new street.
    for (const c of made) expect(reply.after.replace(/’/g, "'"), c.say).toContain(kind(c.say) === "propose_address_change" ? c.after.split(",")[0].replace(/’/g, "'") : /US\$([\d.]+)/.exec(c.say)![1]!.replace(/\.00$/, ""));
    if (how.length && !how.includes("reject")) for (const x of [reply.after, ...list.map((c: { why: string }) => c.why)]) expect(x).not.toMatch(/\bpass(ed)? (it|this|the|your)\b|to (our )?staff|our team|unable|can't refund/i);
  });
});
