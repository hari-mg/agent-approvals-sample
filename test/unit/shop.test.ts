// The shop's data must add up, and match the drawing the page was built from (not in the public copy).
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CUSTOMERS, INVOICES, ITEMS, ORDERS, READY, RULES, TICKETS } from "../../src/shop/data.ts";
import { billed, count, itemOf, money, openShop, paid, short } from "../../src/shop/shop.ts";

const at = Date.parse("2026-12-22T10:00:00Z") / 1000, shop = openShop(at);
const PUBLIC = existsSync("PUBLIC-COPY.txt"), drawn = new Function(`${PUBLIC ? "const T = {}, R = {}, CAFES = []" : readFileSync("design/desk/content.js", "utf8")}; return { T, R, CAFES };`)() as { T: Record<string, { title: string; brief: string; cafe: string; who: string; msg: string }>; R: Record<string, [string, string, string, string, string, [string, string, string][]]>; CAFES: string[][] };

describe("shop data", () => {
  it("has the right amounts, and ids used once", () => {
    expect([CUSTOMERS.length, ORDERS.length, INVOICES.length, TICKETS.length, READY.length]).toEqual([12, 40, 25, 14, 6]);
    for (const list of [CUSTOMERS, ORDERS, INVOICES, TICKETS]) expect(new Set(list.map((x) => x.id)).size).toBe(list.length);
    expect(RULES.length).toBeGreaterThan(4);
  });
  it("has no loose ends: every line, customer and order named exists", () => {
    for (const o of ORDERS) { expect(shop.customer(o.customer)).toBeTruthy(); for (const l of o.lines) expect(ITEMS[l.item]).toBeTruthy(); expect(new Set(o.lines.map((l) => l.item)).size).toBe(o.lines.length); }
    for (const t of TICKETS) for (const [id] of t.body.matchAll(/SB-(I-)?\d+/g)) expect((shop.order(id) ?? shop.invoice(id))?.customer, `${t.id} ${id}`).toBe(t.customer);
  });
  it.skipIf(PUBLIC)("matches the drawing, record by record", () => {
    for (const [id, [kind, cafe, , field, value, lines]] of Object.entries(drawn.R)) {
      const o = shop.order(id), i = shop.invoice(id), rec = (o ?? i)!;
      expect(shop.customer(rec.customer)!.name).toBe(cafe);
      expect(kind === "Order" ? o!.lines.map((l) => [itemOf(l.item).name, String(l.quantity), ((l.quantity * itemOf(l.item).price) / 100).toFixed(2)]) : i!.lines.map((l) => [itemOf(l.item).name, String(l.billed), ((l.billed * itemOf(l.item).price) / 100).toFixed(2)]), id).toEqual(lines);
      expect(field === "Invoice total" ? money(billed(i!)) : field === "Refunded" ? money(Number(shop.shipped("order", id, "refunded"))) : shop.shipped("order", id, "address"), id).toBe(value);
    }
    for (const [id, t] of Object.entries(drawn.T)) { const mine = shop.ticket(id)!, c = shop.customer(mine.customer)!; expect({ title: mine.title, brief: mine.brief, msg: mine.body, cafe: c.name, who: c.contact }).toEqual({ title: t.title, brief: t.brief, msg: t.msg, cafe: t.cafe, who: t.who }); }
    for (const [name, contact, address] of drawn.CAFES) expect(CUSTOMERS.find((c) => c.name === name)).toMatchObject({ contact, address });
  });
  it("keeps the ready tickets on their own orders, so none disturbs another", () => {
    const ids = READY.flatMap((t) => [...new Set([...shop.ticket(t)!.body.matchAll(/SB-(I-)?\d+/g)].map((m) => m[0]))]);
    expect(new Set(ids).size).toBe(ids.length);
  });
  it("knows what is short, shipped and delivered", () => {
    expect([short(shop.invoice("SB-I-311")!), short(shop.invoice("SB-I-318")!), short(shop.invoice("SB-I-316")!)]).toEqual([1850, 2600, 0]);
    expect(paid(shop.order("SB-2029")!)).toBe(27000);
    expect(["SB-2047", "SB-2050", "SB-2045", "SB-2038"].map((o) => shop.shipped("order", o, "state"))).toEqual(["packing", "packing", "shipped", "delivered"]);
    expect(shop.day(6)).toBe("Monday 28 December");
    expect(shop.shipped("order", "SB-9999", "refunded")).toBeNull();
    expect([count(1, "case"), count(2, "box"), count(13, "bag")]).toEqual(["one case", "two boxes", "13 bags"]);
  });
});
