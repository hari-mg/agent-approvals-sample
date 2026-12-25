// Connecting an app: the Allow page, the backup key, and what either can and can't do.
import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { TOOLS } from "../../src/shop/tools.ts";
import { db, logOf, now, recordsOf } from "../shared/helpers.ts";
import { app, connect, said, signIn, SITE, Visitor } from "./browser.ts";

const names = TOOLS.filter((t) => !t.peopleOnly).map((t) => t.name).sort();
const J = (r: unknown) => JSON.parse(said(r));

describe("finding the server", () => {
  it("answers a call without access with a 401 that says where to sign in", async () => {
    const r = await SELF.fetch(`${SITE}/mcp`, { method: "POST", body: "{}", headers: { "content-type": "application/json" } });
    expect(r.status).toBe(401);
    const url = /resource_metadata="([^"]+)"/.exec(r.headers.get("www-authenticate") ?? "")?.[1];
    const meta = (await (await SELF.fetch(url!)).json()) as { resource: string; authorization_servers: string[]; scopes_supported: string[] };
    expect(meta.resource).toBe(`${SITE}/mcp`);
    expect(meta.scopes_supported.sort()).toEqual(["ask", "read"]);
    const server = (await (await SELF.fetch(`${SITE}/.well-known/oauth-authorization-server`)).json()) as Record<string, unknown>;
    expect(server).toMatchObject({ code_challenge_methods_supported: ["S256"], registration_endpoint: `${SITE}/register`, token_endpoint: `${SITE}/token` });
  });
  it("offers no permission to approve", async () => expect(JSON.stringify(await (await SELF.fetch(`${SITE}/.well-known/oauth-authorization-server`)).json())).not.toMatch(/approve|decide|write|admin/i));
});

describe("the Allow page", () => {
  it("says who is asking, for which desk and what it can't do, with the name made safe", async () => {
    const v = new Visitor(); await v.run("T-105");
    const { page } = await signIn(v, 'Claude<img src=x onerror="x">');
    expect(page.status).toBe(200);
    expect(page.body).toMatch(/Let this app read your demo desk and ask for changes\?/);
    expect(page.body).toMatch(/can't approve/i);
    expect(page.body).toMatch(/the one open in this browser/i);
    expect(page.body).toMatch(/Sample project with made-up data/);
    expect(page.body).not.toMatch(/<img/);
    expect(page.headers.get("content-security-policy")).toMatch(/frame-ancestors 'none'/);
  });
  it("connects an app that then handles a ticket, up to the sheet and no further", async () => {
    const v = new Visitor(); await v.run("T-105");
    const c = await app(await connect(v)), d = await v.desk();
    expect((await c.listTools()).tools.map((t) => t.name).sort()).toEqual(names);
    const id = J(await c.callTool({ name: "start_task", arguments: { ticket_id: "T-104" } })).task_id as string;
    expect(J(await c.callTool({ name: "get_ticket", arguments: { task_id: id, ticket_id: "T-104" } })).from).toBe("Tobias");
    const asked = J(await c.callTool({ name: "propose_address_change", arguments: { task_id: id, order_id: "SB-2050", new_address: "22 Fennel Street, Marrowby", why: "It hasn't shipped.", customer_words: "22 Fennel Street" } }));
    expect(asked).toMatchObject({ status: "Waiting for a person", see_it_at: `${SITE}/?task=${id}` });
    await c.callTool({ name: "propose_reply", arguments: { task_id: id, message: "Hi Tobias, it will go to 22 Fennel Street.\nSaucerby Café Supply", then: "close" } });
    expect(await recordsOf(d)).toEqual([]);
    expect((await v.on("T-104")).state).toBe("waiting");
    await v.decide("T-104", 0, "approve");
    expect(J(await c.callTool({ name: "check_task", arguments: { task_id: id } })).changes[0].state).toBe("done");
    expect((await logOf(d)).some((l) => l.who === "app" && l.who_detail === "Claude")).toBe(true);
  });
  it("opens a desk when this browser has none, only once Allow is pressed", async () => {
    const v = new Visitor(), s = await signIn(v);
    expect(await v.desk()).toBe("");
    expect((await s.answer("allow")).status).toBe(302);
    expect(await v.desk()).not.toBe("");
  });
  it("sends a No back to the app, connects nothing, and says so on the desk", async () => {
    const v = new Visitor(); await v.run("T-105");
    const r = await (await signIn(v)).answer("deny");
    expect(r.headers.get("location")).toMatch(/error=access_denied/);
    expect((await v.get("/api/connect")).body).toMatchObject({ apps: [], refused: true });
  });
  it("can't be pressed by another site, from another browser, or twice", async () => {
    const v = new Visitor(); await v.run("T-105");
    const s = await signIn(v);
    expect((await s.answer("allow", { origin: "https://evil.example" })).status).toBe(403);
    const other = new Visitor(), handle = /name="handle" value="([^"]+)"/.exec(String(s.page.body))![1]!;
    expect((await other.send("/authorize", { method: "POST", body: new URLSearchParams({ handle, answer: "allow" }) })).status).toBe(400);
    expect((await s.answer("allow")).status).toBe(302);
    expect((await s.answer("allow")).status).toBe(400);
    expect((await v.get("/api/connect")).body.apps).toHaveLength(1);
  });
  it("gives an app that asks only to read no way to ask for a change", async () => {
    const v = new Visitor(); await v.run("T-105");
    const s = await signIn(v, "Reader", "read"), code = new URL((await s.answer("allow")).headers.get("location")!).searchParams.get("code")!;
    const c = await app((await s.token(code)).body.access_token);
    expect((await c.listTools()).tools.every((t) => t.annotations?.readOnlyHint)).toBe(true);
    await c.callTool({ name: "propose_refund", arguments: {} }).catch(() => null);
    expect((await logOf(await v.desk())).at(-1)).toMatchObject({ who: "app", what: "refused_access" });
  });
  it("holds a desk to five connected apps", async () => {
    const v = new Visitor(); await v.run("T-105");
    for (let i = 0; i < 5; i++) await connect(v, `App ${i}`);
    const s = await signIn(v, "App 6");
    expect(s.page.body).toMatch(/already has 5 connected apps/);
  });
});

