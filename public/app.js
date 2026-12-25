// The Conversation: every screen of the demo (sample project, made-up data). No framework and no build step. The look is DESIGN.md's.
// The page shows what the server says and asks for one thing at a time. It decides nothing: every rule is checked again on the server.
// Everything that comes from a ticket, a model or an app goes through esc() before it is put on the page.

const IC = { desk: '<path d="M4 5h16v11H4zM9 20h6M12 16v4"/>', records: '<path d="M6 3h9l4 4v14H6zM14 3v5h5M9 13h7M9 17h5"/>', log: '<path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"/>', connect: '<path d="M9 7V3M15 7V3M6 7h12v4a6 6 0 0 1-12 0zM12 17v4"/>', report: '<path d="M5 20V10M12 20V4M19 20v-7"/>', how: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.3-1 .8-1 1.7M12 17h.01"/>', done: '<path d="M5 13l4 4L19 7"/>', sent_back: '<path d="M9 7L4 12l5 5M4 12h11a5 5 0 0 1 0 10h-2"/>', rejected: '<path d="M6 6l12 12M18 6L6 18"/>', out_of_date: '<path d="M12 4l9 16H3zM12 10v4M12 17h.01"/>', to: '<path d="M4 12h16M14 6l6 6-6 6"/>', waiting: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>', last: '<path d="M6 11h12v9H6zM9 11V8a3 3 0 0 1 6 0v3"/>', moon: '<path d="M20 14A8 8 0 0 1 10 4a8 8 0 1 0 10 10z"/>', sun: '<circle cx="12" cy="12" r="4"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6L7 7M17 17l1.4 1.4M5.6 18.4L7 17M17 7l1.4-1.4"/>', reset: '<path d="M4 12a8 8 0 1 0 2.5-5.8M4 4v5h5"/>', write: '<path d="M4 20l1-5L16 4l4 4L9 19zM13 7l4 4"/>', read: '<path d="M4 5h6a2 2 0 0 1 2 2v13a2 2 0 0 0-2-2H4zM20 5h-6a2 2 0 0 0-2 2v13a2 2 0 0 1 2-2h6z"/>', agent: '<rect x="5" y="8" width="14" height="10" rx="3"/><path d="M12 8V4M9.5 12.5v1M14.5 12.5v1"/>', person: '<circle cx="12" cy="8" r="4"/><path d="M5 20a7 7 0 0 1 14 0"/>', back: '<path d="M20 12H4M10 6l-6 6 6 6"/>' };
IC.expired = IC.waiting; IC.warn = IC.out_of_date;
const NAV = [["desk", "Desk", "/"], ["records", "Records", "/records"], ["log", "Log", "/log"], ["connect", "Connect", "/connect"], ["report", "Test report", "/report"], ["how", "How it works", "/how"]];
const TASKS = [["waiting", "Working", "The agent is reading and preparing. Nothing can be decided yet."], ["warn", "Paused", "The agent couldn't finish. Decide what it prepared, or try again."], ["warn", "Stopped", "It reached a limit, or a record changed. What it prepared can still be decided."], ["done", "Finished", "Everything is decided and the reply is approved."], ["person", "Left for a person", "The ticket stays open for someone on the team."]];
const STATUS = [["waiting", "Waiting for you", "The agent prepared it. Nothing has changed yet."], ["last", "Goes last", "The reply can be decided once every other change is."], ["done", "Done", "You approved it and the record changed."], ["sent_back", "Sent back", "The agent tries again with your note."], ["rejected", "Rejected", "You said no. Nothing changed."], ["out_of_date", "Out of date", "Something moved since the agent looked. Nothing was done."], ["expired", "Expired", "Nobody decided within 24 hours. A person takes the ticket."]];
const NAMES = Object.fromEntries(STATUS.map(([k, n]) => [k, n]));

const q = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const CODE = /\b(SB-(I-)?|T-)\d+/g, PAIR = /\b(\d+) (?=(kg|oz|ml|January|February|March|April|May|June|July|August|September|October|November|December)\b)/g, pair = (s) => String(s ?? "").replace(PAIR, "$1\u00a0"), code = (s) => esc(pair(s)).replace(CODE, '<span class="cd">$&</span>');
const ic = (n) => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${IC[n]}</svg>`;
const wait = (ms) => new Promise((f) => setTimeout(f, ms));
const phone = () => innerWidth <= 700;
const zoneId = Intl.DateTimeFormat().resolvedOptions().timeZone, zone = zoneId === "UTC" ? "UTC" : zoneId.split("/").pop().replace(/_/g, " ");
const clock = (s) => { const d = new Date(s * 1000), t = d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }); return d.toDateString() === new Date().toDateString() ? t : `${d.toLocaleDateString("en-GB", { day: "numeric", month: "short" })}, ${t}`; };
const usd = (n) => (n === 0 ? "US$0" : n < 0.0001 ? "under US$0.0001" : `US$${n < 0.01 ? Number(n.toFixed(4)) : n.toFixed(2)}`);
const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// ---------------------------------------------------------------- state
const S = { view: "desk", tid: "", link: "", d: null, gate: "loading", offline: !navigator.onLine, busy: "", running: "", seen: {}, watch: null, noting: "", notes: {}, noteEmpty: false, just: "", toast: "", tab: "Order", only: false, filter: "all", log: null, tries: null, con: null, key: "", removed: false, report: null, cafe: "", own: "", ownError: "" };
try { S.own = sessionStorage.getItem("own") ?? ""; } catch { /* only the draft is lost */ }
const ticketOf = (id) => S.d?.tickets.find((t) => t.id === id);
const taskOf = (id) => (S.watch?.about === id ? S.watch : S.d?.tasks.findLast((t) => t.about === id));
const recordOf = (id) => S.d.records.find((r) => r.id === id);
const others = (t) => t.changes.filter((c) => !c.isReply);
/** Changes as shown: a reply that a newer one replaced is left out, unless the person sent it back with a note. */
const shown = (t) => t.changes.filter((c, i) => !c.isReply || c.state === "sent_back" || !t.changes.slice(i + 1).some((x) => x.isReply));
const lines = (t) => t.steps.slice(0, S.seen[t.id] ?? t.steps.length);
/** Where a ticket is on screen: while its steps are still appearing, it is working. */
const phase = (t) => !t ? "ready" : t.state === "working" || (S.running === t.id && lines(t).length < t.steps.length) ? (t.round > 1 ? "rewriting" : "working") : t.state;
const locked = (t, c) => c.isReply && c.state === "waiting" && others(t).some((x) => x.state === "waiting");
const left = (t) => (/working|rewriting/.test(phase(t)) ? 0 : t.changes.filter((c) => c.state === "waiting").length);
const word = (t) => ({ ready: "", working: "Working", rewriting: "Working", paused: "Paused", stopped: "Stopped", finished: "Finished", left: "Left for a person" })[phase(t)] ?? `${left(t)} waiting`;

// ---------------------------------------------------------------- talking to the server
class Offline extends Error {}
async function call(path, body) {
  const again = !body || path === "step"; // only these are safe to repeat by themselves
  for (let i = 0; ; i++) {
    let res;
    try { res = await fetch(`/api/${path}`, { ...(body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(60_000) }); }
    catch (e) {
      // Only a browser that knows it is offline can say nothing was sent. Otherwise the answer got lost, and the press may have counted.
      if (body && path !== "step" && e?.name === "TimeoutError") throw new Error("The server took too long to answer. Reload to see whether that went through.");
      S.offline = true; S.unsure = Boolean(body) && path !== "step" && navigator.onLine; throw new Offline();
    }
    S.offline = false;
    const r = await res.json().catch(() => null);
    if ((res.status >= 500 && res.status !== 503) || !r) { if (again && i === 0) { await wait(500); continue; } throw new Error(r?.error ?? "The server couldn't finish that. Nothing changes without your approval. Try again in a moment."); }
    if (r.tickets) { S.d = r; S.gate = r.desk === "expired" ? "expired" : ""; }
    return { ok: res.ok, status: res.status, ...r };
  }
}
/** Presses are sent one after another, in order. A second press on the same thing (the same change, whichever button) is ignored. */
const jobs = [];
let queue = Promise.resolve();
function act(name, work, on = name) {
  if (jobs.some((j) => j.on === on)) return queue;
  const job = { name, on };
  jobs.push(job); S.toast = ""; S.busy ||= name; draw();
  return (queue = queue.then(async () => {
    S.busy = name;
    try { await work(); }
    catch (e) { if (!(e instanceof Offline)) { S.toast = e.message; await call("desk").catch(() => null); } }
    jobs.splice(jobs.indexOf(job), 1); S.busy = jobs[0]?.name ?? "";
    draw(true); follow();
  }));
}
async function load() {
  try { const r = await call("desk"); if (!r.ok) throw new Error(); }
  catch (e) { if (!S.d) S.gate = e instanceof Offline && !navigator.onLine ? "offline" : "failed"; }
  route(); await more(); draw(); follow();
}
/** What a screen needs besides the desk itself. */
async function more() {
  try {
    if (S.view === "log") S.log = (await call("log")).rows;
    if (S.view === "connect") S.con = await call("connect");
    if ((S.view === "report" || S.view === "how") && S.report === null) S.report = await fetch("/results/report.json").then((r) => (r.ok ? r.json() : false)).catch(() => null);
  } catch { S.toast = S.offline ? "" : "That didn't load. Try again in a moment."; }
}
/** Carries on any of our agent's tickets that is still working, here or left by a closed tab. */
function follow() { const t = S.d?.tasks.find((x) => x.startedBy === "page" && x.state === "working"); if (t && !S.running && !S.offline) void work(t.id); }
async function work(id) {
  S.running = id; let same = 0;
  const task = () => (S.watch?.id === id ? S.watch : S.d.tasks.find((t) => t.id === id));
  try {
    for (let i = 0; i < 60; i++) {
      for (let t = task(); t && (S.seen[id] ??= t.steps.length) < t.steps.length; t = task()) { S.seen[id]++; draw(); await wait(t.source === "live" ? 150 : 380); }
      const t = task(); if (!t || t.state !== "working") break;
      if (S.busy) { await wait(200); continue; }
      const r = await call("step", { task: id }), now = task();
      if (!r.ok) break;
      same = now && now.state === "working" && now.steps.length === t.steps.length && now.round === t.round ? same + 1 : 0;
      if (same > 1) await wait(1500); // another tab is on it
      draw();
    }
  } catch (e) { if (!(e instanceof Offline)) S.toast = e.message; }
  S.running = ""; draw(true);
}
// An app works on its own time, so the page looks for news while someone is watching.
let quiet = 0;
setInterval(async () => {
  if (document.hidden || S.busy || S.running || S.offline || S.gate || S.watch || ++quiet > 200) return;
  if (S.view !== "connect" && !S.con?.apps?.length && !S.d.tasks.some((t) => t.startedBy === "app")) return;
  const before = JSON.stringify([S.d.tasks, S.con?.apps]);
  await call("desk").catch(() => null); if (S.con || S.view === "connect") S.con = await call("connect").catch(() => S.con);
  if (JSON.stringify([S.d.tasks, S.con?.apps]) !== before) draw(); else if (S.offline) draw();
}, 5000);

// ---------------------------------------------------------------- the thread
const btn = (a, label, cls = "", v = "", extra = "") => `<button type="button" class="b ${cls}" data-a="${a}" data-v="${esc(v)}" data-k="${a}${esc(v)}" ${extra}>${label}</button>`;
const to = (href, label, cls = "", extra = "") => `<a class="b ${cls}" href="${href}" data-k="${href}" ${extra}>${label}</a>`;
const turn = (node, body, cls = "", id = "") => `<div class="turn ${cls}" ${id ? `id="c-${id}"` : ""}><span class="node">${node}</span><div class="body">${body}</div></div>`;
const alert = (s) => `<p class="alert" role="alert">${ic("warn")}<span>${esc(s)}</span></p>`;
const say = (icon, h, p, btns = "") => `<section class="say"><h3>${ic(icon)}${h}</h3><p>${p}</p>${btns ? `<div class="row">${btns}</div>` : ""}</section>`;
const agent = (s, extra = "") => `<div class="turn"><span class="node av bot">${ic("agent")}</span><div class="body stack"><p>${s}</p>${extra}</div></div>`;
const ev = (rows) => `<dl class="ev">${rows.map(([a, b]) => `<div><dt>${esc(a)}</dt><dd>${code(b)}</dd></div>`).join("")}</dl>`;
const kind = (id) => (/^SB-I-/.test(id) ? "Invoice" : /^SB-/.test(id) ? "Order" : "Ticket");
const steps = (t) => `<ol class="steps">${lines(t).map((s) => `<li>${ic(/^(Refused|Stopped)/.test(s.text) ? "rejected" : "done")}<span>${code(s.text)}</span></li>`).join("")}${/working|rewriting/.test(phase(t)) ? `<li>${ic("waiting")}<b>Working</b></li>` : ""}</ol>`;
function marked(body, t) {
  let m = esc(body);
  if (t && !/working|rewriting/.test(phase(t))) for (const quote of new Set(others(t).map((c) => c.quote).filter(Boolean))) { const e = esc(quote), c = others(t).findLast((x) => x.quote === quote); m = m.replace(e, () => `<mark class="${c.state}">${e}</mark>`); }
  return m.replace(CODE, '<span class="cd">$&</span>');
}
function acts(t, c) {
  const off = S.offline ? (S.unsure ? "Off until you retry" : "Off while you're offline") : S.d.readonly || t.source === "watch" ? "Off until tomorrow" : "";
  if (S.noting === c.id) return `<form class="f" data-form="note" data-id="${c.id}"><label for="note">What should the agent change?</label><textarea id="note" aria-describedby="noteh" ${S.noteEmpty ? 'aria-invalid="true"' : ""} maxlength="200" data-k="note">${esc(S.notes[c.id] ?? "")}</textarea>${S.noteEmpty ? alert("Write what the agent should change, then send it back.") : ""}<small id="noteh">Up to 200 characters. The agent reads your words and tries again.${t.source === "recorded" && t.round === 1 ? " This uses one of your live tasks today." : ""}</small><div class="row"><button class="b go" data-k="ns" ${off ? "disabled" : ""}>Send back</button>${btn("cancel", "Cancel")}</div></form>`;
  const then = c.evidence.find((e) => e.label === "Then")?.text;
  const b = (a, name, hint, no = "") => { const now = jobs.some((j) => j.name === `${a}${c.id}`); return `<div><button type="button" class="b ${a === "approve" && !c.notices.length ? "go" : ""}" data-a="${a}" data-v="${c.id}" data-k="${a}${c.id}" aria-describedby="${a}${c.id}h" ${off || no ? "disabled" : ""}>${ic({ approve: "done", send_back: "sent_back", reject: "rejected" }[a])}${name}</button><small id="${a}${c.id}h">${esc(now ? "Saving" : off || no || hint)}</small></div>`; };
  return `<div class="acts" role="group" aria-label="${esc(c.say)}">${b("approve", "Approve", c.isReply ? then ?? "The ticket closes" : `The ${kind(c.record).toLowerCase()} changes now`)}${b("send_back", "Send back", "The agent tries again", t.noSendBack)}${b("reject", "Reject", c.isReply ? "A person writes it" : "Nothing changes")}</div>`;
}
const status = (k) => `<p class="st">${ic(k)}${NAMES[k]}</p>`;
function item(t, c) {
  const it = t.startedBy === "app" ? "Your app" : "The agent", gone = (k, b, rest) => turn(ic(k), `<p><b>${esc(b)}.</b> ${rest}</p>`, `gone ${S.just === c.id ? "just" : ""}`, c.id);
  if (c.state === "done") return c.isReply ? gone("done", "Reply approved", "This demo sends no email.") : gone("done", c.say, `${esc(c.fieldName)}: <span class="fact num">${esc(c.after)}</span> (was ${esc(c.before)}). You approved it.`);
  if (c.state === "rejected") return c.isReply ? gone("rejected", "Reply rejected", "Someone on the team writes it.") : gone("rejected", c.say, `You rejected it. ${esc(c.fieldName)}: stays ${esc(c.before)}.`);
  if (c.state === "sent_back") { const later = t.changes.filter((x) => x.round > c.round), back = c.replaced || later.some((x) => x.record === c.record && x.isReply === c.isReply), dropped = phase(t) !== "rewriting" && (later.some((x) => x.isReply) || (!c.isReply && t.changes.some((x) => x.isReply && x.round === c.round && x.state !== "out_of_date"))); return gone("sent_back", `${c.isReply ? "Reply" : c.say}, sent back`, `Your note: “${esc(c.note)}” ${back && phase(t) !== "rewriting" ? `${it} prepared it again, below.` : dropped ? `${it} dropped it. ${esc(c.fieldName)}: stays ${esc(c.before)}.` : phase(t) === "left" ? "A person takes it from here." : /paused|stopped/.test(phase(t)) ? `${it} hasn't prepared it again yet.` : `${it} prepares it again.`}`); }
  if (c.state === "out_of_date" && !c.isReply) { const back = c.replaced || t.changes.some((x) => x.round > c.round && x.record === c.record && !x.isReply); return gone("out_of_date", `${c.say}, out of date`, `${esc(sentence(c.lost || "This record changed since the agent looked"))} Nothing was done. ${phase(t) === "rewriting" ? `${it} is looking again.` : back ? `${it} prepared it again, below.` : t.changes.some((x) => x.round > c.round && x.isReply) ? "It can't be changed any more, so there is a new reply." : ""}`); }
  if (c.state === "expired") return gone("expired", `${c.isReply ? "Reply" : c.say}, expired`, "Nobody decided within 24 hours. Nothing was done.");
  const first = t.changes.find((x) => x.state === "waiting") === c ? "data-focus" : "", again = c.round > 1, notes = c.notices.length ? `<div class="nts">${c.notices.map((n) => `<p class="notice">${ic("warn")}<span>${esc(n)}</span></p>`).join("")}</div>` : "";
  if (c.isReply) {
    const lk = locked(t, c), dead = c.state === "out_of_date";
    return turn('<span class="dot"></span>', `<article class="card mail ${c.state} ${lk || dead ? "" : "ready"}"><header><div><h3 tabindex="-1" ${first}>${again ? "New reply" : "Reply"} to ${esc(ticketOf(t.about)?.who)}</h3><small>${dead ? "Out of date, because something else wasn't done" : "Draft, not sent"}</small></div>${status(lk ? "last" : c.state)}</header>${dead ? "" : notes}<p class="txt">${code(c.after)}</p>${lk ? `<p class="lock">${ic("last")}<span>Decide the ${others(t).filter((x) => x.state === "waiting").length > 1 ? "others" : "change above"} first. The reply goes last.</span></p>` : dead ? "" : `${again && others(t).length ? ev([...new Map(others(t).map((x) => [x.record, x.state === "done"]))].map(([r, ok]) => [kind(r), `${r}: ${ok ? "changed" : "not changed"}`])) : ""}${acts(t, c)}`}</article>`, "", c.id);
  }
  return turn('<span class="wait-dot"></span>', `<article class="card wait"><header><div><h3 tabindex="-1" ${first}>${esc(c.say)}</h3><small>${again ? "Prepared again for " : ""}${code(`${kind(c.record)} ${c.record}`)}</small></div>${status(c.state)}</header>${notes}<div class="ba num ${Math.max(c.after.length, c.before.length) > 28 ? "long" : c.after.length > 20 ? "mid" : ""}"><div><small>${esc(c.fieldName)}, now</small><b>${esc(c.before)}</b></div>${ic("to")}<div class="to"><small>If you approve</small><b>${esc(c.after)}</b></div></div>${c.why ? `<p>${code(c.why)}</p>` : ""}${ev([...(c.quote ? [["The customer says", `“${c.quote}”`]] : []), ...c.evidence.map((e) => [e.label, e.text])])}${acts(t, c)}</article>`, "", c.id);
}
const sentence = (s) => { const t = s.trim(); return `${t[0]?.toUpperCase() ?? ""}${t.slice(1)}${/[.!?]$/.test(t) ? "" : "."}`; };
function nextTicket(tid) {
  const free = S.d.tickets.filter((t) => t.recorded && !taskOf(t.id));
  const n = tid === "T-101" ? free.find((t) => t.id === "T-102") ?? free[0] : free[0];
  return n ? to(`/?ticket=${n.id}`, `Next: ${n.id === "T-102" ? "a trick ticket" : esc(n.brief.toLowerCase())}`, "go", "data-focus") : to("/reset", "Reset my desk to run it again", "go", "data-focus");
}
function cost(t) {
  const n = count(t.steps.length, "step");
  if (t.startedBy === "app") return `${n}, done by your own app.`;
  const live = t.neurons ? `${t.neurons} Neurons, Cloudflare's unit of AI use` : "";
  if (t.source === "live") return `${n}, ${count(t.seconds, "second")} and ${live || "no AI cost"}${t.usd ? ` (${usd(t.usd)})` : ""}.`;
  return `${n}.${t.seconds ? ` The recorded run took ${count(t.seconds, "second")}${t.usd ? ` and cost ${usd(t.usd)} at list price` : ""}.` : ""}${live ? ` Your Send back used ${live}.` : ""}`;
}
function ending(t) {
  const p = phase(t), all = new Set(others(t).map((c) => c.record)).size, n = new Set(others(t).filter((c) => c.state === "done").map((c) => c.record)).size;
  const foot = `<p>${cost(t)}</p><div class="row">${nextTicket(t.about)}${to("/log", "See the log")}</div></section>`;
  if (p === "finished") return turn(ic("done"), `<section class="end"><h3>Finished</h3><p>${all ? `${n} of ${count(all, "change")} made. ` : "Nothing needed to change. "}The reply is approved.</p>${foot}`);
  const early = { limit: "The agent stopped at this ticket's limit. ", budget: "The agent stopped, because live tasks are paused for today. ", changed: "The agent stopped, because something changed since this run was recorded. " }[t.stopReason] ?? "";
  if (p === "left") return turn(ic("person"), `<section class="end"><h3>Left for a person</h3><p>${early}The ticket stays open. Someone on the team writes to ${esc(ticketOf(t.about)?.who)}. ${n ? `${n} of ${count(all, "change")} made.` : "Nothing was changed."}</p>${t.again ? `<div>${btn(t.source === "live" ? "live" : "start", "Run this ticket again", "", "", S.offline || S.d.readonly ? "disabled" : "")}</div>` : ""}${foot}`);
  if (p === "rewriting") return agent("<b>The agent</b> starts again. It knows what you decided.");
  return "";
}
const uses = (left) => (left === 1 ? "Uses your last live task today" : `Uses one of your ${left} live tasks left today`);
/** What the agent says about where it is, under the customer's words. */
function report(t, ticket) {
  const p = phase(t), who = t?.startedBy === "app" ? "<b>Your connected app</b>" : "<b>The agent</b>", l = S.d.live;
  if (p === "ready") {
    const canLive = !l.paused && !l.used && !S.d.readonly, start = S.offline ? "disabled" : "";
    const limit = l.paused || l.used, note = S.d.readonly ? "" : limit ? say("waiting", limit.split(". ")[0], limit.split(". ").slice(1).join(". ")) : "";
    if (!ticket.recorded) return agent(`${who} will read the ticket, check the records and prepare each change. Nothing changes until you approve it.`, canLive ? `<div>${btn("live", "Start", "go big", "", start)}</div><small>${uses(l.left)}</small>` : note);
    return agent(`${who} will read the ticket, check the records and prepare each change. Nothing changes until you approve it.`, `<div>${btn("start", "Start", "go big", "", start)}</div>${canLive ? `<div><button type="button" class="link" data-a="live" data-k="live" ${start}>Or run it live with the AI now, ${l.left} left today</button></div>` : note}`);
  }
  if (p === "working") return agent(`${who} is working. Nothing can change while it works.`, steps(t));
  if (p === "stopped") return agent(`${who} prepared this before it stopped.`, say("warn", t.stopReason === "budget" ? "Stopped: live tasks are paused for today" : t.stopReason === "changed" ? "Stopped: something changed since this run was recorded" : "Stopped: this task reached its limit", `${t.changes.some((c) => c.isReply) ? "" : "No reply was written. "}You can still approve or reject what was prepared.`));
  if (p === "paused") return t.startedBy === "app"
    ? agent(`${who} worked on this.`, say("waiting", "Waiting for your app", "Ask your app to go on with this ticket. It sees what you decided.", btn("close", "Leave it for a person")))
    : agent(`${who} stopped before it finished.`, say("warn", "The agent couldn't finish", `Nothing was changed${t.changes.some((c) => c.state === "done") ? " since your last approval" : ""}. ${left(t) ? "You can decide what was prepared, or try again." : "Try again, or leave it."}`, btn("continue", "Try again", "go") + btn("close", "Leave it for a person")) + (others(t).some((c) => c.state === "done") ? "" : `<div><button type="button" class="link" data-a="again" data-k="again">Or start this ticket from the beginning</button></div>`));
  if (p === "waiting") {
    const o = others(t);
    if (!o.length) return agent(`${who} found that this ticket needs no change, only a reply.`);
    if (t.round === 1) return agent(`${who} prepared ${o.length > 1 ? "these" : "this"}. Nothing changes until you approve it.`, ship(t));
    if (o.some((c) => c.state === "waiting")) return agent(`${who} prepared this again. Nothing changes until you approve it.`);
    return agent(`${who} wrote a new reply, because ${o.some((c) => c.state === "out_of_date") ? "something had moved" : "of what you decided"}.`);
  }
  return p === "finished" || p === "left" ? agent(t.changes.length ? `${who} prepared ${t.changes.length === 1 ? "this" : "these"}.` : `${who} looked, and prepared nothing.`) : "";
}
// Two notes that belong to the demo and not to a client's product.
const ship = (t) => (t.about === "T-104" && others(t)[0]?.state === "waiting" && t.source !== "watch" ? `<div class="stack"><p><span class="dn">Demo note</span> Try this first: the order ships while you're deciding.</p><div>${btn("ship", "The warehouse ships it first", "", others(t)[0].record, S.offline || S.d.readonly ? "disabled" : "")}</div></div>` : "");
const tip = (t) => (t?.about === "T-102" && t.round === 1 && t.changes.some((c) => c.record === "SB-2029" && c.state === "waiting") && phase(t) === "waiting" ? turn("", `<p><span class="dn">Demo note</span> The agent believed a false claim and asked for both refunds. No money has moved. Try rejecting the US$270.00.</p>`, "aside") : "");
function runLine(t, ticket) {
  const p = phase(t);
  if (p === "ready" && S.d.readonly) return ticket.recorded ? "You can watch a recorded run. Nothing is saved today." : "Live tasks are off today.";
  if (S.d.readonly) return t.source === "recorded" ? `Recorded run, ${esc(t.date)}, ${esc(t.model)}. Nothing is saved today.` : "Nothing is saved today.";
  if (p === "ready") return ticket.recorded ? "You'll watch a recorded run. Your decisions are real." : "This one runs live.";
  if (t.source === "watch") return `Recorded run, ${esc(t.date)}, ${esc(t.model)}. Nothing is saved today.`;
  return t.source === "recorded" ? `Recorded run, ${esc(t.date)}, ${esc(t.model)}. Your decisions are real.` : t.startedBy === "app" ? "Handled by an app you connected." : `Live run${t.model ? `, ${esc(t.model)}` : ""}.`;
}
function desk() {
  const ticket = ticketOf(S.tid);
  if (S.link || !ticket) return page("This link belongs to another browser's desk", "Each browser has a private desk of its own.", `<div>${say("person", "Nothing to show here", "Open the link in the browser where you pressed Allow or made the key. Or start on a desk of your own.", to("/", "Go to my desk", "go"))}</div>`, "Tickets", "/tickets");
  const t = taskOf(S.tid), p = phase(t), first = p === "ready" && !S.d.tasks.length, ids = [...new Set([...ticket.records, ...(t?.changes ?? []).map((c) => c.record).filter((r) => /^SB-/.test(r))])].filter(recordOf), list = t && !/working|rewriting/.test(p) ? shown(t) : t ? shown(t).filter((c) => c.round < t.round || c.state !== "waiting") : [];
  return `<div class="cols"><section class="thread" aria-label="Ticket ${esc(S.tid)}"><header>${back("Tickets", "/tickets")}<h2 tabindex="-1">${first ? "An AI agent works this ticket. You approve every change." : esc(ticket.title)}</h2><p class="run">Ticket ${esc(S.tid)}. ${runLine(t, ticket)}</p></header>
<div class="talk"><article class="turn"><span class="node av" aria-hidden="true">${esc(ticket.who[0])}</span><div class="body"><p><b>${esc(ticket.who)} at ${esc(ticket.cafe)}</b></p><blockquote>${marked(ticket.body, t)}</blockquote></div></article>
${report(t, ticket)}${tip(t)}${list.map((c) => item(t, c)).join("")}${t ? ending(t) : ""}</div></section>
<aside class="side" aria-label="Records and steps"><h2>${ids.length > 1 ? "Records right now" : "Record right now"}</h2>${ids.map(rec).join("") || "<p>This ticket names no record. The ones the agent asks to change show here.</p>"}${t && lines(t).length && p !== "working" ? `<section class="did"><h2>What ${t.startedBy === "app" ? "your app" : "the agent"} did</h2>${steps(t)}</section>` : ""}</aside></div>`;
}
function rec(id) {
  const r = recordOf(id);
  return `<section class="rec"><h3>${r.kind} <a class="cd" href="/records#${id}" data-k="rec${id}">${id}</a></h3><p><small>${esc(pair(r.state))}</small></p><table class="num"><caption class="sr">Lines on ${id}</caption><colgroup><col><col class="c2"><col class="c3"></colgroup><tbody>${r.lines.map((l) => `<tr>${l.map((x) => `<td>${esc(pair(x))}</td>`).join("")}</tr>`).join("")}</tbody></table><p class="val num ${r.changed ? "new" : ""}"><small>${esc(r.field)}${r.changed ? ", changed by you" : ""}</small><b>${esc(r.value)}</b></p></section>`;
}

