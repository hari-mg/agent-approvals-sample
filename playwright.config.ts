import { defineConfig, devices } from "@playwright/test";

// Browser tests against `wrangler dev` with a local database and a stand-in model: no Cloudflare account, no AI, nothing leaves this computer.
// Two halves can run at the same time, each with its own server and database: E2E_PORT=8788 npm run test:e2e -- --shard=1/2, and 8798 with 2/2.
// SHOTS=1 takes the feature pictures instead of testing (e2e/shots.spec.ts, npm run shots).
const SHOTS = Boolean(process.env.SHOTS);
const PORT = Number(process.env.E2E_PORT || 8788);
export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  workers: 6,
  retries: 0,
  reporter: [["list"]],
  timeout: 30_000,
  expect: { timeout: 6_000 },
  use: { baseURL: `http://localhost:${PORT}`, trace: "retain-on-failure", launchOptions: { ignoreDefaultArgs: ["--hide-scrollbars"] } },
  projects: [
    { name: "laptop", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } }, testIgnore: SHOTS ? /phone|flows|looks|daily/ : /phone|shots/ },
    { name: "android", use: { ...devices["Pixel 7"] }, testMatch: SHOTS ? [] : /phone/ },
    { name: "iphone", use: { ...devices["iPhone 14"] }, testMatch: SHOTS ? [] : /phone/ },
  ],
  webServer: [
    { command: "npm run e2e:model", url: `http://127.0.0.1:${PORT + 1}/`, reuseExistingServer: false },
    { command: "npm run e2e:server", url: `http://localhost:${PORT}/`, reuseExistingServer: false, timeout: 90_000, env: { CI: "1", E2E_PORT: String(PORT), E2E_MODEL: String(PORT + 1), WRANGLER_SEND_METRICS: "false" }, stdout: "ignore", stderr: "pipe" },
  ],
});
