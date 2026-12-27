# TAS-79: agents must not overuse OpenAI credits

## What happened
- Gepetel's real chats and calls run on one prepaid OpenAI balance. Agents' tests use the same key, so a test can silence him.
- 2026-12-06: replays spent about $70 in an afternoon and emptied the balance. `replay.ts` got limits afterwards.
- 2026-12-27: two model trials (GEP-348, GEP-355) ran as one-off scripts and spent about $2 each. The balance ran out at about 09:02 UTC,
  during the first, and Gepetel could not answer until Bogdan added credit. Normal use is $1.26 to $3.46 a day.
- Both trials stayed within the $5 each that the PM had allowed. The gap is in the rules: one-off scripts bypass the replay limits,
  don't appear on `/usage`, each task had its own allowance with no shared total, and nobody checked for low credit first.

## Goal
Agents' OpenAI spending is small, shared, visible, and unable to use up the credit real chats need.

## Rules (for gepetel's CLAUDE.md, *Costs*)
1. An agent spends nothing on OpenAI unless its task says so and names a dollar limit. No limit named means $0.
2. All agents together spend at most **$2 in any 24 hours**, replays and one-off scripts included. More needs Bogdan's written yes, with the amount.
3. Try the free way first: unit tests, recorded results, documentation. Make each paid call once; don't repeat one because it failed.
4. On a 429, or "no credits remaining", stop and report. Don't retry.
5. One-off scripts go through the same guard as replays, so they are counted and appear on `/usage`.
6. The report says how many calls were made and what they cost.

## Behaviour (gepetel)
- **One dollar budget for replays and one-off scripts.** The guard adds up what agents' runs cost over the last 24 hours, from `llmcalls`,
  and refuses to start when that plus the planned cost would pass $2. During a run it stops before the next call once the total passes $2.
  The 100-run and one-at-a-time limits stay.
- **A one-off script has a simple way to use the guard**, documented in CLAUDE.md. It must state its planned cost. Realtime and Live sessions,
  which don't go through the metered client, are recorded by hand as now.
- **It fails closed.** With production's key and no database to count in, it refuses to run. A model with no price is refused too.
- **`--i-know-it-costs`** still overrides, only with Bogdan's written yes.
- **A separate key for tests.** If `OPENAI_TEST_API_KEY` is set, replays and one-off scripts use it and never the production key.
  If it is not set, they use the production key within the $2 budget. Real chats and calls never use the test key.

## Acceptance criteria
- [ ] Tests: a run is refused when recent agent spending plus its plan passes $2; it stops partway when the total passes $2; replays and one-off
      scripts share the total; real chats' spending is not counted.
- [ ] Tests: no database, or an unpriced model, refuses the run.
- [ ] Tests: the test key is used when set; real chats ignore it.
- [ ] CLAUDE.md has the six rules and how to run a one-off script. Out-of-date replay text is corrected.
- [ ] None of this work makes a paid OpenAI call.

## Decision for Bogdan
Whether to create a separate OpenAI project for agents, with an enforced monthly hard limit. Only that limit holds even if an agent ignores the rules.
OpenAI's docs say enforcement is not instant, so spending can go slightly over: https://developers.openai.com/api/docs/guides/spend-limits

## Out of scope
- What Gepetel itself spends on real chats and calls.
- Agents that Mustered runs with an organization's own provider key.
