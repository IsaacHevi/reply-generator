# Reply Generator v2

Personal tool for [@Isaac_Dev0](https://x.com/Isaac_Dev0). Three jobs, three tabs.
It drafts replies. It never posts — you copy, click through to X, and paste.

Built to [SPEC.md](./SPEC.md).

## Setup

```bash
npm install
cp .env.local.example .env.local   # then fill in the two keys
npm run dev
```

```
TWITTERAPI_IO_KEY=   # api.twitterapi.io
ANTHROPIC_API_KEY=   # console.anthropic.com
X_HANDLE=Isaac_Dev0
```

Both keys are server-only. Nothing is prefixed `NEXT_PUBLIC_`, and every external
call happens in a route handler.

Deploy: push to Vercel, mirror the three env vars in project settings.

## Where things live

| | |
|---|---|
| `lib/identity.ts` | who I am. injected into every system prompt |
| `lib/voice.ts` | voice rules, appended to every system prompt |
| `lib/prompts.ts` | the three system prompts + user message builders |
| `lib/twitterapi.ts` | twitterapi.io client, pagination, field normalization |
| `lib/anthropic.ts` | JSON-array generation with one parse retry |
| `lib/dedupe.ts` | trigram fingerprint, Jaccard, opening check |
| `lib/followers.ts` | cached follower set (usernames + ids), incremental sync |
| `lib/graph.ts` | Follows tab: following cache, snapshots, the three syncs and views |
| `lib/queries.ts` | tab 1's connect query set, niche gate, merge rules |
| `lib/store.ts` | localStorage: history, dismissed, lists, root checks, settings |
| `app/api/feed/*` | one route per tab, filters applied server-side |
| `app/api/generate` | prompt → candidates → dedupe → maybe regenerate |

State is localStorage only. No database. **Export JSON from Settings now and
then** — a browser wipe takes the history with it, and the history is what the
dedupe engine runs against.

## Credits

Every fetch and every draft costs money, so:

- **Nothing runs on load.** No polling, no cron. Refresh is a button.
- **Only the 8 freshest cards draft automatically.** A 50-post feed would
  otherwise be 50 Claude calls per refresh. Everything else is a per-card
  "Draft replies" button, or "Draft next 10" at the bottom. Settings turns the
  auto-drafting off entirely.
- **`maxPages` is capped** (default 5, settable 1–10) for My Replies. Connect
  ignores it — it runs one page per query, sixteen queries, ~320 results.
  Watchlist ignores it too and pages until 50 posts qualify or the 12h window
  runs out, whichever comes first, with a hard stop at 25 pages.
- The connect feed is hard-capped at 40 posts, and the header warns past 100
  copies in a day. Volume is what triggers throttling, not wording.
- **Every refresh prints its funnel** to the server console and shows a one-line
  version above the feed, so you can see which filter ate the results.

## The dedupe engine

Tab 1 fires the same shape of reply at dozens of accounts a day, so this is the
part that keeps it from reading like a bot.

A candidate is rejected when its word-trigram Jaccard overlap against any of the
last 60 used replies exceeds `0.5`, or when its first three words match the
opening of any reply in history. On rejection the whole set is regenerated once,
with the rejected text passed back as explicit negatives. Anything still too
close is **shown flagged amber, not dropped** — you decide. Every candidate
carries a `sim` badge, green or amber.

The last 40 used replies also go into the prompt as shapes to avoid.

## The connect query set (tab 1)

One search for `"let's connect" SaaS` only ever found one shape of post.
`lib/queries.ts` holds sixteen: explicit connect bait, the "hey X algorithm"
template, and "drop what you're building" prompts. Each is its own search, one
page, four in flight with 300ms between launches. A query that errors is logged
and skipped — one bad phrase can't take the refresh down.

Results merge in this order: dedupe by tweet id (each post keeps a
`matchedQueries` list, shown as tags on the card) → **niche gate**, where a
query with `nicheGate: true` only gets to claim a post whose text names a niche
from `NICHE_TOKENS`, because `"drop your project"` otherwise pulls in crypto and
follow trains → the usual filters (24h, originals only, not already following
you, not dismissed, not already replied to) → **one post per author**, newest,
since some accounts run this bait several times a day → newest-first, capped
at 40.

The verified and `>50 followers` filters are **gone** — not toggles, deleted. A
small account replying early is worth more than a big one replying late, so the
information stays on the card instead: blue check or a grey ring, follower
count, account age or join month, and an amber **low signal** tag when the
author has under 50 followers *and* no check. All four are display only and
nothing anywhere filters on them. Sorting is always newest-first, never by
follower count.

Every refresh logs the whole funnel to the server console, one step per filter
with the drop from the step before it, so a thin refresh says which filter ate
it:

```
connect: 16 queries → fetched 293 → unique 210 (−83) → in 24h 188 (−22)
→ niche gate 141 (−47) → originals 139 (−2) → not already following 96 (−43)
→ not dismissed 91 (−5) → not already replied 84 (−7) → one per author 71 (−13)
→ SHOWN 40 (capped at 40) · 9 low signal
```

A shorter version of the same line renders above the feed, followed by a
per-query breakdown (`lc-saas: 20 → 3 kept · algo-hey: 12 → 5 kept`). After a
week that tells you which queries are worth keeping; Settings has a checkbox
per query to switch off the rest.

## Follower cache (tab 1)

Connect drops posts by people who already follow you. Rather than a paid
follow-check per candidate per refresh, `lib/followers.ts` keeps a lowercased
set in localStorage (`rg:followers`). Page 1 of `/twitter/user/followers` is
newest-first, so an incremental sync stops at the first page containing a name
it already has — normally one call. It runs automatically when the cache is
over 12h old; Settings has "Sync now" and "Rebuild".

If the cache is empty or a sync fails, the feed **doesn't silently show
everyone**: a banner says the check is unavailable and affected cards carry a
small grey dot.

## Follows tab

Three views over one local cache: who I follow (`rg:graph:followings`) and who
follows me (the same `rg:followers` tab 1 uses, now storing ids as well).
Keyed on user id, since usernames change.

- **Opening the tab costs nothing.** Every call is behind a button that shows
  its estimate: Not following back `~3 calls` (incremental both lists + drift
  check), All following `~1 call`, Inactive = full sync (~15 calls at ~930
  following / ~1.7K followers), always behind a confirm.
- **Not following back** is a set difference. Follower counts only refresh on
  full sync and are labelled with their age. "I unfollowed" hides a row until a
  full sync confirms it; "Keep" moves it to a collapsed section
  (`rg:graph:kept`).
- **Drift check**: `/twitter/user/info` totals vs cached set sizes. The lists
  come back ~22 short of the reported follower total (protected / suspended
  accounts), so the gap at full sync is recorded as the zero point
  (`rg:graph:drift`) and only movement from it raises the banner.
- **Inactive (14d)**: full sync appends a `statusesCount` snapshot per account
  (`rg:graph:activity`, pruned to the latest, the newest one 14+ days older,
  and anything between from the last 30 days). Equal across 14 days = inactive.
  Nothing shows until the second full sync two weeks after the first.
  "Check now instead" is the one-call-per-account bootstrap
  (`/twitter/user/last_tweets`); it asks first and can be stopped.
- **All following**: X gives order, not follow dates. Position 1 is the first
  account followed. Only accounts first seen after the first sync get a
  `followed ~date`.

An existing `rg:followers` cache has no ids, so Not following back asks for one
full sync before it shows anything.

## Which comments count as mine (tab 2)

`to:Isaac_Dev0` returns every reply aimed at you anywhere, including replies to
comments you left under a stranger's post. A comment is only kept when its
`conversationId` is the id of a post **you authored**, resolved against a 7-day
window of your own tweets (a comment today can land on Tuesday's post). Roots
outside that window get batch-fetched once and the verdict is cached in
`rg:rootcheck`. A comment whose root can't be resolved is dropped — a false
positive there is exactly the bug being fixed.

## Notes on the API

X disabled `since:` / `until:`. The client uses `since_time:<unix>` /
`until_time:<unix>` in **seconds**, inline in the query string — never as
separate params. Search operators are treated as a hint; every filter (age,
replies, retweets) is re-applied to the returned objects, which are the
authority. Nothing filters by verification or follower count at all now — no
`filter:blue_verified` or `is:verified` in any query, and no author gate in the
route — because a server-side operator drops posts silently, before the funnel
could count them.

Param naming is inconsistent across endpoints and the errors are unhelpful when
you get it wrong: `/twitter/list/tweets` wants **`listId`**, `/twitter/list/members`
wants **`list_id`**, `/twitter/user/followers` wants **`userName`**.

## Tests

```bash
node --experimental-strip-types scratch/logic.test.ts      # dedupe, fences, age, list ids
node --experimental-strip-types scratch/followers.test.ts  # follower sync, stubbed fetch
node --experimental-strip-types scratch/queries.test.ts    # niche gate, dedupe, one-per-author
node --experimental-strip-types scratch/graph.test.ts      # Follows: syncs, snapshots, inactive, drift
```

The network layers are exercised by using the app.
