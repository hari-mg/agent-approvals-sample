// A visitor's browser and an MCP app, talking to the whole Worker over HTTP.
import { SELF } from "cloudflare:test";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { db } from "../shared/helpers.ts";

export const SITE = "http://localhost:8787";
let people = 0;
export const most = { queries: 0, path: "" };
export interface Answer<T = any> { status: number; body: T; headers: Headers } // eslint-disable-line @typescript-eslint/no-explicit-any
export class Visitor {
  cookie = "";
  ip = `203.0.113.${++people % 250}-${people}`;
  async send(path: string, init: { method?: string; body?: unknown; headers?: Record<string, string>; redirect?: "manual" | "follow" } = {}): Promise<Answer> {
    const form = init.body instanceof URLSearchParams;
    const res = await SELF.fetch(`${SITE}${path}`, {
      method: init.method ?? "GET", redirect: init.redirect ?? "manual", body: init.body === undefined ? undefined : form ? String(init.body) : JSON.stringify(init.body),
      headers: { "cf-connecting-ip": this.ip, "user-agent": "test", ...(this.cookie ? { cookie: this.cookie } : {}), ...(init.method === "POST" ? { origin: SITE, "content-type": form ? "application/x-www-form-urlencoded" : "application/json" } : {}), ...init.headers },
    });
    const jar = new Map(this.cookie.split("; ").filter(Boolean).map((c) => [c.split("=")[0]!, c]));
    for (const c of res.headers.getSetCookie()) { const [pair] = c.split(";"), name = pair!.split("=")[0]!; if (/max-age=0/i.test(c)) jar.delete(name); else jar.set(name, pair!); }
    this.cookie = [...jar.values()].join("; ");
    // The free plan stops a request at 50 database queries. The local database doesn't, so every request a test makes is counted here.
    const queries = Number(/desc="(\d+) queries"/.exec(res.headers.get("server-timing") ?? "")?.[1] ?? 0);
    if (queries > most.queries) Object.assign(most, { queries, path });
    if (queries > 45) throw new Error(`${path} made ${queries} database queries; the free plan stops at 50`);
    const text = await res.text();
    let body: unknown = text; try { body = JSON.parse(text); } catch { /* a page, not data */ }
    return { status: res.status, body, headers: res.headers };
  }
  get = (path: string) => this.send(path);
  post = (path: string, body: unknown = {}, headers: Record<string, string> = {}) => this.send(path, { method: "POST", body, headers });
  /** The desk this browser holds, read from the database rather than from any page. */
  async desk(): Promise<string> {
    const secret = /(?:^|; )(?:__Host-)?desk=([^;]+)/.exec(this.cookie)?.[1] ?? "";
    const hash = [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(secret)))].map((b) => b.toString(16).padStart(2, "0")).join("");
    return (await db.prepare("SELECT id FROM desks WHERE session_hash = ?").bind(hash).first<{ id: string }>())?.id ?? "";
  }
  /** Starts a ticket and lets the agent work until it stops. */
  async run(ticket: string, live = false) {
    let r = await this.post("/api/start", { ticket, live });
    if (r.status !== 200) return r;
    const task = r.body.task as string;
    for (let i = 0; i < 25; i++) { r = await this.post("/api/step", { task }); if (r.body.tasks.find((t: { id: string }) => t.id === task).state !== "working") break; }
    return r;
  }
  async on(ticket: string) { const b = (await this.get("/api/desk")).body; return b.tasks.findLast((t: { about: string }) => t.about === ticket); }
  async decide(ticket: string, nth: number, decision: string, note = "") {
    const t = await this.on(ticket), c = t.changes.filter((x: { state: string }) => x.state === "waiting")[nth];
    return this.post("/api/decide", { change: c.id, decision, note });
  }
}
/** An app that speaks MCP, using the official client package. `older`: its default settings, which speak the version before this one and get their answer as a stream. */
export async function app(token: string, older = false): Promise<Client> {
  const c = new Client({ name: "Test app", version: "1.0.0" }, older ? undefined : { versionNegotiation: { mode: "auto" } });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${SITE}/mcp`), { fetch: (u, i) => SELF.fetch(u as string, i as RequestInit), requestInit: { headers: { authorization: `Bearer ${token}` } } }));
  return c;
}
export const said = (r: unknown): string => (r as { content: { text: string }[] }).content.map((c) => c.text).join("\n");
const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
/** Registers an app and walks the sign-in up to the Allow page. */
export async function signIn(v: Visitor, name = "Claude", scope = "read ask") {
  const back = "https://claude.example/callback", verifier = b64(crypto.getRandomValues(new Uint8Array(32)));
  const reg = await v.post("/register", { client_name: name, redirect_uris: [back], token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"], response_types: ["code"] });
  const challenge = b64(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
  const q = new URLSearchParams({ response_type: "code", client_id: reg.body.client_id, redirect_uri: back, scope, state: "s1", code_challenge: challenge, code_challenge_method: "S256", resource: `${SITE}/mcp` });
  const page = await v.get(`/authorize?${q}`), handle = /name="handle" value="([^"]+)"/.exec(String(page.body))?.[1] ?? "";
  const answer = (a: "allow" | "deny", headers: Record<string, string> = {}) => v.send("/authorize", { method: "POST", body: new URLSearchParams({ handle, answer: a }), headers });
  const token = async (code: string) => v.send("/token", { method: "POST", body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: back, client_id: reg.body.client_id, code_verifier: verifier, resource: `${SITE}/mcp` }) });
  return { reg, page, answer, token, client: reg.body.client_id as string };
}
export async function connect(v: Visitor, name = "Claude"): Promise<string> {
  const s = await signIn(v, name), done = await s.answer("allow");
  return (await s.token(new URL(done.headers.get("location")!).searchParams.get("code")!)).body.access_token as string;
}
