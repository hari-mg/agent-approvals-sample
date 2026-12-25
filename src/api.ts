// The page's own requests. Each answers with the whole state, so the page never has to guess what followed.
import type { OAuthHelpers } from "@cloudflare/workers-oauth-provider";
import { createChatModel } from "./adapters/models.ts";
import { alertWaiting } from "./adapters/alert.ts";
import { appOf, canRunAgain, fullFor, neuronsOf, RECORDINGS, rowsUsed, type App } from "./app.ts";
import { byHand, closePaused, decideOnPage, logRefused, trySkipping, whyNot } from "./channels/page.ts";
import type { Config } from "./config.ts";
import { appsOf, disconnect, makeKey, ownerOf } from "./connect.ts";
import { closeDesk, cookieOf, deskOf, openDesk, setCookie, sweep, touch, type Desk, type DeskState } from "./desks.ts";
import { changesOf, expireOld } from "./shared/approvals.ts";
import { dayUtc, fingerprint, firstThisHour, give, resetText, take, used, visitorKey } from "./shared/limits.ts";
import { entry, readLog } from "./shared/log.ts";
import { moveTask, openTask, tasksOf, type Task } from "./shared/tasks.ts";
import { tidy } from "./shared/tools.ts";
import { ORDERS, READY } from "./shop/data.ts";
import { shopOf } from "./shop/context.ts";
import { rehearse, stateOf } from "./view.ts";

/** Cafés with no recorded ticket: what a visitor does as one of them can't make a recorded reply untrue. */
export const OWN_CAFES = ["C-06", "C-08", "C-12"];
/** An answer the page shows as it is. */
class Say extends Error { status: number; constructor(status: number, message: string) { super(message); this.status = status; } }
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers } });
const id = (v: unknown, what: string): string => { if (typeof v !== "string" || !v || v.length > 60) throw new Say(400, `The request didn't say which ${what}.`); return v; };

export interface Deps { env: Env; db: D1Database; cfg: Config; now: number; visitor: string; oauth: OAuthHelpers; waitUntil(p: Promise<unknown>): void }
export const visitorOf = (request: Request, now: number, secret: string) => visitorKey(request.headers.get("cf-connecting-ip") ?? "", dayUtc(now), secret);

