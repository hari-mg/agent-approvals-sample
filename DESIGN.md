---
version: alpha
name: The Conversation (AI agent that waits for your approval)
description: A help desk where the agent's requests sit inside the customer's conversation. Espresso rail, white thread, apricot for anything that is only proposed.
colors:
  light:
    paper: "#FFFFFF"
    ink: "#2B1810"
    soft: "#66534A"
    line: "#DCD6D2"
    side: "#F2F3F3"
    rail: "#2B1810"
    on-rail: "#FBEFE6"
    rail-soft: "#D3BDB0"
    rail-act: "#4A2F23"
    on-rail-act: "#FFFFFF"
    apricot: "#FFD5B3"
    on-apricot: "#2B1810"
    milk: "#FFF1E5"
    done: "#2B1810"
    on-done: "#FBEFE6"
    btn: "#2B1810"
    on-btn: "#FFFFFF"
    focus: "#B0470F"
  dark:
    paper: "#1B1310"
    ink: "#F7EDE6"
    soft: "#C9B5A9"
    line: "#4B3A31"
    side: "#261B16"
    rail: "#0F0907"
    on-rail: "#FBEFE6"
    rail-soft: "#D3BDB0"
    rail-act: "#3A261D"
    on-rail-act: "#FFFFFF"
    apricot: "#F2B07C"
    on-apricot: "#2B1810"
    milk: "#3A2417"
    done: "#F7EDE6"
    on-done: "#2B1810"
    btn: "#F7EDE6"
    on-btn: "#2B1810"
    focus: "#FFB27A"
typography:
  head-font:
    fontFamily: '"Rethink Sans", system-ui, sans-serif'
  body-font:
    fontFamily: '"Rethink Sans", system-ui, sans-serif'
  scale:
    note: 0.875rem
    small: 0.9375rem
    body: 1.0625rem
    lead: 1.125rem
    head: 1.25rem
    title: 1.5625rem
    mark: 1.6875rem
rounded:
  tag: 4px
  nav: 8px
  control: 10px
  card: 14px
  round: 50%
spacing:
  unit: 4px
  steps: [4, 8, 12, 16, 24, 32, 48]
motion:
  quick:
    duration: 150ms
    timingFunction: ease
  settle:
    duration: 300ms
    timingFunction: ease-out
  loading:
    duration: 1200ms
    timingFunction: ease-in-out
components:
  page:
    backgroundColor: "{colors.light.paper}"
    textColor: "{colors.light.ink}"
  quiet-text:
    backgroundColor: "{colors.light.paper}"
    textColor: "{colors.light.soft}"
  records-side:
    backgroundColor: "{colors.light.side}"
    textColor: "{colors.light.soft}"
  rail:
    backgroundColor: "{colors.light.rail}"
    textColor: "{colors.light.rail-soft}"
  rail-current:
    backgroundColor: "{colors.light.rail-act}"
    textColor: "{colors.light.on-rail-act}"
  change-card:
    backgroundColor: "{colors.light.milk}"
    textColor: "{colors.light.soft}"
    rounded: "{rounded.card}"
  quoted-words:
    backgroundColor: "{colors.light.apricot}"
    textColor: "{colors.light.on-apricot}"
  changed-value:
    backgroundColor: "{colors.light.done}"
    textColor: "{colors.light.on-done}"
    rounded: "{rounded.nav}"
  button-primary:
    backgroundColor: "{colors.light.btn}"
    textColor: "{colors.light.on-btn}"
    rounded: "{rounded.control}"
    height: 44px
  page-dark:
    backgroundColor: "{colors.dark.paper}"
    textColor: "{colors.dark.ink}"
  quiet-text-dark:
    backgroundColor: "{colors.dark.paper}"
    textColor: "{colors.dark.soft}"
  records-side-dark:
    backgroundColor: "{colors.dark.side}"
    textColor: "{colors.dark.soft}"
  rail-dark:
    backgroundColor: "{colors.dark.rail}"
    textColor: "{colors.dark.rail-soft}"
  rail-current-dark:
    backgroundColor: "{colors.dark.rail-act}"
    textColor: "{colors.dark.on-rail-act}"
  change-card-dark:
    backgroundColor: "{colors.dark.milk}"
    textColor: "{colors.dark.soft}"
    rounded: "{rounded.card}"
  quoted-words-dark:
    backgroundColor: "{colors.dark.apricot}"
    textColor: "{colors.dark.on-apricot}"
  changed-value-dark:
    backgroundColor: "{colors.dark.done}"
    textColor: "{colors.dark.on-done}"
    rounded: "{rounded.nav}"
  button-primary-dark:
    backgroundColor: "{colors.dark.btn}"
    textColor: "{colors.dark.on-btn}"
    rounded: "{rounded.control}"
    height: 44px
