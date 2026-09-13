/**
 * Tab 1 and the AI Search tab are the same engine pointed at two niches. Every
 * filter, the follower cache, the 24h window, one-post-per-author, the dedupe
 * engine, the feed cap and the funnel log are shared; only what is in this file
 * differs between them.
 *
 * Adding a third niche means adding an entry here, not a second component.
 */

// Extension included so `node --experimental-strip-types` can resolve this
// module directly from scratch/profiles.test.ts.
import { CONNECT_QUERIES, NICHE_TOKENS } from "./queries.ts";
import type { ConnectQuery } from "./queries";
import type { TabId } from "./types";

export type ProfileId = "saas" | "aisearch";

export type ConnectProfile = {
  id: ProfileId;
  /** Which tab this profile renders as. Drives history, dismissed and counters. */
  tab: TabId;
  label: string;
  queries: readonly ConnectQuery[];
  /** Per profile, not global: tab 1's gate must not widen because this tab exists. */
  nicheTokens: readonly string[];
  claim: {
    positioning: string;
    claimOrder: string[];
    never: string[];
  };
  feedCap: number;
  dailyTarget: number;
  emptyText: string;
};

/** The marketing vocabulary the AI search queries need, on top of the SaaS list. */
const AI_SEARCH_TOKENS = [
  ...NICHE_TOKENS,
  "seo",
  "marketing",
  "growth",
  "content",
  "programmatic seo",
] as const;

export const PROFILES: Record<ProfileId, ConnectProfile> = {
  // ---------- EXISTING TAB — DO NOT TOUCH ----------
  saas: {
    id: "saas",
    tab: "connect",
    label: "Connect",
    queries: CONNECT_QUERIES,
    nicheTokens: NICHE_TOKENS,
    claim: {
      positioning: "solo dev building Transpose",
      claimOrder: ["SaaS", "building in public", "indie hacking", "AI tools"],
      never: ["web3", "crypto", "design", "trading", "ecommerce"],
    },
    feedCap: 40,
    dailyTarget: 25,
    emptyText: "no fresh connect posts that pass the filters.",
  },

  // ---------- NEW TAB ----------
  aisearch: {
    id: "aisearch",
    tab: "aisearch",
    label: "AI Search",
    queries: [
      // measured over 7 days — these are the only ones with real volume
      { id: "ai-ltc-seo", phrase: `"looking to connect" SEO`, nicheGate: false, enabled: true }, // 2.6/day, bait-rate 1.00, 78% blue
      { id: "ai-lc-seo", phrase: `"let's connect" SEO`, nicheGate: false, enabled: true }, // 2.4/day, bait-rate 0.71, 53% blue
      { id: "ai-lc-mktseo", phrase: `"let's connect" marketing SEO`, nicheGate: false, enabled: true }, // 0.4/day, median 980 followers

      // untested — enabled so they accumulate data. Check the per-query counts
      // after a week and switch off whatever sits at zero.
      { id: "ai-ltc-mkt", phrase: `"looking to connect" marketing`, nicheGate: true, enabled: true },
      { id: "ai-lc-growth", phrase: `"let's connect" growth SaaS`, nicheGate: true, enabled: true },
      { id: "ai-lc-b2b", phrase: `"let's connect" B2B SaaS`, nicheGate: true, enabled: true },
      { id: "ai-ltc-content", phrase: `"looking to connect" content SEO`, nicheGate: true, enabled: true },
      { id: "ai-lc-pseo", phrase: `"let's connect" "programmatic SEO"`, nicheGate: true, enabled: true },
      { id: "ai-algo-seo", phrase: `"hey x algorithm" SEO`, nicheGate: true, enabled: true },

      // Measured at zero across a full week and deliberately left out:
      // `"let's connect" AEO`, `"let's connect" "AI visibility"`,
      // `"let's connect" "LLM SEO"`, `"looking to connect" "AI search"`,
      // `"want to connect" SEO marketers`, `"let's connect" GEO`.
      // Don't add them back.
    ],
    nicheTokens: AI_SEARCH_TOKENS,
    claim: {
      positioning:
        "gets B2B SaaS cited and recommended by AI assistants — ChatGPT, Perplexity, Google AI Overviews",
      claimOrder: ["AI search visibility / GEO", "SEO", "marketing", "SaaS"],
      never: ["web3", "crypto", "design", "trading", "ecommerce", "ROAS", "dropshipping"],
    },
    feedCap: 40,
    // The measured queries yield roughly 5 qualifying posts a day before
    // filters. This tab is thin by nature, so the target is not tab 1's.
    dailyTarget: 10,
    emptyText: "no fresh AI search posts that pass the filters. this tab is thin by design.",
  },
};

export const PROFILE_LIST: ConnectProfile[] = [PROFILES.saas, PROFILES.aisearch];

export function profileById(id: string): ConnectProfile {
  return PROFILES[id as ProfileId] ?? PROFILES.saas;
}

/** The profile behind a tab id, or undefined for the non-connect tabs. */
export function profileForTab(tab: TabId): ConnectProfile | undefined {
  return PROFILE_LIST.find((p) => p.tab === tab);
}

/** The other connect profile, for the "also in …" tag and cross-tab exclusion. */
export function otherProfile(id: ProfileId): ConnectProfile {
  return id === "saas" ? PROFILES.aisearch : PROFILES.saas;
}

/** Every query across both profiles — the settings panel and id lookups want this. */
export function allQueries(): ConnectQuery[] {
  return PROFILE_LIST.flatMap((p) => [...p.queries]);
}
