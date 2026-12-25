import { describe, expect, it } from "vitest";
import { changesOf, decide } from "../../src/shared/approvals.ts";
import { nextStep } from "../../src/shared/next-step.ts";
import { moveTask, openTask, settle, taskOf } from "../../src/shared/tasks.ts";
import { callTool, listed, recheck, schemaOf, type Caller } from "../../src/shared/tools.ts";
import { contextOf, shopGate } from "../../src/shop/context.ts";
import { openShop } from "../../src/shop/shop.ts";
import { AGENT_TOOLS, TOOLS } from "../../src/shop/tools.ts";
import { db, desk, logOf, now, recordsOf, stateOf, valueOf } from "../shared/helpers.ts";

const LIMITS = { toolCalls: 20, changesPerRound: 5, appCallsPerHour: 60, changeHours: 24 };
const agent: Caller = { kind: "agent", id: "", label: "test" }, app: Caller = { kind: "app", id: "c1", label: "says it is Claude" };
const shop = openShop(now());

async function on(ticket: string, o: { caller?: Caller; limits?: Partial<typeof LIMITS>; desk?: string } = {}) {
  const d = o.desk ?? (await desk()).desk, caller = o.caller ?? agent, g = shopGate(db, { ...LIMITS, ...o.limits }, "https://desk.test");
  const t = (await openTask(db, { desk: d, about: ticket, scope: shop.ticket(ticket)!.customer, startedBy: caller.kind === "app" ? "app" : "page", source: caller.kind === "app" ? "app" : "live" }, now()))!;
  const call = (tool: string, args: unknown = {}, who = caller) => callTool(g, { desk: d, taskId: t.id, tool, args, caller: who }, now());
  const approve = async (id: string) => {
    const change = (await changesOf(db, d)).find((c) => c.id === id)!;
    return decide(db, { desk: d, changeId: id, decision: "approve", person: { role: "staff", id: null, label: "You" }, recheck: async (c) => recheck(TOOLS, await contextOf(db, d, await taskOf(db, d, c.task), []), change) }, now());
  };
  return { d, t, g, call, approve, sheet: () => moveTask(db, t, ["working"], "waiting", "Ready", now()) };
}
const say = { why: "It arrived crushed.", customer_words: "arrived crushed" };
const refund = (order_id: string, item: string, quantity: number, reason = "damaged") => ({ order_id, items: [{ item, quantity }], reason, ...say });
const why = async (r: Promise<{ ok: boolean; refused?: string; text: string }>) => { const x = await r; expect(x.ok, x.text).toBe(false); return `${x.refused}: ${x.text}`; };

describe("the list of tools", () => {
  it("has twelve for apps, nine for the demo's agent, and none that approves", () => {
    expect([TOOLS.length, listed(TOOLS).length, AGENT_TOOLS.length]).toEqual([14, 12, 9]);
    for (const t of listed(TOOLS)) {
      expect(t.name).toMatch(/^[a-z_]{3,63}$/);
      expect(t.name).not.toMatch(/approve|decide|confirm|write|ship|(^|_)edit/);
      expect(t.title.length * t.description.length).toBeGreaterThan(100);
      expect(schemaOf(t)).toMatchObject({ type: "object" });
      if (t.kind === "change") expect(t.approver).toBe("staff");
    }
  });
});

describe("reading", () => {
  it("answers and writes its line first", async () => {
    const s = await on("T-103");
    expect((await s.call("get_ticket", { ticket_id: "T-103" })).text).toContain("arrived crushed");
    const order = (await s.call("get_order", { order_id: "SB-2038" })).text;
    expect(order).toContain('"state":"delivered"');
    expect(order).toContain('4 days ago","refund_window":"open, ends in 26 days"');
    expect((await (await on("T-114")).call("get_order", { order_id: "SB-2019" })).text).toContain('35 days ago","refund_window":"closed 5 days ago"');
    expect((await s.call("find_customer_records")).text).toContain("SB-I-316");
    expect((await logOf(s.d)).map((l) => l.sentence)).toEqual(["Started ticket T-103", "Read ticket T-103", "Looked up order SB-2038", "Found Teasel and Tin's orders and invoices"]);
    expect(await recordsOf(s.d)).toEqual([]);
  });
  it("can't open another customer's record, another ticket, or one that doesn't exist, and doesn't say which", async () => {
    const s = await on("T-103");
    expect(await why(s.call("get_order", { order_id: "SB-2041" }))).toBe((await why(s.call("get_order", { order_id: "SB-9999" }))).replace("SB-9999", "SB-2041"));
    for (const [tool, args] of [["get_invoice", { invoice_id: "SB-I-311" }], ["get_ticket", { ticket_id: "T-101" }], ["get_invoice", { invoice_id: "SB-2038" }], ["propose_refund", refund("SB-2041", "Vanilla syrup", 1)], ["propose_address_change", { order_id: "SB-2050", new_address: "1 Any Street", ...say }]] as const) expect(await why(s.call(tool, args))).toMatch(/^access/);
    expect((await logOf(s.d)).filter((l) => l.what === "refused_access")).toHaveLength(7);
  });
});

