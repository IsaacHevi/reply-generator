# Reply Generator v2 — Build Spec

Personal tool. One user: **@Isaac_Dev0** (~1K followers, indie hacking / micro-SaaS / solo dev niche). Three separate jobs, three tabs, one app. Human-in-the-loop: the app never posts. It drafts, I copy, I click through to X and paste.

Desktop-first (laptop). Mobile can be ugly.

---

## Stack

- Next.js (App Router) + TypeScript + Tailwind
- Deployed to Vercel
- All external API calls happen **server-side** in route handlers. No `NEXT_PUBLIC_` on either key.
- State (history, seen/dismissed IDs, list config) lives in **localStorage**. Single user, single machine — no database, no infra. Add an **Export / Import JSON** button in Settings so a browser wipe isn't fatal.

### Env vars (`.env.local`, and mirrored in Vercel project settings)

```
TWITTERAPI_IO_KEY=
ANTHROPIC_API_KEY=
X_HANDLE=Isaac_Dev0
```

---

## Constants file: `lib/identity.ts`

Everything about who I am lives here. It gets injected into every system prompt.

```ts
export const IDENTITY = {
  handle: "Isaac_Dev0",
  brandHandle: "usetranspose",
  product: "Transpose",
  productOneLiner: "Turn Boring LinkedIn and Reddit Posts into Viral Tweets.",
  niche: "indie hacking, micro-SaaS, solo devs shipping their own products",
  audiencePain: [
    "building is easy, marketing is hard",
    "getting the first paying customer",
    "distribution channels that actually work",
    "pricing and churn",
    "hitting MRR milestones",
    "growing on X in this niche",
  ],
};
```

### Voice rules (shared, in `lib/voice.ts`, appended to every system prompt)

- lowercase where it reads naturally. not forced-all-lowercase, but never Title Case Sentences.
- short. punchy. usually one or two lines.
- no hashtags, ever.
- no em-dashes. no "in today's landscape", no "game-changer", no "let's dive in", no "the reality is".
- no emoji unless the parent post is heavily emoji'd, and then at most one.
- never start with "Great point" / "This is so true" / "Absolutely".
- write like a person typing fast on a laptop, not like a brand account.

---

## Shared library

### `lib/twitterapi.ts`

Base: `https://api.twitterapi.io`. Auth header: `X-API-Key`.

Endpoints used:

| Purpose | Path | Notes |
|---|---|---|
| Search | `GET /twitter/tweet/advanced_search` | params: `query`, `queryType: "Latest"`, `cursor`. Response: `{ tweets, has_next_page, next_cursor }` |
| List posts | `GET /twitter/list/tweets` | 20 per page, already ordered newest-first, `cursor` to paginate |
| List members | `GET /twitter/list/members` | only needed to display member count / names in the UI |

**Critical:** X disabled the `since:` / `until:` search operators. Use `since_time:<unix>` and `until_time:<unix>` (Unix **seconds**) inline in the query string. Do not pass them as separate params.

Pagination helper: loop on `next_cursor` while `has_next_page`, with a hard `maxPages` cap so a bad query can't drain credits. Default cap 5.

Tweet objects carry `id`, `text`, `createdAt`, `author` (with `userName`, `followers`, `isBlueVerified`, `name`, `description`), `inReplyToId`, `conversationId`, and engagement counts. Filter on the object, not on trust in the operators.

### `lib/anthropic.ts`

`POST https://api.anthropic.com/v1/messages`, headers `x-api-key` + `anthropic-version: 2023-06-01`.

```ts
export const MODEL = "claude-sonnet-5";
```

Every generation call asks for a JSON array and nothing else. Strip any ``` fences before parsing. Wrap in try/catch; on parse failure retry once, then surface the raw text in the UI rather than silently failing.

### `lib/store.ts` — localStorage wrapper

Keys:
- `rg:history` — every reply I've marked as used: `{ id, tab, parentId, parentAuthor, text, usedAt }`
- `rg:dismissed` — tweet IDs I've skipped, so they never reappear
- `rg:lists` — array of `{ id, url, label, addedAt }` for tab 3
- `rg:settings`

### `lib/dedupe.ts` — the anti-spam engine

This is the whole point of tab 1, so it's not optional.

1. **Fingerprint**: lowercase, strip punctuation and stopwords, take word trigrams, store as a Set.
2. **Similarity**: Jaccard overlap between candidate and each of the last 60 used replies.
3. **Reject** any candidate with overlap > `0.5`, or whose **first three words** match the first three words of any reply in history.
4. On rejection, regenerate once with the rejected candidates appended to the prompt as explicit negatives. If it still fails, show the candidate flagged amber rather than dropping it — I decide.
5. Show a **similarity badge** on every candidate (green / amber) so I can see at a glance.

The last 40 used replies for the current tab also go into the prompt as a "do not reuse these shapes" block.

---

## Global UI rules

- Three tabs: **Connect**, **My Replies**, **Watchlist**.
- Every feed card shows: author name + `@handle`, follower count, verified badge, **relative age ("14m", "3h")**, full post text, and an **"Open on X" link** (`https://x.com/<userName>/status/<id>`, `target="_blank"`).
- **Sort: newest first by default** — a 1-minute-old post sits at the top, an 11-hour-old post at the bottom. Add a small **oldest-first toggle** in the header for when I want to clear the about-to-expire tail.
- Age is colour-coded: under 1h green, 1–6h neutral, over 6h amber.
- Each card renders 3 reply candidates. Each has a **Copy** button. Copying marks it used → writes to `rg:history`, dims the card, and reveals a **Dismiss** button.
- **Refresh** button per tab. No polling, no cron — I click when I want to burn credits.
- Show a **daily counter** per tab ("12 / 25 today").

---