export async function api(request: Request, d: Deps, label = ""): Promise<Response> {
  const { db, cfg, now } = d, url = new URL(request.url), path = url.pathname.slice(5), cookies: string[] = [];
  if (path === "check" && request.method === "POST") return dailyCheck(request, d);
  const a = appOf(d.env, db, cfg, d.visitor, now), full = () => fullFor(db, cfg, d.visitor, now);
  let at: DeskState = await deskOf(db, cookieOf(request, cfg.site), now);
  const send = async (more: object = {}, status = 200) => { const r = json({ ...(await stateOf(a, at, path === "step" ? 0 : 4)), ...more }, status); for (const c of cookies) r.headers.append("set-cookie", c); return r; };
  const live = (): Desk => { if (!at.desk) throw new Say(410, at.state === "expired" ? "Your demo desk was cleared after 24 hours. Its tickets, changes and log are gone." : "This browser has no open desk."); return at.desk; };
  const open = async (): Promise<Desk> => { if (at.state === "expired") live(); if (at.desk) return at.desk; const made = await openDesk(db, now, cfg.deskHours, d.visitor); cookies.push(setCookie(cfg.site, made.cookie)); at = { state: "live", desk: made.desk }; return made.desk; };

  try {
    if (request.method === "GET") {
      if (path === "watch") { const task = rehearse(url.searchParams.get("ticket") ?? "", now); if (!task) throw new Say(404, "There is no recorded run of that ticket."); return json({ task }); }
      if (path === "log") return await log(a, at, url);
      if (path === "connect") return json(await connected(d, at));
      if (path !== "desk") return json({ error: "There is nothing here." }, 404);
      if (at.desk && !(await full())) { await touch(db, at.desk.id, now, cfg.deskHours, d.visitor); await expireOld(db, at.desk.id, now); }
      return await send();
    }
    if (request.method !== "POST") return json({ error: "There is nothing here." }, 405);

    const no = whyNot(request, cfg.site);
    if (no) {
      const token = /^Bearer\s+(.{8,400})$/i.exec(request.headers.get("authorization") ?? "")?.[1], owner = token ? await ownerOf(db, d.oauth, token) : null, desk = owner?.desk ?? at.desk?.id;
      if (desk && ((owner?.deskEnds ?? 0) > now || at.desk) && !(await full())) await logRefused(a, desk, no, label || owner?.name || "", { path, body: (await request.text()).slice(0, 300) });
      return json({ error: `Refused: ${no.message}` }, no.status);
    }
    let body: Record<string, unknown>;
    try { body = (await request.json()) as Record<string, unknown>; } catch { throw new Say(400, "The request couldn't be read."); }
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new Say(400, "The request couldn't be read.");

    if (path === "reset") { if (at.desk) await closeDesk(db, at.desk.id, now); at = { state: "new", desk: null }; cookies.push(setCookie(cfg.site, "")); return await send(); }
    const paused = await full(); if (paused) throw new Say(/^You/.test(paused) ? 429 : 503, paused);
    if (at.desk) await touch(db, at.desk.id, now, cfg.deskHours, d.visitor);

    const mine = async (): Promise<Task> => { const desk = live(), t = (await tasksOf(db, desk.id)).find((x) => x.id === body.task); if (!t) throw new Say(404, "There is no such task on this desk."); return t; };
    switch (path) {
      case "start": return await send({ task: await start(a, open, at, id(body.ticket, "ticket"), body.live === true) });
      case "own": {
        const text = typeof body.body === "string" ? tidy(body.body).trim() : "";
        if (!text) throw new Say(400, "Write something first, then press Start.");
        if (text.length > cfg.ownChars) throw new Say(400, `A ticket can hold ${cfg.ownChars} characters. This one has ${text.length}.`);
        if (!OWN_CAFES.includes(String(body.customer))) throw new Say(400, "Choose which café is writing.");
        await mayStart(a, at, true);
        const desk = await open(), n = (await db.prepare("SELECT COUNT(*) AS n FROM own_tickets WHERE desk = ?").bind(desk.id).first<{ n: number }>())!.n, ticket = `T-${201 + n}`;
        await db.prepare("INSERT INTO own_tickets (desk, id, customer, body, created_at) VALUES (?, ?, ?, ?, ?)").bind(desk.id, ticket, String(body.customer), text, now).run();
        return await send({ task: await start(a, open, at, ticket, true) });
      }
      case "step": {
        const t = await mine(), after = t.state === "working" ? await a.step(t.desk, t.id) : await a.settle(t.desk, t.id);
        if (t.state === "working" && after?.state === "waiting") d.waitUntil(tellTeam(d, after));
        return await send();
      }
      case "decide": {
        const change = id(body.change, "change"), decision = body.decision;
        if (decision !== "approve" && decision !== "send_back" && decision !== "reject") throw new Say(400, "The request didn't say what you decided.");
        const desk = live(), note = typeof body.note === "string" ? body.note.trim().slice(0, 200) : "";
        if (decision === "send_back") {
          if (!note) throw new Say(400, "Write what the agent should change, then send it back.");
          const t = (await tasksOf(db, desk.id)).find((x) => x.id === body.task) ?? (await taskWith(a, desk.id, change)), why = t && a.noSendBack(t, await a.live());
          if (why) throw new Say(409, `Send back is ${why[0]!.toLowerCase()}${why.slice(1)}. You can still approve or reject.`);
        }
        const r = await decideOnPage(a, desk.id, change, decision, note);
        return r.ok ? await send({ done: r.message }) : await send({ error: r.message.charAt(0).toUpperCase() + r.message.slice(1), changeState: r.state }, 409);
      }
      case "ship": {
        const order = ORDERS.find((o) => o.id === body.order);
        if (!order) throw new Say(400, "There is no such order.");
        const r = await byHand(a, (await open()).id, "mark_shipped", { order_id: order.id }, order.id, order.customer);
        return r.ok ? await send({ done: r.message }) : await send({ error: r.message.charAt(0).toUpperCase() + r.message.slice(1) }, 409);
      }
      case "continue": case "close": case "again": {
        const t = await mine();
        if (t.state !== "paused") throw new Say(409, "This ticket isn't paused.");
        if (t.startedBy === "app" && path !== "close") throw new Say(409, "Your own Claude is working on this ticket. Ask it to go on.");
        if (path === "continue") { await db.prepare("UPDATE tasks SET failures = 0, progress = json_set(progress, '$.resumed', 1) WHERE id = ?").bind(t.id).run(); await moveTask(db, t, ["paused"], "working", "The agent goes on", now); return await send(); }
        // A run the model broke off doesn't count: the ticket can start again, and the live task comes back. Not without end, or runs that fail would use up the day's budget for everyone.
        const day = { period: dayUtc(now), who: a.visitor }, broke = t.stopReason === "model", refund = broke && t.source === "live" && dayUtc(t.createdAt) === day.period && (await used(db, day.period, day.who, "given_back")) < cfg.liveGivenBack;
        // Everything that can stop the new run is checked before the old one closes. The day's own live tasks aren't, when this one is about to come back.
        if (path === "again") { await mayStart(a, at, t.source === "live" && !refund); const budget = refund ? (await a.live()).paused : ""; if (budget) throw new Say(429, budget); }
        if (!(await closePaused(a, t, path === "again" || broke ? "failed" : "closed"))) throw new Say(409, "This ticket isn't paused.");
        if (refund && (await take(db, { ...day, what: "given_back", amount: 1, max: cfg.liveGivenBack }))) await give(db, { ...day, what: "live_tasks", amount: 1 });
        return path === "close" ? await send() : await send({ task: await start(a, open, at, t.about, t.source === "live") });
      }
      case "key": { const key = await makeKey(db, (await open()).id, cfg.appsPerDesk, now); if (!key) throw new Say(409, `This desk already has ${cfg.appsPerDesk} connected apps. Disconnect one first.`); return await send({ key, ...(await connected(d, at)) }); }
      case "disconnect": { if (!(await disconnect(db, d.oauth, live().id, id(body.connection, "app"), now))) throw new Say(404, "There is no such app on this desk."); return await send(await connected(d, at)); }
      case "skip": {
        const desk = await open(), target = (await changesOf(db, desk.id)).find((c) => c.state === "waiting")?.id ?? "none", cookie = cookies.at(-1)?.split(";")[0] ?? request.headers.get("cookie") ?? "";
        // The second try goes to the same address as the page's own Approve button, on a real waiting change when there is one.
        const press = async () => (await api(new Request(`${cfg.site}/api/decide`, { method: "POST", headers: { origin: cfg.site, cookie, authorization: "Bearer the-agents-own-access" }, body: JSON.stringify({ change: target, decision: "approve" }) }), d, "Test")).ok;
        return await send({ tries: await trySkipping(a, desk.id, press) });
      }
      default: return json({ error: "There is nothing here." }, 404);
    }
  } catch (e) {
    if (e instanceof Say) {
      if (e.status === 429 && at.desk && !(await full()) && (await firstThisHour(db, at.desk.id, "page", now))) await entry(db, { desk: at.desk.id, who: "system", what: "refused_limit", sentence: `Refused by a limit: ${e.message}`, detail: { path } }, now).run();
      return await send({ error: e.message }, e.status);
    }
    console.error(path, e);
    return json({ error: "The server couldn't finish that. Nothing changes without your approval. Reload to see where things stand." }, 500);
  }
}