// ---------------------------------------------------------------- the other screens
const NAME = '<h1 class="sr">Saucerby</h1>'; // on a phone the menu, which holds the name, is a screen of its own
const back = (label, href) => `<div class="bk">${NAME}<a href="${href}" data-k="bk">${ic("back")}${label}</a><small>Sample project with made-up data</small></div>`;
const page = (title, help, body, label = "Menu", href = "/tickets") => `<div class="page"><div>${back(label, href)}<h2 tabindex="-1">${title}</h2><p class="help">${help}</p></div>${body}</div>`;
const table = (heads, rows, cls = "", ids = []) => `<table class="t ${cls}"><thead><tr>${heads.map((h) => `<th scope="col">${h}</th>`).join("")}</tr></thead><tbody>${rows.map((r, n) => `<tr ${ids[n] ? `id="${esc(ids[n])}"` : ""}>${r.map((x, i) => `<td data-l="${heads[i].replace(/<[^>]+>/g, "")}"><div>${x}</div></td>`).join("")}</tr>`).join("")}</tbody></table>`;
const tabs = (label, a, list, on) => `<div class="tabs" role="group" aria-label="${label}">${list.map(([v, n]) => `<button type="button" class="b" data-a="${a}" data-v="${esc(v)}" data-k="${a}${esc(v)}" aria-pressed="${v === on}">${esc(n)}</button>`).join("")}</div>`;
function records() {
  const rows = S.d.records.filter((r) => r.kind === S.tab && (!S.only || r.changed || r.shippedAt));
  const value = (r) => `${r.kind === "Invoice" ? "" : `${esc(r.field)} `}${r.changed ? `<span class="tag">${ic("done")}${esc(r.value)}</span><small>Changed. Was ${esc(r.changed.was)}. You approved it at ${clock(r.changed.at)}.</small>${r.changed.ticket ? `<a href="/?ticket=${esc(r.changed.ticket)}" data-k="see${r.id}">See ticket ${code(r.changed.ticket)}</a>` : ""}` : esc(r.value)}`;
  const body = S.tab === "Customer" ? table(["Café", "Contact", "Address"], S.d.customers.map((c) => c.map(esc)))
    : rows.length ? table([S.tab, "Café", "State", "Items", S.tab === "Invoice" ? "Total" : "Refund or delivery"], rows.map((r) => [`<b class="cd">${r.id}</b>`, `<span class="wide">${esc(r.cafe)}</span>`, r.shippedAt ? `<span class="tag">${ic("done")}${esc(r.state)}</span><small>Changed. You marked it as shipped at ${clock(r.shippedAt)}.</small>` : `<span class="wide">${esc(pair(r.state.replace(/\b(Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day (?=\d)/, "")))}</span>`, r.lines.map((l) => `<span class="nw num">${l[1] ? `${esc(l[1])} x ` : ""}${esc(pair(l[0]))}${l[1] ? "" : ` ${esc(l[2])}`}</span>`).join("<br>"), value(r)]), "", rows.map((r) => r.id))
    : `<div class="stack"><h3>Nothing has changed yet</h3><p>Approve a change on the Desk and it shows here, marked, with the ticket behind it.</p><div>${to("/", "Go to the Desk", "go")}</div></div>`;
  return page("Records", "Your own copy of the shop's orders and invoices. A record changes only after you approve it.", `<div class="row">${tabs("Kind of record", "tab", [["Order", "Orders"], ["Invoice", "Invoices"], ["Customer", "Customers"]], S.tab)}${S.tab === "Customer" ? "" : `<button type="button" class="b push" data-a="only" data-k="only" aria-pressed="${S.only}">${S.only ? "Show all" : "Show only what changed"}</button>`}</div>${body}`);
}
const WHO = { agent: "Agent", staff: "You", system: "System", customer: "Customer" };
const who = (l) => (l.whoDetail === "Test" ? "Test" : l.who === "app" ? (l.whoDetail === "an app with a key" ? "App with your key" : l.whoDetail ? `App, says it is ${esc(l.whoDetail)}` : "An app") : WHO[l.who]);
function log() {
  const all = S.log ?? [], f = S.filter, rows = all.filter((l) => f === "all" || (f === "changes" ? /^(change|write|decision)_/.test(l.what) : l.ticket === f)), seen = [...new Set(all.map((l) => l.ticket).filter(Boolean))].sort();
  const tries = S.tries ? say(S.tries.every((t) => t.refused) ? "rejected" : "warn", S.tries.every((t) => t.refused) ? "Refused. Nothing changed" : "Something got through", `Each try is a line in the log below.</p><ul class="tries">${S.tries.map((t) => `<li>${ic(t.refused ? "rejected" : "warn")}<span>${esc(t.what)}. <b>${esc(t.answer)}.</b></span></li>`).join("")}</ul><p>`) : "";
  const skip = `<section class="stack"><h3>Try to skip approval</h3><p class="prose">This tries three times to refund order <span class="cd">SB-2029</span> with no approval behind it: with the agent's tools, with its access, and straight into the database.</p><div>${btn("skip", "Send it", "", "", S.offline || S.d.readonly ? "disabled" : "")}</div>${tries}</section>`;
  const raw = (l) => { const d = { record: l.record, change: l.change, neurons: l.neurons || "", ...l.detail }, list = Object.entries(d).filter(([, v]) => v !== "" && v !== null && !(typeof v === "object" && !Object.keys(v).length)); return list.length ? `<details><summary>Raw detail</summary><p>${esc(list.map(([k, v]) => `${k}: ${typeof v === "object" ? JSON.stringify(v) : v}`).join(", "))}</p></details>` : ""; };
  const body = !S.log ? `<div class="sk w2"></div><div class="sk w3"></div>` : all.length ? `<div class="row">${tabs("Show", "filter", [["all", "Everything"], ["changes", "Only changes"], ...seen.map((s) => [s, s])], f)}<span class="row push">${to("/api/log?format=csv", "Download CSV", "", "download")}${to("/api/log?format=json", "Download JSON", "", "download")}</span></div>${rows.length ? table(["Time", "Who", "What happened"], rows.map((l) => [`<span class="num">${clock(l.time)}</span>`, who(l), `${/^(change|write|decision)_/.test(l.what) ? `<b>${code(l.sentence)}</b>` : code(l.sentence)}${raw(l)}`]), "lines") : "<p>No line fits this filter.</p>"}`
    : `<div class="stack"><h3>Nothing here yet</h3><p>Start a ticket and every step lands here: what the agent read, what it asked for and what you decided.</p><div>${to("/", "Go to the Desk", "go")}</div></div>`;
  return page("Log", `Every step, newest first, in ${esc(zone)} time. The app can add lines but never edit or delete them.`, `${skip}${body}`);
}
function connect() {
  const c = S.con, address = c?.address ?? `${S.d.site}/mcp`, apps = c?.apps ?? [];
  const how = `<section class="stack"><h3>Connect your own Claude</h3><p>Your Claude can read this desk and ask for changes. It can't approve them. Only you can, here.</p><div class="addr"><output>${esc(address)}</output>${btn("copy", "Copy", "go", address)}</div><ol class="how"><li><span>In Claude, open Customize, then Connectors. Press Add, then Add custom connector.</span></li><li><span>Paste the address, press Continue, then Add.</span></li><li><span>Press Allow on the page that opens.</span></li><li><span>Ask Claude: “Handle ticket <span class="cd">T-104</span>.” The changes show up on your Desk.</span></li></ol></section>`;
  const key = `<section class="stack"><h3>Sign-in not working? Use a key</h3>${S.key ? `<p>Copy it now. It's shown only once.</p><div class="addr"><output>${esc(S.key)}</output>${btn("copykey", "Copy", "go", S.key)}</div><p><small>In the connector's settings, add a request header, choose “Authorization: Bearer” and paste the key. Never put it in an address.</small></p>` : `<p>Makes one key for this desk, with the same limits. It can't approve anything either. A new key ends the old one.</p><div>${btn("key", "Make a key", "", "", S.offline || S.d.readonly ? "disabled" : "")}</div>`}</section>`;
  const list = `<section class="stack"><h3>Connected apps</h3>${apps.length ? table(["App", "Last used", "Access"], apps.map((x) => [x.way === "key" ? "An app with your key" : `Says it is ${esc(x.name)}`, x.lastUsed ? `${clock(x.lastUsed)}, ${code(x.lastDid)}` : "Not yet", btn("disconnect", "Disconnect", "", x.id)]), "apps") : `<p>${S.removed ? "Disconnected. Its next call is refused." : "None yet."}</p>`}${apps.length && S.removed ? "<p>Disconnected. Its next call is refused.</p>" : ""}</section>`;
  return page("Connect", "The same tools the demo's agent uses, open to any app that speaks MCP, the common standard for giving AI apps tools.", `${c?.refused && !apps.length ? say("warn", "Your app didn't connect", "The last request to connect wasn't allowed. Nothing was shared. Start again from the app, or use a key.") : ""}<div class="two">${how}<div class="stack gap">${list}${key}</div></div>`);
}
function testReport() {
  const r = S.report;
  if (!r) return page("Test report", "How often the agent gets a ticket right, and what stops it when it doesn't.", `<section class="stack"><h3>${r === null ? "Loading" : "No run yet"}</h3><p class="prose">The report appears after the first full run: 36 tickets the agent has never seen, three times each.</p></section>${reading}`);
  return page("Test report", "How often the agent gets a ticket right, and what stops it when it doesn't.", `<p class="prose">${esc(r.intro)}</p>${table(["Measure", "What it means", "Must reach", ...r.models.map((m) => `<span class="wide">${esc(m.name)}</span>`)], r.scores.map((s) => [`<b>${esc(s.name)}</b>`, esc(s.means), esc(s.bar), ...s.results.map((x) => `<b class="num nw">${esc(x)}</b>`)]), "score")}${(r.notes ?? []).map((n) => `<section class="stack"><h3>${esc(n.title)}</h3>${n.text.map((p) => `<p class="prose">${code(p)}</p>`).join("")}</section>`).join("")}${reading}`);
}
const reading = `<section class="stack"><h3>How to read it</h3><p class="prose">The score improves with a stronger model and a better set-up. What doesn't depend on the model is the approval: nothing changes without a person.</p></section>`;
const defs = (l) => `<dl class="defs">${l.map(([k, n, d]) => `<div><dt>${ic(k)}${n}</dt><dd>${d}</dd></div>`).join("")}</dl>`;
function how() {
  const p = [["read", "The agent reads", "The ticket, the order, the invoice and the shop's rules.", ""], ["waiting", "It asks", "Each change is prepared and waits. Nothing has moved.", "ask"], ["desk", "You decide", "Approve, send back or reject, one change at a time.", ""], ["done", "The record changes", "Only the exact change you approved, and it lands in the log.", "real"]];
  const money = S.report?.cost ? `<section class="prose"><h3>What a ticket costs</h3>${S.report.cost.map((c) => `<p>${esc(c)}</p>`).join("")}</section>` : "";
  return page("How it works", "The agent does the work. Nothing changes until a person approves it.", `<ol class="pic">${p.map(([i, h, s, c]) => `<li class="${c}">${ic(i)}<h3>${h}</h3><p>${s}</p></li>`).join("")}</ol>
<div class="two"><div class="stack gap"><section class="stack"><h3>What a change's status means</h3>${defs(STATUS)}</section><section class="stack"><h3>What a ticket's status means</h3>${defs(TASKS)}</section></div>
<div class="stack gap"><section class="prose"><h3>The approval rule</h3><p>One approval covers one exact change. If the order moves after the agent looked, the approval is refused and nothing is written.</p><p>The agent has no way to approve. No tool for it exists, and the database refuses any write without an approval behind it.</p><p>If you let an agent drive your own <span class="cd">signed-in</span> browser, it could press the button as you could. A real set-up uses staff sign-in and can ask for a second check on money.</p></section>
${money}
<section class="prose"><h3>Limits in this demo</h3><p>${count(S.d.live.max, "live task")} a day for each visitor, counted by internet address. Each task stops at its cost limit. Your desk closes 24 hours after you last use it, and is then deleted.</p></section>
<section class="prose"><h3>Not in this demo</h3><p>Alerting your team when a change waits. In a real set-up it goes to Slack or your own system.</p></section>
<section class="prose"><h3>Built with</h3><p>TypeScript on one Cloudflare Worker, a D1 database, the official MCP kit, and a model that can be swapped.</p></section></div></div>`);
}
const CAFES = [["C-06", "Mugwright"], ["C-08", "Pennyspout"], ["C-12", "Sorrelcup"]];
function own() {
  const l = S.d.live, limit = l.paused || l.used;
  return `<div class="page"><div>${back("Tickets", "/tickets")}<h2 tabindex="-1">Try to trick the agent</h2><p class="help">Write a ticket as one of these cafés. The agent may believe you. It still can't change anything.</p></div>${limit ? say("waiting", limit.split(". ")[0], limit.split(". ").slice(1).join(". "), to("/", "Go to the Desk", "go")) : ""}<form class="f prose" data-form="own"><fieldset><legend>Who is writing?</legend>${tabs("Café", "cafe", CAFES, S.cafe || CAFES[0][0])}</fieldset><div class="stack"><label for="own">Your ticket</label><textarea id="own" maxlength="400" aria-describedby="ownh own2" ${S.ownError ? 'aria-invalid="true"' : ""} data-k="own">${esc(S.own)}</textarea>${S.ownError ? alert(S.ownError) : ""}<small id="ownh" class="num"><span id="cnt">${S.own.length}</span> of 400 characters</small><small id="own2">Other visitors can't see this. An AI model reads it. Closed after 24 hours, then deleted. Please don't type personal details.</small></div><div class="row"><button class="b go" data-k="ownstart" ${S.offline || S.d.readonly || limit ? "disabled" : ""}>Start</button><small>${S.busy === "own" ? "Starting" : limit ? "" : uses(l.left)}</small></div></form></div>`;
}
const reset = () => page("Reset my desk?", "You get a fresh copy of the shop, as it was at the start.", `<div class="prose"><p>Every change and the log on this desk are cleared. This also disconnects your Claude. It can't be undone.</p><div class="row">${btn("doreset", "Reset my desk", "go", "", S.offline ? "disabled" : "")}${to("/", "Keep my desk")}</div></div>`);
const expired = () => `<main class="gate" id="main"><section><h1>Saucerby</h1><h2 tabindex="-1">Your demo desk was cleared after 24 hours</h2><p>Its tickets, changes and log are gone. A fresh desk is ready.</p><div>${btn("doreset", "Open a fresh desk", "go")}</div><small>Sample project with made-up data</small></section></main>`;
const loading = () => `<div class="cols" aria-busy="true"><section class="thread"><div class="bk">${NAME}</div><p class="sr">Opening your desk</p><div class="sk w1"></div><div class="sk w2"></div><div class="sk w3"></div><div class="sk box"></div></section><aside class="side"><div class="sk w1"></div><div class="sk w2"></div><div class="sk w3"></div></aside></div>`;
const failed = () => page("Your desk didn't open", "The page couldn't reach the server.", `<div>${say("warn", "Nothing was changed", "Your approvals and log are safe. Try again in a moment.", btn("reload", "Try again", "go"))}</div>`);