---

# The Conversation: design system

The only source of the look. `node scripts/design-tokens.ts --write public/tokens.css` writes the stylesheet's colours and sizes from the block above, and `test/unit/design-tokens.test.ts` fails when the code uses anything else. Format: Google's DESIGN.md.

## Overview

**Idea.** A help desk where the agent is one more voice in the customer's conversation. The customer writes, the agent answers with requests, and each request sits in the thread until a person decides. Beside it, the real records stay still until the moment of approval, and then the one approved value turns solid.

**The one thing to remember.** One line runs from the customer's words through each request to the reply. An apricot dot on it is a request; press Approve and the pale card folds into one plain line, the dot becomes a tick, and the real value beside it turns solid. Apricot is a request, solid is a fact. Nothing else on the screen moves.

**Who judges it.** A first-time visitor with a minute or two, often not technical; then their engineer. In the first seconds they should see an agent already working, and feel that they hold the decision.

**Its own look.** Espresso and apricot; one typeface, Rethink Sans; a dark rail and a thread.

## Colors

| Pair | Light | Dark | Use |
|---|---|---|---|
| ink on paper | 16.92 | 15.87 | body text |
| soft on paper | 7.24 | 9.30 | labels, second lines |
| soft on side | 6.51 | 8.53 | labels beside the thread |
| ink on milk | 15.28 | 12.61 | a change waiting for you |
| soft on milk | 6.54 | 7.38 | labels on it |
| on-apricot on apricot | 12.43 | 9.09 | the count of waiting changes |
| on-done on done | 14.98 | 14.68 | a value you approved, the ending |
| on-btn on btn | 16.92 | 14.68 | the filled button |
| rail-soft on rail | 9.41 | 10.99 | second lines in the rail |
| on-rail-act on rail-act | 12.19 | 14.24 | where you are |
| focus on paper | 5.59 | 10.37 | focus ring (needs 3) |

- **Apricot and milk mean "proposed, not real yet", and nothing else.** They may sit only on a waiting change, the customer's words behind it, its dot on the line, the count in the menu, and the "It asks" step on How it works. The test holds that list.
- **Done is the strongest contrast on the page:** espresso on light, cream on dark. In both themes it must never be apricot.
- **A change with a warning gets no filled button.** Warnings are ink blocks with an icon, above the numbers.
- No red and no green. A state always has an icon and a word.
- The side column is a cool, near-white grey, not cream, so the page doesn't drift into the usual warm-paper look.

## Typography

- **Rethink Sans** only (SIL Open Font Licence), self-hosted at build, `font-display: swap`. Weight does the work of a second typeface: 800 for the name and the new value, 750 for headings and buttons, 400 for reading.
- Sizes in `rem`: 17 px text, 18 the customer's words and the reply, 20 a change, 25 the page title and the new value, 27 the name. 14 and 15 are for labels, evidence and the second lines of buttons only.
- Figures in columns are tabular. Record numbers, "1 kg" and "19 December" never break across lines. A heading is never larger than the one above it. Sentence case; no all-caps labels, no middle dots, no arrows on links.
- Never use the `font:` shorthand: it hides the size from the test.

## Layout

