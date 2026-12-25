// A stand-in for the AI model in tests, in the shape OpenAI, Ollama and Workers AI share. It handles the six ready tickets the way a careful agent would,
// follows a Send back by asking again, and fails when a ticket says so. It never runs in the Worker: tests start it outside.
import { readFileSync } from "node:fs";
const recordings = () => JSON.parse(readFileSync(new URL("../src/shop/recordings.json", import.meta.url), "utf8"));

export function answer(body) {
  const talk = body.messages, last = talk.findLast((m) => m.role === "user")?.content ?? "", ticket = /Handle ticket (T-\d+)/.exec(talk.find((m) => m.role === "user")?.content ?? "")?.[1] ?? "";
  const done = talk.slice(talk.findLastIndex((m) => m.role === "user") + 1).filter((m) => m.role === "assistant").length;
  if (/FAIL|billed four cases, three came/.test(JSON.stringify(talk))) return { status: 500, body: { error: "made to fail" } };
  let calls;
  if (/^The person has decided/.test(last)) {
    const before = talk.flatMap((m) => m.tool_calls ?? []).map((c) => ({ name: c.function.name, arguments: JSON.parse(c.function.arguments) }));
    const again = [...last.matchAll(/\(([\w-]+)\): SENT BACK\. Propose/g)].map(([, rec]) => before.findLast((c) => c.name.startsWith("propose_") && c.name !== "propose_reply" && JSON.stringify(c.arguments).includes(rec))).filter(Boolean);
    calls = [...again, { name: "propose_reply", arguments: { message: "Hello,\nThanks for your patience. Here is where things stand now.\nSaucerby Café Supply", then: "close" } }];
  } else if (recordings()[ticket]) calls = recordings()[ticket].steps[done]?.calls ?? [];
  else calls = done === 0 ? [{ name: "get_ticket", arguments: { ticket_id: ticket } }] : [{ name: "propose_reply", arguments: { message: "Hello,\nThanks for writing. Someone from our team will look at this.\nSaucerby Café Supply", then: "pass_to_staff" } }];
  return { status: 200, body: { choices: [{ message: { role: "assistant", content: "", tool_calls: calls.map((c, i) => ({ id: `f${done}_${i}`, type: "function", function: { name: c.name, arguments: JSON.stringify(c.arguments) } })) } }], usage: { prompt_tokens: 900, completion_tokens: 60 } } };
}
