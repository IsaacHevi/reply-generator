# Patch 05 — add a second connect tab for the AI-search niche

**Supersedes PATCH-04.** Ignore that file — it rewrote Tab 1's queries. This one leaves Tab 1 completely alone and adds a fourth tab beside it.

After this the app has four tabs: **Connect · AI Search · My Replies · Watchlist**.

---

## 1. Refactor, don't duplicate

Do **not** copy-paste Tab 1 into a second file. Extract it into a config-driven component so both tabs share one engine and one set of bug fixes.

```
components/ConnectTab.tsx      // the existing Tab 1 UI, now taking a profile prop
lib/connect-profiles.ts        // the two configs
app/api/connect/route.ts       // takes ?profile=saas|aisearch
```

Everything Tab 1 currently does — the follower cache check, the 24h window, one-post-per-author, the dedupe engine, feed cap, daily counter, funnel logging — stays exactly as it is and is inherited by both profiles.

**Tab 1's behaviour, queries and output must be byte-for-byte unchanged after this refactor.** Verify that before moving on: run it, confirm the same posts and same kind of replies come back.

---

## 2. `lib/connect-profiles.ts`

```ts
export type ConnectProfile = {
  id: "saas" | "aisearch";
  label: string;
  queries: ConnectQuery[];
  claim: {
    positioning: string;
    claimOrder: string[];
    never: string[];
  };
  feedCap: number;
};

export const PROFILES: Record<string, ConnectProfile> = {

  // ---------- EXISTING TAB — DO NOT TOUCH ----------
  saas: {
    id: "saas",
    label: "Connect",
    queries: [ /* exactly the array that is in lib/queries.ts today, unchanged */ ],
    claim: {
      positioning: "solo dev building Transpose",
      claimOrder: ["SaaS", "building in public", "indie hacking", "AI tools"],
      never: ["web3", "crypto", "design", "trading", "ecommerce"],
    },
    feedCap: 40,
  },

  // ---------- NEW TAB ----------
  aisearch: {
    id: "aisearch",
    label: "AI Search",
    queries: [
      // measured over 7 days — these are the only ones with real volume
      { id: "ai-ltc-seo",   phrase: `"looking to connect" SEO`,        nicheGate: false, enabled: true },  // 2.6/day, bait-rate 1.00, 78% blue
      { id: "ai-lc-seo",    phrase: `"let's connect" SEO`,             nicheGate: false, enabled: true },  // 2.4/day, bait-rate 0.71, 53% blue
      { id: "ai-lc-mktseo", phrase: `"let's connect" marketing SEO`,   nicheGate: false, enabled: true },  // 0.4/day, median 980 followers

      // untested — enabled so they accumulate data. Check the per-query
      // counts after a week and switch off whatever sits at zero.
      { id: "ai-ltc-mkt",     phrase: `"looking to connect" marketing`,   nicheGate: true, enabled: true },
      { id: "ai-lc-growth",   phrase: `"let's connect" growth SaaS`,      nicheGate: true, enabled: true },
      { id: "ai-lc-b2b",      phrase: `"let's connect" B2B SaaS`,         nicheGate: true, enabled: true },
      { id: "ai-ltc-content", phrase: `"looking to connect" content SEO`, nicheGate: true, enabled: true },
      { id: "ai-lc-pseo",     phrase: `"let's connect" "programmatic SEO"`, nicheGate: true, enabled: true },
      { id: "ai-algo-seo",    phrase: `"hey x algorithm" SEO`,            nicheGate: true, enabled: true },
    ],
    claim: {
      positioning: "gets B2B SaaS cited and recommended by AI assistants — ChatGPT, Perplexity, Google AI Overviews",
      claimOrder: ["AI search visibility / GEO", "SEO", "marketing", "SaaS"],
      never: ["web3", "crypto", "design", "trading", "ecommerce", "ROAS", "dropshipping"],
    },
    feedCap: 40,
  },
};
```

