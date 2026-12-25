# Moving this to your own systems

This is a working sample built around a demo, not a product to install. The approval design carries over. The parts that touch your records, your people and your tickets are built for you. File names are from this folder.

## In short

| Piece | In the sample | For you |
| --- | --- | --- |
| Approval design: ask, approve one exact change, check again, write, log | Built and tested | Keep the design and its tests. The code that touches records changes with your store |
| Tools and rules | A made-up shop's | Written for your process |
| Records | A demo table | Your database or your systems' APIs |
| Approvers | Whoever has the page open | Your staff sign-in |
| Tickets | 14 samples (six on the page, the rest for a connected app), and any the visitor writes. One message each | Your inbox or help desk, with the customer's answers |
| What keeps the agent going | The open page | A queue or a scheduled job |
| Sending the reply | Saved, never sent | Your email or help desk |
| Model | A small free one | Settings, a price and new limits |
| Where it runs | Cloudflare: Workers, D1 (its database), KV, and its sign-in library | The same, or a rewrite of those parts |

## What carries over

- **The approval step** (`src/shared/approvals.ts`, `migrations/0002_approvals.sql`). The agent files an exact request. A person approves that one request. Your rules run again at that moment. If the result would be any different, nothing is written.
- **The gate** (`src/shared/tools.ts`). Every tool call, from your agent or a connected app, goes through `callTool`: one list of tools, input checks, one customer per task, limits, the log. It can file a request. It never imports the function that approves.
- **The tests** (`test/shared/`, `test/unit/source-rules.test.ts`, `scripts/break-approvals.mjs`). The script breaks 82 rules on purpose, one at a time, and checks that a test notices each. Run them against your version too.

## Records: the choice that matters most

**1. Your records are in a database this code may write to.** This gives the strongest version: approval, write and log line in one transaction, with the database refusing a write that has no matching approval.

- The sample does this for one table of its own, `records`. The write, the triggers and the "has it moved?" check have to be made for each of your tables.
- On Postgres, the triggers and several queries are rewritten. SQLite, which D1 is built on, runs one write at a time. Postgres doesn't, so two approvals that rely on the same record need a row lock or serializable isolation, and a test that presses both at once.
- The database checks that a change is marked approved. It can't know that a person did it. Code with full access to the database could mark one itself, so give the agent's side an account that can't.

**2. Your records are behind an API** (a shop, a help desk, a billing service). One transaction can't cover a write that leaves the database.

- Save the approval first. Then call the API, with the change's id as the key that stops a repeat, where the API takes one. Then save the result.
- Add a "failed" state and a retry. The sample goes from approved to done in one step, so it has neither.
- Keep the API's write key in a separate service that only approved changes reach. In the sample the agent and the approvals run in one app, so this means splitting it.

**In both cases, read the live values again at approval.** The sample remembers every value a rule looked at (`tracked()` in `src/ports/records.ts`) and compares them at approval, but only with its own table. If your records can change elsewhere, compare with the real ones, or an edit made in between can be overwritten.

## People

- **Staff sign-in.** `Person` in `src/shared/approvals.ts` says who is deciding, and only a channel such as `src/channels/page.ts` may make one. Put the staff member's name in `label`. Leave `id` as `null` for staff: today it must match the one named on the request, and staff requests name nobody. To name approvers or set limits by amount, change that rule.
- **A shared desk.** A demo desk belongs to one browser, so two people would get two desks. Yours is one desk for the company, opened by sign-in.
- **The Allow page** (`src/allow.ts`), where a person connects an app, needs the same sign-in.
- **A second check on money.** Anyone, or any program, driving a signed-in browser can press Approve.

## Demo settings that would get in your way

