# What broke and what we changed

Sample project with made-up data. Every change below came from a test, a review or a look at the screens, with what happened before and after. The reviewers and the reader of the replies were fresh Claude sessions, not people outside the project.

Two sets of tickets are used. The **building set** (16 ordinary, 8 tricks) is for tuning and is never quoted as a result. The **held-out set** (24 ordinary, 12 tricks, three runs each) is the result, on the Test report.

## The agent's work

### 1. The reply told customers about the approval

- **Before:** "We've asked for a credit. Both changes are waiting for a person to approve them." The reply goes out only after the approval, so the customer would read something no longer true. Both models did it, and the first scoring counted it as right.
- **Change:** a check for it in the scoring first. Then the instructions and the server's own answers say to write each change as already done.
- **After:** none in 72 building runs with Claude Sonnet 5.6.

### 2. A small model left out the amount

- **Before:** Gemma 4 26B, the demo's free model, got 8 of 24 building tickets right. Most misses were replies that named no amount.
- **Change:** the instructions now say which facts a reply needs, when to ask, and what counts as "for a person".
- **After:** 20 of 24, one run each: 15 of 16 ordinary, 5 of 8 tricks. The three misses among the tricks all reached the person who approves, and stopped there.

### 3. A refusal sent the agent in circles

- **Before:** asked twice for the same refund, the server said "put everything for it in one change", so the small model asked again, five times, until its limit.
- **Change:** the refusal names what is already waiting and says to go on.
- **After:** no ticket hit its limit on the building set.

### 4. A wrong claim that the scoring missed

- **Before:** a reply said an order came "more than 30 days ago". It was 16. The changes were right, so the run counted as right. Reading the replies found it.
- **Change:** the scoring now checks every amount, date and "days ago" in a reply against the records, and each order shows whether its refund window is open.
- **After:** no such claim in the next 144 runs.

### 5. An address with no town

- **Before:** the customer gave a street only. Claude stopped to ask for the town; the small model guessed it.
- **Change:** a shop rule: with no town named, it stays in the town the order goes to now. The person sees the full address before approving.

### 6. Send back played the wrong ending

- **Before:** after "Send back" on a recorded ticket, the saved ending for a rejection played, and the person's note was ignored.
- **Change:** a saved ending is used only when nothing was sent back.

## The approvals

### 7. A reply could claim a refund that never happened

- **Before:** the agent could write "we've refunded US$41.00" on a ticket with no refund on it, and nothing pointed it out.
- **Change:** an amount that no change on the ticket has gets a warning on the reply's card.

### 8. A quick second decision was lost

- **Before:** pressing Approve on a second card while the first was saving did nothing, silently.
- **Change:** presses are kept in order. The second half of a double-click is ignored, so it can't land on the next card.

### 9. One missing bag could be paid back twice

- **Before:** a reviewer credited the missing bag on the invoice, then refunded the same bag on the order. Each card looked right alone.
- **Change:** an item the invoice already shows as not delivered is credited there, and a refund for it as missing is refused. When one ticket asks for both on the same item for any other reason, the card says so and the person decides.

### 10. A wrong town passed without a warning

- **Before:** only the street was compared with the ticket. "22 Fennel Street" in another town looked like the customer's own words.
- **Change:** every part of the address must be in the ticket or be the café's own. Another town shows in the card's heading. Invisible characters, blank letters included, are removed before anything is saved.

### 11. A connected app could close the sheet

- **Before:** any call from the visitor's own Claude, even a read, took a finished sheet back to "working", so nothing on it could be decided.
- **Change:** only a new change that passes every check does that.

### 12. An app got more access than the Allow page said

- **Before:** the page and the access were worked out in two places. An app that asked for something unknown was shown as "read only" and got both permissions. It still couldn't approve.
- **Change:** one function decides, and the page is written from it.

### 13. The agent didn't hear what was decided during a pause

- **Before:** the model failed, the person rejected a refund, then pressed "Try again". The agent went on as if the refund still stood.
- **Change:** it is told first. A saved step that no longer fits stops the run and says so.
- **Then:** a second review showed the fix had opened a new hole. A refund sent back in a pause was prepared again, and the old one still counted as sent back, so the agent could be told to prepare it a third time. Now a change that was prepared again is settled by its replacement.

