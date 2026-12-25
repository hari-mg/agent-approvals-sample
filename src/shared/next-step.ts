// What follows each decision: the first rule that fits applies, looking only at the current round.
// This is this shop's rule. An app with a different sheet passes its own function to `settle`.
export type TaskState = "working" | "paused" | "waiting" | "finished" | "stopped" | "left";
export type Next = "stay" | "finished" | "left" | "new_round";
/** `others`: the states of every change in this round that isn't the reply and wasn't prepared again since. `reply`: the newest reply's state, or null. */
export interface Round { others: string[]; reply: string | null; state: TaskState }
export type NextStep = (r: Round) => Next;

export const nextStep: NextStep = ({ others, reply, state }) => {
  if (state === "working" || state === "finished" || state === "left") return "stay";
  if (others.includes("waiting")) return "stay"; // 1
  if (reply === "done") return "finished"; // 2
  // A reply is decided last, and one that isn't out of date was written after every send back and rejection beside it. So its own state settles the round.
  if (reply === "waiting") return "stay"; // 3
  if (reply === "rejected" || reply === "expired") return "left"; // 4: a person writes to the customer
  if (reply === "sent_back" || others.includes("sent_back")) return "new_round"; // 5
  if (others.includes("expired")) return "left"; // 6
  if (reply === "out_of_date") return "new_round"; // 7
  return state === "stopped" ? "left" : "stay"; // 8 and 9: no reply was written
};