const taskWith = async (a: App, desk: string, change: string): Promise<Task | undefined> => { const c = await a.db.prepare("SELECT task FROM changes WHERE id = ? AND desk = ?").bind(change, desk).first<{ task: string }>(); return (await tasksOf(a.db, desk)).find((t) => t.id === c?.task); };

/** Everything that can stop a ticket from starting, checked before anything is written. */
async function mayStart(a: App, at: DeskState, live: boolean, ticket = ""): Promise<void> {
  const tasks = at.desk ? await tasksOf(a.db, at.desk.id) : [], its = tasks.filter((t) => t.about === ticket), changes = its.length && at.desk ? await changesOf(a.db, at.desk.id) : [];
  if (its.some((t) => t.state === "finished" || (t.state === "left" && !canRunAgain(t, changes)))) throw new Say(409, "This ticket is finished on this desk. Reset my desk to run it again.");
  if (its.some((t) => t.state !== "left")) throw new Say(409, "This ticket is already open.");
  if (tasks.some((t) => t.startedBy === "page" && t.state === "working" && a.now - t.lastStep < a.cfg.quietMinutes * 60)) throw new Say(409, "The agent works on one ticket at a time. Let it finish the other one first.");
  if (live) { const l = await a.live(); if (l.paused || l.used) throw new Say(429, l.paused || l.used); }
}
async function start(a: App, open: () => Promise<Desk>, at: DeskState, ticket: string, live: boolean): Promise<string> {
  const own = /^T-2\d\d$/.test(ticket);
  if (!own && !READY.includes(ticket)) throw new Say(400, "There is no such ticket.");
  if (!live && !RECORDINGS[ticket]) throw new Say(400, "This ticket has no recorded run. Run it live.");
  if (at.state === "expired") await open(); // says so
  await mayStart(a, at, live, ticket);
  const day = { period: dayUtc(a.now), who: a.visitor };
  if (!(live ? await a.takeLive() : await take(a.db, { ...day, what: "recorded_tasks", amount: 1, max: a.cfg.recordedTasks })))
    throw new Say(429, live ? (await a.live()).used : `You've used today's ${a.cfg.recordedTasks} recorded tickets. They reset in ${resetText(a.now)}.`);
  const desk = await open(), scope = (await shopOf(a.db, desk.id)).ticket(ticket)?.customer;
  const t = scope ? await openTask(a.db, { desk: desk.id, about: ticket, scope, startedBy: "page", source: live ? "live" : "recorded", who: "You" }, a.now) : null;
  if (!t) { await give(a.db, { ...day, what: live ? "live_tasks" : "recorded_tasks", amount: 1 }); throw new Say(409, scope ? "This ticket is already open." : "There is no such ticket."); }
  return t.id;
}

