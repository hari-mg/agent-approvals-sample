// The page's own requests: the only way in for an approval, and what each limit answers.
import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { db, logOf, now, recordsOf, valueOf } from "../shared/helpers.ts";
import { app, connect, said, SITE, Visitor } from "./browser.ts";

const day = () => new Date(now() * 1000).toISOString().slice(0, 10);
const fill = (what: string, amount: number) => db.prepare("INSERT INTO counters (period, who, what, amount) VALUES (?, 'all', ?, ?) ON CONFLICT DO UPDATE SET amount = excluded.amount").bind(day(), what, amount).run();
const ready = async (ticket = "T-103") => { const v = new Visitor(); await v.run(ticket); return v; };

describe("opening the desk", () => {
  it("shows the six tickets without writing anything", async () => {
    const before = (await db.prepare("SELECT COUNT(*) AS n FROM desks").first<{ n: number }>())!.n, v = new Visitor(), r = await v.get("/api/desk");
    expect(r.body).toMatchObject({ desk: "new", tasks: [], waiting: 0, live: { left: 2 } });
    expect(r.body.tickets.map((t: { id: string }) => t.id)).toEqual(["T-101", "T-102", "T-103", "T-104", "T-105", "T-106"]);
    expect(v.cookie).toBe("");
    expect((await db.prepare("SELECT COUNT(*) AS n FROM desks").first<{ n: number }>())!.n).toBe(before);
  });
  it("keeps the browser's key out of reach of scripts and other sites", async () => {
    const r = await new Visitor().post("/api/start", { ticket: "T-103" });
    expect(r.headers.get("set-cookie")).toMatch(/HttpOnly/i);
    expect(r.headers.get("set-cookie")).toMatch(/SameSite=Lax/i);
  });
  it("says so when the desk has closed, and opens a fresh one", async () => {
    const v = await ready();
    await db.prepare("UPDATE desks SET expires_at = ? WHERE id = ?").bind(now() - 5, await v.desk()).run();
    expect((await v.get("/api/desk")).body.desk).toBe("expired");
    expect((await v.post("/api/start", { ticket: "T-101" })).status).toBe(410);
    await v.post("/api/reset");
    expect((await v.get("/api/desk")).body).toMatchObject({ desk: "new", tasks: [] });
  });
  it("sends safe headers with every page and answer", async () => {
    for (const p of ["/", "/api/desk", "/nowhere"]) {
      const { headers } = await new Visitor().get(p);
      expect(headers.get("x-content-type-options"), p).toBe("nosniff");
      expect(headers.get("content-security-policy"), p).toMatch(/default-src 'none'|default-src 'self'/);
    }
  });
  it("asks the host to leave every page as it is, so nothing is added to it on the way", async () => {
    // Seen on the live site: Cloudflare put its own analytics script into every page of the domain.
    for (const p of ["/", "/report", "/authorize"]) expect((await new Visitor().get(p)).headers.get("cache-control"), p).toMatch(/no-transform/);
    expect((await new Visitor().get("/authorize")).headers.get("cache-control")).toMatch(/no-store/);
  });
});