describe("the tools, as an app sees them", () => {
  it("labels every tool, and asks for a task id where one is needed", async () => {
    const v = new Visitor(); await v.run("T-105");
    const c = await app((await v.post("/api/key")).body.key), { tools } = await c.listTools();
    for (const t of tools) {
      const ours = TOOLS.find((x) => x.name === t.name)!;
      expect(t.title, t.name).toBeTruthy();
      expect(t.annotations?.readOnlyHint, t.name).toBe(ours.kind === "read");
      expect(t.annotations?.destructiveHint, t.name).toBe(false);
      expect("task_id" in (t.inputSchema.properties ?? {}), t.name).toBe(ours.needsTask !== false);
    }
  });
  it("offers one prompt and the shop's rules", async () => {
    const v = new Visitor(); await v.run("T-105");
    const c = await app((await v.post("/api/key")).body.key);
    expect((await c.listPrompts()).prompts.map((p) => p.name)).toEqual(["handle_ticket"]);
    expect(JSON.stringify(await c.getPrompt({ name: "handle_ticket", arguments: { ticket_id: "T-104" } }))).toMatch(/T-104/);
    const { resources } = await c.listResources();
    expect(JSON.stringify(await c.readResource({ uri: resources[0]!.uri }))).toMatch(/Food can't be returned/);
  });
  it("answers a wrong call in words and logs it, and never offers or runs a tool only people have", async () => {
    const v = new Visitor(); await v.run("T-105");
    const c = await app((await v.post("/api/key")).body.key), d = await v.desk();
    expect(await c.callTool({ name: "get_order", arguments: { order_id: "SB-2050" } })).toMatchObject({ isError: true });
    for (const name of ["approve_change", "mark_shipped", "edit_record"]) {
      await c.callTool({ name, arguments: { order_id: "SB-2050" } }).catch(() => null);
      expect((await logOf(d)).at(-1)).toMatchObject({ what: "refused_access", who: "app" });
    }
    expect(await recordsOf(d)).toEqual([]);
  });
  it("answers the newest version of MCP and the older one at the same address", async () => {
    const v = new Visitor(); await v.run("T-105");
    const key = (await v.post("/api/key")).body.key;
    const r = await SELF.fetch(`${SITE}/mcp`, { method: "POST", headers: { authorization: `Bearer ${key}`, "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": "2025-06-18" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }) });
    expect(await r.text()).toMatch(/propose_refund/);
    const c = await app(key);
    expect(c.getNegotiatedProtocolVersion()).toBe("2026-07-28");
  });
  it("refuses a page on another site", async () => {
    const v = new Visitor(); await v.run("T-105");
    const r = await SELF.fetch(`${SITE}/mcp`, { method: "POST", headers: { authorization: `Bearer ${(await v.post("/api/key")).body.key}`, origin: "https://evil.example", "content-type": "application/json" }, body: "{}" });
    expect(r.status).toBe(403);
  });
});