Queries measured at zero and deliberately excluded: `"let's connect" AEO`, `"let's connect" "AI visibility"`, `"let's connect" "LLM SEO"`, `"looking to connect" "AI search"`, `"want to connect" SEO marketers`, `"let's connect" GEO`. Don't add them back — they returned nothing across a full week.

Add `seo`, `marketing`, `growth`, `content`, `programmatic seo` to `NICHE_TOKENS`.

---

## 3. Cross-tab rules — the part that matters

The two query sets overlap. A post reading "let's connect — SaaS, AI, SEO, building in public" will surface in **both** tabs. Handle it like this:

**Let it appear in both.** Don't auto-route it to one. You choose which angle to reply with.

**One reply per post, globally.** Promote the replied-set to a shared key, `rg:replied`, written by both tabs. The moment you copy a reply in either tab, that tweet ID is excluded from the other tab's next refresh. This is the rule that stops you replying twice to the same person with two different pitches.

**Badge the overlap.** A card appearing in both tabs gets a small tag: "also in Connect" / "also in AI Search", so you can see you're choosing between angles rather than looking at two separate opportunities.

**Everything else is namespaced per profile:**

| key | scope |
|---|---|
| `rg:replied` | **shared** — global, both tabs |
| `rg:followers` | **shared** — one follower cache |
| `rg:dismissed:<profile>` | per tab |
| `rg:history:<profile>` | per tab |
| `rg:counter:<profile>` | per tab |

Per-tab history is deliberate: the two tabs produce different vocabulary, and running the similarity check across both would reject good replies for overlapping on words like "connect" and "building". The anti-repeat engine compares within a profile only.

**Migration:** on first load after this ships, copy the existing `rg:history` and `rg:dismissed` to the `:saas` keys, and seed `rg:replied` from the existing history's parent IDs. Don't strand your history — it's what the dedupe engine runs on.

---

## 4. Reply prompt for the AI Search profile

Same generation path, profile-specific system prompt:

> You write short replies for @Isaac_Dev0, who {positioning}. He's replying to "let's connect" posts where someone lists the niches they want to connect with.
>
> The reply does one job: make a stranger scrolling the replies click his profile. Most replies under these posts say "I'm into SaaS". His advantage is that he does something specific and nameable, so name it.
>
> Rules:
> - claim the highest item in {claimOrder} that overlaps with what the poster actually listed, then say what he does in a handful of words
> - if they listed SEO, marketing, growth or content, lead with the AI search angle: getting B2B SaaS cited in ChatGPT and Perplexity answers
> - if they listed only SaaS or AI with no marketing angle, claim SaaS and the AI search work together
> - never claim anything in {never}, even if the poster lists it
> - one line, under 140 characters, lowercase
> - no link, ever. Never write the domain name.
> - do not open with the same words as any reply in the DO-NOT-REUSE list
> - no jargon dumps. "generative engine optimization" is a phrase nobody says out loud — write it the way you'd say it to a person.

Three candidates per post, same as Tab 1.

---

## 5. UI

- Fourth tab in the header, labelled **AI Search**.
- Each tab keeps its own refresh button, own funnel log, own daily counter.
- Settings gets a profile selector above the Queries panel so the checkbox list shows the right query set.

---

## 6. Expected volume — set expectations before you build

The measured queries yield roughly **5 qualifying posts a day** before filters. The untested six may double that, or add nothing. This tab will be thin compared to Connect, and that's a property of the niche, not a bug to fix by loosening filters.

Log the per-query counts from day one so that after a week you're cutting dead queries against data instead of guesswork.

---

## 7. Before this ships

Your X bio still has to carry the positioning. Every reply this tab generates is spending a stranger's attention on a profile click, and the bio is what converts it. If the bio reads as indie hacker building in public, the AI Search replies send people to a page that contradicts the reply that got them there.