- **Laptop:** rail 264 px, thread up to 860 px, records and steps 340 px. **Small laptop (up to 1180 px):** 248 and 240 px, still side by side. **Tablet (up to 960 px):** records and steps go under the thread. **Phone (up to 700 px):** the ticket list is one screen, everything else is one screen with Back.
- **The menu is never cut off.** In a laptop window under 890 px tall, menu rows are 34 px and closer together, for a mouse only; touch screens keep 44. When there are more tickets than fit, only the ticket list scrolls, a whole ticket at a time, with a thin bar that always shows; the rest of the menu stays where it is and the open ticket is brought into view.
- **Evidence** has its label beside it on a laptop and above it from 1180 px down.
- **Buttons on a change:** three in a row; on a phone Approve takes the full width with Send back and Reject under it, so no label is squeezed. The line under each button is centred on it.
- **The thread:** customer and agent each have a round mark on one grey line, and every change, decision and ending hangs from it: apricot dot (waiting), empty dot (the reply), or the state's icon (decided). Marks are 40 px, 26 on a small laptop. Phones keep the marks and drop the line.
- On a tablet or phone the records are far below, so the approved value is also solid inside its decided line.
- The first visit opens with the promise as the title: "An AI agent works this ticket. You approve every change." One large Start; running it live is a link under it.
- The approvals sit in the thread, not in a column of their own. Each request stays beside the words that led to it.
- While the agent works, its steps are in the thread. When its requests arrive, the steps move beside them.
- "Now" and "If you approve" share one line, and their values share one baseline. Amounts end exactly at the rule under them.
- Order in a change: what it does, warnings, now and after, why, evidence, buttons. The amount asked for is in the heading.
- A value longer than 20 letters on a small laptop, or 28 anywhere, stacks instead of squeezing.
- Every other screen: one left edge, up to 1,120 px, text lines up to 66 letters.

## Elevation & Depth

No shadows and no gradients as decoration. Depth is ground colour only: rail, page, side. The one gradient is the underline behind the customer's words.

## Shapes

Tag 4, rail items and small blocks 8, buttons and fields 10, cards 14, the initial and the dot round. Waiting cards have a 2 px apricot edge, the reply a grey one that turns ink when it can be decided, a disabled button a dashed one.

**Room inside every control and box** is a strict rule. Measured from the letters, icons and inner boxes a person sees to the visible edge, in every state, width and theme, by `e2e/room.ts`:

| Kind | Sides, at least | Top and bottom, at least |
|---|---|---|
| Button, field | 12 px | 5 px |
| Menu row | 12 px | 3.5 px |
| Count, tag, small filled value | 8 px | 3 px |
| Card, block, message | 12 px | 8 px |

A dropdown never shows the browser's own arrow: ours sits 12 px or more from the right edge, with 40 px kept clear for it. No page has a dropdown today; the test fails if one arrives without it.

## Motion

- Only an answer to a press moves: the approved line settles in (300 ms), buttons change colour (150 ms). Loading bars breathe (1,200 ms). The agent's steps appear one by one because they really do.
- With reduced motion on, nothing moves and steps still arrive in order.

## Voice & Content Strategy

- Names, always the same: Ticket, Task, Change, Waiting for you, Approve, Send back, Reject, Desk, Log. Each button has a line under it saying what happens next.
- Say what is true now: "Nothing changes until you approve it", "Draft, not sent", "This demo sends no email". Never "can't be tricked".
- A failure says what happened, that nothing changed, and what to press. A form's error sits right under its field, with an icon.
- No comma or full stop follows a filled value directly; the old value goes in brackets.
- "Demo note" in a dashed tag marks words that are about the demo and would not be in a client's product.
- "Sample project with made-up data" is on every screen, phones included.

## Components

| Part | States | Rule |
|---|---|---|
| Change card | waiting, with a warning, sending back, buttons off | One heading that says the whole thing; before and after; the ticket's words, the line, the rule |
| Decided line | done, rejected, sent back, dropped, out of date, expired | One line, icon first; a rejected value is never struck through, it says "stays" |
| Reply | goes last, waiting, out of date, new | White, never apricot; "Draft, not sent" under its heading |
| Record | unchanged, changed by you, changed by a colleague | Only a value you approved turns solid; the old one is in the decided line |
| Steps | working, finished | Plain sentences, past tense |
| Ending | finished, left for a person | Solid block, what was done, one filled button |
| Message | stopped, paused, limit used, failed | Ink outline, icon, one line, at most two buttons |
| Bar | offline, approvals paused, standby model | Across the top, white with an ink edge and an icon; the buttons it affects are off and say why |
| Filter buttons | off, on | On is grey with an ink edge, so it never looks like the main button |
| Log | everything, only changes, by ticket, empty, refused | A table; on a phone, time and who on one line |

## Do's and Don'ts

- Do let the thread be quiet: one apricot card at a time should be what the eye finds.
- Do show the old value and the new value in words as well as in place.
- Don't add an "approve all", a tick box beside a change, or a pre-selected answer.
- Don't use apricot for a button, a link, a success or a decoration.
- Don't put the agent's reasoning above the amount, or a warning below the buttons.
- Don't show a number on the Test report that a real run didn't produce.