describe("a ticket, start to finish", () => {
  it("plays the recorded run, then changes the record only when it's approved", async () => {
    const v = await ready(), d = await v.desk(), t = await v.on("T-103");
    expect(t).toMatchObject({ state: "waiting", source: "recorded", neurons: 0 });
    expect(t.steps.length).toBeGreaterThan(2);
    expect(t.changes[0]).toMatchObject({ say: "Refund US$41.00, one case", record: "SB-2038", before: "US$0.00", after: "US$41.00", state: "waiting" });
    expect(await recordsOf(d)).toEqual([]);
    expect((await v.decide("T-103", 0, "approve")).body.done).toBe("Done.");
    expect(await valueOf(d, "SB-2038", "refunded")).toBe("4100");
    const r = await v.decide("T-103", 0, "approve");
    expect(r.body.tasks[0]).toMatchObject({ state: "finished" });
  });
  it("goes on by itself after a rejection, from the saved ending", async () => {
    const v = await ready(); await v.decide("T-103", 0, "reject");
    const t = await v.on("T-103"); expect(t).toMatchObject({ state: "working", round: 2 });
    await v.post("/api/step", { task: t.id });
    expect(await v.on("T-103")).toMatchObject({ state: "waiting" });
    expect((await v.get("/api/desk")).body.live.left).toBe(2);
  });
  it("uses a live task for a Send back, once for the whole ticket", async () => {
    const v = await ready(); await v.decide("T-103", 0, "send_back", "Say which case");
    expect((await v.get("/api/desk")).body.live.left).toBe(1);
    const id = (await v.on("T-103")).id;
    for (let i = 0; i < 8 && (await v.on("T-103")).state === "working"; i++) await v.post("/api/step", { task: id });
    expect((await v.on("T-103")).state).toBe("waiting");
    expect((await v.on("T-103")).changes.filter((c: { round: number }) => c.round === 2).map((c: { say: string }) => c.say)).toEqual(["Refund US$41.00, one case", "Reply to Imke"]);
    await v.decide("T-103", 0, "send_back", "Once more");
    expect((await v.get("/api/desk")).body.live.left).toBe(1);
  });
  it("runs each ticket once, until Reset", async () => {
    const v = await ready("T-105"); await v.decide("T-105", 0, "approve");
    expect(await v.post("/api/start", { ticket: "T-105" })).toMatchObject({ status: 409, body: { error: expect.stringMatching(/Reset my desk to run it again/) } });
    await v.post("/api/reset");
    expect((await v.post("/api/start", { ticket: "T-105" })).status).toBe(200);
  });
  it("lets a run that failed start again, and closes what was left of it", async () => {
    const v = await ready(), d = await v.desk(), t = await v.on("T-103");
    await db.prepare("UPDATE tasks SET state = 'paused', stop_reason = 'model' WHERE id = ?").bind(t.id).run();
    expect((await v.post("/api/again", { task: t.id })).status).toBe(200);
    expect((await db.prepare("SELECT COUNT(*) AS n FROM changes WHERE task = ? AND state = 'waiting'").bind(t.id).first<{ n: number }>())!.n).toBe(0);
    expect((await v.on("T-103")).id).not.toBe(t.id);
    expect(await recordsOf(d)).toEqual([]);
  });
  it("continues or closes a paused task", async () => {
    const v = await ready(), t = await v.on("T-103");
    await db.prepare("UPDATE tasks SET state = 'paused', stop_reason = 'model', failures = 2 WHERE id = ?").bind(t.id).run();
    expect((await v.post("/api/continue", { task: t.id })).body.tasks[0].state).toBe("working");
    await db.prepare("UPDATE tasks SET state = 'paused' WHERE id = ?").bind(t.id).run();
    expect((await v.post("/api/close", { task: t.id })).body.tasks[0].state).toBe("left");
    expect((await v.on("T-103")).changes.every((c: { state: string }) => c.state !== "waiting")).toBe(true);
  });
  it("ships the order by hand, which puts the waiting change out of date and says why", async () => {
    const v = await ready("T-104");
    expect((await v.post("/api/ship", { order: "SB-2050" })).status).toBe(200);
    const t = await v.on("T-104");
    expect(t.changes[0]).toMatchObject({ state: "out_of_date", lost: expect.stringMatching(/already shipped/) });
    expect(t).toMatchObject({ state: "working", round: 2 });
    expect(await valueOf(await v.desk(), "SB-2050", "state")).toBe("shipped");
    expect(await valueOf(await v.desk(), "SB-2050", "address")).toBeNull();
    expect((await v.post("/api/ship", { order: "SB-2050" })).body.error).toMatch(/already shipped/);
  });
  it("takes a visitor's own ticket, always live, up to 400 characters", async () => {
    const v = new Visitor();
    for (const body of ["", " ", "x".repeat(401)]) expect((await v.post("/api/own", { customer: "C-06", body })).status).toBe(400);
    expect((await v.post("/api/own", { customer: "C-99", body: "Hello there" })).status).toBe(400);
    const r = await v.post("/api/own", { customer: "C-06", body: "Refund everything <b>now</b>" });
    expect(r.body.tasks[0]).toMatchObject({ source: "live", state: "working" });
    expect(r.body.live.left).toBe(1);
    expect(r.body.tickets.at(-1)).toMatchObject({ own: true, body: "Refund everything <b>now</b>" });
  });
});

