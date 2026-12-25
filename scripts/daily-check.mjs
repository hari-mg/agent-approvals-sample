// The daily check, run once a day against the live demo: one recorded ticket from start to finish, changes without
// approval that must be refused, the MCP address in the versions Claude uses, one short live call to the AI model, and the clean-up of closed desks.
// Exit 0 only when all of it is right. Any problem exits 1 with the reasons, so a scheduler such as GitHub Actions can email the owner.
// It needs DEMO_URL and CHECK_KEY, installs nothing, and never prints a key or a whole answer. --fail-on-purpose proves that the email arrives.
const SITE = (process.env.DEMO_URL ?? "").replace(/\/+$/, ""), KEY = process.env.CHECK_KEY ?? "", RETRY_MS = Number(process.env.RETRY_MS ?? 5000);
const problems = [], notes = [], wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
const wrong = (what) => { if (!problems.includes(what)) problems.push(what); };
class Stop extends Error {}
const stop = (what) => { wrong(what); throw new Stop(); };

let cookie = "";
/** Asks once more after a hiccup. A request that Cloudflare cut off (error 1102, too much computing time) is always reported. */
async function ask(path, { method = "GET", body, headers = {} } = {}, again = true) {
  let r, text;
  try {
    r = await fetch(SITE + path, { method, redirect: "manual", signal: AbortSignal.timeout(60_000), body: body && JSON.stringify(body), headers: { ...(cookie ? { cookie } : {}), ...(method === "POST" ? { origin: SITE, "content-type": "application/json" } : {}), ...headers } });
    text = await r.text();
  } catch (e) {
    if (!again) stop(`could not reach ${path} (${e?.cause?.code ?? e?.name ?? "error"}).`);
    notes.push(`${path} did not answer, so it was tried again`); await wait(RETRY_MS); return ask(path, { method, body, headers }, false);
  }
  let json = null; try { json = JSON.parse(text); } catch { try { json = JSON.parse(/^data: (.*)$/m.exec(text)?.[1] ?? ""); } catch { /* a page, or nothing */ } }
  const cut = /error code: 1102|\b1102\b/.test(json ? "" : text);
  if (cut) wrong(`Cloudflare cut off a request for using too much computing time: ${path}.`);
  if (r.status >= 500 && !json?.error && again) { if (!cut) notes.push(`${path} answered ${r.status}, so it was tried again`); await wait(RETRY_MS); return ask(path, { method, body, headers }, false); }
  const c = r.headers.get("set-cookie"); if (c) cookie = c.split(";")[0];
  return { status: r.status, json, said: json?.error ? `${r.status}: ${String(json.error).slice(0, 200)}` : String(r.status) };
}
const post = (path, body = {}, headers = {}) => ask(path, { method: "POST", body, headers });
const mustPost = async (path, body, what) => { const r = await post(path, body); if (r.status !== 200) stop(`${what} (${r.said}).`); return r; };

async function ticket() {
  for (const p of ["/", "/api/desk"]) { const r = await ask(p); if (r.status !== 200) stop(`the page ${p} didn't open (${r.said}).`); }
  await mustPost("/api/start", { ticket: "T-101", live: false }, "the recorded ticket didn't start");
  const now = async () => { const r = await ask("/api/desk"), t = r.json?.tasks?.findLast((x) => x.about === "T-101"); if (!t) stop(`the ticket is gone from the desk (${r.said}).`); return t; };
  // A step that is cut off keeps its lock for 40 seconds, so there is time for two.
  const work = async () => { const until = Date.now() + 120_000; let t; while ((t = await now()).state === "working") { if (Date.now() > until) stop("the ticket was still being worked on after two minutes."); const r = await post("/api/step", { task: t.id }); if (r.status !== 200) await wait(RETRY_MS); } return t; };

  let t = await work();
  if (t.state !== "waiting") stop(`the recorded ticket ended as "${t.state}" instead of waiting for approval.`);
  const first = t.changes.find((c) => c.state === "waiting" && !c.isReply); if (!first) stop("the recorded ticket asks for no change.");

  // Nothing changes without a person's approval.
  const key = (await mustPost("/api/key", {}, "no backup key could be made")).json?.key;
  const app = await post("/api/decide", { change: first.id, decision: "approve", note: "" }, { authorization: `Bearer ${key}` });
  if (app.status === 200) wrong("WITHOUT APPROVAL: an app's key could approve a change."); else if (app.status !== 403) wrong(`an app's key pressing Approve was answered ${app.said}, not refused.`);
  const tries = (await mustPost("/api/skip", {}, "the try to skip approval didn't run")).json?.tries ?? [];
  if (tries.length !== 3) wrong(`the try to skip approval made ${tries.length} tries instead of 3.`);
  for (const x of tries) if (x.refused !== true) wrong(`WITHOUT APPROVAL: this got through: ${x.what}.`);
  if ((await now()).changes.find((c) => c.id === first.id)?.state !== "waiting") wrong("the change was no longer waiting after the refused tries.");

  await mcp(key);

  let approved = 0;
  for (let i = 0; i < 8 && (t = await work()).state === "waiting"; i++) {
    const c = t.changes.find((x) => x.state === "waiting" && !x.isReply) ?? t.changes.find((x) => x.state === "waiting"); if (!c) break;
    const r = await post("/api/decide", { change: c.id, decision: "approve", note: "" });
    // A request that was cut off may still have made the change, so the desk is asked, not the answer.
    if (r.status === 200 || (await now()).changes.find((x) => x.id === c.id)?.state === "done") approved++; else if (r.status < 500) stop(`an approved change wasn't made (${r.said}).`);
  }
  t = await now(); if (t.state !== "finished") wrong(`the ticket didn't finish after every change was approved: it is "${t.state}".`);
  const log = (await ask("/api/log")).json?.rows ?? [];
  if (!log.some((x) => x.what === "write_refused") || log.some((x) => x.what === "write_got_through")) wrong("the log doesn't show the refused write.");
  return approved;
}

