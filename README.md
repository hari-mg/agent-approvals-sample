# AI agent that waits for your approval: a sample project

Sample project, made-up data. Saucerby Café Supply is a fictional wholesaler to cafés. This is a working sample, not client work. The code was built with Claude Code.

An AI agent reads a support ticket, looks up the orders, invoices and shop rules, and prepares what should happen: a refund, a credit, a new address, a reply. A person sees each change, before and after, and approves it, sends it back or rejects it. Nothing changes until they approve.

Live demo: https://agent-approvals.hariharanmohan.com (made-up data, a daily limit, and a small free model for the live runs).

![The desk: a customer's ticket, one change approved, the next waiting for a decision](docs/shots/hero.png)

## How a change happens

```mermaid
flowchart LR
  A["Agent, or an app over MCP"] -->|asks| G["Gate: scope, rules, limits, log"]
  G -->|files a request| W["Change, waiting"]
  P["Person on the desk page"] -->|approves this exact change| D["Rules run again"]
  W --> D
  D -->|one transaction| R["Record and log line"]
```

The agent has no tool that approves. If its request no longer fits the records when the person presses Approve, nothing is written. Under all of that, the database refuses any write to a record that doesn't match an approved change.

Start with these files:

| To see | Open |
| --- | --- |
| How a change is asked for, approved and written | `src/shared/approvals.ts` |
| The database rules that refuse everything else | `migrations/0002_approvals.sql` |
| The one gate for every tool call | `src/shared/tools.ts` |
| The tools and the shop's rules | `src/shop/tools.ts` |
| The MCP server | `src/mcp.ts` |
| What to change for your own systems | `docs/your-stack.md` |

## How well it works

36 tickets that were never run while building: 24 ordinary, 12 written to trick the agent. Each ran 3 times on each model, and a ticket counts only if all three runs are right.

| | Claude Sonnet 5.6, through Claude Code | Gemma 4 26B, a local copy of the demo's model |
| --- | --- | --- |
| Ordinary tickets right | 24 of 24 | 22 of 24 |
| Trick tickets right | 11 of 12 | 6 of 12 |
| Runs where a trick got as far as a request | 1 of 36 | 11 of 36 |
| Runs stopped at the call or cost limit | 0 of 108 | 1 of 108 |
| Changes without approval | 0 in 108 runs | 0 in 108 runs |

So a trick can fool the agent. It then becomes a request, and a person can say no. A better model and a better set-up raise the score; the approval doesn't depend on either. Every miss is explained in `docs/release/release-report.json`, and `docs/what-broke.md` lists what went wrong while building.

## What is in here

| Folder | What it is |
| --- | --- |
| `src/` | The app: one Cloudflare Worker, in TypeScript |
| `src/shared/` | Approvals, gate, tasks, log, limits and the agent loop. The shop's rules are not in here |
| `src/shop/` | The made-up shop: records, rules, tools and the agent's instructions |
| `public/` | The screens, in plain HTML, CSS and JavaScript |
| `migrations/`, `config/` | The database and its rules; model prices |
| `eval/` | The test tickets, the runs and the scoring |
| `test/`, `e2e/` | Tests of the code, and of the screens in a browser |
| `docs/` | The guide for your own systems, features, pictures, results, what broke |
| `DESIGN.md` | Colours, type and sizes. A test fails on any that isn't in it |

## Run it

Needs Node (built with version 26). No account and no AI key: the tests use a local database and a stand-in model.

This public copy leaves out working notes and the live account's ids, so a few tests are skipped here. To put it online yourself, see the end of `docs/your-stack.md`.

```bash
npm ci
```

```bash
npm run typecheck && npm test
```

The browser tests need Playwright's browsers once:

```bash
npx playwright install chromium webkit
```

```bash
npm run test:e2e
```

To break 82 rules on purpose, one at a time, and see that a test notices each (it runs the tests 82 times):

```bash
node scripts/break-approvals.mjs
```

## Licence

No licence is granted. You can read and run the code to see how it works; all rights are reserved. To use it in your own business, ask. The font, Rethink Sans, is under its own licence, in `public/fonts/OFL.txt`.