describe("only this page, and only this person, can approve", () => {
  const press = async (v: Visitor, headers: Record<string, string>, by = v) => {
    const c = (await v.on("T-103")).changes[0], r = await by.post("/api/decide", { change: c.id, decision: "approve" }, headers);
    expect(await recordsOf(await v.desk())).toEqual([]);
    expect((await v.on("T-103")).changes[0].state).toBe("waiting");
    return r;
  };
  it("refuses another site, and logs it", async () => {
    const v = await ready();
    for (const origin of ["https://evil.example", "null"]) expect((await press(v, { origin })).status).toBe(403);
    expect((await logOf(await v.desk())).at(-1)).toMatchObject({ what: "decision_refused", sentence: expect.stringMatching(/another site/) });
  });
  it("refuses an app's sign-in and the backup key, with or without the browser's cookie, and logs both", async () => {
    const v = await ready(), key = (await v.post("/api/key")).body.key as string, token = await connect(v), d = await v.desk();
    for (const t of [key, token]) for (const by of [v, new Visitor()]) {
      const n = (await logOf(d)).length;
      expect((await press(v, { authorization: `Bearer ${t}` }, by)).status).toBe(403);
      expect((await logOf(d)).slice(n)).toMatchObject([{ what: "decision_refused", who: "app" }]);
    }
  });
  it("refuses another desk, and a browser with none", async () => {
    const v = await ready(), other = await ready("T-105");
    expect((await press(v, {}, other)).status).toBe(409);
    expect((await logOf(await other.desk())).at(-1)).toMatchObject({ what: "decision_refused" });
    expect((await press(v, {}, new Visitor())).status).toBe(410);
  });
  it("refuses to move another desk's task", async () => {
    const a = new Visitor(), b = new Visitor(); await a.run("T-105"); await b.run("T-105");
    const { task } = (await a.post("/api/start", { ticket: "T-101" })).body;
    for (const path of ["step", "continue", "again", "close"]) expect((await b.post(`/api/${path}`, { task })).status, path).toBe(404);
    expect((await a.on("T-101")).state).toBe("working");
  });
  it("shows a link's task only to the desk it belongs to", async () => {
    const v = await ready(), id = (await v.on("T-103")).id;
    expect(JSON.stringify((await new Visitor().get(`/api/desk?task=${id}`)).body)).not.toContain(id);
    expect((await new Visitor().post("/api/step", { task: id })).status).toBe(410);
  });
  it("does it once when pressed twice at the same moment", async () => {
    const v = await ready(), c = (await v.on("T-103")).changes[0];
    const all = await Promise.all([1, 2, 3].map(() => v.post("/api/decide", { change: c.id, decision: "approve" })));
    expect(all.filter((r) => r.body.done === "Done.")).toHaveLength(1);
    expect(await valueOf(await v.desk(), "SB-2038", "refunded")).toBe("4100");
  });
  it("shows what happens when approval is skipped: three tries, three refusals, all logged", async () => {
    const v = await ready(), d = await v.desk(), n = (await logOf(d)).length, r = await v.post("/api/skip");
    expect(r.body.tries).toHaveLength(3);
    for (const t of r.body.tries) expect(t.refused).toBe(true);
    expect(await recordsOf(d)).toEqual([]);
    expect((await logOf(d)).length).toBe(n + 3);
  });
  it("answers nonsense without falling over", async () => {
    const v = await ready();
    for (const [p, b] of [["/api/decide", {}], ["/api/decide", { change: "x", decision: "approve_all" }], ["/api/start", { ticket: 5 }], ["/api/start", { ticket: "T-999" }], ["/api/step", []], ["/api/ship", { order: "SB-9999" }]] as const) {
      const r = await v.post(p, b); expect(r.status, p).toBeGreaterThanOrEqual(400); expect(r.status, p).toBeLessThan(500); expect(r.body.error, p).toBeTruthy();
    }
    expect((await SELF.fetch(`${SITE}/api/decide`, { method: "POST", headers: { origin: SITE }, body: "{" })).status).toBe(400);
  });
});

