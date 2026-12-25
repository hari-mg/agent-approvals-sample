import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { unstable_readConfig as read } from "wrangler";

// The live settings are the local ones plus the real database, key store, model and address. Wrangler doesn't pass vars or bindings down
// to an environment, so a limit left out there would only show once the demo is online.
const local = read({ config: "wrangler.jsonc" }), live = read({ config: "wrangler.jsonc", env: "production" });
/** The public copy has no account, store ids or daily job of its own: the tests of those are skipped there. */
const PUBLIC = existsSync("PUBLIC-COPY.txt");

describe("wrangler.jsonc, production", () => {
  it("has every setting the local copy has, with the same limits, and only the address differs", () => {
    expect(live.vars).toEqual({ ...local.vars, SITE: `https://${(live.routes as { pattern: string }[])[0]!.pattern}` });
  });
  it("answers at its one address and nowhere else", () => {
    expect(live.routes).toEqual([{ pattern: PUBLIC ? expect.any(String) : "agent-approvals.hariharanmohan.com", custom_domain: true }]);
    expect([live.workers_dev, live.preview_urls]).toEqual([false, false]);
  });
  it.skipIf(PUBLIC)("goes to one named account, with real stores behind the same names as the local ones", () => {
    expect(live.account_id).toMatch(/^[0-9a-f]{32}$/);
    expect(live.name).toBe("agent-approvals");
    expect(live.d1_databases.map((d) => [d.binding, d.database_name, d.migrations_dir])).toEqual([["DB", "agent-approvals", "migrations"]]);
    expect(live.d1_databases[0]!.database_id).toMatch(/^(?!0{8})[0-9a-f-]{36}$/);
    expect(live.kv_namespaces.map((k) => k.binding)).toEqual(["OAUTH_KV"]);
    expect(live.kv_namespaces[0]!.id).toMatch(/^(?!0{8})[0-9a-f]{32}$/);
    expect(live.ai?.binding).toBe("AI");
  });
  it("keeps the local copy local: placeholder stores and no model binding, so no test can reach the account", () => {
    expect(local.d1_databases[0]!.database_id).toMatch(/^0{8}-/);
    expect(local.kv_namespaces[0]!.id).toMatch(/^0+$/);
    expect(local.ai).toBeUndefined();
  });
  it("holds no secret", () => {
    for (const c of [local, live]) for (const name of ["VISITOR_SECRET", "CHECK_KEY", "ALERT_URL"]) expect(c.vars).not.toHaveProperty(name);
  });
});

describe.skipIf(PUBLIC)("the daily check's workflow", () => {
  const w = PUBLIC ? "" : readFileSync(".github/workflows/daily-check.yml", "utf8");
  it("runs once a day at an odd minute, against the live address, and holds only the name of its key", () => {
    expect(w).toMatch(/cron: '\d?[13579] \d{1,2} \* \* \*'/);
    expect(w).toContain(`DEMO_URL: ${live.vars.SITE}\n`);
    expect(w.match(/CHECK_KEY: .*/g)).toEqual(["CHECK_KEY: ${{ secrets.CHECK_KEY }}"]);
    expect(w).toMatch(/permissions:\n  contents: read\n/);
  });
});
