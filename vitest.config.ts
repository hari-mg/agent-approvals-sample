import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";
import { Response } from "miniflare";
import { answer } from "./test/fake-model.mjs";

/** The outside world, as tests see it: the stand-in model, and a team channel that remembers what it was sent. */
const alerts: unknown[] = [];
const outside = async (request: { url: string; method: string; json(): Promise<unknown> }) => {
  const { host } = new URL(request.url);
  if (host === "model.test") { const r = answer(await request.json()); return Response.json(r.body, { status: r.status }); }
  if (host === "team.test") { if (request.method === "POST") alerts.push(await request.json()); return Response.json(alerts); }
  return new Response("no such place", { status: 502 });
};

// `unit` runs in plain Node. `worker` runs inside Cloudflare's local runtime with a local D1 and KV: no account, no network.
export default defineConfig({
  test: {
    projects: [
      { test: { name: "unit", include: ["test/unit/**/*.test.ts"], environment: "node" } },
      {
        plugins: [
          cloudflareTest(async () => ({
            wrangler: { configPath: "./wrangler.jsonc" },
            miniflare: { bindings: { TEST_MIGRATIONS: await readD1Migrations("./migrations"), VISITOR_SECRET: "test-only", CHECK_KEY: "test-only-check", CHAT_PROVIDER: "openai-compatible", CHAT_BASE_URL: "http://model.test/v1", CHAT_STANDBY_MODEL: "", ALERT_URL: "http://team.test/hook" },
              // Nothing leaves this computer: every outside request a test makes ends here.
              outboundService: outside },
          })),
        ],
        test: { name: "worker", include: ["test/shared/**/*.test.ts", "test/worker/**/*.test.ts"], setupFiles: ["./test/setup.ts"] },
      },
    ],
  },
});
