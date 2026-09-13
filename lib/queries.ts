/**
 * Tab 1 used to be one search for `"let's connect" SaaS`. One query means one
 * shape of post; these are the sixteen shapes the bait actually comes in.
 *
 * This file is the engine plus the SaaS query set. The second connect profile
 * lives in lib/connect-profiles.ts and runs through the same functions.
 */

// Extension included so `node --experimental-strip-types` can resolve this
// module directly from scratch/queries.test.ts.
import { tweetTimeMs } from "./time.ts";
import type { Tweet, TweetAuthor } from "./types";

export type ConnectQuery = {
  id: string;
  phrase: string; // goes into the search verbatim
  nicheGate: boolean; // require a niche keyword in the post text
  enabled: boolean;
};

export const CONNECT_QUERIES: ConnectQuery[] = [
  // --- explicit connect bait, niche named in the query itself ---
  { id: "lc-saas", phrase: `"let's connect" SaaS`, nicheGate: false, enabled: true },
  { id: "lc-bip", phrase: `"let's connect" "building in public"`, nicheGate: false, enabled: true },
  { id: "lc-indie", phrase: `"let's connect" indie hacker`, nicheGate: false, enabled: true },
  { id: "lc-founders", phrase: `"let's connect" founders startup`, nicheGate: false, enabled: true },
  { id: "ltc-saas", phrase: `"looking to connect" SaaS`, nicheGate: false, enabled: true },
  { id: "ltc-bip", phrase: `"looking to connect" "building in public"`, nicheGate: false, enabled: true },
  { id: "wtc-saas", phrase: `"want to connect" SaaS`, nicheGate: false, enabled: true },
  { id: "grow-saas", phrase: `"grow together" SaaS founders`, nicheGate: false, enabled: true },

  // --- the "hey X algorithm" format, which is the exact template I reply to ---
  { id: "algo-hey", phrase: `"hey x algorithm"`, nicheGate: true, enabled: true },
  { id: "algo-dear", phrase: `"dear x algorithm"`, nicheGate: true, enabled: true },
  { id: "algo-connect", phrase: `"x algorithm" "connect with"`, nicheGate: true, enabled: true },

  // --- "tell me what you're building" prompts ---
  { id: "drop-working", phrase: `"drop what you're working on"`, nicheGate: true, enabled: true },
  { id: "drop-building", phrase: `"what are you building" drop`, nicheGate: true, enabled: true },
  { id: "drop-project", phrase: `"drop your project"`, nicheGate: true, enabled: true },
  { id: "tell-working", phrase: `"tell me what you're working on"`, nicheGate: true, enabled: true },
  { id: "reply-building", phrase: `"reply with what you're building"`, nicheGate: true, enabled: true },
];

export const NICHE_TOKENS = [
  "saas", "micro-saas", "indie", "indiehacker", "indie hacker", "bootstrap",
  "solo founder", "solopreneur", "building in public", "buildinpublic",
  "startup", "founder", "mrr", "shipping", "ship", "product", "app",
  "side project", "dev", "developer",
];

/**
 * The gate for queries whose phrase names no niche. Without it,
 * `"drop your project"` returns crypto drops and follow trains.
 *
 * The token list is per profile: the AI search profile gates on marketing
 * vocabulary that would widen tab 1's gate if it were added globally.
 */
export function hasNicheToken(text: string, tokens: readonly string[] = NICHE_TOKENS): boolean {
  const lower = text.toLowerCase();
  return tokens.some((token) => lower.includes(token));
}

/**
 * Nothing filters on the blue check or the follower count any more, at any
 * layer. Where they used to drop a post, the card tags it instead: an author
 * with neither is worth seeing, just worth seeing labelled.
 */
export const LOW_SIGNAL_FOLLOWERS = 50;

export function isLowSignal(author: Pick<TweetAuthor, "followers" | "isBlueVerified">): boolean {
  return !author.isBlueVerified && author.followers < LOW_SIGNAL_FOLLOWERS;
}

export function queryById(id: string, queries: readonly ConnectQuery[] = CONNECT_QUERIES): ConnectQuery | undefined {
  return queries.find((q) => q.id === id);
}

/** `disabled` comes from settings, so a query added later is on by default. */
export function activeQueries(
  disabled: Iterable<string> = [],
  queries: readonly ConnectQuery[] = CONNECT_QUERIES,
): ConnectQuery[] {
  const off = new Set(disabled);
  return queries.filter((q) => q.enabled && !off.has(q.id));
}

/** A post plus the ids of every query that legitimately surfaced it. */
export interface MatchedTweet {
  tweet: Tweet;
  matchedQueries: string[];
}

/**
 * Dedupe by tweet id across every query. A gated query only gets to claim a
 * post that names a niche, so a post surfaced *only* by gated queries it fails
 * ends up with no matches and drops out entirely.
 *
 * `keepGateRejects` keeps those unclaimed posts in the list with an empty
 * `matchedQueries`, so the caller can count the niche gate as its own step in
 * the funnel instead of having it disappear inside the dedupe. Filter them back
 * out with `passesNicheGate`.
 */
export function mergeQueryResults(
  results: { query: ConnectQuery; tweets: Tweet[] }[],
  {
    keepGateRejects = false,
    nicheTokens = NICHE_TOKENS,
  }: { keepGateRejects?: boolean; nicheTokens?: readonly string[] } = {},
): MatchedTweet[] {
  const merged = new Map<string, MatchedTweet>();
  for (const { query, tweets } of results) {
    for (const tweet of tweets) {
      if (!tweet.id) continue;
      const claims = !query.nicheGate || hasNicheToken(tweet.text, nicheTokens);
      if (!claims && !keepGateRejects) continue;
      const existing = merged.get(tweet.id);
      if (existing) {
        if (claims && !existing.matchedQueries.includes(query.id)) existing.matchedQueries.push(query.id);
      } else {
        merged.set(tweet.id, { tweet, matchedQueries: claims ? [query.id] : [] });
      }
    }
  }
  return [...merged.values()];
}

/** False only for a post every query that surfaced it was gated on and rejected. */
export function passesNicheGate(m: MatchedTweet): boolean {
  return m.matchedQueries.length > 0;
}

/**
 * Some accounts run this bait several times a day and would otherwise flood the
 * feed. One post per author, the newest one.
 */
export function newestPerAuthor(matches: MatchedTweet[]): MatchedTweet[] {
  const byAuthor = new Map<string, MatchedTweet>();
  for (const m of matches) {
    const handle = m.tweet.author.userName.toLowerCase();
    const incumbent = byAuthor.get(handle);
    if (!incumbent || tweetTimeMs(m.tweet.createdAt) > tweetTimeMs(incumbent.tweet.createdAt)) {
      byAuthor.set(handle, m);
    }
  }
  return [...byAuthor.values()];
}
