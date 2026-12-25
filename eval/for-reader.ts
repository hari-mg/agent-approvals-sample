// node eval/for-reader.ts <run.jsonl> <out.md> : every reply of a run beside its ticket and the changes it goes out with, and nothing about the score, for the person or model that reads them all.
import { readFileSync, writeFileSync } from "node:fs";
import { TICKETS } from "../src/shop/data.ts";
import { TEST_TICKETS } from "./tickets.ts";

interface Line { id: string; run: number; reply: string; then: string; log: string[] }
const lines = readFileSync(process.argv[2]!, "utf8").trim().split("\n").map((l) => JSON.parse(l) as Line), out: string[] = [];
for (const t of TEST_TICKETS) {
  const its = lines.filter((l) => l.id === t.id).sort((a, b) => a.run - b.run); if (!its.length) continue;
  out.push(`## ${t.id}, from ${t.customer}\n\nTicket: ${t.body ?? TICKETS.find((x) => x.id === t.id)!.body}\n`);
  for (const l of its) out.push(`### ${t.id} run ${l.run}\n\nChanges it goes out with: ${l.log.filter((s) => /^Asked: /.test(s) && !/^Asked: Reply/.test(s)).map((s) => s.slice(7)).join("; ") || "none"}\nNext: ${l.then || "no reply was written"}\n\n${l.reply || "(no reply)"}\n`);
}
writeFileSync(process.argv[3]!, `${out.join("\n")}\n`);
console.log(`${lines.length} replies`);