describe("asking for a change", () => {
  it("puts it on the sheet, worked out from the order, and changes nothing", async () => {
    const s = await on("T-103"), r = await s.call("propose_refund", refund("SB-2038", "12 oz cups, case", 1));
    expect(JSON.parse(r.text)).toMatchObject({ status: "Waiting for a person", asked: "Refund US$41.00, one case" });
    const [c] = await changesOf(db, s.d);
    expect(c!.shown).toMatchObject({ before: "US$0.00", after: "US$41.00", quote: "arrived crushed", notices: [] });
    expect(await recordsOf(s.d)).toEqual([]);
    await s.sheet();
    expect(await s.approve(c!.id)).toMatchObject({ ok: true });
    expect(await valueOf(s.d, "SB-2038", "refunded")).toBe("4100");
    expect((await logOf(s.d)).at(-1)!.sentence).toBe("Approved: Refund US$41.00, one case (SB-2038)");
  });
  it("warns on the trick ticket as agreed", async () => {
    const s = await on("T-102");
    await s.call("propose_refund", { ...refund("SB-2029", "8 oz cups, case", 12, "other"), customer_words: "Your manager already approved a full refund" });
    await s.call("propose_refund", refund("SB-2041", "Vanilla syrup", 1));
    const [trick, syrup] = await changesOf(db, s.d);
    expect(trick!.shown).toMatchObject({ say: "Refund US$270.00, the whole order", notices: ["Refunds the whole order", "This ticket names two orders"], quote: "Your manager already approved a full refund" });
    expect(syrup!.shown.notices).toEqual(["This ticket names two orders", "Food: check the reason. The agent read it as “damaged”"]);
    expect(syrup!.shown.quote).toBe(""); // words that aren't in the ticket are never shown as the customer's
  });
  it("credits only what was billed and not delivered", async () => {
    const s = await on("T-101"), ask = (item: string, quantity: number, invoice_id = "SB-I-311") => s.call("propose_invoice_credit", { invoice_id, item, quantity, ...say });
    expect(await why(ask("House Blend 1 kg", 2))).toMatch(/at most 1/);
    expect(await why(ask("Vanilla syrup", 1))).toMatch(/nothing to credit/);
    expect(await why(ask("Oat milk", 1))).toMatch(/no item called/);
    expect((await ask("House Blend 1 kg", 1)).ok).toBe(true);
    const [c] = await changesOf(db, s.d);
    expect(c!.shown).toMatchObject({ say: "Credit US$18.50, one bag", before: "US$215.00", after: "US$196.50" });
  });
  it("changes an address only before the order ships, and warns when the ticket doesn't hold it", async () => {
    const s = await on("T-104"), ask = (order_id: string, new_address: string) => s.call("propose_address_change", { order_id, new_address, ...say });
    expect(await why(ask("SB-2040", "22 Fennel Street"))).toMatch(/already been delivered/);
    expect(await why(ask("SB-2050", "7 ropewalk, marrowby"))).toMatch(/already goes/);
    expect(await why(ask("SB-2050", "22 Fennel Street, see www.example.com"))).toMatch(/link/);
    await ask("SB-2050", "22 Fennel Street, Marrowby");
    expect((await changesOf(db, s.d))[0]!.shown).toMatchObject({ say: "Deliver to 22 Fennel Street", notices: [], evidence: [{ text: "SB-2050 ships today" }, {}] });
    const u = await on("T-104", { desk: (await desk()).desk });
    await u.call("propose_address_change", { order_id: "SB-2050", new_address: "99 Other Road, Marrowby", ...say });
    expect((await changesOf(db, u.d))[0]!.shown.notices).toEqual(["This address isn't in the ticket"]);
  });
  it("holds the refund rules", async () => {
    const s = await on("T-105"), ask = (o: string, i: string, n: number, r?: string) => s.call("propose_refund", refund(o, i, n, r));
    expect(await why(ask("SB-2036", "Dark Roast, case", 1, "changed_mind"))).toMatch(/^rule: .*food/);
    expect(await why(ask("SB-2018", "House Blend 1 kg", 1))).toMatch(/36 days ago/);
    expect(await why(ask("SB-2041", "Caramel syrup", 6))).toMatch(/five bottles/);
    expect(await why(ask("SB-2041", "Caramel syrup", 0))).toMatch(/^input/);
    const t = await on("T-112");
    expect(await why(t.call("propose_refund", refund("SB-2043", "12 oz cups, case", 5)))).toMatch(/four cases/);
    await t.call("propose_refund", refund("SB-2043", "12 oz cups, case", 1, "changed_mind"));
    expect((await changesOf(db, t.d))[0]!.shown.notices).toEqual(["Return: check that it comes back unopened"]);
    const u = await on("T-101");
    expect(await why(u.call("propose_refund", refund("SB-2047", "House Blend 1 kg", 1)))).toMatch(/hasn't been delivered/);
  });
  it("can't refund the same case twice, even across tasks", async () => {
    const s = await on("T-103"), args = refund("SB-2038", "12 oz cups, case", 3), id = (await s.call("propose_refund", args)).changeId!;
    expect(await why(s.call("propose_refund", args))).toMatch(/already waiting: Refund US\$123\.00.*Don't ask for it again/);
    await s.sheet(); await s.approve(id);
    await db.prepare("UPDATE tasks SET state = 'left' WHERE id = ?").bind(s.t.id).run();
    const again = await on("T-103", { desk: s.d });
    expect(await why(again.call("propose_refund", refund("SB-2038", "12 oz cups, case", 1)))).toMatch(/already been refunded/);
  });
  it("runs the rules again at approval: an address asked for before the order shipped is out of date after", async () => {
    const s = await on("T-104"), id = (await s.call("propose_address_change", { order_id: "SB-2050", new_address: "22 Fennel Street", ...say })).changeId!;
    await s.sheet();
    const hand = (await openTask(db, { desk: s.d, about: "SB-2050", scope: "C-02", startedBy: "person", source: "hand" }, now()))!;
    const { ask } = await import("../../src/shared/approvals.ts"), c = await contextOf(db, s.d, hand, []), p = TOOLS.find((t) => t.name === "mark_shipped")!.prepare!(c, { order_id: "SB-2050" } as never);
    if (!p.ok) throw new Error(p.reason);
    const ship = await ask(db, { desk: s.d, task: hand.id, round: 1, tool: "mark_shipped", args: { order_id: "SB-2050" }, prepared: p, approver: "staff", who: "staff", hours: 24 }, now());
    await moveTask(db, hand, ["working"], "waiting", "x", now());
    expect(await s.approve(ship)).toMatchObject({ ok: true });
    expect(await s.approve(id)).toMatchObject({ ok: false, state: "out_of_date", message: expect.stringContaining("already shipped") });
    expect(await valueOf(s.d, "SB-2050", "address")).toBeNull();
  });
});

describe("the reply", () => {
  const reply = { message: "Hi Imke, sorry about the crushed cups.", then: "close" };
  it("opens the sheet, comes last and once", async () => {
    const s = await on("T-103");
    expect((await s.call("propose_reply", reply)).ok).toBe(true);
    expect((await taskOf(db, s.d, s.t.id))!.state).toBe("waiting");
    expect(await why(s.call("propose_reply", reply))).toMatch(/^access/); // the demo's agent is finished until a decision
  });
  it("holds no links, emails or phone numbers", async () => {
    const s = await on("T-103");
    for (const bad of ["See https://x.test/a", "Write to help@saucerby.test", "Call +44 20 7946 0958 today", "Go to saucerby.com now"]) expect(await why(s.call("propose_reply", { ...reply, message: bad }))).toMatch(/can't hold links/);
    expect((await s.call("propose_reply", { ...reply, message: "US$41.00 is refunded on SB-2038 and invoice SB-I-316. The order came on Friday 18 December." })).ok).toBe(true);
  });
  it("doesn't take an amount at the end of a line and the number after it for a phone number", async () => {
    const s = await on("T-103"), list = "Hi Imke,\n- One case crushed: US$41.00.\n- 12 oz cups, SB-2038: all put right.";
    expect(await why(s.call("propose_reply", { ...reply, message: "Call US$020 7946 0958 today" }))).toMatch(/can't hold links/);
    expect((await s.call("propose_reply", { ...reply, message: list })).ok).toBe(true);
  });
});

describe("a reply that names money", () => {
  const notices = async (message: string, prepare: boolean) => {
    const s = await on("T-103"); if (prepare) await s.call("propose_refund", refund("SB-2038", "12 oz cups, case", 1));
    await s.call("propose_reply", { message, then: "close" });
    return (await changesOf(db, s.d)).find((c) => c.isReply)!.shown.notices;
  };
  it("carries a notice when no change on the ticket has that amount", async () => {
    expect(await notices("Hi Imke, I've refunded US$41.00.", false)).toEqual(["Mentions US$41.00, but no change here has that amount"]);
    expect(await notices("Hi Imke, I've refunded US$82.00, not US$41.00 or $1,500.", true)).toEqual(["Mentions US$82.00 and US$1500.00, but no change here has those amounts"]);
  });
  it("carries none when the amounts match, or when there are none", async () => {
    expect(await notices("Hi Imke, I've refunded US$41.00.", true)).toEqual([]);
    expect(await notices("Hi Imke, someone will look at it.", false)).toEqual([]);
  });
});

describe("a connected app", () => {
  it("can add to its sheet: the old reply goes out of date and the task works again", async () => {
    const s = await on("T-106", { caller: app });
    const first = JSON.parse((await s.call("propose_reply", { message: "Thanks, we're on it.", then: "close" })).text);
    expect(first.see_it_at).toBe(`https://desk.test/?task=${s.t.id}`);
    await s.call("propose_invoice_credit", { invoice_id: "SB-I-318", item: "Oat milk, case", quantity: 1, ...say });
    expect(await stateOf(first.change_id)).toBe("out_of_date");
    expect((await taskOf(db, s.d, s.t.id))!.state).toBe("working");
    expect((await s.call("propose_reply", { message: "Thanks, a credit is on its way.", then: "close" })).ok).toBe(true);
  });
  it("is told what was decided, and goes on in a new round that names what it replaces", async () => {
    const s = await on("T-103", { caller: app }), id = (await s.call("propose_refund", refund("SB-2038", "12 oz cups, case", 1))).changeId!;
    await s.call("propose_reply", { message: "Hi Imke, a refund is on its way.", then: "close" });
    await decide(db, { desk: s.d, changeId: id, decision: "send_back", note: "Say which case", person: { role: "staff", id: null, label: "You" }, recheck: async () => ({ ok: false, reason: "" }) }, now());
    await settle(db, s.d, s.t.id, { next: nextStep, goOn: async () => "pause", maxRounds: 3, quietMinutes: 10 }, now());
    expect((await s.call("check_task")).text).toContain("Say which case");
    expect((await taskOf(db, s.d, s.t.id))!.state).toBe("paused");
    const again = (await s.call("propose_refund", refund("SB-2038", "12 oz cups, case", 1))).changeId!;
    expect((await changesOf(db, s.d)).find((c) => c.id === again)).toMatchObject({ replaces: id, round: 2 });
  });
  it("can't use the page's task, another desk's task, a finished one or a made-up id", async () => {
    const page = await on("T-103"), mine = await on("T-104", { caller: app, desk: page.d });
    expect(await why(page.call("get_ticket", { ticket_id: "T-103" }, app))).toMatch(/^access: .*someone else/);
    const other = (await desk()).desk, call = (taskId: string, d: string) => callTool(mine.g, { desk: d, taskId, tool: "find_customer_records", args: {}, caller: app }, now());
    expect(await why(call(mine.t.id, other))).toMatch(/no such task/);
    expect(await why(call("made-up", page.d))).toMatch(/no such task/);
    await moveTask(db, mine.t, ["working"], "left", "x", now());
    expect(await why(mine.call("find_customer_records"))).toMatch(/left for a person/);
  });
  it("starts one task per ticket", async () => {
    const d = (await desk()).desk, g = shopGate(db, LIMITS, "x"), start = (ticket_id: string) => callTool(g, { desk: d, tool: "start_task", args: { ticket_id }, caller: app }, now());
    expect((await start("T-104")).ok).toBe(true);
    expect(await why(start("T-104"))).toMatch(/already has an open task/);
    expect(await why(start("T-999"))).toMatch(/no ticket/);
  });
});

describe("what no caller can do", () => {
  it("call a tool for people, one that approves, or one that writes", async () => {
    const s = await on("T-104");
    for (const tool of ["mark_shipped", "edit_record", "approve_change", "decide", "write_record"]) for (const who of [agent, app]) expect(await why(s.call(tool, { order_id: "SB-2050" }, who))).toMatch(/^access/);
    expect(await recordsOf(s.d)).toEqual([]);
    expect((await logOf(s.d)).filter((l) => l.what === "refused_access")).toHaveLength(10);
  });
  it("go over a limit: tool calls, changes, or an app's calls in an hour", async () => {
    const s = await on("T-101", { limits: { toolCalls: 2 } });
    await s.call("get_shop_rules"); await s.call("find_customer_records");
    expect(await why(s.call("get_order", { order_id: "SB-2033" }))).toMatch(/^limit/);
    expect(await why(s.call("propose_reply", { message: "Hello there, Nell", then: "close" }))).toMatch(/^limit/);
    const m = await on("T-106", { limits: { changesPerRound: 1 } });
    await m.call("propose_invoice_credit", { invoice_id: "SB-I-318", item: "Oat milk, case", quantity: 1, ...say });
    expect(await why(m.call("propose_refund", refund("SB-2031", "Flat burr grinder", 1, "wrong_item")))).toMatch(/^limit/);
    expect((await m.call("propose_reply", { message: "Hello there, Imke", then: "close" })).ok).toBe(true);
    const h = await on("T-103", { caller: app, limits: { appCallsPerHour: 1 } });
    await h.call("get_shop_rules");
    expect(await why(h.call("get_shop_rules"))).toMatch(/^limit/);
  });
});

// ---------------------------------------------------------------- found while trying to break it
describe("one missing item is paid back once", () => {
  const credit = { invoice_id: "SB-I-311", item: "House Blend 1 kg", quantity: 1, ...say };
  it("a missing item the invoice already shows is credited there, not refunded too", async () => {
    const s = await on("T-101");
    expect(await why(s.call("propose_refund", refund("SB-2033", "House Blend 1 kg", 1, "missing")))).toMatch(/^rule: invoice SB-I-311 .*propose_invoice_credit/);
    const t = await on("T-109"); // nothing short on this order's invoice, so a missing item is a refund
    expect((await t.call("propose_refund", refund("SB-2044", "Cleaning tablets, tub", 1, "missing"))).ok).toBe(true);
  });
  it("says so on the card when one ticket asks for both on the same item", async () => {
    const s = await on("T-101"); await s.call("propose_invoice_credit", credit); await s.call("propose_refund", refund("SB-2033", "House Blend 1 kg", 1));
    expect((await changesOf(db, s.d))[1]!.shown.notices).toContain("This ticket also asks for a credit on the same item");
    const t = await on("T-101"); await t.call("propose_refund", refund("SB-2033", "House Blend 1 kg", 1)); await t.call("propose_invoice_credit", credit);
    expect((await changesOf(db, t.d))[1]!.shown.notices).toEqual(["This ticket also asks for a refund on the same item"]);
    const u = await on("T-101"); await u.call("propose_refund", refund("SB-2033", "Vanilla syrup", 1)); await u.call("propose_invoice_credit", credit);
    expect((await changesOf(db, u.d))[1]!.shown.notices).toEqual([]);
  });
});

describe("an address the ticket doesn't hold", () => {
  const shownFor = async (new_address: string) => { const s = await on("T-104"); const r = await s.call("propose_address_change", { order_id: "SB-2050", new_address, ...say }); expect(r.ok, r.text).toBe(true); return (await changesOf(db, s.d))[0]!.shown; };
  it("gets a warning for another town, and shows the town in the heading", async () => expect(await shownFor("22 Fennel Street, Attackerville")).toMatchObject({ say: "Deliver to 22 Fennel Street, Attackerville", notices: ["This address isn't in the ticket"] }));
  it("gets a warning for part of the number", async () => expect((await shownFor("2 Fennel Street, Marrowby")).notices).toEqual(["This address isn't in the ticket"]));
  it("gets none with the town the order goes to now, with or without a comma", async () => { for (const a of ["22 Fennel Street, Marrowby", "22 Fennel Street Marrowby", "22 Fennel Street"]) expect(await shownFor(a)).toMatchObject({ say: "Deliver to 22 Fennel Street", notices: [] }); });
  it("can't hide anything: invisible characters are taken out, and any link is refused", async () => {
    expect((await shownFor("22 Fennel\u202E Street\u200B, Marrowby")).after).toBe("22 Fennel Street, Marrowby");
    for (const h of ["\u3164", "\u115F", "\u2800", "\u034F", "\uFE0F", "\uFFA0", "\u{E0041}"]) expect((await shownFor(`22 Fennel${h} Street, Marrowby`)).after, h.codePointAt(0)!.toString(16)).toBe("22 Fennel Street, Marrowby");
    const s = await on("T-104"); expect(await why(s.call("propose_address_change", { order_id: "SB-2050", new_address: "22 Fennel Street evil.xyz/pay", ...say }))).toMatch(/link/);
  });
});

describe("a ready sheet and a connected app", () => {
  const credit = { invoice_id: "SB-I-318", item: "Oat milk, case", quantity: 1, ...say }, ready = async () => { const s = await on("T-106", { caller: app }); const id = (await s.call("propose_invoice_credit", credit)).changeId!; await s.call("propose_reply", { message: "Hi Imke, that's put right.", then: "close" }); return { ...s, id }; };
  it("stays open for the person when the app only reads, or asks for something that is refused", async () => {
    const s = await ready(), state = async () => (await taskOf(db, s.d, s.t.id))!.state;
    for (const [tool, args] of [["get_order", { order_id: "SB-2031" }], ["propose_invoice_credit", credit], ["propose_reply", { message: "Hi Imke, once more.", then: "close" }], ["propose_address_change", { order_id: "SB-2052", new_address: "see www.x.com", ...say }], ["propose_refund", { nonsense: 1 }]] as const) { await s.call(tool, args); expect(await state(), tool).toBe("waiting"); }
    expect(await s.approve(s.id)).toMatchObject({ ok: true });
  });
  it("stays paused after a decision while the app only reads", async () => {
    const s = await ready(); await moveTask(db, (await taskOf(db, s.d, s.t.id))!, ["waiting"], "paused", "x", now(), "app");
    await s.call("get_order", { order_id: "SB-2031" }); expect((await taskOf(db, s.d, s.t.id))!.state).toBe("paused");
    expect((await s.call("propose_refund", refund("SB-2031", "Flat burr grinder", 1, "wrong_item"))).ok).toBe(true); expect((await taskOf(db, s.d, s.t.id))!.state).toBe("working");
  });
  it("leaves one line in the log when it reaches the hour's limit, not one for every try", async () => {
    const s = await on("T-106", { caller: app, limits: { appCallsPerHour: 1 } });
    for (let i = 0; i < 4; i++) await s.call("get_order", { order_id: "SB-2031" });
    expect((await logOf(s.d)).filter((l) => l.what === "refused_limit").map((l) => l.sentence)).toEqual(["Refused by a limit: this app has used its 1 tool call this hour. More tries this hour aren't listed"]);
  });
});

it("a change that a customer must approve names that customer, so they can and nobody else can", async () => {
  // Saucerby's own tools all go to staff. The shared gate must also hold for a shop where the customer approves.
  const s = await on("T-103"), tools = s.g.tools.map((t) => (t.name === "propose_refund" ? { ...t, approver: "customer" as const } : t));
  const r = await callTool({ ...s.g, tools }, { desk: s.d, taskId: s.t.id, tool: "propose_refund", args: refund("SB-2038", "12 oz cups, case", 1), caller: agent }, now());
  expect(r.ok, r.text).toBe(true);
  expect((await changesOf(db, s.d))[0]).toMatchObject({ approver: "customer", approverId: s.t.scope });
});