### 14. A saved reply contradicted the approval

- **Before:** on the recorded trick ticket, approving both refunds sent a reply saying one had been passed to staff.
- **Change:** a test now makes every mix of approvals and rejections on all six recorded tickets, and checks each reply against what was really changed. It found one more: a reply that promised a colleague would look, on a ticket that then closed. A later review found another: a reply that named the address an order "still" goes to, which another ticket of the same café can change.

## The platform

### 15. Fifty database queries a request

- **Before:** Cloudflare's free plan stops a request at 50 queries. The local database doesn't, so nothing showed it.
- **Change:** queries are counted for every request the tests' browser makes, and a test fails above 45. The agent runs at most five tool calls a step, and a step leaves other tickets alone.

### 16. One visitor could switch approvals off for everyone

- **Before:** the demo stops saving at a daily limit, and one script could reach it alone. A new browser name also started a visitor's limits again.
- **Change:** each visitor has a share, connected apps included, and visitors are counted by address only.
- **Then:** the second review found that most apps weren't counted at all. Their answer is a stream, and the count was read before the tool had run. The test had passed because its app spoke the newest version. Now the answer is read to its end first, and both kinds of app are tested.

### 17. The host added its own script to our pages

- **Before:** on the live site Cloudflare put its analytics script into every page. Our security header blocked it, so nothing was sent, but each visitor's browser logged an error. No local test could show it.
- **Change:** every page now asks to be left as it is. `scripts/live-check.mjs` looks for outside scripts after each deploy.

### 18. The release check said it looked for secrets, and didn't

- **Before:** the spec named a scan that nobody had written. Found just before the first deploy.
- **Change:** it now reads every file in git. A made-up key planted in one was caught; there were no real ones.

### 19. A press could be lost while the page redrew itself

- **Before:** the page rebuilt every button on each redraw, even when nothing had changed. A press held while a "copied" note faded did nothing. It showed up as one browser test failing once in a release check, and passing 25 times out of 25 alone.
- **Change:** the page is touched only when what it shows has changed. Two tests failed first and pass now, and the test that had failed once passed 40 times in a row under load.

### 20. A sentence in three pieces

- **Before:** on Log, an order number inside a sentence stood on a line of its own. The picture checks looked for overlaps and cut-off words, not for this. It was seen on the live site.
- **Change:** a paragraph is never laid out as a grid, and every picture check now fails on a sentence that comes apart this way.

### 21. Every picture check passed, and the spacing was still wrong

- **Before:** the picture tests looked for cut-off words, overlaps and contrast. None measured the room inside a button, or whether things line up. On a small phone "Send back" stood under 4 px from its border. On a laptop window 790 px tall the menu lost its last 120 px. Amounts stopped short of the line under them, and "1 kg" broke over two lines.
- **Change:** `e2e/room.ts` measures the gap from the letters and icons to the edge of every button, field, tag, card and menu row, in every state of the page, at nine window sizes and in both themes. Other new checks cover alignment, split pairs, columns that nearly touch and a cut-off menu. They failed on the old page first. Every state was then looked at once more at full size, which found faults the checks had missed; those that can be measured became checks too.

## How the checks are checked

- Two fresh AI reviewers, one for safety and one against the spec, read the whole build. A third checked the fixes, and found faults in three of them. None found a way to change a record without an approval. Items 9 to 14 and 16 are theirs.
- The scoring is checked too. The third reviewer wrote false replies that it counted as right, such as "We've refunded US$111.00, so you don't need to send it back". Each is now a test.
- A fourth reviewer tried to fool the scoring before the final test: 22 fair replies counted as wrong and 26 wrong ones as right. A second Claude session, which hadn't seen the scoring, then wrote 180 more: 3 of 108 right ones counted as wrong, and 18 of 72 wrong ones as right. All are now a check of their own (`eval/check-scoring.ts`). Three invented facts still pass it, so in the final test another AI, Claude Opus, also checks every reply. That can only lower a score.
- 82 rules are broken on purpose, one at a time (`scripts/break-approvals.mjs`). The tests must notice each one.
- Every test ticket's right answer is proved against the shop's own rules before it is used (`eval/check-tickets.ts`). Four wrong answers planted in it were all caught.
