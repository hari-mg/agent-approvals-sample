// What the page shows, as data. Everything here is read; nothing is decided or written.
import { canRunAgain, fullFor, modelName, RECORDINGS, sheetOrder, usdOf, type App } from "./app.ts";
import type { DeskState } from "./desks.ts";
import { tracked } from "./ports/records.ts";
import { changesOf, type Change } from "./shared/approvals.ts";
import { nextStep } from "./shared/next-step.ts";
import { roundOf, tasksOf, type Task } from "./shared/tasks.ts";
import { READY, type Ticket } from "./shop/data.ts";
import { arrives, billed, itemOf, money, openShop, type Shop } from "./shop/shop.ts";
import { TOOLS, type Ctx } from "./shop/tools.ts";

export interface ChangeView extends Omit<Change["shown"], "say"> { id: string; say: string; round: number; state: string; isReply: boolean; note: string; lost: string; expiresAt: number; /** Prepared again since, by a later change on this ticket. */ replaced: boolean }
export interface TaskView {
  id: string; about: string; source: string; state: string; stopReason: string; round: number; startedBy: string; model: string; date: string; neurons: number; usd: number | null; seconds: number;
  createdAt: number; steps: { text: string; round: number }[]; changes: ChangeView[]; noSendBack: string; again: boolean;
}
export interface RecordView { id: string; kind: "Order" | "Invoice"; cafe: string; state: string; field: string; value: string; lines: [string, string, string][]; changed: { was: string; at: number; ticket: string; by: string } | null; shippedAt: number | null }
export interface TicketView { id: string; title: string; brief: string; cafe: string; who: string; body: string; own: boolean; recorded: boolean; records: string[] }

/** The records a ticket is about: the ones it names, and the ones its recorded run asked to change. */
const about = (t: Ticket): string[] => [...(t.body.match(/SB-(I-)?\d+/g) ?? []), ...(RECORDINGS[t.id]?.steps ?? []).flatMap((s) => s.calls).filter((c) => c.name.startsWith("propose_")).flatMap((c) => Object.values(c.arguments as object).filter((v): v is string => typeof v === "string" && /^SB-(I-)?\d+$/.test(v)))];
const ticketView = (shop: Shop, t: Ticket, own: boolean): TicketView => {
  const w = shop.customer(t.customer)!;
  return { id: t.id, title: t.title, brief: t.brief, cafe: w.name, who: w.contact, body: t.body, own, recorded: Boolean(RECORDINGS[t.id]), records: [...new Set(about(t))].filter((r) => (shop.order(r) ?? shop.invoice(r))?.customer === t.customer) };
};
const changeView = (c: Change, lost = "", replaced = false): ChangeView => ({ ...c.shown, id: c.id, round: c.round, state: c.state, isReply: c.isReply, note: c.note, lost, expiresAt: c.expiresAt, replaced });

