// One Worker serves the pages, the page's requests, sign-in for apps, and the MCP server at /mcp.
import { OAuthProvider, type OAuthHelpers, type OAuthResourceContext } from "@cloudflare/workers-oauth-provider";
import { allowPage, pausedPage } from "./allow.ts";
import { api, tellTeam, visitorOf, type Deps } from "./api.ts";
import { fullFor } from "./app.ts";
import { configOf, type Config } from "./config.ts";
import { connectionByKey, connectionOf, SCOPES, type Props } from "./connect.ts";
import { touch } from "./desks.ts";
import { answerMcp } from "./mcp.ts";
import { dayUtc, metered, take } from "./shared/limits.ts";
import { entry } from "./shared/log.ts";
import { taskOf } from "./shared/tasks.ts";
import { callTool, listed } from "./shared/tools.ts";
import { shopGate } from "./shop/context.ts";
import { TOOLS } from "./shop/tools.ts";

type Signed = Env & { OAUTH_PROVIDER: OAuthHelpers };
const PAGES = ["/", "/tickets", "/records", "/log", "/connect", "/report", "/how", "/own", "/reset"];
const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'; manifest-src 'self'";
const clock = () => Math.floor(Date.now() / 1000);

/** Runs a piece of work on a counted database, then adds what it wrote to the day's count and to the share of the visitor it was for. */
async function counted(env: Env, ctx: ExecutionContext, work: (db: D1Database) => Promise<Response>, whose: () => string): Promise<Response> {
  const m = metered(env.DB), sent = await work(m.db);
  // Most apps get their answer as a stream, and the tool runs while it is read. Counting before its end would count nothing.
  const res = sent.headers.get("content-type")?.startsWith("text/event-stream") ? new Response(await sent.arrayBuffer(), sent) : sent, rows = m.rows(), queries = m.queries();
  if (rows) ctx.waitUntil(Promise.all(["all", whose()].filter(Boolean).map((who) => take(env.DB, { period: dayUtc(clock()), who, what: "rows", amount: rows + 2, max: Number.MAX_SAFE_INTEGER }))));
  const out = new Response(res.body, res);
  out.headers.append("server-timing", `db;desc="${queries} queries"`);
  return out;
}

// ---------------------------------------------------------------- /mcp, once the sign-in kit has accepted a token or our own key
const mcp = {
  async fetch(request: Request, env: Env, ctx: OAuthResourceContext<Props>): Promise<Response> {
    const cfg = configOf(env), now = clock(); let whose = "";
    return counted(env, ctx, async (db) => {
      const c = await connectionOf(db, ctx.props.connection);
      whose = c?.openedBy ?? "";
      if (!c || c.removedAt) return Response.json({ error: "invalid_token", error_description: "This app was disconnected. Connect it again." }, { status: 401, headers: { "www-authenticate": `Bearer error="invalid_token", error_description="This app was disconnected", resource_metadata="${cfg.site}/.well-known/oauth-protected-resource/mcp"` } });
      const closed = !c.deskEnds || c.deskEnds <= now, mayAsk = ctx.props.scopes.includes("ask"), offered = listed(TOOLS).filter((t) => mayAsk || t.kind === "read");
      const gate = shopGate(db, { toolCalls: cfg.toolCalls, changesPerRound: cfg.changesPerRound, appCallsPerHour: cfg.appCallsPerHour, changeHours: cfg.changeHours }, cfg.site);
      const cleared = { ok: false, refused: "access" as const, text: `This demo desk was cleared. Open ${cfg.site}/connect to start again with a fresh one.` };
      return answerMcp(request, {
        tools: offered, asksTask: true,
        async call(tool, args, taskId) {
          if (closed) return cleared;
          if (await fullFor(db, cfg, whose, now)) return { ok: false, refused: "limit", text: "This demo has reached its limit for today. Try again after 00:00 UTC." };
          const r = await callTool(gate, { desk: c.desk, taskId, tool, args, caller: { kind: "app", id: c.id, label: c.name } }, now);
          await db.prepare("UPDATE connections SET last_used = ?2, last_did = COALESCE((SELECT sentence FROM log WHERE desk = ?3 ORDER BY seq DESC LIMIT 1), last_did) WHERE id = ?1").bind(c.id, now, c.desk).run();
          await touch(db, c.desk, now, cfg.deskHours);
          if (r.ok && tool === "propose_reply" && taskId) { const t = await taskOf(db, c.desk, taskId); if (t) ctx.waitUntil(tellTeam({ env, db: env.DB, cfg, now } as Deps, t)); }
          return r;
        },
        async notOffered(tool) {
          if (closed || (await fullFor(db, cfg, whose, now))) return;
          const known = listed(TOOLS).some((t) => t.name === tool), by = { kind: "app" as const, id: c.id, label: c.name };
          if (!known) await callTool(gate, { desk: c.desk, tool, args: {}, caller: by }, now);
          else await entry(db, { desk: c.desk, who: "app", whoDetail: c.name, what: "refused_access", sentence: `Refused: this app may only read, and it called ${tool}` }, now).run();
        },
      });
    }, () => whose);
  },
};