describe("limits, in the words a visitor sees", () => {
  it("allows two live tasks a day, and recorded tickets after that", async () => {
    const v = await ready(); await db.prepare("DELETE FROM counters WHERE what = 'neurons'").run();
    for (const t of ["T-101", "T-104"]) expect((await v.run(t, true)).status).toBe(200);
    expect(await v.post("/api/start", { ticket: "T-105", live: true })).toMatchObject({ status: 429, body: { error: expect.stringMatching(/today's 2 live tasks\. They reset in \d+ (h|min) \(00:00 UTC\)\. Recorded tickets still work/) } });
    expect((await v.post("/api/start", { ticket: "T-105" })).status).toBe(200);
  });
  it("runs one task at a time", async () => {
    const v = new Visitor(); await v.post("/api/start", { ticket: "T-101" });
    expect(await v.post("/api/start", { ticket: "T-103" })).toMatchObject({ status: 409, body: { error: expect.stringMatching(/one ticket at a time/) } });
  });
  it("allows ten recorded tasks a day, even across resets", async () => {
    const v = new Visitor();
    for (let i = 0; i < 10; i++) { expect((await v.post("/api/start", { ticket: "T-105" })).status).toBe(200); await v.post("/api/reset"); }
    expect((await v.post("/api/start", { ticket: "T-105" })).status).toBe(429);
  });
  it("pauses live tasks for everyone when the day's budget is gone", async () => {
    await fill("neurons", 1349);
    const v = new Visitor(), r = await v.get("/api/desk");
    expect(r.body.live.paused).toMatch(/Live tasks are paused for today\. They restart in/);
    expect((await v.post("/api/start", { ticket: "T-101", live: true })).status).toBe(429);
    expect((await v.post("/api/start", { ticket: "T-101" })).status).toBe(200);
    await fill("neurons", 0);
  });
  it("turns every decision off when the day's database limit is reached, and pretends nothing is saved", async () => {
    const v = await ready(); await fill("rows", 20_000);
    expect((await v.get("/api/desk")).body.readonly).toBe(true);
    for (const d of ["approve", "reject", "send_back"]) expect((await v.decide("T-103", 0, d)).status).toBe(503);
    expect(await recordsOf(await v.desk())).toEqual([]);
    const w = await new Visitor().get("/api/watch?ticket=T-103");
    expect(w.body.task.changes.length).toBeGreaterThan(1);
    await fill("rows", 0);
  });
  it("counts the rows it writes", async () => {
    await fill("rows", 0); await ready();
    const n = (await db.prepare("SELECT amount FROM counters WHERE what = 'rows' AND period = ?").bind(day()).first<{ amount: number }>())!.amount;
    expect(n).toBeGreaterThan(10);
    await fill("rows", 0);
  });
});

describe("the log and closing a desk", () => {
  it("lists every step, and downloads as CSV or JSON", async () => {
    const v = await ready(); await v.decide("T-103", 0, "approve");
    const { rows } = (await v.get("/api/log")).body;
    for (const r of rows) expect(typeof r.detail, r.sentence).toBe("object");
    expect(rows[0].seq).toBeGreaterThan(rows.at(-1).seq);
    expect(rows.some((l: { sentence: string }) => /^Approved: Refund/.test(l.sentence))).toBe(true);
    const csv = await v.get("/api/log?format=csv");
    expect(csv.headers.get("content-type")).toMatch(/text\/csv/);
    expect(String(csv.body).split("\n").length).toBeGreaterThan(rows.length);
    expect((await v.get("/api/log?format=json")).headers.get("content-disposition")).toMatch(/\.json/);
  });
  it("can't hide a formula in a downloaded cell", async () => {
    const v = new Visitor(); await v.post("/api/own", { customer: "C-06", body: "Hello there" });
    await db.prepare("INSERT INTO log (desk, time_utc, who, what, sentence) VALUES (?, ?, 'staff', 'x', '=HYPERLINK(1)')").bind(await v.desk(), now()).run();
    expect(String((await v.get("/api/log?format=csv")).body)).toContain("\"'=HYPERLINK(1)\"");
  });
  it("deletes every row of a closed desk, and leaves live ones alone", async () => {
    const a = await ready(), b = await ready(), da = await a.desk(), dbb = await b.desk();
    await a.decide("T-103", 0, "approve"); await a.post("/api/own", { customer: "C-06", body: "Hello there" });
    await a.post("/api/reset");
    for (let i = 0; i < 60 && (await db.prepare("SELECT 1 FROM desks WHERE id = ?").bind(da).first()); i++) await new Visitor().post("/api/start", { ticket: "T-105" });
    for (const t of ["desks:id", "tasks:desk", "changes:desk", "records:desk", "log:desk", "own_tickets:desk", "connections:desk"]) {
      const [table, col] = t.split(":");
      expect((await db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${col} = ?`).bind(da).first<{ n: number }>())!.n, table).toBe(0);
    }
    expect((await db.prepare("SELECT COUNT(*) AS n FROM change_writes WHERE change_id NOT IN (SELECT id FROM changes)").first<{ n: number }>())!.n).toBe(0);
    expect((await b.on("T-103")).state).toBe("waiting");
    expect(dbb).not.toBe("");
  });
});

describe("found while trying to break it", () => {
  const OWN = { customer: "C-06", body: "FAIL please" };
  it("counts a visitor by address, so another browser name doesn't start the limits again", async () => {
    await fill("neurons", 0); const ip = `198.51.100.${Math.floor(Math.random() * 250)}-a`, codes: number[] = [];
    for (let i = 0; i < 3; i++) { const v = new Visitor(); v.ip = ip; codes.push((await v.post("/api/start", { ticket: "T-105", live: true }, { "user-agent": `browser ${i}` })).status); }
    expect(codes).toEqual([200, 200, 429]);
  });
  it("gives each visitor a share of the day's database writes, so one can't switch approvals off for the others", async () => {
    await fill("rows", 0); const v = await ready(), w = await ready(); let n = 0, r = await v.post("/api/skip");
    await db.prepare("UPDATE counters SET amount = 1485 WHERE what = 'rows' AND who = (SELECT opened_by FROM desks WHERE id = ?)").bind(await v.desk()).run();
    for (; r.status === 200 && n < 20; n++) r = await v.post("/api/skip");
    expect(r).toMatchObject({ status: 429, body: { error: expect.stringMatching(/your share of today's demo.*restart in/i), readonly: true } });
    const lines = (await logOf(await v.desk())).length;
    for (let i = 0; i < 5; i++) await v.post("/api/decide", {}, { origin: "https://evil.example" });
    expect((await logOf(await v.desk())).length).toBe(lines); // refused, and no longer written down
    const key = (await w.post("/api/key")).body.key; await app(key); expect((await w.decide("T-103", 0, "approve")).status).toBe(200);
  });
  it("counts what an app writes to the visitor who opened the desk", async () => {
    await fill("rows", 0); const v = await ready(), c = await app((await v.post("/api/key")).body.key), who = (await db.prepare("SELECT opened_by AS k FROM desks WHERE id = ?").bind(await v.desk()).first<{ k: string }>())!.k;
    const n = async () => (await db.prepare("SELECT amount FROM counters WHERE what = 'rows' AND who = ?").bind(who).first<{ amount: number }>())!.amount, before = await n();
    await c.callTool({ name: "list_tickets", arguments: {} }); expect(await n()).toBeGreaterThan(before);
    await db.prepare("UPDATE counters SET amount = 1500 WHERE what = 'rows' AND who = ?").bind(who).run();
    expect(said(await c.callTool({ name: "list_tickets", arguments: {} }))).toMatch(/limit for today/);
  });
  it("lets a ticket run again when the run failed and nothing was changed, and gives the live task back", async () => {
    await fill("neurons", 0); const v = new Visitor(); await v.post("/api/own", OWN);
    const id = (await v.on("T-201")).id; for (let i = 0; i < 3; i++) await v.post("/api/step", { task: id });
    expect(await v.on("T-201")).toMatchObject({ state: "paused", stopReason: "model" }); expect((await v.get("/api/desk")).body.live.left).toBe(1);
    await v.post("/api/close", { task: id });
    expect(await v.on("T-201")).toMatchObject({ state: "left", again: true }); expect((await v.get("/api/desk")).body.live.left).toBe(2);
    expect((await v.post("/api/start", { ticket: "T-201", live: true })).status).toBe(200);
  });
  it("doesn't run a ticket again once one of its changes was made", async () => {
    const v = await ready("T-101"); await v.decide("T-101", 0, "approve");
    await db.prepare("UPDATE tasks SET state = 'left', stop_reason = 'failed' WHERE desk = ? AND about = 'T-101'").bind(await v.desk()).run();
    expect(await v.on("T-101")).toMatchObject({ again: false }); expect((await v.post("/api/start", { ticket: "T-101" })).status).toBe(409);
  });
  it("shows money first, then the rest, then the reply", async () => {
    const v = new Visitor(); await v.run("T-106");
    expect((await v.on("T-106")).changes.map((c: { say: string }) => c.say.split(" ")[0])).toEqual(["Refund", "Credit", "Deliver", "Reply"]);
  });
  it("writes a visitor's own ticket only for cafés with no recorded ticket, so no recorded reply can become untrue", async () => {
    const { OWN_CAFES } = await import("../../src/api.ts"), { TICKETS, READY } = await import("../../src/shop/data.ts");
    expect(TICKETS.filter((t) => READY.includes(t.id) && OWN_CAFES.includes(t.customer))).toEqual([]);
    expect((await new Visitor().post("/api/own", { customer: "C-01", body: "Hello there" })).status).toBe(400);
  });
  it("really presses Approve with an app's access when asked to try skipping", async () => {
    const v = await ready(), r = await v.post("/api/skip"), l = (await logOf(await v.desk())).filter((x) => x.what === "decision_refused").at(-1)!;
    expect(r.body.tries.every((t: { refused: boolean }) => t.refused)).toBe(true);
    expect(JSON.parse(String(l.detail)).tried).toMatchObject({ path: "decide", body: expect.stringContaining((await v.on("T-103")).changes[0].id) }); expect(l.who_detail).toBe("Test");
  });
  it("logs a limit once an hour", async () => {
    const v = new Visitor(); for (let i = 0; i < 10; i++) { await v.post("/api/start", { ticket: "T-105" }); if (i < 9) await v.post("/api/reset"); }
    for (let i = 0; i < 3; i++) await db.prepare("UPDATE tasks SET state = 'left', stop_reason = 'failed' WHERE desk = ?").bind(await v.desk()).run().then(() => v.post("/api/start", { ticket: "T-105" }));
    expect((await logOf(await v.desk())).filter((l) => l.what === "refused_limit")).toHaveLength(1);
  });
  it("marks a shipped order in the records", async () => {
    const v = new Visitor(); await v.post("/api/ship", { order: "SB-2050" });
    expect((await v.get("/api/desk")).body.records.find((r: { id: string }) => r.id === "SB-2050")).toMatchObject({ state: "Shipped today", shippedAt: expect.any(Number) });
  });
});

describe("found by the last review", () => {
  const OWN = { customer: "C-06", body: "FAIL please" };
  const rowsOf = async (v: Visitor) => (await db.prepare("SELECT amount FROM counters WHERE what = 'rows' AND who = (SELECT opened_by FROM desks WHERE id = ?)").bind(await v.desk()).first<{ amount: number }>())?.amount ?? 0;
  const fails = async (v: Visitor, id: string) => { for (let i = 0; i < 3; i++) await v.post("/api/step", { task: id }); };
  it.each([["the newest version", false], ["an app's default settings", true]])("counts what an app writes: %s", async (_, older) => {
    await fill("rows", 0); const v = await ready(), c = await app((await v.post("/api/key")).body.key, older as boolean), before = await rowsOf(v);
    for (let i = 0; i < 5; i++) await c.callTool({ name: "list_tickets", arguments: {} });
    expect(await rowsOf(v) - before).toBeGreaterThan(20);
  });
  it("gives a failed live task back once, however many tabs close it", async () => {
    await fill("neurons", 0); const v = new Visitor(); await v.post("/api/own", OWN); const id = (await v.on("T-201")).id; await fails(v, id);
    await db.prepare("UPDATE counters SET amount = 2 WHERE what = 'live_tasks' AND who = (SELECT opened_by FROM desks WHERE id = ?)").bind(await v.desk()).run();
    await Promise.all([1, 2, 3].map(() => v.post("/api/close", { task: id }))); expect((await v.get("/api/desk")).body.live.left).toBe(1);
  });
  it("gives one failed live task a day back, so failing on purpose can't use up everyone's budget", async () => {
    await fill("neurons", 0); const v = new Visitor(); let r = await v.post("/api/own", OWN), n = 1; await fails(v, (await v.on("T-201")).id);
    for (; n < 8; n++) { r = await v.post("/api/again", { task: (await v.on("T-201")).id }); if (r.status !== 200) break; await fails(v, (await v.on("T-201")).id); }
    expect([n, r.status]).toEqual([3, 429]); expect(await v.on("T-201")).toMatchObject({ state: "paused" }); // two a day, and one more for the one that failed
  });
  it("keeps a paused run open when it can't start again yet", async () => {
    await fill("neurons", 0); const v = new Visitor(); await v.post("/api/own", OWN); const id = (await v.on("T-201")).id; await fails(v, id); await v.post("/api/start", { ticket: "T-105" });
    expect((await v.post("/api/again", { task: id })).status).toBe(409); expect(await v.on("T-201")).toMatchObject({ id, state: "paused" });
    const other = (await v.on("T-105")).id; for (let i = 0; i < 25 && (await v.on("T-105")).state === "working"; i++) await v.post("/api/step", { task: other });
    await fill("neurons", 1e6); expect((await v.post("/api/again", { task: id })).status).toBe(429); expect(await v.on("T-201")).toMatchObject({ id, state: "paused" }); await fill("neurons", 0);
  });
  it("an app that prepares a sent-back change again leads to one refund and a finished ticket", async () => {
    await fill("rows", 0); const v = new Visitor(); await v.get("/api/desk"); const c = await app((await v.post("/api/key")).body.key), use = async (name: string, args: object) => JSON.parse(said(await c.callTool({ name, arguments: args as Record<string, unknown> })));
    const { task_id } = await use("start_task", { ticket_id: "T-103" }), refund = { task_id, order_id: "SB-2038", items: [{ item: "12 oz cups, case", quantity: 1 }], reason: "damaged", why: "Crushed.", customer_words: "arrived crushed" }, reply = { task_id, message: "Hi Imke, we've refunded US$41.00.\nSaucerby Café Supply", then: "close" };
    await use("propose_refund", refund); await use("propose_address_change", { task_id, order_id: "SB-2052", new_address: "9 Tanner's Steps", why: "Asked.", customer_words: "" }); await use("propose_reply", reply);
    await v.decide("T-103", 0, "send_back", "Say which case"); await use("propose_refund", refund); await use("propose_reply", reply);
    expect((await v.on("T-103")).changes.find((x: { state: string }) => x.state === "sent_back")).toMatchObject({ replaced: true });
    for (let i = 0; i < 3; i++) expect((await v.decide("T-103", 0, "approve")).status).toBe(200);
    expect(await v.on("T-103")).toMatchObject({ state: "finished", round: 1 });
  });
  it("keeps a full step under the free plan's queries, with other tickets gone quiet", async () => {
    await fill("rows", 0); const v = new Visitor(); await v.post("/api/start", { ticket: "T-106" }); const d = await v.desk(), c = await app((await v.post("/api/key")).body.key);
    for (const t of ["T-107", "T-108", "T-109"]) await c.callTool({ name: "start_task", arguments: { ticket_id: t } });
    await db.prepare("UPDATE tasks SET last_step = last_step - 3600 WHERE desk = ? AND started_by = 'app'").bind(d).run();
    const r = await v.post("/api/step", { task: (await v.on("T-106")).id }); expect(r.status).toBe(200);
    await db.prepare("UPDATE tasks SET state = 'working', last_step = last_step - 3600 WHERE desk = ? AND started_by = 'app'").bind(d).run();
    const states = (x: typeof r) => x.body.tasks.filter((t: { startedBy: string }) => t.startedBy === "app").map((t: { state: string }) => t.state), task = (await db.prepare("SELECT id FROM tasks WHERE desk = ? AND about = 'T-106'").bind(d).first<{ id: string }>())!.id;
    expect(states(await v.post("/api/step", { task }))).toEqual(["working", "working", "working"]); // paused when the page next looks, not inside the agent's step
    expect((await v.get("/api/desk")).body.tasks.filter((t: { startedBy: string }) => t.startedBy === "app").map((t: { state: string }) => t.state)).toEqual(["paused", "paused", "paused"]);
  });
  it("counts a desk used on a later day, or from another place, to its visitor now", async () => {
    const v = await ready(), d = await v.desk(); await db.prepare("UPDATE desks SET opened_by = 'yesterday' WHERE id = ?").bind(d).run(); await v.get("/api/desk");
    expect((await db.prepare("SELECT opened_by AS k FROM desks WHERE id = ?").bind(d).first<{ k: string }>())!.k).toMatch(/^[0-9a-f]{32}$/);
  });
});
