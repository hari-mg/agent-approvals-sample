// The Allow page: what a visitor sees when an app asks to connect. Every word an app sends about itself is escaped and shown as its own claim.
import { AuthorizationError } from "@cloudflare/workers-oauth-provider";
import { fullFor } from "./app.ts";
import { addApp, appsOf, granted, nameOf, type Props } from "./connect.ts";
import { cookieOf, deskOf, openDesk, setCookie } from "./desks.ts";
import type { Deps } from "./api.ts";
import { entry } from "./shared/log.ts";

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const YES = '<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 13l4 4L19 7"/></svg>', NO = '<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';

function page(title: string, body: string, headers = new Headers(), status = 200, sendsTo = ""): Response {
  headers.set("content-type", "text/html; charset=utf-8");
  // The form comes back here, then sends the browser on to the app: a browser checks both against form-action.
  headers.set("content-security-policy", `default-src 'none'; style-src 'self'; font-src 'self'; script-src 'self'; img-src 'self' data:; form-action 'self' ${sendsTo}; base-uri 'none'; frame-ancestors 'none'`);
  headers.set("cache-control", "no-store");
  return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}, Saucerby</title><link rel="stylesheet" href="/tokens.css"><link rel="stylesheet" href="/app.css"><script src="/theme.js"></script></head><body><main class="gate" id="main"><section><h1>Saucerby</h1>${body}<small>Sample project with made-up data</small></section></main></body></html>`, { status, headers });
}
const problem = (heading: string, text: string, status: number) => page("Couldn't connect", `<h2>${heading}</h2><p>${text}</p><div><a class="b go" href="/connect">Go to Connect</a></div>`, new Headers(), status);
export const pausedPage = () => problem("Paused for today", "This demo has reached its limit of sign-ins for today. Nothing was shared. Try again after 00:00 UTC, or use the backup key on the Connect page.", 429);
const broken = (e: unknown) => (e instanceof AuthorizationError ? problem("This request can't be used", "It has expired, was already used, or was started in another browser. Nothing was shared. Go back to the app and connect again.", 400) : null);
const originOf = (uri: string) => { const u = new URL(uri); return u.host ? u.origin : u.protocol; };

export async function allowPage(request: Request, d: Deps): Promise<Response> {
  const at = await deskOf(d.db, cookieOf(request, d.cfg.site), d.now);
  if (request.method === "GET") {
    try {
      const wants = await d.oauth.parseAuthRequest(request), who = await d.oauth.describeConsent(wants);
      if (at.desk && (await appsOf(d.db, at.desk.id)).length >= d.cfg.appsPerDesk) return problem("One app too many", `This desk already has ${d.cfg.appsPerDesk} connected apps. Disconnect one first, then connect again. Nothing was shared.`, 409);
      const { handle, headers } = await d.oauth.beginConsent(wants), asks = granted(wants.scope).includes("ask");
      return page("Allow an app", `<h2 tabindex="-1">Let this app read your demo desk${asks ? " and ask for changes" : ""}?</h2>
<p>It says it is ${esc(nameOf(who.clientName))}. ${at.desk ? "The desk is the one open in this browser." : "This browser has no desk yet, so Allow opens a new one."}</p>
<p><small>${who.redirectIsLoopback ? "Allow sends you back to an app on this computer. Only go on if you just started connecting it." : `Allow sends you back to <b>${esc(who.redirectHost)}</b>.`}</small></p>
<ul class="can"><li>${YES}<span>It can read tickets, orders, invoices and rules</span></li>${asks ? `<li>${YES}<span>It can ask for a change</span></li>` : ""}<li>${NO}<span>It can't approve a change. Only you can</span></li></ul>
<form method="post" action="/authorize" class="row"><input type="hidden" name="handle" value="${esc(handle)}"><button class="b go" name="answer" value="allow">Allow</button><button class="b" name="answer" value="deny">Don't allow</button></form>`, headers, 200, originOf(who.redirectUri));
    } catch (e) { console.warn("authorize", String(e).slice(0, 200)); return broken(e) ?? problem("This request can't be used", "The app sent something this page can't read. Nothing was shared.", 400); }
  }
  if (request.method !== "POST") return problem("There is nothing here", "Start from the app you want to connect.", 405);
  if (request.headers.get("origin") !== d.cfg.site) return problem("Refused", "The request came from another site. Nothing was shared.", 403);

  if (await fullFor(d.db, d.cfg, d.visitor, d.now)) return problem("Paused for today", "This demo has reached its limit for today. Nothing was shared. Try again after 00:00 UTC.", 503);
  const form = new URLSearchParams(await request.text()), handle = form.get("handle") ?? "", moved = (to: string, headers: Headers) => { headers.set("location", to); headers.set("cache-control", "no-store"); return new Response(null, { status: 302, headers }); };
  try {
    if (form.get("answer") !== "allow") {
      const no = await d.oauth.denyConsent(request, handle);
      if (at.desk) await entry(d.db, { desk: at.desk.id, who: "staff", whoDetail: "You", what: "app_refused", sentence: "Didn't allow an app to connect. Nothing was shared" }, d.now).run();
      return moved(no.redirectTo, no.headers);
    }
    const yes = await d.oauth.approveConsent(request, handle), who = await d.oauth.describeConsent(yes.request), name = nameOf(who.clientName);
    let desk = at.desk;
    if (!desk) { const made = await openDesk(d.db, d.now, d.cfg.deskHours, d.visitor); desk = made.desk; yes.headers.append("set-cookie", setCookie(d.cfg.site, made.cookie)); }
    const scopes = granted(yes.request.scope), connection = await addApp(d.db, desk.id, name, d.cfg.appsPerDesk, d.now);
    if (!connection) return problem("One app too many", `This desk already has ${d.cfg.appsPerDesk} connected apps. Disconnect one first, then connect again. Nothing was shared.`, 409);
    const props: Props = { connection, scopes };
    const { redirectTo } = await d.oauth.completeAuthorization({ request: yes.request, userId: connection, metadata: {}, scope: scopes, props });
    return moved(redirectTo, yes.headers);
  } catch (e) {
    const known = broken(e);
    if (known) return known;
    console.error("authorize", e);
    return problem("That didn't work", "The app wasn't connected. Go back to it and try again.", 500);
  }
}