describe("the backup key and disconnecting", () => {
  it("is shown once and kept only as a fingerprint", async () => {
    const v = new Visitor(); await v.run("T-105");
    const { key } = (await v.post("/api/key")).body;
    expect(key.length).toBeGreaterThan(40);
    expect(JSON.stringify((await v.get("/api/connect")).body)).not.toContain(key);
    expect(JSON.stringify((await db.prepare("SELECT * FROM connections").all()).results)).not.toContain(key);
    expect(JSON.stringify(await logOf(await v.desk()))).not.toContain(key);
  });
  it("stops working on the very next call after Disconnect, for a key and for a sign-in", async () => {
    const v = new Visitor(); await v.run("T-105");
    for (const way of [async () => (await v.post("/api/key")).body.key as string, () => connect(v)]) {
      const token = await way(), c = await app(token), { apps } = (await v.get("/api/connect")).body;
      await c.callTool({ name: "list_tickets", arguments: {} });
      expect((await v.post("/api/disconnect", { connection: apps.at(-1).id })).status).toBe(200);
      await expect(c.callTool({ name: "list_tickets", arguments: {} })).rejects.toThrow();
      await expect(app(token)).rejects.toThrow();
    }
  });
  it("refuses a disconnected app even while its sign-in token is still good", async () => {
    const v = new Visitor(); await v.run("T-105");
    const c = await app(await connect(v));
    await db.prepare("UPDATE connections SET removed_at = 1 WHERE desk = ?").bind(await v.desk()).run(); // the sign-in kit's own store hasn't heard yet
    await expect(c.callTool({ name: "list_tickets", arguments: {} })).rejects.toThrow();
  });
  it("counts the apps again at the press, so a page left open can't add a sixth", async () => {
    const v = new Visitor(); await v.run("T-105");
    for (let i = 0; i < 4; i++) await connect(v, `App ${i}`);
    const waiting = await signIn(v, "Late");
    expect((await v.post("/api/key")).status).toBe(200);
    const late = await waiting.answer("allow");
    expect(late.status).toBe(409);
    expect(String(late.body)).toMatch(/already has 5 connected apps/);
    expect((await v.get("/api/connect")).body.apps).toHaveLength(5);
  });
  it("can't disconnect another desk's app", async () => {
    const a = new Visitor(), b = new Visitor(); await a.run("T-105"); await b.run("T-105");
    const { key } = (await a.post("/api/key")).body, id = (await a.get("/api/connect")).body.apps[0].id;
    expect((await b.post("/api/disconnect", { connection: id })).status).toBe(404);
    expect(said(await (await app(key)).callTool({ name: "list_tickets", arguments: {} }))).toMatch(/T-101/);
  });
  it("tells the app in words when its desk was cleared, and asks it to sign in once the desk is deleted", async () => {
    const v = new Visitor(); await v.run("T-105");
    const { key } = (await v.post("/api/key")).body, c = await app(key), d = await v.desk();
    await v.post("/api/reset");
    const r = await c.callTool({ name: "list_tickets", arguments: {} });
    expect(r.isError).toBe(true);
    expect(said(r)).toMatch(new RegExp(`This demo desk was cleared.*${SITE}`));
    await db.prepare("DELETE FROM connections WHERE desk = ?").bind(d).run();
    expect((await SELF.fetch(`${SITE}/mcp`, { method: "POST", headers: { authorization: `Bearer ${key}`, "content-type": "application/json" }, body: "{}" })).status).toBe(401);
  });
  it("counts an app's calls by the hour", async () => {
    const v = new Visitor(); await v.run("T-105");
    const c = await app((await v.post("/api/key")).body.key);
    await db.prepare("INSERT INTO counters (period, who, what, amount) VALUES (?, ?, 'app_calls', 60)").bind(new Date(now() * 1000).toISOString().slice(0, 13), await v.desk()).run();
    expect(said(await c.callTool({ name: "list_tickets", arguments: {} }))).toMatch(/60 tool calls an hour/);
  });
});

describe("found while trying to break it", () => {
  it("the Allow page names exactly what the app gets, whatever it asked for", async () => {
    const v = new Visitor(); await v.run("T-105");
    for (const [scope, asks] of [["foo", false], ["approve", false], ["read", false], ["ask", true], ["read ask", true], ["", true]] as const) {
      const s = await signIn(v, "App", scope), done = await s.answer("allow"), token = (await s.token(new URL(done.headers.get("location")!).searchParams.get("code")!)).body.access_token;
      const tools = (await (await app(token)).listTools()).tools.map((t) => t.name);
      expect([/ask for changes/.test(String(s.page.body)), tools.includes("propose_refund"), tools.includes("get_order")], `scope "${scope}"`).toEqual([asks, asks, true]);
      await v.post("/api/disconnect", { connection: (await v.get("/api/connect")).body.apps.at(-1).id });
    }
  });
  it("takes one call at a time, so each one is checked and logged", async () => {
    const v = new Visitor(); await v.run("T-105");
    const key = (await v.post("/api/key")).body.key, before = (await logOf(await v.desk())).length, one = (id: number) => ({ jsonrpc: "2.0", id, method: "tools/call", params: { name: "approve_change", arguments: {} } });
    const r = await SELF.fetch(`${SITE}/mcp`, { method: "POST", headers: { authorization: `Bearer ${key}`, "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": "2025-03-26" }, body: JSON.stringify([one(1), one(2)]) });
    expect(r.status).toBe(400); expect(await r.text()).toMatch(/one tool call at a time/); expect((await logOf(await v.desk())).length).toBe(before);
  });
});

