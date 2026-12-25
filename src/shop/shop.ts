// The shop as one desk sees it: the data above, dated from the day the desk opened, plus tickets this visitor wrote.
import { CUSTOMERS, INVOICES, ITEMS, ORDERS, TICKETS, type Customer, type Invoice, type Item, type Order, type Ticket } from "./data.ts";

export const money = (cents: number): string => `US$${(cents / 100).toFixed(2)}`;
const WORDS = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
/** "one case", "three boxes" */
export const count = (n: number, unit: string): string => `${WORDS[n] ?? n} ${n === 1 ? unit : unit === "box" ? "boxes" : `${unit}s`}`;
export const itemOf = (key: string): Item => ITEMS[key]!;

export interface Shop {
  customer(id: string): Customer | undefined;
  order(id: string): Order | undefined;
  invoice(id: string): Invoice | undefined;
  ticket(id: string): Ticket | undefined;
  tickets: Ticket[]; orders: Order[]; invoices: Invoice[]; customers: Customer[];
  /** What a field holds before anything on this desk changed. Null when there is no such field. */
  shipped(kind: string, rec: string, field: string): string | null;
  /** "Monday 28 December", for a day offset. */
  day(offset: number): string;
  /** Days since the order was delivered; negative if it hasn't been. */
  sinceDelivery(o: Order): number;
}
const byId = <T extends { id: string }>(list: T[]) => { const m = new Map(list.map((x) => [x.id, x])); return (id: string) => m.get(id); };
const find = { customer: byId(CUSTOMERS), order: byId(ORDERS), invoice: byId(INVOICES), ticket: byId(TICKETS) };
export const arrives = (o: Order): number => o.ships + 2;

export function openShop(openedAt: number, own: Ticket[] = []): Shop {
  const mine = byId(own);
  const ticket = (id: string) => mine(id) ?? find.ticket(id);
  const day = (offset: number) => new Date((openedAt + offset * 86_400) * 1000).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).replace(",", "");
  return {
    ...find, ticket, tickets: [...TICKETS, ...own], orders: ORDERS, invoices: INVOICES, customers: CUSTOMERS, day,
    sinceDelivery: (o) => -arrives(o),
    shipped(kind, rec, field) {
      if (kind === "order") {
        const o = find.order(rec);
        if (!o) return null;
        if (field === "state") return arrives(o) <= 0 ? "delivered" : o.ships < 0 ? "shipped" : "packing";
        if (field === "address") return find.customer(o.customer)!.address;
        if (field === "refunded") return "0";
        if (field === "refunded_lines") return "{}";
      }
      if (kind === "invoice" && field === "credited") return find.invoice(rec) ? "0" : null;
      if (kind === "ticket" && field === "state") return ticket(rec) ? "open" : null;
      return null;
    },
  };
}
export const paid = (o: Order): number => o.lines.reduce((s, l) => s + l.quantity * itemOf(l.item).price, 0);
export const billed = (i: Invoice): number => i.lines.reduce((s, l) => s + l.billed * itemOf(l.item).price, 0);
/** What was billed but never delivered. */
export const short = (i: Invoice): number => i.lines.reduce((s, l) => s + Math.max(0, l.billed - l.delivered) * itemOf(l.item).price, 0);
