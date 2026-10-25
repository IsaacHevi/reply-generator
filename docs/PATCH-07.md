# Patch 07 — Follows tab: correctness over credits

**Supersedes the data layer of PATCH-06.** The tab layout, the three sub-tabs and the "each sub-tab loads on its own" rule stay. Everything credit-saving is removed.

## What goes

Delete all of this from `lib/graph.ts` and the Follows components:

- incremental sync and its "stop when a page contains a known ID" shortcut
- the drift check as a *substitute* for syncing (it becomes a validator, below)
- merging fetched data into an existing cache
- follower-count staleness labels ("as of 6d ago")
- the `rg:graph:activity` snapshot system and the 14-day waiting period
- cross-tab dependence: one sub-tab reading data another sub-tab fetched
- cost-confirm dialogs
- the migration that reused Tab 1's `rg:followers` for this tab

Tab 1's own follower cache stays as it is. **The Follows tab no longer reads or writes it.**

## New rules

1. **Every Refresh fetches everything that sub-tab needs, from scratch.** No reuse of old data to decide what's true.
2. **Replace, never merge.** A refresh builds a new dataset in memory and, only if it completes and validates, overwrites the stored one wholesale. Anyone who vanished from X vanishes from the app.
3. **All-or-nothing.** If any page fails after 4 retries (2s/4s/8s/16s backoff, 30s timeout), abort the refresh, leave the previous data untouched and show: `Refresh failed on page 3 of followers — nothing was changed.` Never store a partial list. A partial followers list is the most likely cause of the bug you saw: an incomplete follower set makes people who do follow you look like they don't.
4. **Key everything on user ID.** Compare IDs, never usernames, never lowercase-vs-original-case strings.
5. **Each sub-tab is self-contained.** It fetches what it needs on its own Refresh and renders only that. No sub-tab depends on another having been refreshed first.
6. Still lazy: opening the Follows tab or a sub-tab makes no API calls. Calls happen only on that sub-tab's Refresh button. Cached results from the last refresh display instantly.

## Shared fetch helpers — `lib/graph.ts`

```ts
fetchAllFollowings(): Promise<User[]>   // /twitter/user/followings, pageSize 200, loop until has_next_page is false
fetchAllFollowers():  Promise<User[]>   // /twitter/user/followers,  pageSize 200, loop until has_next_page is false
fetchMyCounts():      Promise<{ followers: number, following: number }>  // /twitter/user/info
```

- Loop on `has_next_page` and `next_cursor` only. **No page cap.**
- De-duplicate by `id` while accumulating.
- Keep the order exactly as returned (newest-followed first).
- User fields kept: `id`, `userName`, `name`, `followers`, `statusesCount`, `createdAt`.

## Validation — runs after every list fetch

Compare the fetched list size against `fetchMyCounts()`:

- within 1% or 3 accounts → accept
- otherwise → refetch the list once from the start
- still off → accept the data, but show an amber banner with the exact numbers: `X reports 1,204 followers, fetched 1,188. Counts can lag by a few minutes — refresh again if it persists.`

Display both numbers in every sub-tab header so you can check the tab against your X profile at a glance.

---

## Sub-tab 1 — Not following back

**Refresh does:**

1. `fetchAllFollowings()` and `fetchAllFollowers()`, validated as above.
2. Candidates = followings whose `id` is not in the followers ID set.
3. **Verify every candidate individually.** For each candidate call `GET /twitter/user/check_follow_relationship` (`source_user_name=Isaac_Dev0`, `target_user_name=<candidate>`), 4 concurrent, 300ms spacing. This is the ground truth: if it says they follow me, the row is dropped no matter what the lists said.
4. Rows surviving verification are the result.

**Calibrate before trusting the field names.** This endpoint's two booleans are easy to invert. At the start of each verification run, test it on one account that is definitely in the followers list: its response must say they follow me. If it doesn't, flip the field mapping. If calibration is impossible (no followers fetched, or the response shape is unexpected), skip verification and show a banner saying so — do not guess.

**Row:** name, `@handle`, follower count, **Open on X** (`https://x.com/<userName>`), **I unfollowed**, **Keep**.

- Follower counts are fresh on every refresh now.
- **I unfollowed** hides the row immediately; the next refresh removes it for real. Prune `hidden` of any ID no longer in followings on each refresh.
- **Keep** still moves an account to the collapsed "Keeping" section. Prune it the same way.

**Header:** `412 following · 287 follow back · 125 don't · 125 verified`

**Sort:** oldest-followed first by default, toggle to follower count high to low.

**Button label:** `Refresh · ~N calls` where N = `ceil(following/200) + ceil(followers/200) + 1 + candidate count`.

---

## Sub-tab 2 — Inactive (14d)

**Drop the snapshot method completely.** No waiting two weeks. Check activity directly.

**Refresh does:**

1. `fetchAllFollowings()`.
2. For every followed account, call `GET /twitter/user/last_tweets` with `userName` and **replies included**, 4 concurrent, 300ms spacing. Take the single newest `createdAt` across everything returned.
3. **Inactive** = newest activity is older than 14 days, or the account returned nothing.

Edge cases the code must handle:

- **Pinned tweets.** A pinned post can appear in the results with an old date. Use the max `createdAt` across all returned items, never the first item.
- **Protected, suspended or deleted accounts.** If the call returns an error or an "unavailable" flag, list the account in a separate **Unavailable** group with the reason. Do not mark it inactive and do not drop it silently.
- **Zero-post accounts.** Show as inactive with "never posted".

**Row:** name, `@handle`, follower count, **Open on X**, `last active Sep 3 (22 days ago)` or `no posts found`, **I unfollowed**.

**Progress:** show `Checked 214 / 412` live as it runs, and render results as each batch completes. The refresh can be cancelled midway, in which case nothing is overwritten.

**Button label:** `Refresh · ~N calls` where N = `ceil(following/200) + following count`.

**Header:** `412 following · 37 inactive · 3 unavailable`

---

## Sub-tab 3 — All following

**Refresh does:** `fetchAllFollowings()`, validated. Nothing else.

**Order and dates:**

- List order is exactly the order X returns. Default **oldest first** (reverse the returned list), toggle to **newest first**.
- Carry `firstSeenAt` across refreshes: when rebuilding, look up each ID in the previous stored dataset and keep its `firstSeenAt`. Accounts new to the dataset get `firstSeenAt = now`. Show the date only for accounts first seen after tracking began; never invent a date for older ones.
- Position numbers come from the list order and are always correct.

Search box stays. **Header:** `412 following`.

---

## Storage

```
rg:follows:notback   = { users, verifiedAt, counts }
rg:follows:inactive  = { users, unavailable, checkedAt }
rg:follows:all       = { order, users, syncedAt }
rg:follows:hidden    = string[]
rg:follows:keeping   = string[]
```

Each sub-tab owns exactly one key and writes it only on a completed refresh. Delete the old `rg:graph:*` keys on first load.

---

## Test before you trust it

1. Refresh sub-tab 1. Open five accounts from the list on X and confirm none of them follow you.
2. Pick someone you know follows you back. Confirm they are not in the list.
3. Follow-count in each header should match your X profile within a couple of accounts.
4. Refresh sub-tab 1 a second time. The result should be identical.