## Tab 1 — Connect

Finds engagement-bait "let's connect" posts and drafts a reply claiming the niche.

### Query

```
"let's connect" SaaS since_time:<now-24h> lang:en -filter:replies
```

`queryType: "Latest"`.

### Filters (applied client-side on the returned objects — authoritative)

- `author.isBlueVerified === true`
- `author.followers > 50`
- `createdAt` within the last 24 hours
- not in `rg:dismissed`
- not already replied to — cross-check against a second cheap query, `from:Isaac_Dev0 since_time:<now-24h>`, collecting the `inReplyToId` of every result

### Cap

Hard cap the feed at **50 posts per refresh**, and warn above 100 copies in a day. Volume here is what triggers throttling, not the wording.

### Generation

Three candidates per post. System prompt, roughly:

> You write short replies for @Isaac_Dev0, a solo dev building {product} — {productOneLiner}. He's replying to "let's connect" style posts where someone lists niches they want to connect with.
>
> The reply does one job: signal that he's in the SaaS / indie hacking / solo dev bucket the poster named, so they follow back. It is friendly and low-effort, not a pitch.
>
> Rules:
> - one line, under 140 characters
> - mirror the specific niches the poster actually listed. if they said "SaaS and building in public", say those. don't claim niches they didn't ask for.
> - if the post asks what you're working on ("drop what you're building", "tell me your project"), name Transpose in a handful of words and optionally tag @usetranspose. Otherwise don't mention it at all.
> - never include a link
> - use their first name if it's obvious from the display name, otherwise no name
> - do not open with the same words as any reply in the DO-NOT-REUSE list

Pass in: the post text, the poster's display name and bio, and the do-not-reuse block.

Add a per-candidate boolean `mentionsProduct` so I can see which ones name Transpose.

---

## Tab 2 — My Replies

Every comment on my own posts from the last 24h that I haven't answered.

### Fetch

1. `to:Isaac_Dev0 since_time:<now-24h>` → all replies aimed at me.
2. `from:Isaac_Dev0 since_time:<now-24h>` → my own posts and replies. Build a Set of `inReplyToId`.
3. A comment is **unanswered** if its `id` is not in that Set.
4. Drop comments where `author.userName === "Isaac_Dev0"` (my own thread continuations).
5. For context, group by `conversationId` and pull the root post text from step 2's results; if the root isn't there, batch-fetch by ID.

### Card

Show my original post text collapsed above the comment, so I know what they're responding to.

### Generation

Three candidates. System prompt, roughly:

> You write replies for @Isaac_Dev0 to comments left on his own posts. His audience is indie hackers and solo founders. The goal is to keep the thread alive — replies under a post are what push it to more people, so a dead-end reply is a wasted post.
>
> Never write "that's nice", "you're right", "thanks!", "well said", or any other conversation-ender.
>
> Each of the three candidates takes a different route:
> 1. **specific** — react to the actual detail they mentioned, and add one concrete thing from experience
> 2. **open** — agree or push back, then hand them something to answer: a real question that only they can answer, not a generic one
> 3. **contrarian** — take the opposite side, lightly, without being a dick
>
> Under 200 characters each. If they asked a direct question, answer it in all three.

Flag comments that are pure emoji or under 4 words with a "low value — one-word reply is fine" note, and generate only one candidate for those. Not everything deserves a paragraph.

---

## Tab 3 — Watchlist

Reply to bigger accounts in the niche for visibility.

### List management

- An **"Add list"** input at the top: paste a URL like `https://x.com/i/lists/2080965491783250357`. Extract the trailing numeric ID with a regex, validate by calling `/twitter/list/members`, then store `{ id, url, label }` in `rg:lists`.
- Label defaults to the list name if the API returns one, otherwise the ID. Editable.
- **Multiple lists supported.** Render them as sub-tabs or a dropdown. **Each list gets its own independent feed and its own dismissed set** — switching lists must not mix results.
- Each list has a Remove button.

### Fetch

`GET /twitter/list/tweets?listId=<id>`, paginate until posts fall outside the window, cap at 5 pages.

### Filters

- `createdAt` within the last **12 hours**
- drop retweets and drop posts that are themselves replies (`inReplyToId` present) — I want originals
- not in that list's dismissed set
- not already replied to (same `from:Isaac_Dev0` cross-check as tab 1)

Newest first. A post 3 minutes old is the most valuable thing on this page — being early is most of the play, so make the age badge large and obvious.

### Generation

Three candidates. System prompt, roughly:

> You write replies for @Isaac_Dev0 to posts from larger accounts in the indie hacking / micro-SaaS / solo founder niche. The reply is being read by that account's audience, and the only thing that matters is whether a stranger reads it and clicks the profile.
>
> That means: say something they can't say. Generic agreement earns nothing.
>
> Three candidates, three routes:
> 1. **the specific** — a concrete number, a real detail from building and shipping a product solo. Never invent a number; if you don't have one, write the sentence so it doesn't need one.
> 2. **the verdict** — a blunt judgement on the claim in the post. Take a side in the first four words.
> 3. **the extension** — accept the premise, then add the part they left out.
>
> Under 200 characters. Never compliment the poster. Never mention Transpose. Never ask them a favour.

Include a `risk` field per candidate: `high` if the reply makes a factual claim I'd have to defend, or is spicy enough to draw a pile-on. Render high-risk candidates with an amber border.

---

## Build order

1. Scaffold, env, `lib/twitterapi.ts`, `lib/store.ts`, tab shell with fake data
2. Tab 3 (simplest fetch — one endpoint, one filter pass)
3. Tab 2
4. Tab 1 + `lib/dedupe.ts`
5. Export/import, counters, polish

Test each fetch with `maxPages: 1` before uncapping. Credits are real.
