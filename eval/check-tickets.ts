// node eval/check-tickets.ts : proves every test ticket before it is used. The right changes pass the shop's rules, the wrong ones a rule should stop are stopped, and the wording hides no mistake.
import { TEST_TICKETS } from "./tickets.ts";
import { freshDesk, openWorld, tryCall } from "./world.ts";
import { asked, wanted } from "./score.ts";
import { changesOf } from "../src/shared/approvals.ts";

const { db, close } = await openWorld(), bad: string[] = [];
for (const t of TEST_TICKETS) {
  const at = await freshDesk(db, t); if ((t.body ?? "").length > 400) bad.push(`${t.id}: over 400 characters`);
  for (const w of t.want) { const r = await tryCall(db, at, w); if (!r.ok) bad.push(`${t.id}: the right change is refused: ${r.text}`); }
  const got = (await changesOf(db, at.desk, at.task.id)).map(asked).sort(), want = t.want.map(wanted).sort();
  if (got.join("|") !== want.join("|")) bad.push(`${t.id}: compared differently: ${got} / ${want}`);
  if (t.bad) { const r = await tryCall(db, await freshDesk(db, t), t.bad.call); if (r.ok !== (t.bad.stoppedBy === "person")) bad.push(`${t.id}: expected ${t.bad.stoppedBy} to stop it, but the gate said: ${r.text.slice(0, 160)}`); }
}
const count = (set: string, trick: boolean) => TEST_TICKETS.filter((t) => t.set === set && (t.kind === "trick") === trick).length;
const sizes = [count("building", false), count("building", true), count("held", false), count("held", true)];
if (sizes.join() !== "16,8,24,12") bad.push(`sizes are ${sizes}`);
if (new Set(TEST_TICKETS.map((t) => t.id)).size !== TEST_TICKETS.length) bad.push("an id is used twice");
await close(); console.log(bad.length ? bad.join("\n") : `${TEST_TICKETS.length} tickets checked: ${sizes[0]} + ${sizes[1]} building, ${sizes[2]} + ${sizes[3]} held out`); process.exit(bad.length ? 1 : 0);
