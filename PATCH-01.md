# Patch 01 — three fixes

Applies on top of SPEC.md. Change only what's listed here.

---

## Fix 1 — Tab 1: exclude accounts that already follow me

New requirement: a candidate post is dropped if its author **already follows @Isaac_Dev0**.

### Don't do it per-candidate

`GET /twitter/user/check_follow_relationship` exists and works (`source_user_name`, `target_user_name` → `{ data: { following, followed_by } }`), but it's a paid call per candidate on every refresh, and the field naming is easy to invert. Use a cached follower set instead — it's cheaper, it's reusable, and it can't be inverted.

### Follower cache

New module `lib/followers.ts`.

**Endpoint:** `GET /twitter/user/followers`
- required: `userName`
- optional: `pageSize` (max 200), `cursor`
- response: followers array + `has_next_page` + `next_cursor`
- **page 1 returns the newest followers first** — this is what makes incremental sync possible

**Storage:** localStorage key `rg:followers` → `{ usernames: string[], syncedAt: number }`. Store usernames **lowercased**. At ~1K followers this is roughly 20KB, fine.

**Full sync** (first run, or manual "Rebuild follower cache" button in Settings): paginate with `pageSize: 200` until `has_next_page` is false. About 5 calls at your size.

**Incremental sync** (automatic, when cache is older than 12h): walk pages from the start and **stop as soon as a page contains a username already in the cache** — since page 1 is newest-first, everything past that point is already known. Normally this is one call. Union the new names into the set, update `syncedAt`.

**Filter:** drop any candidate where `author.userName.toLowerCase()` is in the set.

### UI

- Settings shows: follower count in cache, last sync time, "Sync now" and "Rebuild" buttons.
- If the cache is empty or the sync fails, **do not silently show everyone**. Show a banner: "follower cache unavailable — results may include people who already follow you", and mark affected cards with a small grey "unverified" dot.
- Show the drop count on refresh: "31 found, 12 already follow you, 19 shown."

---

## Fix 2 — Tab 2: only comments on MY posts

### The bug

`to:Isaac_Dev0` returns every reply aimed at me anywhere on the platform — including someone replying to a comment I left under a stranger's post. Those are threads I don't own and they're currently in the feed.

### The fix — check the conversation root

Every tweet carries `conversationId`, which is the **ID of the root post of the thread**. A comment belongs to me only if that root is a post I authored.

1. Fetch my own tweets over a **7-day** window (not 24h — a comment landing today can sit on a post from Tuesday):
   `from:Isaac_Dev0 since_time:<now-7d>`
2. Build `myRootPostIds` = the IDs of results where `inReplyToId` is **absent or null** (my originals, not my replies).
3. Fetch comments as before: `to:Isaac_Dev0 since_time:<now-24h>`.
4. **Keep a comment only if `comment.conversationId` is in `myRootPostIds`.** Drop everything else.
5. Keep the existing checks: drop if author is me, drop if `comment.id` is already in the answered set.

### Fallback

If `conversationId` is missing on a comment, or it isn't in the 7-day set (an old post still getting replies), batch-fetch that ID via `GET /twitter/tweets?tweet_ids=<comma separated>` and keep it only if `author.userName === "Isaac_Dev0"` **and** the tweet has no `inReplyToId`. Cache those decisions in localStorage under `rg:rootcheck` as `{ [conversationId]: boolean }` so each root is only ever looked up once.

Never keep a comment whose root you couldn't resolve — a false positive here puts a stranger's thread in my feed, which is exactly what we're removing.

### Test case

Reply to someone else's post, get a reply on that reply, refresh Tab 2. It must not appear.

---

## Fix 3 — Tab 3: show ~50 posts, not 5

### Diagnose first

Log the funnel to the console on every refresh:

```
list 2080965491783250357: fetched 100 → in 12h window 84 → not retweets 71 → not replies 22 → not dismissed 22 → not already replied 19 → SHOWN 19
```

That one line tells you which of the three causes it is. Fix all three anyway:

**a) Pagination cap too low.** `maxPages: 5` at 20 posts per page is 100 posts before filtering. Replace the page cap with a target-driven loop:

```ts
const TARGET = 50;
const HARD_PAGE_CAP = 25;
// keep paging while: qualifying.length < TARGET
//                 && lastPageOldestPost is still inside the 12h window
//                 && pages < HARD_PAGE_CAP
//                 && has_next_page
```

Stop on whichever comes first. Once the newest post on a page is older than 12h, everything after it is too — break immediately.

**b) The `-replies` filter is eating the feed.** Big accounts in this niche reply far more than they post. Dropping every tweet with an `inReplyToId` can remove 70%+ of a list timeline. Change it to a **toggle**, default on, labelled "originals only", with the counts visible so I can see what I'm hiding.

**c) The UI is slicing.** Remove any `.slice(0, n)` in the render path. Render all qualifying posts.

### Don't generate 50 × 3 replies eagerly

At 50 posts that's 50 Claude calls per refresh — slow, and it burns money on posts I'll never touch. Change the flow:

- Fetch and render all ~50 post cards immediately, with age badges, sorted newest-first. This is fast and costs nothing extra.
- **Auto-generate for the top 8 only** (the freshest, where being early actually matters).
- Every other card gets a **"Draft replies"** button that generates on demand.
- Add **"Draft next 10"** at the bottom for batching.

Same treatment for Tab 1 if it ever returns a large feed.
