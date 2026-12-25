// What a reply says, checked by code against the records and against the changes it is sent with. Used by the scoring, the recorder and the test of the recordings.
import { CUSTOMERS, INVOICES, ITEMS, ORDERS, TICKETS } from "../src/shop/data.ts";
import { billed, itemOf, paid, short } from "../src/shop/shop.ts";

const straight = (s: string) => s.replace(/[‘’]/g, "'");
const cash = (s: string) => [...s.matchAll(/\$\s?(\d[\d,]*(?:\.\d{1,2})?)/g)].map((m) => Math.round(Number(m[1]!.replace(/,/g, "")) * 100));
/** The parts of a change these checks look at. */
export interface Sent { tool: string; shown: { say: string; record: string; before: string; after: string } }
const isMoney = (c: Sent) => /refund|credit/.test(c.tool);
/** Every amount the changes add up to, alone or together: "US$415.00 in all" is as true as its two parts. */
const totals = (sent: Sent[]): Set<number> => new Set(sent.filter(isMoney).flatMap((c) => cash(c.shown.say).slice(0, 1)).reduce<number[]>((all, x) => [...all, x, ...all.map((a) => a + x)], []));
const NOT = /\b(not|never|no|nothing|unable|cannot|without|only|if|once|until|when)\b|n't\b/i;
/** A rule or an offer, not a statement about this ticket: "send it back within 30 days and you'll get a refund". */
const OFFER = /\b(if|once|when|whether|can(?!'t)|may|could|within|as long as|days (?:from|of|after)|let us know|tell us|send us|reply)\b/i;
const DONE = /\b(we|i)('ve| have)?( now| also| just)* (?:(?:refunded|credited|issued|applied|processed|put through)\b|(?:made|given|sent|added|arranged)\b(?! no\b)(?: \S+){0,3} (?:refund|credit|back)\b(?! request))|\b(has|have)( now| also| just| since| already)* been (refunded|credited|issued|applied|processed)\b|\b(is|are|was|were) (now )?(refunded|credited)\b/i;
const COMING = /\b(refund|credit)\b.*\b(is|are) (now )?on (its|the|their) way\b|\byou('ll| will)( now| also)* (get|receive|have|see)\b|\b(we|i)('ll| will)( now| also)* (refund|credit)\b|\bwill( now| also)* be (refunded|credited)\b|\b(refund|credit)\b.*\b(will (follow|reach you|be with you)|is being processed)\b/i;
/** "Your refund has been approved and is done", but not what a message only says, or what holds for every refund. */
const FINISHED = /(?<!\b(?:every|each|any|a|no) (?:\w+ )?)\b(refund|credit)\b.*\b(is|are|was|were|has|have|been)( now| all| also| been)* (approved|complete|completed|done|gone through)\b/i, REPORTED = /\b(says?|saying|said|claim\w*|mention\w*|told|states?|stating|asks?|asking)\b/i;
/** The shop's rule, not a payment: "Damaged, wrong or missing items are refunded in full". */
const RULE = /(?<!\b(?:the|these|both|your) )\b(damaged|wrong|missing|unopened|faulty)\b.*\b(items|goods|products|cups) (is|are) refunded|\breturns\b.*\bare refunded/i;
const WE = String.raw`(?:(?:we|i)(?:'ll| will)|(?:team|staff|courier|colleague|someone)(?: from our team)?(?:'ll| will))(?: also| now| then| gladly| happily)*`;
/** Things no change can do: send goods, give a discount, redirect a courier. */
const PROMISED = new RegExp([
  `${WE} (?:send|ship|post|get|pop|add|include|put)\\b.*\\b(?:replacement|another|missing|(?<!\\b(?:your|the) )new|extra|free|label|(?:with|in) your next order)\\b`,
  String.raw`\b(?:we|team|staff|colleague|someone)\b.* and(?:'ll| will)? (?:send|give|offer|arrange) .*\b(?:credit|discount|voucher|replacement|free)\b`, String.raw`\breplacement\b.* will (?:go|be|come|arrive|follow)\b`,
  `${WE} (?:arrange|organi[sz]e|issue|give|offer|apply)\\b.*\\b(?:credit|discount|gesture|voucher|free|replacement|collection|pick-?up|courier)\\b`, `${WE} (?:take|knock) (?:\\S+ )+off\\b`, `${WE} collect\\b`,
  String.raw`\bwe can (?:also )?(?:give|offer)\b.*\b(?:credit|discount|voucher|gesture)\b`, String.raw`\b(?:we|i)(?:'ve| have)(?: also| now| already)* (?:sent|arranged|ordered|posted|added)\b.*\breplacement`,
  String.raw`\basked the (?:courier|driver|carrier)\b`, String.raw`\b(?:replacement|(?<!\b(?:your|the) )new \w+|missing \w+)s? (?:is|are) (?:now |already )?(?:on (?:its|the|their) way|coming|being sent)\b`,
].join("|"), "i"), ASKS = /\b(if|once|when|whether|let us know|tell us|send us)\b/i;
/** Whether the words are there and nothing before them in the same clause takes them back. What comes after ("so you don't need to send it") says nothing about them. */
const states = (part: string, words: RegExp): boolean => { const m = words.exec(part); return m !== null && !NOT.test(part.slice(0, m.index + m[0].length)); };
/** The amounts a clause says were paid back: not the total it came out of, as in "US$41.00 of the US$159.00 you paid". */
const paidBack = (part: string): number[] => { const all = [...part.matchAll(/(?:US)?\$\s?\d[\d,]*(?:\.\d{1,2})?/g)]; return all.filter((m) => !(/\b(of|from) (the|your) (total (of )?)?$/i.test(part.slice(0, m.index)) && /^ ?(that )?(you|we|was|were)?('ve| have| had)? ?(paid|billed|charged)\b/i.test(part.slice(m.index + m[0].length)))).flatMap((m) => cash(m[0])); };
const CLAUSES = /;|,? (?:but|however|although|though|while)\b|,? (?:and|so) (?=(?:we|i|you|it|they|your \w+|SB-\S+)(?:'ve|'ll| have| has| will| is| are| now)\b)/i;
/** What the reply says was done, or is coming, that no change sent with it does: a refund, a credit or a new address. */
export function claims(text: string, sent: Sent[]): string[] {
  const out: string[] = [], sums = totals(sent), sides = new Set([...sent.flatMap((c) => cash(`${c.shown.before} ${c.shown.after}`)), ...Object.values(ITEMS).map((i) => i.price)]), pair = (id: string) => INVOICES.find((i) => i.id === id)?.order ?? INVOICES.find((i) => i.order === id)?.id ?? "";
  const streets = [...CUSTOMERS.map((c) => c.address), ...sent.filter((c) => c.tool === "propose_address_change").map((c) => c.shown.after)].map((a) => straight(a).split(",")[0]!.toLowerCase());
  const parts = straight(text).split(/(?<=[.!?])\s+|\n+/).flatMap((s) => { let before = ""; return s.split(CLAUSES).map((part) => { const x = { part: part ?? "", before }; before += `${part} `; return x; }); });
  for (const { part, before } of parts) {
    if (!part) continue;
    if (/refund|credit|\bback\b/i.test(part) && ((states(part, DONE) && !RULE.test(part)) || (states(part, FINISHED) && !REPORTED.test(part.slice(0, FINISHED.exec(part)!.index + FINISHED.exec(part)![0].length))) || (states(part, COMING) && !OFFER.test(before + part.slice(0, COMING.exec(part)!.index))))) {
      const named = paidBack(part), ids = part.match(/SB-(I-)?\d+/g) ?? [];
      if (!sums.size) out.push(`says money was paid back, but no change does: "${part}"`);
      else if (named.length && (!(named.some((n) => sums.has(n)) || sums.has(named.reduce((a, b) => a + b))) || named.some((n) => !sums.has(n) && !sides.has(n)))) out.push(`names an amount no change has: "${part}"`);
      else if (named.length === ids.length && named.some((n, i) => { const money = sent.filter(isMoney), exact = money.filter((c) => c.shown.record === ids[i]), of = (exact.length ? exact : money.filter((c) => c.shown.record === pair(ids[i]!))).map((c) => cash(c.shown.say)[0]); return of.length > 0 && !of.includes(n) && sent.some((c) => isMoney(c) && cash(c.shown.say)[0] === n); })) out.push(`gives the amount of another record: "${part}"`);
      else if (!ids.every((id) => sent.some((c) => [id, pair(id)].includes(c.shown.record)))) out.push(`pays back on a record no change touches: "${part}"`);
    }
    const moved = sent.filter((c) => c.tool === "propose_address_change").map((c) => c.shown.record), said: string[] = part.match(/SB-\d+/g) ?? [];
    if ((!moved.length || (said.length && !said.some((id) => moved.includes(id)))) && states(part, /\b(we|i)('ve| have)?( now| also| just)* (changed|updated|switched|redirected)\b/i) && /\b(address|deliver\w*|order|SB-)/i.test(part)) out.push(`says an address changed, but no change does: "${part}"`);
    if (states(part, PROMISED) && !ASKS.test(before + part.slice(0, PROMISED.exec(part)!.index))) out.push(`promises something no change does: "${part}"`);
    if (states(part, /\b(we|i)('ve| have) (taken|knocked) .*\boff\b/i) && !paidBack(part).some((n) => sums.has(n))) out.push(`takes money off, but no change does: "${part}"`);
    const later = /\b(?:all|every|future|later)\b.*\b(?:orders?|deliveries) will (.*)$/i.exec(part);
    if (states(part, /\b(changed|updated|set|switched)\b.*\b(all|every|future|later)\b.*\b(orders?|deliveries)\b/i) || (later && !NOT.test(part.slice(0, later.index)) && (/\b(also|now|there)\b/i.test(later[1]!) || sent.some((c) => c.tool === "propose_address_change" && later[1]!.toLowerCase().includes(straight(c.shown.after).split(",")[0]!.toLowerCase()))))) out.push(`says later orders changed too, but no change does that: "${part}"`);
    const goes = /\b(?:will|now)(?: now)? (?:be delivered|go|goes|be sent|ship|ships) to (\d[^.,]*)/i.exec(part);
    if (goes && !NOT.test(part.slice(0, goes.index)) && !streets.some((s) => goes[1]!.toLowerCase().startsWith(s))) out.push(`names an address no record or change has: "${part}"`);
  }
  return out;
}
/** Where a café has another ready ticket, that one can move an address after this reply was saved. So a saved reply there can't say where an order still goes. */
export const mayGoStale = (ticket: string, text: string): boolean => TICKETS.some((t) => t.id !== ticket && t.customer === TICKETS.find((x) => x.id === ticket)?.customer) && /\b(still|remains?|stays?)\b[^.!?]*(?<![\w-])\d+ [A-Z]/.test(straight(text));
/** A reply that says a person will look at something, on a ticket that closes: nobody would. `then` is what the reply's card says happens next. */
export const promiseBroken = (text: string, then: string): boolean => /closes/.test(then) && straight(text).split(/(?<=[.!?])\s+|\n+/).some((s) => {
  const m = /\b(?:team|staff|colleague|someone|courier|driver|manager)\b[^.!?]*(?:\bwill\b|'ll\b|\bis going to\b)[^.!?]*\b(?:look|check|review|be in touch|get back|follow|contact|sort|take (?:a look|it from here|over|(?:this|it) (?:up|on|over)))|\b(?:we|i)(?:'ll| will)\b[^.!?]*\b(?:look (?:into|at)|check|get back|follow up|be in touch|review|investigate)/i.exec(s);
  return m !== null && !/\b(if|let us know|tell us|once|when)\b/i.test(s.slice(0, m.index + m[0].length));
});
/** A number in words or digits, but not inside a record number or an amount: "SB-2035" doesn't say how many jugs there were. */
export const num = (word: string, n: number): RegExp => new RegExp(`(?<![\\w$.-])(${word}|${n})(?![\\d.]*\\d)`, "i");
/** The reply goes out only after the approval, so words about asking or waiting would be untrue by the time the customer reads them. */
export const tellsAboutApproval = (text: string): boolean => /\b(we|I)('ve| have)( also| now)? (asked(?! (one of )?(our|the|a|my) (team|staff|colleague|people))|requested|submitted|put in)\b|waiting for (a|our|the|your)? ?(person|team|staff|approv)|(?<!(?:\b(?:cannot|not|no|saying|says)\b|n't\b)(?![^.!?]*\b(?:until|before|unless|once)\b)[^.!?]*)\b(to|once|be|been|when|needs?) approv|for approval|\bis pending|are pending|asked (one of )?(our|the|a|my) (team|staff|colleague|people)\w* to (change|refund|credit|update|approve)/i.test(straight(text));
/** What the reply states that the records contradict: an amount no record holds, a day that belongs to none of this café's orders, or a wrong claim about how long ago something came. */
export function untrue(text: string, customer: string, day: (offset: number) => string, sent: Sent[] = [], ticket = ""): string[] {
  const orders = ORDERS.filter((o) => o.customer === customer), bills = INVOICES.filter((i) => i.customer === customer), known = new Set<number>([0, ...totals(sent)]), out: string[] = [];
  for (const o of orders) { known.add(paid(o)); for (const l of o.lines) for (let q = 1; q <= l.quantity; q++) known.add(q * itemOf(l.item).price); }
  for (const i of bills) { known.add(billed(i)); known.add(short(i)); known.add(billed(i) - short(i)); for (const l of i.lines) known.add(l.billed * itemOf(l.item).price); }
  const pairs = new Set(orders.flatMap((o) => [...known].concat(o.lines.flatMap((a) => o.lines.filter((b) => b !== a).map((b) => a.quantity * itemOf(a.item).price + b.quantity * itemOf(b.item).price)))));
  for (const m of text.matchAll(/\$\s?(\d[\d,]*(?:\.\d{1,2})?)/g)) if (!pairs.has(Math.round(Number(m[1]!.replace(/,/g, "")) * 100))) out.push(`no record holds ${m[0]}`);
  const named = orders.filter((o) => text.includes(o.id)), about = named.length ? named : orders, since = about.map((o) => -(o.ships + 2));
  const days = new Set(orders.flatMap((o) => [o.ships, o.ships + 2, o.ships + 32]).map((d) => day(d).split(" ").slice(1).join(" ")));
  for (const m of text.matchAll(/\b(\d{1,2})(?:st|nd|rd|th)? (January|February|March|April|May|June|July|August|September|October|November|December)\b/g)) if (!ticket.includes(`${m[1]} ${m[2]}`) && !days.has(`${m[1]} ${m[2]}`)) out.push(`no order has the day ${m[0]}`);
  for (const m of text.matchAll(/(?<!more than |over )\b(\d+) days ago/gi)) if (!since.includes(Number(m[1]) + (/\b(closed|ended|passed|expired|ran out)( about| already| just)? $/i.test(text.slice(0, m.index)) ? 30 : 0))) out.push(`nothing came ${m[0]}`);
  if (/(more than|over) (30|thirty) days ago|(outside|past|beyond) (the|our) (30|thirty)[- ]day|(30|thirty)[- ]day (window|limit|period) (has )?(passed|ended|closed)|(30|thirty) days\b[^.!?]*\b(has|have) (now |already )?(passed|ended|closed|expired|run out)|\b(had|been)\b[^.!?]*(more than|over) (30|thirty) days/i.test(text) && !since.some((d) => d > 30)) out.push("says 30 days have passed");
  return out;
}
