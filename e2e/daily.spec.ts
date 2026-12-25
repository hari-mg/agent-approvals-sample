// The daily check against the real app, with one thing broken at a time on the way: it must pass when all is well and fail, saying why, when it isn't.
import { execFile } from "node:child_process";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { address, expect, SITE, test } from "./helpers.ts";

// One after another: each starts a program of its own, and side by side they would crowd the tests that measure time.
test.describe.configure({ mode: "default" });

type Seen = { path: string; method: string; body: string; headers: Record<string, string>; nth: number };
type Answer = { status: number; body: string };
/** Changes the app's answer, or gives one of its own without asking the app (`before`). */
type Break = { before?: (s: Seen) => Answer | undefined; after?: (s: Seen, a: Answer) => Answer };
const as = (a: Answer, change: (b: any) => void): Answer => { const b = JSON.parse(a.body); change(b); return { ...a, body: JSON.stringify(b) }; }; // eslint-disable-line @typescript-eslint/no-explicit-any

async function between(b: Break): Promise<{ url: string; server: Server }> {
  const who = address(), count = new Map<string, number>();
  const server = createServer(async (req, res) => {
    let body = ""; for await (const d of req) body += d;
    const path = req.url!.split("?")[0]!, nth = (count.get(path) ?? 0) + 1; count.set(path, nth);
    const { host, connection, "content-length": _, ...rest } = req.headers as Record<string, string>, headers = { ...rest, ...who, ...(rest.origin === `http://${host}` ? { origin: SITE } : {}) };
    const seen = { path, method: req.method!, body, headers, nth }, own = b.before?.(seen);
    if (own) return void res.writeHead(own.status).end(own.body);
    const r = await fetch(SITE + req.url, { method: req.method, headers, body: req.method === "GET" ? undefined : body, redirect: "manual" }), real = { status: r.status, body: await r.text() }, out = b.after?.(seen, real) ?? real;
    const kept = Object.fromEntries([...r.headers].filter(([k]) => /^(content-type|www-authenticate)$/.test(k)));
    res.writeHead(out.status, { ...kept, ...(r.headers.getSetCookie().length ? { "set-cookie": r.headers.getSetCookie() } : {}) }).end(out.body);
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, server };
}
async function check(b: Break = {}, env: Record<string, string> = {}, args: string[] = []): Promise<{ code: number; out: string }> {
  const { url, server } = await between(b);
  try {
    return await new Promise((ok) => execFile(process.execPath, ["scripts/daily-check.mjs", ...args], { env: { PATH: process.env.PATH!, DEMO_URL: url, CHECK_KEY: "test-only-check", RETRY_MS: "50", ...env } }, (e, out, err) => ok({ code: e ? Number(e.code ?? 1) : 0, out: out + err })));
  } finally { server.close(); }
}

test("all is well: it passes, says what it saw, and prints no key", async () => {
  const r = await check(); expect(r.out).toContain("daily check: ok"); expect(r.code).toBe(0);
  expect(r.out).toMatch(/3 changes approved/); expect(r.out).not.toMatch(/test-only-check|saucerby_[\w-]{20}/);
});

const blip = (path: string, status: number, body: string, times = 1): Break => ({ before: (s) => (s.path === path && s.nth <= times ? { status, body } : undefined) });
const broken: [string, Break, RegExp][] = [
  ["a change that gets through without approval", { after: (s, a) => (s.path === "/api/skip" ? as(a, (b) => { b.tries[2].refused = false; }) : a) }, /WITHOUT APPROVAL.*straight to the database/],
  ["the try to skip approval that no longer runs", { after: (s, a) => (s.path === "/api/skip" ? as(a, (b) => { b.tries = []; }) : a) }, /skip approval/],
  ["an app's key that can approve", { after: (s, a) => (s.path === "/api/decide" && s.headers.authorization ? { status: 200, body: "{}" } : a) }, /WITHOUT APPROVAL.*app's key/],
  ["an approval that does nothing", { before: (s) => (s.path === "/api/decide" && !s.headers.authorization ? { status: 409, body: '{"error":"This change can\'t be made."}' } : undefined) }, /approved change wasn't made/],
  ["the newest MCP version unanswered", { before: (s) => (s.headers["mcp-protocol-version"] === "2026-07-28" ? { status: 400, body: "{}" } : undefined) }, /MCP 2026-07-28/],
  ["the older MCP version unanswered", { before: (s) => (s.headers["mcp-protocol-version"] === "2025-06-18" ? { status: 400, body: "{}" } : undefined) }, /MCP 2025-06-18/],
  ["a tool that approves", { after: (s, a) => (s.path === "/mcp" ? { ...a, body: a.body.replace('"propose_refund"', '"approve_change"') } : a) }, /approve_change/],
  ["the AI model gone", { after: (s, a) => (s.path === "/api/check" ? as(a, (b) => { b.ok = false; b.model = { ok: false, error: "5028: model has been deprecated" }; }) : a) }, /AI model.*deprecated/],
  ["a desk kept too long", { after: (s, a) => (s.path === "/api/check" ? as(a, (b) => { b.ok = false; b.desks.closed_over_a_day_ago = 3; }) : a) }, /3 desks/],
  ["a step Cloudflare cuts off, though the ticket still finishes", blip("/api/step", 503, "error code: 1102"), /cut off.*\/api\/step/],
  ["an approval cut off after the change was made, which is not called a failed approval", { after: (s, a) => (s.path === "/api/decide" && !s.headers.authorization && s.nth === 2 ? { status: 503, body: "error code: 1102" } : a) }, /^daily check: Cloudflare cut off[^\n]*\/api\/decide\.\s*$/],
  ["the demo paused by its daily limit", { before: (s) => (s.path === "/api/start" ? { status: 503, body: '{"error":"The demo is paused until 00:00 UTC."}' } : undefined) }, /paused until 00:00 UTC/],
  ["a page that doesn't open", blip("/", 500, "x", 99), /page.*500/],
];
for (const [what, b, says] of broken) test(`it fails on ${what}`, async () => { const r = await check(b); expect(r.out).toMatch(says); expect(r.out).not.toContain("daily check: ok"); expect(r.code).toBe(1); });

test("a single hiccup on the way is tried again, and mentioned", async () => { const r = await check(blip("/", 500, "x")); expect(r.out).toMatch(/tried again/); expect(r.code).toBe(0); });
test("a wrong key, no key, no answer at all, and a failure on purpose all fail", async () => {
  for (const [env, args, says] of [[{ CHECK_KEY: "wrong" }, [], /key was refused/], [{ CHECK_KEY: "" }, [], /not set/], [{ DEMO_URL: "http://127.0.0.1:9" }, [], /could not reach/], [{}, ["--fail-on-purpose"], /on purpose/]] as [Record<string, string>, string[], RegExp][]) {
    const r = await check({}, env, args); expect(r.out).toMatch(says); expect(r.code).toBe(1); expect(r.out).not.toContain("test-only-check");
  }
});