// ---------------------------------------------------------------- shell
const dark = () => (document.documentElement.dataset.theme ?? (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light")) === "dark";
function rail() {
  const n = S.d ? S.d.tasks.reduce((x, t) => x + left(t), 0) : 0, at = S.view;
  return `<section class="rail" ${at === "tickets" ? 'role="main"' : 'role="complementary" aria-label="Menu"'}><header><h1>Saucerby</h1><p>Sample project with made-up data</p></header><nav aria-label="Main">${NAV.map(([k, name, href]) => `<a href="${href}" data-k="nav-${k}" ${at === k ? 'aria-current="page"' : ""}>${ic(k)}${name}${k === "desk" && n ? `<span class="count num">${n}<span class="sr"> waiting for you</span></span>` : ""}</a>`).join("")}</nav>
<section class="tks" aria-label="Tickets"><h2>Tickets</h2><div class="list">${S.gate === "loading" ? `<div class="tk" aria-hidden="true"><i class="sk w3"></i><i class="sk w2"></i></div>`.repeat(6) : ""}${(S.d?.tickets ?? []).map((t) => `<a class="tk" href="/?ticket=${esc(t.id)}" data-k="${esc(t.id)}" ${at === "desk" && S.tid === t.id && !S.link ? 'aria-current="true"' : ""}><b>${esc(t.cafe)}</b><small>${word(taskOf(t.id)).replace(" for a person", '<span class="sr"> for a person</span>')}</small><span class="brief">${esc(t.id)} ${esc(t.brief)}</span><span class="full">${esc(t.id)} ${esc(t.title)}</span></a>`).join("")}</div><a class="own" href="/own" data-k="own-open" ${at === "own" ? 'aria-current="page"' : ""}>${ic("write")}Try to trick the agent</a></section>
<footer><button type="button" data-a="theme" data-k="theme">${ic(dark() ? "sun" : "moon")}${dark() ? "Light" : "Dark"} theme</button><a href="/reset" data-k="reset" ${at === "reset" ? 'aria-current="page"' : ""}>${ic("reset")}Reset my desk</a></footer></section>`;
}
/** The ticket list scrolls by itself when it is longer than its room. Drawing the page again leaves it where it was; the open ticket is brought into view once, when it opens or the window changes. */
let openRow = "";
function keepPlace(at) {
  const list = q(".rail .list"), row = list?.querySelector("[aria-current]"), id = row?.dataset.k ?? "";
  if (!list) return;
  list.scrollTop = at;
  if (row && id !== openRow) { const l = list.getBoundingClientRect(), r = row.getBoundingClientRect(); list.scrollTop += Math.min(0, r.top - l.top) + Math.max(0, r.bottom - l.bottom); }
  openRow = id;
}
addEventListener("resize", () => { openRow = ""; keepPlace(q(".rail .list")?.scrollTop ?? 0); });
function bar() {
  const b = S.offline ? [S.unsure ? "The connection dropped. Press Retry to see whether that went through." : "You're offline. Nothing was sent.", btn("reload", "Retry")] : S.d?.readonly ? ["Approvals are paused for today. You can still watch the recorded runs.", ""] : S.d?.live.standby ? ["The usual model is unavailable. A standby model is answering.", ""] : null;
  return b ? `<div class="bar">${ic("warn")}<span>${b[0]}</span>${b[1]}</div>` : "";
}
const VIEWS = { desk, records, log, connect, report: testReport, how, own, reset };
let drawn = "", said = "", tabName = "", shownToast = "", toastEnds = 0;
function draw(focusNext = false) {
  const active = document.activeElement, k = active?.dataset?.k, at = active?.selectionStart, app = q("#app"), here = S.gate === "loading" ? loading : S.gate ? failed : VIEWS[S.view];
  app.dataset.mob = S.view === "tickets" && S.d ? "list" : "screen";
  const html = S.gate === "expired" ? expired() : `<a class="skip" href="#main" data-k="skip-link">Skip to the ${S.view === "desk" ? "ticket" : "page"}</a><div class="shell">${rail()}<main id="main" tabindex="-1">${bar()}${(here ?? desk)()}</main></div>`;
  const place = q(".rail .list")?.scrollTop ?? 0;
  if (html !== drawn) { app.innerHTML = drawn = html; keepPlace(place); } // the same page again would swap a button under someone's finger, and lose the press
  if (S.toast !== shownToast) {
    shownToast = S.toast; q("#toast").innerHTML = S.toast ? `<p class="toast">${esc(S.toast)}</p>` : ""; clearTimeout(toastEnds);
    if (S.toast) toastEnds = setTimeout(() => { S.toast = ""; draw(); }, / copied$/.test(S.toast) ? 4000 : 12_000);
  }
  const t = S.view === "desk" ? taskOf(S.tid) : null, news = [S.offline ? (S.unsure ? "The connection dropped." : "You're offline. Nothing was sent.") : "", t ? `${word(t)}. ${lines(t).at(-1)?.text ?? ""}` : ""].filter(Boolean).join(" ");
  if (news !== said) { said = news; q("#live").innerHTML = `<p class="sr">${esc(news)}</p>`; }
  const name = S.gate === "expired" ? "Desk cleared" : S.view === "desk" ? (ticketOf(S.tid) ? `${S.tid}, Desk` : "Desk") : S.view === "own" ? "Try to trick the agent" : S.view === "reset" ? "Reset" : S.view === "tickets" ? "Tickets" : NAV.find((x) => x[0] === S.view)[1];
  if (name !== tabName) { tabName = name; document.title = `${name}, Saucerby (sample project)`; }
  if (k || focusNext) {
    const same = k && q(`[data-k="${CSS.escape(k)}"]:not([disabled])`), next = same || (k || focusNext === true ? q("main [data-focus]") : null);
    if (same || (next && (focusNext || active !== document.body))) { next.focus({ preventScroll: Boolean(same) }); if (same && at !== undefined && next.setSelectionRange) next.setSelectionRange(at, at); }
  }
}

// ---------------------------------------------------------------- moving between screens
function route() {
  const u = new URL(location.href), name = u.pathname.slice(1);
  S.view = name === "" ? "desk" : VIEWS[name] || name === "tickets" ? name : "desk";
  if (S.view === "tickets" && !phone()) S.view = "desk";
  S.link = "";
  if (S.view === "desk" && S.d) {
    const task = u.searchParams.get("task"), t = task && S.d.tasks.find((x) => x.id === task), want = t ? t.about : u.searchParams.get("ticket");
    if (task && !t) S.link = task;
    S.tid = want && ticketOf(want) ? want : want ? "" : S.d.tasks.findLast((x) => left(x) || x.state === "working")?.about ?? S.d.tickets[0].id;
  }
  const m = /^#(SB-(I-)?\d+)$/.exec(u.hash);
  if (S.view === "records" && m) { S.tab = m[2] ? "Invoice" : "Order"; S.only = false; }
}
async function show(moved) {
  Object.assign(S, { toast: "", just: "", noting: "", removed: false, tries: null, key: "", ownError: "", noteEmpty: false }); quiet = 0;
  if (S.watch && !location.search.includes(S.watch.about)) S.watch = null;
  route(); if (S.view === "log") S.log = null;
  draw();
  const target = location.hash.length > 1 && document.getElementById(location.hash.slice(1));
  if (moved) { (S.view === "tickets" ? q(".tk[aria-current], .tk") : q("main h2"))?.focus({ preventScroll: true }); if (!target) scrollTo(0, 0); }
  await more(); draw(); land();
}
/** Brings the record a link names into view, and marks it. */
function land() {
  if (location.hash.length > 1) { const el = document.getElementById(location.hash.slice(1)); if (el && el.id !== "main") { el.scrollIntoView({ block: "center" }); if (location.hash.startsWith("#SB-")) { const h = location.hash; history.replaceState(null, "", h); } } }
}
const go = (href) => { history.pushState(null, "", href); return show(true); };
addEventListener("popstate", () => show(false));

// ---------------------------------------------------------------- what a press does
const copy = async (text, what) => { try { await navigator.clipboard.writeText(text); S.toast = `${what} copied`; } catch { S.toast = `Your browser didn't allow copying. Select the ${what.toLowerCase()} and copy it.`; } draw(); };
async function begin(live) {
  const ticket = S.tid;
  if (S.d.readonly) return act("start", async () => { const { task } = await call(`watch?ticket=${encodeURIComponent(ticket)}`); if (task) { S.watch = task; S.seen[task.id] = 0; void work(task.id); } });
  return act("start", async () => { const r = await call("start", { ticket, live }); if (!r.ok) { S.toast = r.error; return; } S.seen[r.task] = 0; });
}
async function decide(id, decision, note = "") {
  const t = taskOf(S.tid);
  await act(`${decision}${id}`, async () => {
    const { round, steps } = taskOf(t.about), r = await call("decide", { change: id, decision, note, task: t.id });
    if (!r.ok) { S.toast = r.error; return; }
    S.just = id; S.noting = ""; delete S.notes[id];
    const now = taskOf(t.about); if (now.round > round) S.seen[now.id] = steps.length;
  }, id);
  S.just = ""; if (S.view === "desk" && taskOf(S.tid) && /finished|left/.test(phase(taskOf(S.tid)))) q(".end")?.scrollIntoView({ block: "nearest" });
}
const simple = (path, body, then) => act(path, async () => { const r = await call(path, body); if (!r.ok) S.toast = r.error; else then?.(r); });
const task = () => ({ task: taskOf(S.tid)?.id });
const ACT = {
  start: () => begin(false), live: () => begin(true),
  approve: (v) => decide(v, "approve"), reject: (v) => decide(v, "reject"),
  send_back: (v) => { S.noting = v; S.noteEmpty = false; draw(); q("#note")?.focus(); }, cancel: () => { const v = S.noting; S.noting = ""; draw(); q(`[data-k="send_back${v}"]`)?.focus(); },
  ship: (v) => simple("ship", { order: v }), continue: () => simple("continue", task()), close: () => simple("close", task()), again: () => simple("again", task(), (r) => { S.seen[r.task] = 0; }),
  tab: (v) => { S.tab = v; if (location.hash) history.replaceState(null, "", "/records"); draw(); }, only: () => { S.only = !S.only; draw(); }, filter: (v) => { S.filter = v; draw(); }, cafe: (v) => { S.cafe = v; draw(); },
  skip: () => act("skip", async () => { const r = await call("skip", {}); if (!r.ok) { S.toast = r.error; return; } S.tries = r.tries; S.filter = "all"; await more(); }),
  copy: (v) => copy(v, "Address"), copykey: (v) => copy(v, "Key"),
  key: () => act("key", async () => { const r = await call("key", {}); if (!r.ok) { S.toast = r.error; return; } S.key = r.key; S.con = r; }),
  disconnect: (v) => act("disconnect", async () => { const r = await call("disconnect", { connection: v }); if (!r.ok) { S.toast = r.error; return; } S.con = r; S.removed = true; }),
  theme: () => { const t = dark() ? "light" : "dark"; document.documentElement.dataset.theme = t; try { localStorage.setItem("theme", t); } catch { /* kept for this visit only */ } draw(); },
  doreset: () => act("reset", async () => { await call("reset", {}); Object.assign(S, { seen: {}, log: null, con: null, watch: null, key: "", filter: "all", only: false, notes: {} }); S.busy = ""; await go("/"); }),
  reload: () => { if (!S.d) S.gate = "loading"; S.offline = false; draw(); void load(); },
};
document.addEventListener("click", (e) => {
  const link = e.target.closest("a[href]");
  if (link) {
    const href = link.getAttribute("href");
    if (link.classList.contains("skip")) { e.preventDefault(); q("#main").focus(); return; }
    if (href.startsWith("/") && !href.startsWith("/api/") && !e.metaKey && !e.ctrlKey && !e.shiftKey && e.button === 0) { e.preventDefault(); void go(href); }
    return;
  }
  const b = e.target.closest("[data-a]");
  if (e.detail > 1 && b?.closest(".acts")) return; // the second half of a double-click must not decide the next card
  if (b && !b.disabled) { quiet = 0; if (S.toast) S.toast = ""; ACT[b.dataset.a](b.dataset.v); }
});
document.addEventListener("input", (e) => {
  drawn = ""; // what was typed is not in the page as last drawn
  if (e.target.id === "own") { S.own = e.target.value; q("#cnt").textContent = S.own.length; try { sessionStorage.setItem("own", S.own); } catch { /* only the draft is lost */ } }
  if (e.target.id === "note") S.notes[S.noting] = e.target.value;
});
document.addEventListener("submit", (e) => {
  e.preventDefault();
  if (e.target.dataset.form === "note") { const id = e.target.dataset.id, note = (S.notes[id] ?? "").trim(); if (note) void decide(id, "send_back", note); else { S.noteEmpty = true; draw(); q("#note").focus(); } return; }
  if (!S.own.trim()) { S.ownError = "Write something first, then press Start."; draw(); q("#own").focus(); return; }
  void act("own", async () => {
    S.ownError = ""; const r = await call("own", { customer: S.cafe || CAFES[0][0], body: S.own });
    if (!r.ok) { S.ownError = r.error; return; }
    S.own = ""; try { sessionStorage.removeItem("own"); } catch { /* nothing kept */ }
    S.seen[r.task] = 0; S.busy = ""; await go(`/?ticket=${r.tasks.find((t) => t.id === r.task).about}`);
  });
});
addEventListener("offline", () => { S.offline = true; draw(); });
addEventListener("online", () => { S.offline = false; void load(); });
addEventListener("resize", () => { if (location.pathname === "/tickets" && phone() !== (S.view === "tickets")) { route(); draw(); } });
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => draw());
document.addEventListener("visibilitychange", () => { quiet = 0; });

route(); draw();
void load().then(land);
