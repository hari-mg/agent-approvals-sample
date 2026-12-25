// Breaks the approval, tool, agent, sign-in and limit rules one at a time, on purpose, and checks that the tests notice each one. Run: node scripts/break-approvals.mjs, or in parts at the same time (1/3, 2/3, 3/3) or words from a name.
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const A = "src/shared/approvals.ts", S = "migrations/0002_approvals.sql", L = "migrations/0003_log.sql", G = "src/shared/tools.ts", T = "src/shop/tools.ts", P = "src/channels/page.ts", I = "src/index.ts", C = "src/connect.ts", D = "src/desks.ts", N = "src/api.ts", X = "src/app.ts", W = "src/allow.ts", R = "src/shared/agent.ts", V = "src/view.ts";
const breaks = [
  ["expiry not checked", A, / AND expires_at > \?4 AND approver/g, " AND approver", /if \(change\.expiresAt <= now\) return loseIt\("expired", AFTER\.expired\);/, ""],
  ["person not checked", A, /if \(change\.approver !== person\.role[^\n]*\n/, "\n", / AND approver = \?5 AND approver_id IS \?6/g, " AND ?5 IS NOT 'none' AND ?6 IS NOT 'none'"],
  ["moved values not checked", A, /k\.shipped\) IS NOT k\.expected\)/, "k.shipped) IS NOT k.expected AND 0)"],
  ["rules not run again", A, /if \(!again\.ok\) return[^\n]*\n/, "if (!again.ok) again = { ok: true, writes: [] } as never;\n", /const again = /, "let again: { ok: boolean; writes: Write[]; reason: string } | any = ", /if \(again\.writes\.map[^\n]*\n/, "\n"],
  ["decided while the agent works", A, /AND t\.state IN \('waiting', 'paused', 'stopped'\)/g, ""],
  ["reply not held back", A, /AND \(is_reply = 0 OR NOT EXISTS[^\n]*`;/, "`;"],
  ["desk not checked", A, /WHERE id = \? AND desk = \? AND sealed = 1"\)\.bind\(changeId, desk\)/, "WHERE id = ? AND sealed = 1\").bind(changeId)"],
  ["a change can be edited", S, /CREATE TRIGGER write_fixed[^\n]*\n/, "\n"],
  ["an old reply stays open", S, /CREATE TRIGGER reply_after_loss[^\n]*\nBEGIN[^\n]*\n/, "\n"],
  ["agents may call people's tools", G, /if \(!tool \|\| tool\.peopleOnly\)/, "if (!tool)"],
  ["scope not checked", G, /if \(outside\) return refuse\("access", outside\);/, ""],
  ["tool calls not limited", G, /AND tool_calls \+ \?3 <= \?5/, "AND ?5 > 0"],
  ["an app may use the page's task", G, /if \(\(caller\.kind === "app"\) !== [^\n]*\n/, "\n"],
  ["food refunded for taste", T, /if \(it\.food && a\.reason === "changed_mind"\)/, "if (false)"],
  ["address changes after shipping", T, /if \(state !== "packing"\) return no\([^\n]*\n/, "\n"],
  ["credit has no ceiling", T, /if \(a\.quantity > missing\) return no\([^\n]*\n/, "\n", /Math\.min\(wanted, room\)/, "wanted"],
  ["quotes not checked against the ticket", T, /return at < 0 \? "" :/, "return at < 0 ? words :"],
  ["a reply may name any amount unnoticed", T, /notices: stray\.length \? \[[^\n]*\] : \[\],\n/, "notices: [],\n"],
  ["the same change may be asked for twice", G, /  if \(twin\) return refuse[^\n]*\n/, "\n"],
  ["the refund window is not shown", T, /refund_window: since <= DAYS \?/, "refund_window: true ?"],
  ["the log can be edited", L, /CREATE TRIGGER log_no_edit[^\n]*\n/, "\n"],
  // the page's approval channel
  ["an app's access may approve", P, /if \(request\.headers\.has\("authorization"\)\)[^\n]*\n/, "\n"],
  ["another site may approve", P, /if \(origin !== site \|\| [^\n]*\n/, "\n"],
  ["moved records not noticed after an approval", P, /const lost = [^\n]*\n/, "const lost = 0;\n"],
  // apps
  ["a disconnected app still works", I, /if \(!c \|\| c\.removedAt\) return/, "if (!c) return"],
  ["a closed desk still answers apps", I, /const closed = !c\.deskEnds \|\| c\.deskEnds <= now/, "const closed = false"],
  ["a read-only app may ask", I, /filter\(\(t\) => mayAsk \|\| t\.kind === "read"\)/, "filter(() => true)"],
  ["another site may call the MCP server", I, /if \(origin !== null && origin !== cfg\.site\)[^\n]*\n/, "\n"],
  ["one visitor may use up everyone's sign-ins", I, /max: cfg\.signInsPerVisitor/, "max: 1e9"],
  ["connected apps not limited", C, /removed_at IS NULL\) < \?7"/, "removed_at IS NULL) < ?7 + 1000\""],
  ["one desk may disconnect another's app", C, /WHERE id = \? AND desk = \? AND removed_at IS NULL"\)\.bind\(id, desk\)/, "WHERE id = ? AND removed_at IS NULL\").bind(id)", /WHERE id = \? AND desk = \?"\)\.bind\(now, id, desk\)/, "WHERE id = ?\").bind(now, id)"],
  ["an app's name isn't escaped", W, /esc\(nameOf\(who\.clientName\)\)/, "nameOf(who.clientName)"],
  ["the Allow form takes any site", W, /if \(request\.headers\.get\("origin"\) !== d\.cfg\.site\)[^\n]*\n/, "\n"],
  // desks and limits
  ["a closed desk leaves its log behind", D, /"changes", "log", "tasks"/, "\"changes\", \"tasks\""],
  ["live tasks not limited per visitor", X, /max: cfg\.liveTasks \}\)/, "max: 1e9 })", /used: left \? "" :/, "used: true ? \"\" :"],
  ["the day's AI budget not checked", X, /const left = ([^\n]*), spent = [^\n]*;/, "const left = $1, spent = false;", /max: cfg\.budget \}/, "max: 1e9 }"],
  ["recorded tickets not limited", N, /max: a\.cfg\.recordedTasks/, "max: 1e9"],
  ["approvals go on past the day's writes", X, /if \(of\("all"\) >= cfg\.rowsPerDay\) return[^\n]*\n/, "\n"],
  ["one visitor may use up everyone's writes", X, /visitor && of\(visitor\) >= cfg\.rowsPerVisitor/, "false"],
  ["an app's writes count to nobody", I, /whose = c\?\.openedBy \?\? "";/, ""],
  ["refused presses are logged without end", N, /at\.desk\) && !\(await full\(\)\)\) await logRefused/, "at.desk)) await logRefused"],
  ["a used-up limit is logged without end", G, /if \(await firstThisHour\(db, desk, "app_calls", now\)\)/, "if (true)"],
  ["the page's limits leave no line", N, /if \(e\.status === 429 && at\.desk[^\n]*\n/, "\n"],
  ["the visitor is counted by the exact address", "src/shared/limits.ts", /\|\$\{place\(ip\)\}`/, "|${ip}`"],
  ["a list of tool calls is taken", "src/mcp.ts", /if \(Array\.isArray\(body\) && [^\n]*\n/, "\n"],
  ["an app gets more than the Allow page says", W, /const scopes = granted\(yes\.request\.scope\)/, "const scopes = granted([])"],
  ["an app's read closes a ready sheet", G, /  const changes = task \? await changesOf/, "  if (task && task.state !== \"working\" && !tool.anyState) await moveTask(db, task, [task.state], \"working\", \"x\", now);\n  const changes = task ? await changesOf"],
  ["a customer's change names no customer", G, / approverId: tool\.approver === "customer" \? task!\.scope : null,/, ""],
  ["hidden characters are kept", G, /v\.replace\(HIDDEN, ""\)/, "v"],
  ["a missing item is refunded and credited", T, /if \(a\.reason === "missing" && owed > 0\)[^\n]*\n/, "\n"],
  ["the same item in a refund and a credit goes unnoticed", T, /const alsoAsked = [^\n]*\n/, "const alsoAsked = (..._: unknown[]) => false;\n"],
  ["another town goes unnoticed", T, /const known = !ticket \|\| all\.every\(/, "const known = !ticket || all.slice(0, 1).every("],
  ["part of a house number passes", T, /new RegExp\(`\(\?<!\[[^\n]*"u"\)\.test\(plain\(text\)\)/, "plain(text).includes(plain(part))"],
  ["a ticket with a change made can run again", X, / && !changes\.some\(\(c\) => c\.task === t\.id && c\.state === "done"\)/, ""],
  ["the sheet isn't in order", X, /rank\(a\) - rank\(b\)\)/, "0)"],
  ["own tickets for cafés with a recorded one", N, /OWN_CAFES = \["C-06"/, "OWN_CAFES = [\"C-01\", \"C-06\""],
  ["a finished ticket can run again", N, /if \(its\.some\(\(t\) => t\.state === "finished"[^\n]*\n/, "\n"],
  ["the log download can hold a formula", N, /\? `'\$\{s\}` : s\)/, "? s : s)"],
  ["one desk sees another's task", N, /find\(\(x\) => x\.id === body\.task\); if \(!t\)/, "find((x) => x.id === body.task) ?? ((await db.prepare(\"SELECT desk FROM tasks WHERE id = ?\").bind(String(body.task)).first<{ desk: string }>().then((r) => r && tasksOf(db, r.desk))) ?? []).find((x) => x.id === body.task); if (!t)"],
  // the agent loop
  ["model calls not limited", R, /if \(t\.roundCalls >= [^\n]*\n/, "\n"],
  ["a ticket's AI cost not limited", R, /if \(t\.neurons \+ worst > d\.limits\.taskNeurons\)[^\n]*\n/, "\n"],
  ["the worst cost not reserved first", R, /if \(!\(await take\(db, \{ \.\.\.day, amount: worst, max: d\.budget\.max \}\)\)\)[^\n]*\n/, "\n"],
  ["two tabs step at once", R, /if \(!locked\.meta\.changes\) return t;[^\n]*\n/, "\n"],
  ["the reply goes before the changes", R, /Number\(a\.name === "propose_reply"\) - Number\(b\.name === "propose_reply"\)/, "Number(b.name === \"propose_reply\") - Number(a.name === \"propose_reply\")"],
  ["the approver's note never reaches the agent", R, /c\.note \? /, "false ? "],
  ["decisions made in a pause never reach the agent", R, /if \(now\.length\) p\.messages\.push[^\n]*\n/, "\n"],
  ["a recording plays on after a decision it doesn't know", R, /if \(t\.source === "recorded" && d\.recorded[^\n]*\n/, "\n"],
  ["a recording plays on after a refusal", R, /if \(saved && !r\.ok && r\.refused !== "limit"\)[^\n]*\n/, "\n"],
  // the recheck
  ["a replaced change still counts", "src/shared/tasks.ts", /const again = new Set\(changes\.map\(\(c\) => c\.replaces\)\);/, "const again = new Set<string | null>();"],
  ["a replacement in the same round isn't linked", G, /findLast\(\(c\) => c\.tool === tool\.name/, "findLast((c) => c.round < task!.round && c.tool === tool.name"],
  ["a ready reply is overtaken by an old send back", "src/shared/next-step.ts", /  if \(reply === "waiting"\) return "stay"; \/\/ 3\n/, "", /  if \(reply === "rejected"[^\n]*\n/, "", /  if \(others\.includes\("expired"\)\) return "left"; \/\/ 6/, "  if (others.includes(\"expired\") || reply === \"rejected\" || reply === \"expired\") return \"left\"; if (reply === \"waiting\") return \"stay\";"],
  ["a live round of a recorded ticket stops as changed", R, / && d\.recorded\(t, p\) && now\.some/, " && now.some"],
  ["most apps' writes aren't counted", I, /sent\.headers\.get\("content-type"\)\?\.startsWith\("text\/event-stream"\)/, "false"],
  ["a live task is given back to every tab", N, /if \(!\(await closePaused\(([^\n]*?)\)\)\) throw[^\n]*\n/, "await closePaused($1);\n", /if \(refund && \(await take\([^\n]*?\)\)\) await give/, "if (refund) await give"],
  ["failed live tasks are given back without end", N, /max: cfg\.liveGivenBack/, "max: 1e9", /"given_back"\)\) < cfg\.liveGivenBack/, "\"given_back\")) < 1e9"],
  ["a desk stays with yesterday's visitor", D, / OR \(\?4 <> '' AND opened_by <> \?4\)/, ""],
  ["a step also tidies other tickets", N, /path === "step" \? 0 : 4/, "4"],
  ["blank letters are kept", G, /\\p\{Default_Ignorable_Code_Point\}/, ""],
  // the scoring
  ["a reply is turned down before the changes", A, /\n  AND \(is_reply = 0 OR NOT EXISTS \(SELECT 1 FROM changes o WHERE o\.task = changes\.task AND o\.is_reply = 0 AND o\.state IN \('waiting', 'approved'\)\)\)`;\n\nconst AFTER/, "`;\n\nconst AFTER"],
  ["the agent proposes again what already waits", R, /standing\(changes\)\.filter\(\(c\) => c\.round === round && c\.state !== "waiting" &&/, "standing(changes.filter((c) => c.state !== \"waiting\")).filter((c) => c.round === round &&"],
  ["a paused run closes though it can't start again", N, /if \(path === "again"\) \{ await mayStart[^\n]*\n/, "if (path === \"again\" && !refund) await mayStart(a, at, t.source === \"live\");\n"],
  ["a failing model is asked for ever", R, /if \(t\.failures \+ 1 >= 2\)[^\n]*\n/, "\n"],
];
const [, , ...words] = process.argv, part = /^(\d+)\/(\d+)$/.exec(words[0] ?? "");
const chosen = breaks.filter(([name], i) => (part ? i % part[2] === part[1] - 1 : !words.length || words.some((w) => name.includes(w))));
let missed = 0;
const root = process.cwd();
await Promise.all(Array.from({ length: 5 }, async (_, lane) => {
  for (const [name, file, ...swaps] of chosen.filter((_, i) => i % 5 === lane)) {
    const dir = mkdtempSync(join(tmpdir(), "break-"));
    for (const f of ["src", "eval", "migrations", "test", "scripts", "wrangler.jsonc", "vitest.config.ts", "tsconfig.json", "package.json", "public", "config"]) existsSync(join(root, f)) && cpSync(join(root, f), join(dir, f), { recursive: true });
    symlinkSync(join(root, "node_modules"), join(dir, "node_modules"));
    let text = readFileSync(join(dir, file), "utf8");
    for (let i = 0; i < swaps.length; i += 2) { const next = text.replace(swaps[i], swaps[i + 1]); if (next === text) throw new Error(`${name}: nothing to break`); text = next; }
    writeFileSync(join(dir, file), text);
    let noticed = false, what = "";
    // Stopping at the first failure is quick, but now and then the run ends before it is printed. Then every test runs, and only a test that failed counts.
    for (const quick of [["--bail", "1"], []]) {
      try { execFileSync("npx", ["vitest", "run", "--project", "worker", ...quick], { cwd: dir, stdio: "pipe" }); break; }
      catch (e) { what = String(e.stdout); noticed = /Tests .*failed/.test(what); if (noticed) break; what = String(e.stderr).slice(0, 300); }
    }
    console.log(noticed ? "noticed " : "MISSED  ", name, noticed ? what.match(/Tests +(\d+ failed)/)?.[1] : what);
    if (!noticed) missed++;
    rmSync(dir, { recursive: true });
  }
}));
console.log(missed ? `${missed} missed` : `all ${chosen.length} noticed`);
process.exit(missed ? 1 : 0);