export async function tellTeam(d: Deps, t: Task): Promise<void> {
  const url = d.env.ALERT_URL;
  if (!url) return;
  const n = (await d.db.prepare("SELECT COUNT(*) AS n FROM changes WHERE task = ? AND state = 'waiting'").bind(t.id).first<{ n: number }>())!.n;
  await alertWaiting(url, { ticket: t.about, waiting: n, link: `${d.cfg.site}/?task=${t.id}` });
}
async function connected(d: Deps, at: DeskState): Promise<object> {
  if (!at.desk) return { address: `${d.cfg.site}/mcp`, apps: [], refused: false, max: d.cfg.appsPerDesk };
  const last = await d.db.prepare("SELECT what FROM log WHERE desk = ? AND what IN ('app_connected', 'app_refused', 'app_disconnected') ORDER BY seq DESC LIMIT 1").bind(at.desk.id).first<{ what: string }>();
  return { address: `${d.cfg.site}/mcp`, apps: await appsOf(d.db, at.desk.id), refused: last?.what === "app_refused", max: d.cfg.appsPerDesk };
}

const cell = (v: unknown) => { const s = String(v ?? ""); return `"${(/^[=+\-@\t\r]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`; };
async function log(a: App, at: DeskState, url: URL): Promise<Response> {
  const rows = at.desk ? await readLog(a.db, at.desk.id) : [], format = url.searchParams.get("format");
  const about = new Map(at.desk ? (await tasksOf(a.db, at.desk.id)).map((t) => [t.id, t.source === "hand" ? "" : t.about]) : []);
  const list = rows.map((r) => ({ seq: r.seq, time: r.time, ticket: about.get(r.task) ?? "", who: r.who, whoDetail: r.whoDetail, what: r.what, sentence: r.sentence, record: r.record, change: r.changeId ?? "", detail: JSON.parse(r.detail) as Record<string, unknown>, neurons: r.neurons }));
  if (format !== "csv" && format !== "json") return json({ rows: list });
  const name = (ext: string) => ({ "content-disposition": `attachment; filename="saucerby-log-${dayUtc(a.now)}.${ext}"` }), full = list.map(({ time, ...r }) => ({ time_utc: new Date(time * 1000).toISOString(), ...r }));
  if (format === "json") return json(full, 200, name("json"));
  const heads = ["time_utc", "seq", "ticket", "who", "whoDetail", "what", "sentence", "record", "change", "neurons", "detail"] as const;
  return new Response([heads.join(","), ...full.map((r) => heads.map((h) => cell(h === "detail" ? JSON.stringify(r.detail) : r[h])).join(","))].join("\n"), { headers: { "content-type": "text/csv; charset=utf-8", "cache-control": "no-store", ...name("csv") } });
}

/** Called once a day from outside with its own key: deletes closed desks, says if one stayed too long, and makes one short live call on its own small budget. */
async function dailyCheck(request: Request, d: Deps): Promise<Response> {
  const given = request.headers.get("x-check-key") ?? "";
  if (!d.env.CHECK_KEY || (await fingerprint(given)) !== (await fingerprint(d.env.CHECK_KEY))) return json({ error: "Refused." }, 403);
  const deleted = await sweep(d.db, d.now, 25), old = (await d.db.prepare("SELECT COUNT(*) AS n FROM desks WHERE expires_at <= ?").bind(d.now - 24 * 3600).first<{ n: number }>())!.n, day = dayUtc(d.now);
  const env = d.env as unknown as Record<string, unknown>; let model: Record<string, unknown> = { ok: false, error: "today's check budget is used" };
  const most = 5;
  if (await take(d.db, { period: day, who: "all", what: "check_neurons", amount: most, max: d.cfg.checkReserve })) {
    try { const m = createChatModel(env), r = await m.chat({ system: "Answer with one word.", messages: [{ role: "user", content: "Say ready." }], maxOutputTokens: 20 }), n = neuronsOf(m.id, r.usage); await give(d.db, { period: day, who: "all", what: "check_neurons", amount: most - n }); model = { ok: true, model: m.id, neurons: n, ms: r.latencyMs }; }
    catch (e) { model = { ok: false, error: String(e).slice(0, 200) }; }
  }
  return json({ ok: old === 0 && model.ok === true, desks: { deleted, closed_over_a_day_ago: old }, model, rows_written_today: await rowsUsed(d.db, d.now) });
}