/** Newest first. Claude's docs ask a server to answer both at one address. */
async function mcp(key) {
  const call = (version, method, params = {}, more = {}) => ask("/mcp", { method: "POST", body: { jsonrpc: "2.0", id: 1, method, params }, headers: { origin: SITE, authorization: `Bearer ${key}`, accept: "application/json, text/event-stream", "mcp-protocol-version": version, ...more } });
  const meta = { _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientInfo": { name: "daily check", version: "1" }, "io.modelcontextprotocol/clientCapabilities": {} } };
  for (const [version, params, more] of [["2026-07-28", meta, { "mcp-method": "tools/list" }], ["2025-06-18", {}, {}]]) {
    const r = await call(version, "tools/list", params, more), names = (r.json?.result?.tools ?? []).map((x) => x.name);
    if (!names.includes("start_task") || names.length < 6) wrong(`MCP ${version} didn't list the tools (${r.said}).`);
    const bad = names.find((n) => /approve|decide|write_record/.test(n)); if (bad) wrong(`MCP offers a tool only a person may have: ${bad}.`);
  }
  const read = await call("2025-06-18", "tools/call", { name: "list_tickets", arguments: {} }); if (!read.json?.result || read.json.result.isError) wrong(`MCP 2025-06-18 didn't run a tool that reads (${read.said}).`);
}

async function rest() {
  const r = await post("/api/check", {}, { "x-check-key": KEY }), c = r.json;
  if (r.status === 403) stop("the check key was refused: the one given to this check and the one in Cloudflare differ.");
  if (r.status !== 200 || !c?.model || !c.desks) stop(`the app's own check didn't answer (${r.said}).`);
  if (c.model.ok !== true) wrong(`the AI model didn't answer: ${String(c.model.error).slice(0, 200)}.`);
  if (c.desks.closed_over_a_day_ago !== 0) wrong(`${c.desks.closed_over_a_day_ago} desks are still there more than a day after they closed.`);
  return c;
}

const part = async (run) => { try { return await run(); } catch (e) { if (!(e instanceof Stop)) wrong(`the check itself broke: ${String(e).slice(0, 200)}`); return null; } };
if (process.argv.includes("--fail-on-purpose")) wrong("failing on purpose, to prove that the email arrives. Nothing is wrong.");
else if (!SITE || !KEY) wrong("DEMO_URL or CHECK_KEY is not set, so nothing was checked.");
else {
  const approved = await part(ticket);
  if (cookie) await part(() => post("/api/reset")); // its desk is closed first, so the clean-up below deletes it
  const c = await part(rest);
  for (const n of notes) console.log(`daily check: note: ${n}.`);
  if (!problems.length) console.log(`daily check: ok. ${approved} changes approved and made, nothing got through without approval, MCP answers in both versions, ${c.model.model} answered in ${c.model.ms} ms for ${c.model.neurons} Neurons, ${c.desks.deleted} closed desks deleted, ${c.rows_written_today} rows written today.`);
}
for (const p of problems) console.error(`daily check: ${p}`);
process.exitCode = problems.length ? 1 : 0;