type Moved = { value: string; at: number; ticket: string; by: string; hand: boolean };
function recordViews(shop: Shop, moved: Map<string, Moved>): RecordView[] {
  const val = (kind: string, id: string, field: string) => moved.get(`${kind}/${id}/${field}`)?.value ?? shop.shipped(kind, id, field)!;
  const changed = (kind: string, id: string, field: string, was: string) => { const m = moved.get(`${kind}/${id}/${field}`); return m ? { was, at: m.at, ticket: m.hand ? "" : m.ticket, by: m.by } : null; };
  const cafe = (c: string) => shop.customer(c)!.name;
  return [
    ...shop.orders.map((o): RecordView => {
      const state = val("order", o.id, "state"), sent = moved.has(`order/${o.id}/state`), toShip = state !== "delivered";
      return { id: o.id, kind: "Order", cafe: cafe(o.customer), state: state === "delivered" ? `Delivered ${shop.day(arrives(o))}` : state === "shipped" ? (sent ? "Shipped today" : `Shipped ${shop.day(o.ships)}`) : o.ships === 0 ? "Ships today" : `Ships ${shop.day(o.ships)}`,
        field: toShip ? "Deliver to" : "Refunded", value: toShip ? val("order", o.id, "address") : money(Number(val("order", o.id, "refunded"))), lines: o.lines.map((l) => [itemOf(l.item).name, String(l.quantity), ((l.quantity * itemOf(l.item).price) / 100).toFixed(2)]),
        changed: toShip ? changed("order", o.id, "address", shop.shipped("order", o.id, "address")!) : changed("order", o.id, "refunded", money(0)), shippedAt: moved.get(`order/${o.id}/state`)?.at ?? null };
    }),
    ...shop.invoices.map((i): RecordView => {
      const credit = Number(val("invoice", i.id, "credited"));
      return { id: i.id, kind: "Invoice", cafe: cafe(i.customer), state: credit ? "Open, credited" : "Open", field: "Invoice total", value: money(billed(i) - credit),
        lines: [...i.lines.map((l): [string, string, string] => [itemOf(l.item).name, String(l.billed), ((l.billed * itemOf(l.item).price) / 100).toFixed(2)]), ...(credit ? [["Credit", "", `-${(credit / 100).toFixed(2)}`] as [string, string, string]] : [])], changed: changed("invoice", i.id, "credited", money(billed(i))), shippedAt: null };
    }),
  ];
}

const STEP: Record<string, (s: string) => string> = { change_asked: (s) => s.replace(/^Asked:/, "Prepared:"), refused_rule: (s) => s.replace(/^Refused by a rule:/, "Stopped by a shop rule:") };
/** `settling`: how many tickets that moved by themselves are brought up to date first. A step of the agent has no queries to spare for them, so they wait for the next look. */
export async function stateOf(a: App, d: DeskState, settling = 4): Promise<Record<string, unknown>> {
  const { db, now } = a, [live, full] = [await a.live(), await fullFor(db, a.cfg, a.visitor, now)], readonly = full !== "";
  const base = { now, readonly, live, site: a.cfg.site };
  if (!d.desk) { const shop = openShop(now); return { ...base, desk: d.state, tickets: READY.map((id) => ticketView(shop, shop.ticket(id)!, false)), tasks: [], waiting: 0, records: recordViews(shop, new Map()), customers: shop.customers.map((c) => [c.name, c.contact, c.address]) }; }

  const id = d.desk.id;
  let tasks = await tasksOf(db, id), changes = await changesOf(db, id);
  if (!readonly) {
    const due = (t: Task) => t.state === "working" ? now - t.lastStep >= a.cfg.quietMinutes * 60 : t.state !== "finished" && t.state !== "left" && t.source !== "hand" && nextOf(t, changes) !== "stay";
    const list = tasks.filter(due).slice(0, settling);
    for (const t of list) await a.settle(id, t.id);
    if (list.length) { tasks = await tasksOf(db, id); changes = await changesOf(db, id); }
  }
  const [logged, wrote, own] = await db.batch([
    db.prepare("SELECT task, what, sentence, change_id AS changeId, detail FROM log WHERE desk = ? AND what IN ('read', 'change_asked', 'refused_rule', 'refused_access', 'refused_input', 'change_out_of_date', 'change_sent_back', 'change_rejected', 'task_working') ORDER BY seq").bind(id),
    db.prepare("SELECT r.kind, r.rec, r.field, r.value, c.decided_at AS at, c.decided_by AS by, t.about AS ticket, t.source = 'hand' AS hand FROM records r JOIN changes c ON c.id = r.change_id JOIN tasks t ON t.id = c.task WHERE r.desk = ?").bind(id),
    db.prepare("SELECT id, customer, body FROM own_tickets WHERE desk = ? ORDER BY created_at, id").bind(id),
  ]);
  const mine = (own!.results as { id: string; customer: string; body: string }[]).map((t): Ticket => ({ ...t, title: "Your own ticket", brief: "Your own ticket" }));
  const shop = openShop(d.desk.createdAt, mine), moved = new Map((wrote!.results as (Moved & { kind: string; rec: string; field: string })[]).map((r) => [`${r.kind}/${r.rec}/${r.field}`, { ...r, hand: Boolean(r.hand) }]));
  const lines = logged!.results as { task: string; what: string; sentence: string; changeId: string | null; detail: string }[];
  const lost = new Map(lines.filter((l) => l.what === "change_out_of_date" && l.changeId).map((l) => [l.changeId!, String((JSON.parse(l.detail) as { why?: string }).why ?? "")]));
  const views = tasks.filter((t) => t.source !== "hand").map((t): TaskView => {
    let round = 1; const steps: TaskView["steps"] = [], rec = t.source === "recorded" ? RECORDINGS[t.about] : undefined;
    for (const l of lines) if (l.task === t.id) { if (l.what === "task_working") round++; else if (/^(read|change_asked|refused_)/.test(l.what)) steps.push({ round, text: (STEP[l.what] ?? ((s: string) => s))(l.sentence) }); }
    return { id: t.id, about: t.about, source: t.source, state: t.state, stopReason: t.stopReason, round: t.round, startedBy: t.startedBy, model: rec ? rec.model : modelName(t.model), date: rec?.date ?? "", createdAt: t.createdAt,
      neurons: Math.round(t.neurons * 10) / 10, usd: rec ? rec.usd : t.neurons ? usdOf(t.neurons) : null, seconds: rec ? rec.seconds : Math.round(Number(t.progress.ms ?? 0) / 1000), steps, changes: sheetOrder(changes.filter((c) => c.task === t.id)).map((c) => changeView(c, lost.get(c.id), changes.some((x) => x.replaces === c.id))), noSendBack: a.noSendBack(t, live), again: canRunAgain(t, changes) };
  });
  const listed = new Set([...READY, ...views.map((t) => t.about)]), tickets = [...listed].map((x) => shop.ticket(x)).filter((t) => t !== undefined);
  return { ...base, desk: "live", tickets: [...tickets.filter((t) => !mine.includes(t)).map((t) => ticketView(shop, t, false)), ...mine.map((t) => ticketView(shop, t, true))], tasks: views, waiting: changes.filter((c) => c.state === "waiting").length, records: recordViews(shop, moved), customers: shop.customers.map((c) => [c.name, c.contact, c.address]) };
}
const nextOf = (t: Task, all: Change[]) => nextStep(roundOf(t, all));