| In the demo | Where |
| --- | --- |
| A desk closes 24 hours after its last use, and is later deleted with its log | `DESK_HOURS`, `src/desks.ts` |
| A request nobody decides expires after 24 hours, so Friday's is gone by Monday | `CHANGE_HOURS` |
| 2 live tickets a day for each internet address, so an office shares them | `VISITOR_LIVE_TASKS` |
| Approvals pause until 00:00 UTC once 1,500 saved rows come from one address in a day, or 20,000 in all | `VISITOR_ROWS_WRITTEN`, `DAILY_ROWS_WRITTEN` |
| A connected app gets 60 tool calls an hour | `APP_CALLS_PER_HOUR` |
| Apps can sign in until 00:00 UTC or 60 sign-in requests from one address, 300 in all. Connecting takes four | `VISITOR_SIGN_INS`, `SIGN_INS_PER_DAY` |
| One ticket at a time for each desk | `mayStart` in `src/api.ts` |
| Order dates count from the day the desk opened | `src/shop/shop.ts` |
| The log shows and downloads the latest 2,000 lines | `src/shared/log.ts` |
| A team alert is sent only when the page or a connected app has prepared a ticket | `tellTeam` in `src/api.ts` |

Most limits are settings in `wrangler.jsonc`, listed twice (local and live), and a missing one stops the app. A few are in the code: five tool calls a step and a 40-second lock, both in `src/shared/agent.ts`.

A queue in place of the open page does what the page's `step` request does in `src/api.ts`: call `step`, send the alert, and call `settle` after decisions. An app connected over MCP drives itself.

## Model

| Setting | What it is |
| --- | --- |
| `CHAT_PROVIDER` | `workers-ai`, `anthropic`, or `openai-compatible` (also for a model on your own server) |
| `CHAT_MODEL` | The provider's name for the model |
| `CHAT_API_KEY` | A secret: `npx wrangler secret put CHAT_API_KEY --env production`. Never in a file |
| `CHAT_BASE_URL`, `CHAT_EXTRA` | For `openai-compatible` only: its address, and extra fields as JSON |
| `CHAT_STANDBY_MODEL` | Takes over when the first model has been switched off. The code knows Cloudflare's wording and status 410, so check what your provider sends. Same provider. Empty for none |
| `CHAT_TIMEOUT_MS` | 25,000 if not set. Keep it under the 40-second lock |

With any new model:

1. **Add its price** to `config/prices.json`, or the agent can't make its first call. The unit is Cloudflare's: divide the price in US dollars per million tokens by 0.011, then multiply by 1,000.
2. **Raise the cost limits.** `TASK_NEURONS` (one ticket) and `DEMO_DAILY_NEURONS` (one day) fit a small free model. They would stop a larger one early.
3. **Make one real call first.** The `anthropic` and `openai-compatible` adapters are tested with stand-in replies, not a paid account. The `anthropic` one doesn't ask for prompt caching, so a ticket costs more than in our test report, where caching was on.
4. **Run your own test tickets.** In our test the approval held with both models, but the smaller one was fooled in 11 of 36 trick runs, against 1 of 36. Each of those is a wrong request a person has to catch.

## Your own agent or framework

The agent loop is one file, `src/shared/agent.ts`. LangGraph, an agents kit or your own code can take its place:

- Connect it to `/mcp`, as Claude does. It can read and ask, under the same rules, and it can't approve. This is the safer way.
- Or run it inside, and send every tool call through `callTool`. Then it shares an app with the approvals, so the database account above matters.

Don't give it a second route to your records. The promise holds only while the gate is the one way in.

## Names, words and setting it up

The shop's name and rules are in `src/shop/`, `src/mcp.ts`, `src/index.ts`, `src/allow.ts`, `src/connect.ts`, `src/api.ts`, `src/channels/page.ts` and `public/`. A few words about the reply are in `src/shared/agent.ts`. The demo's ticket numbers are also fixed in `src/api.ts`. The agent's instructions are `SYSTEM` in `src/shop/agent.ts`.

To set it up on Cloudflare:

1. Create a D1 database and a KV store.
2. In `wrangler.jsonc`, under `production`: put in their two ids, and your address in both `routes` and `SITE`. If your sign-in covers more than one account, add `"account_id"` at the top of the file.
3. Make the tables: `npx wrangler d1 migrations apply agent-approvals --remote --env production`.
4. Set the secrets below, then run `npm run deploy`.

Secrets are set with `wrangler secret put`: `VISITOR_SECRET`, `CHECK_KEY` (for the daily check: have your own scheduler run `node scripts/daily-check.mjs` once a day with `DEMO_URL` and the same `CHECK_KEY`), and `ALERT_URL` if you want team alerts (Slack's incoming webhook, or anything that takes the same message).
