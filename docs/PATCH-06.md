# Patch 06 — Follows tab

New top-level tab **Follows** with three sub-tabs:

1. **Not following back**
2. **Inactive (14d)**
3. **All following**

Nothing existing changes.

---

## The core idea: one cache, three views

All three sub-tabs are **views over the same locally cached data** — your followings list and your followers list. They are not three separate data sources.

- Computing "not following back" costs **zero** API calls. It's a set difference between two cached lists.
- A big account that never follows back is never fetched individually. It sits in the cache and costs nothing until the next full sync.
- Refreshing one sub-tab updates the shared cache, which the other two read for free — but **never triggers their fetches**.

---

## Loading rules

- Opening the **Follows** tab makes **no API calls**.
- Sub-tabs are lazy: only the selected one renders, and on mount it **reads cache only**.
- API calls happen **only when you press that sub-tab's Refresh button**.
- Every sub-tab shows "last synced 3h ago" in its header, and the estimated cost of its refresh on the button (e.g. `Refresh · ~1 call`).
- No polling, no auto-refresh, no refresh on window focus.

---

## Endpoints (TwitterAPI.io)

| purpose | path | notes |
|---|---|---|
| who I follow | `GET /twitter/user/followings` | `userName`, `pageSize` (max 200), `cursor`. Newest-followed first |
| who follows me | `GET /twitter/user/followers` | same shape. Newest first. **Already cached as `rg:followers` for Tab 1** |
| my counts | `GET /twitter/user/info` | `userName`. One call. Returns my follower and following totals |

User objects on both list endpoints include `id`, `userName`, `name`, `followers`, `statusesCount`. That's everything this tab needs — **no per-account lookups anywhere in normal operation**.

---

## Data layer — `lib/graph.ts`

### Storage (localStorage)

```ts
// ordered newest-followed first, exactly as X returns it
rg:graph:followings = {
  order: string[],                       // user IDs
  users: { [id]: {
    userName: string,
    name: string,
    followers: number,
    statusesCount: number,
    firstSeenAt: number,                 // when THIS APP first saw me following them
    countsAsOf: number,                  // when followers/statusesCount were last refreshed
  }},
  lastIncrementalAt: number,
  lastFullAt: number,
}

rg:graph:activity = {                    // statusesCount snapshots, for sub-tab 2
  [id]: Array<{ c: number, at: number }>
}

rg:graph:hidden = string[]               // IDs I've marked "I unfollowed" or "ignore"
```

**Key on user ID, not username.** Usernames change; IDs don't.

**Upgrade the existing follower cache** (`rg:followers`) to store IDs alongside usernames. Tab 1's already-follows-me check keeps using usernames, so nothing there breaks.

Store only the fields listed — no bios, no profile pictures. At a couple of thousand accounts plus snapshots this stays well under 1MB.

### Three sync operations

**Incremental sync** — cheap, usually 1 call per list.
Page from the top. Stop as soon as a page contains an ID already in the cache — the list is newest-first, so everything past that point is known. Prepend new IDs to `order`, set `firstSeenAt: now`.

Catches **new** follows and followers. Does **not** catch removals.

**Drift check** — 1 call.
Call `/twitter/user/info`, compare my reported follower/following totals against the cached set sizes. If they differ, show a banner:

> 3 fewer followers than cached — someone unfollowed you. Full sync recommended.

This is what keeps sub-tab 1 honest. Without it, someone who unfollowed you stays in the follower cache and is wrongly hidden from "not following back".

**Full sync** — all pages of both lists. Cost is roughly `(following + followers) / 200` calls.
- Rebuilds both sets, dropping anyone no longer present (catches unfollows in either direction)
- Refreshes `followers` and `statusesCount` for every account, sets `countsAsOf`
- **Appends a snapshot** to `rg:graph:activity` for every account
- Preserve `firstSeenAt` for anyone already cached
- Prune snapshots: keep the latest, plus the newest one that is at least 14 days older than the latest, plus anything in between from the last 30 days. Drop the rest.

Show the full-sync cost estimate before running it: `Full sync · ~9 calls · confirm?`

Once a week is plenty.

---

## Sub-tab 1 — Not following back

**List** = followings where the ID is not in the followers set and not in `rg:graph:hidden`.

**Row:** name, `@handle`, follower count, **Open on X** (`https://x.com/<userName>`, new tab), and two buttons:
- **I unfollowed** → adds to `hidden` so the row disappears now. The next full sync makes it permanent.
- **Keep** → moves it into a collapsed **"Keeping (23)"** section at the bottom. For the big accounts you follow on purpose and don't expect back. They stop cluttering the list without disappearing.

Follower counts come from the cache, labelled with their age: `12.4K · as of 6d ago`. **They only update on full sync.** This is the credit saving — a 200K account that will never follow back is never re-fetched.

**Sort:** default oldest-followed first (the longest you've waited on someone is the strongest unfollow signal). Toggle to follower count, high to low.

**Refresh button** = incremental followings + incremental followers + drift check. About 3 calls.

**Header:** `412 following · 287 follow back · 125 don't`

---

## Sub-tab 2 — Inactive (14d)

**Definition:** an account is inactive if its `statusesCount` hasn't changed in at least 14 days.

`statusesCount` counts posts, replies and reposts, so "unchanged" means exactly what you asked for: nothing posted or replied. Likes don't count, which is correct for your definition.

This uses **zero extra API calls** — the counts arrive free inside the list pages every full sync already fetches.

**Rule:** compare the latest snapshot against the newest snapshot that's at least 14 days older. Equal → inactive. Any change, up or down → active.

**Row:** name, `@handle`, follower count, **Open on X**, `no activity since at least Sep 8`, **I unfollowed** button.

**Refresh button** = full sync. Show the cost estimate and require a confirm click.

### The first 14 days

The method needs two snapshots at least 14 days apart, so on day one there's nothing to compare. Show:

> Baseline recorded Sep 22. Inactive accounts will appear from Oct 6. Run a full sync at least once a week until then.

**Optional bootstrap** — a button labelled `Check now instead (~N calls)` that calls `GET /twitter/user/last_tweets` per account, including replies, and marks anyone with nothing in 14 days. This is **one call per account you follow**, so show the exact count and require confirmation. Most of the time, waiting two weeks is the right call.

Snapshot resolution follows how often you full-sync. Weekly syncs means "14 days" is really "somewhere between 14 and 21". Say so in the tab's info tooltip.

---

## Sub-tab 3 — All following

**List** = every followed account, from `order`.

**Toggle:** `Oldest first` (**default**) / `Newest first`.

**Row:** position number, name, `@handle`, follower count, **Open on X**.

X does **not** expose the date you followed someone — only the order. So:
- the position number is the reliable part
- accounts followed after the app started tracking also show `followed ~Sep 24` from `firstSeenAt`
- accounts followed before tracking show no date — never invent one

**Refresh button** = incremental followings sync. About 1 call.

Add a search box — this list is long.

---

## Caveats to surface in the UI

- The newest-first ordering is X's behaviour in practice, not a documented guarantee. If it ever changes, sub-tab 3's order and the incremental sync's stop condition both break. The full sync keeps working regardless.
- Unfollowing happens on X, not here. The app only records it.