/** A recorded run to watch when nothing can be saved: the same tools and rules, in memory only, and nothing to approve. */
export function rehearse(ticketId: string, now: number): TaskView | null {
  const rec = RECORDINGS[ticketId], shop = openShop(now), t = shop.ticket(ticketId);
  if (!rec || !t) return null;
  const ctx: Ctx = { shop, task: { about: t.id, scope: t.customer } as Task, changes: [], records: tracked({ shipped: shop.shipped, value: shop.shipped, changed: () => [] }) };
  const steps: TaskView["steps"] = [], changes: (ChangeView & { tool: string })[] = [];
  for (const c of rec.steps.flatMap((s) => s.calls)) {
    const tool = TOOLS.find((x) => x.name === c.name), args = tool?.input.safeParse(c.arguments).data as never;
    if (!tool || !args || tool.inScope?.(ctx, args)) continue;
    if (tool.read) steps.push({ round: 1, text: tool.read(ctx, args).did });
    else { const p = tool.prepare?.(ctx, args); if (p?.ok) { steps.push({ round: 1, text: `Prepared: ${p.shown.say} (${p.shown.record})` }); changes.push({ ...p.shown, tool: tool.name, id: `watch-${changes.length}`, round: 1, state: "waiting", isReply: Boolean(tool.isReply), note: "", lost: "", expiresAt: 0, replaced: false }); } }
  }
  return { id: "watch", about: t.id, source: "watch", state: "waiting", stopReason: "", round: 1, startedBy: "page", model: rec.model, date: rec.date, neurons: 0, usd: rec.usd, seconds: rec.seconds, createdAt: now, steps, changes: sheetOrder(changes), noSendBack: "", again: false };
}
