# Patch 02 — Tab 1: query set instead of one search

Replaces the single `"let's connect" SaaS` query.

---

## New file: `lib/queries.ts`

```ts
export type ConnectQuery = {
  id: string;
  phrase: string;      // goes into the search verbatim
  nicheGate: boolean;  // require a niche keyword in the post text
  enabled: boolean;
};

export const CONNECT_QUERIES: ConnectQuery[] = [
  // --- explicit connect bait, niche named in the query itself ---
  { id: "lc-saas",       phrase: `"let's connect" SaaS`,                    nicheGate: false, enabled: true },
  { id: "lc-bip",        phrase: `"let's connect" "building in public"`,    nicheGate: false, enabled: true },
  { id: "lc-indie",      phrase: `"let's connect" indie hacker`,            nicheGate: false, enabled: true },
  { id: "lc-founders",   phrase: `"let's connect" founders startup`,        nicheGate: false, enabled: true },
  { id: "ltc-saas",      phrase: `"looking to connect" SaaS`,               nicheGate: false, enabled: true },
  { id: "ltc-bip",       phrase: `"looking to connect" "building in public"`, nicheGate: false, enabled: true },
  { id: "wtc-saas",      phrase: `"want to connect" SaaS`,                  nicheGate: false, enabled: true },
  { id: "grow-saas",     phrase: `"grow together" SaaS founders`,           nicheGate: false, enabled: true },

  // --- the "hey X algorithm" format, which is the exact template you've been replying to ---
  { id: "algo-hey",      phrase: `"hey x algorithm"`,                       nicheGate: true,  enabled: true },
  { id: "algo-dear",     phrase: `"dear x algorithm"`,                      nicheGate: true,  enabled: true },
  { id: "algo-connect",  phrase: `"x algorithm" "connect with"`,            nicheGate: true,  enabled: true },

  // --- "tell me what you're building" prompts ---
  { id: "drop-working",  phrase: `"drop what you're working on"`,           nicheGate: true,  enabled: true },
  { id: "drop-building", phrase: `"what are you building" drop`,            nicheGate: true,  enabled: true },
  { id: "drop-project",  phrase: `"drop your project"`,                     nicheGate: true,  enabled: true },
  { id: "tell-working",  phrase: `"tell me what you're working on"`,        nicheGate: true,  enabled: true },
  { id: "reply-building",phrase: `"reply with what you're building"`,       nicheGate: true,  enabled: true },
];

export const NICHE_TOKENS = [
  "saas", "micro-saas", "indie", "indiehacker", "indie hacker", "bootstrap",
  "solo founder", "solopreneur", "building in public", "buildinpublic",
  "startup", "founder", "mrr", "shipping", "ship", "product", "app",
  "side project", "dev", "developer",
];
```

## Execution

Each enabled query becomes its own search, with the shared suffix appended:

```
<phrase> since_time:<now-24h> lang:en -filter:replies
```

`queryType: "Latest"`, **`maxPages: 1` per query** (20 results each). Sixteen queries is ~320 results per refresh — cheap on advanced search, but don't raise the page cap without a reason.

Run them with a concurrency limit of 4 and the existing 300ms spacing. If one query errors, log it and carry on with the rest — one bad query must not kill the refresh.

## Merge rules, in this order

1. **Dedupe by tweet `id`** across all queries. The same post will show up in several searches. Keep a `matchedQueries: string[]` on each result so the UI can show where it came from.
2. **Niche gate**: if the query has `nicheGate: true`, drop the post unless its lowercased text contains at least one `NICHE_TOKENS` entry. Queries like `"drop what you're working on"` pull in crypto and follow-train posts otherwise.
3. Existing filters unchanged: blue check, >50 followers, inside 24h, not already following me, not dismissed, not already replied to.
4. **Max 1 post per author per refresh** — keep the newest. Some accounts post this bait several times a day and would otherwise flood the feed.
5. Sort newest-first. Feed cap stays at 25.

## UI

- Settings gets a **Queries** panel: a checkbox per query, so you can kill the ones that stop producing.
- After each refresh show a per-query breakdown: `lc-saas: 20 → 3 kept · algo-hey: 12 → 5 kept · drop-project: 20 → 0 kept`. After a week you'll know which four queries are worth keeping and can switch the rest off.
- Show `matchedQueries` as small tags on each card.

## Prompt change

The reply prompt currently assumes the post mentions SaaS. It no longer will — half these queries surface posts that name other niches or none at all.

Tighten the existing mirroring rule to: mirror only the niches the poster actually listed; if they listed none, claim SaaS and building in public and nothing else. Never claim web3, crypto, design, or trading just because the poster listed them.