// ---------------------------------------------------------------- everything else: pages, the page's requests, the Allow page
const site = {
  async fetch(request: Request, env: Signed, ctx: ExecutionContext): Promise<Response> {
    const { pathname } = new URL(request.url), cfg = configOf(env), visitor = /^\/(api\/|authorize$)/.test(pathname) ? await visitorOf(request, clock(), env.VISITOR_SECRET) : "";
    const deps = (db: D1Database): Deps => ({ env, db, cfg, now: clock(), visitor, oauth: env.OAUTH_PROVIDER, waitUntil: (p) => ctx.waitUntil(p) });
    if (pathname.startsWith("/api/")) return counted(env, ctx, (db) => api(request, deps(db)), () => visitor);
    if (pathname === "/authorize") return counted(env, ctx, (db) => allowPage(request, deps(db)), () => visitor);
    if (PAGES.includes(pathname)) return env.ASSETS.fetch(new Request(new URL("/", request.url), { headers: request.headers }));
    const file = await env.ASSETS.fetch(request);
    return file.status === 404 ? new Response("There is nothing here. The desk is at /", { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } }) : file;
  },
};

/** Every step of a sign-in, opening the Allow page too, writes to the key store, which takes 1,000 writes a day on the free plan. So each step counts, for the visitor first and then for everyone. */
const SIGN_IN = ["/register", "/authorize", "/token"];
async function maySignIn(request: Request, env: Env, cfg: Config): Promise<boolean> {
  const now = clock(), one = { period: dayUtc(now), what: "sign_ins", amount: 1 };
  return (await take(env.DB, { ...one, who: await visitorOf(request, now, env.VISITOR_SECRET), max: cfg.signInsPerVisitor })) && (await take(env.DB, { ...one, who: "all", max: cfg.signInsPerDay }));
}

let provider: { site: string; it: OAuthProvider<Env> } | null = null;
function providerFor(cfg: Config): OAuthProvider<Env> {
  if (provider?.site === cfg.site) return provider.it;
  const it = new OAuthProvider<Env>({
    apiRoute: "/mcp", apiHandler: mcp as never, defaultHandler: site as never,
    authorizeEndpoint: "/authorize", tokenEndpoint: "/token", clientRegistrationEndpoint: "/register",
    scopesSupported: SCOPES, requiredScopes: SCOPES, accessTokenTTL: 3600, refreshTokenTTL: 7 * 86_400, clientRegistrationTTL: 30 * 86_400,
    resourceMetadata: { resource: `${cfg.site}/mcp`, resource_name: "Saucerby support desk (sample project)" },
    // The backup key comes in the same header as a sign-in token, and ends at the same row.
    async resolveExternalToken({ token, env }) {
      const c = await connectionByKey((env as Env).DB, token);
      return c ? { props: { connection: c.id, scopes: SCOPES } satisfies Props, audience: `${cfg.site}/mcp` } : null;
    },
  });
  provider = { site: cfg.site, it };
  return it;
}

function safe(res: Response, cfg: Config): Response {
  const out = new Response(res.body, res);
  out.headers.set("x-content-type-options", "nosniff");
  out.headers.set("referrer-policy", "same-origin");
  // Without this, Cloudflare may put its analytics script into the page.
  if (out.headers.get("content-type")?.startsWith("text/html")) out.headers.append("cache-control", "no-transform");
  if (!out.headers.has("content-security-policy")) out.headers.set("content-security-policy", CSP);
  if (cfg.site.startsWith("https:")) out.headers.set("strict-transport-security", "max-age=31536000");
  return out;
}

export default {
  async fetch(request, env, ctx) {
    const cfg = configOf(env), url = new URL(request.url), origin = request.headers.get("origin");
    if (url.pathname === "/mcp" || url.pathname.startsWith("/mcp/")) {
      // The MCP kit checks neither of these itself. Claude calls from its servers and sends no Origin; a web page would.
      if (url.host !== new URL(cfg.site).host) return safe(new Response("Unknown host", { status: 421 }), cfg);
      if (origin !== null && origin !== cfg.site) return safe(new Response("Refused: the request came from another site", { status: 403 }), cfg);
    }
    if (SIGN_IN.includes(url.pathname) && request.method !== "OPTIONS" && !(await maySignIn(request, env, cfg)))
      return safe(url.pathname === "/authorize" ? pausedPage() : Response.json({ error: "temporarily_unavailable", error_description: "This demo has reached its limit of sign-ins for today. Try again after 00:00 UTC, or use the backup key on its Connect page" }, { status: 429 }), cfg);
    return safe(await providerFor(cfg).fetch(request, env as never, ctx), cfg);
  },
} satisfies ExportedHandler<Env>;
