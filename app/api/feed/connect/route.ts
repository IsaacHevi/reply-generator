import { NextResponse } from "next/server";
import { X_HANDLE } from "@/lib/identity";
import { profileById } from "@/lib/connect-profiles";
import type { ConnectProfile } from "@/lib/connect-profiles";
import {
  LOW_SIGNAL_FOLLOWERS,
  activeQueries,
  isLowSignal,
  mergeQueryResults,
  newestPerAuthor,
  passesNicheGate,
} from "@/lib/queries";
import type { ConnectQuery } from "@/lib/queries";
import { advancedSearch, repliedToIds, sinceTime } from "@/lib/twitterapi";
import { sinceSec, tweetTimeMs, withinHours } from "@/lib/time";
import type { FeedItem, QueryStat, Tweet } from "@/lib/types";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const WINDOW_HOURS = 24;
/**
 * One page (20 results) per query. Sixteen queries is ~320 results a refresh,
 * which is cheap on advanced search. Don't raise this without a reason.
 */
const PAGES_PER_QUERY = 1;
const CONCURRENCY = 4;
const SPACING_MS = 300;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface QueryResult {
  query: ConnectQuery;
  tweets: Tweet[];
  error?: string;
}

/**
 * Four in flight, 300ms between launches. A query that throws is recorded and
 * skipped — one bad phrase must not take the whole refresh down with it.
 */
async function runQueries(queries: ConnectQuery[], since: number): Promise<QueryResult[]> {
  const results: QueryResult[] = new Array(queries.length);
  let next = 0;
  let nextSlot = 0;

  /** Shared clock, so the spacing is between requests and not between workers. */
  async function waitForSlot() {
    const at = Math.max(Date.now(), nextSlot);
    nextSlot = at + SPACING_MS;
    const wait = at - Date.now();
    if (wait > 0) await sleep(wait);
  }

  async function worker() {
    for (;;) {
      const i = next++;
      if (i >= queries.length) return;
      const query = queries[i];
      await waitForSlot();
      try {
        const search = `${query.phrase} ${sinceTime(since)} lang:en -filter:replies`;
        results[i] = { query, tweets: await advancedSearch(search, { maxPages: PAGES_PER_QUERY }) };
      } catch (e) {
        const error = e instanceof Error ? e.message : String(e);
        console.log(`connect: query ${query.id} failed — ${error}`);
        results[i] = { query, tweets: [], error };
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, queries.length) }, worker));
  return results;
}

/**
 * One engine, two niches. `?profile=saas` is tab 1 and is the default, so an old
 * client that doesn't send the parameter still gets exactly what it always got.
 */
export async function POST(req: Request) {
  try {
    const profile: ConnectProfile = profileById(
      new URL(req.url).searchParams.get("profile") ?? "saas",
    );
    // Tab id, not profile id, so tab 1's log lines read exactly as they did.
    const log = profile.tab;

    const body = await req.json().catch(() => ({}));
    const dismissed = new Set<string>(body?.dismissed ?? []);
    const disabledQueries: string[] = Array.isArray(body?.disabledQueries) ? body.disabledQueries : [];
    // The shared replied-set, sent from localStorage: a post replied to in
    // either profile is done, and must not resurface in the other one.
    const replied = new Set<string>(Array.isArray(body?.replied) ? body.replied.map(String) : []);

    // Sent by the client because the follower cache lives in localStorage.
    const followers = new Set<string>(
      (Array.isArray(body?.followers) ? body.followers : []).map((f: string) => String(f).toLowerCase()),
    );
    const followerCacheOk = Boolean(body?.followerCacheOk) && followers.size > 0;

    const since = sinceSec(WINDOW_HOURS);
    const queries = activeQueries(disabledQueries, profile.queries);
    if (!queries.length) {
      return NextResponse.json({ error: `every ${profile.label} query is switched off` }, { status: 400 });
    }

    const [results, alreadyReplied] = await Promise.all([
      runQueries(queries, since),
      repliedToIds(X_HANDLE, WINDOW_HOURS),
    ]);

    const fetched = results.reduce((n, r) => n + r.tweets.length, 0);
    // Gate rejects are kept here and dropped a step below, so the funnel can
    // show what the niche gate ate instead of hiding it inside the dedupe.
    const deduped = mergeQueryResults(results, {
      keepGateRejects: true,
      nicheTokens: profile.nicheTokens,
    });

    // One step per filter, in the order the funnel prints them. Nothing here
    // looks at the blue check or the follower count — those are card display.
    const inWindow = deduped.filter((m) => withinHours(m.tweet.createdAt, WINDOW_HOURS));
    const onNiche = inWindow.filter(passesNicheGate);
    const originals = onNiche
      .filter((m) => !m.tweet.isReply && !m.tweet.isRetweet)
      .filter((m) => m.tweet.author.userName.toLowerCase() !== X_HANDLE.toLowerCase());
    // No point replying to claim the niche at someone who already follows me.
    const notFollowing = followerCacheOk
      ? originals.filter((m) => !followers.has(m.tweet.author.userName.toLowerCase()))
      : originals;
    const notDismissed = notFollowing.filter((m) => !dismissed.has(m.tweet.id));
    const kept = notDismissed.filter((m) => !alreadyReplied.has(m.tweet.id) && !replied.has(m.tweet.id));

    const oncePerAuthor = newestPerAuthor(kept);

    const items: FeedItem[] = oncePerAuthor
      .sort((a, b) => tweetTimeMs(b.tweet.createdAt) - tweetTimeMs(a.tweet.createdAt))
      .slice(0, profile.feedCap)
      .map(({ tweet, matchedQueries }) => ({ tweet, matchedQueries }));

    // Credit per query: how many of the posts actually shown it surfaced. After
    // a week this is what says which four queries are worth keeping.
    const keptPerQuery = new Map<string, number>();
    for (const item of items) {
      for (const id of item.matchedQueries ?? []) {
        keptPerQuery.set(id, (keptPerQuery.get(id) ?? 0) + 1);
      }
    }
    const queryStats: QueryStat[] = results.map(({ query, tweets, error }) => ({
      id: query.id,
      fetched: tweets.length,
      kept: keptPerQuery.get(query.id) ?? 0,
      ...(error ? { error } : {}),
    }));

    const funnel = {
      fetched,
      unique: deduped.length,
      inWindow: inWindow.length,
      onNiche: onNiche.length,
      originals: originals.length,
      notFollowing: notFollowing.length,
      notDismissed: notDismissed.length,
      notReplied: kept.length,
      duplicateAuthors: kept.length - oncePerAuthor.length,
      shown: items.length,
      // Not a filter — just how many of the shown cards carry the amber tag.
      lowSignal: items.filter((i) => isLowSignal(i.tweet.author)).length,
      followerCacheOk,
      queriesRun: queries.length,
      queriesFailed: queryStats.filter((s) => s.error).length,
    };
    // Who the *search* returned, before anything of ours touched it, next to who
    // survived to the feed. If the first pair is already ~0, no filter here is
    // the reason the feed looks verified — X never returned anyone else, and the
    // fix is the queries, not this route.
    const mix = (label: string, ms: { tweet: Tweet }[]) =>
      `${label} ${ms.length}: ${ms.filter((m) => !m.tweet.author.isBlueVerified).length} no check, ${
        ms.filter((m) => m.tweet.author.followers < LOW_SIGNAL_FOLLOWERS).length
      } under ${LOW_SIGNAL_FOLLOWERS} followers`;
    console.log(
      `${log}: author mix — ${mix("of unique", deduped)} · ${mix(
        "of shown",
        items.map((i) => ({ tweet: i.tweet })),
      )}`,
    );

    // Every step, with the drop from the step before it, so a refresh that comes
    // back thin says which filter ate it.
    const step = (label: string, n: number, prev: number) =>
      `${label} ${n}${n < prev ? ` (−${prev - n})` : ""}`;
    console.log(
      [
        `${log}: ${funnel.queriesRun} queries`,
        `fetched ${funnel.fetched}`,
        step("unique", funnel.unique, funnel.fetched),
        step("in 24h", funnel.inWindow, funnel.unique),
        step("niche gate", funnel.onNiche, funnel.inWindow),
        step("originals", funnel.originals, funnel.onNiche),
        followerCacheOk
          ? step("not already following", funnel.notFollowing, funnel.originals)
          : "not already following ? (follower cache unavailable)",
        step("not dismissed", funnel.notDismissed, funnel.notFollowing),
        step("not already replied", funnel.notReplied, funnel.notDismissed),
        step("one per author", oncePerAuthor.length, funnel.notReplied),
        `SHOWN ${funnel.shown}${oncePerAuthor.length > profile.feedCap ? ` (capped at ${profile.feedCap})` : ""}`,
      ].join(" → ") + ` · ${funnel.lowSignal} low signal`,
    );
    // Per-query counts from day one, so dead queries get cut against data.
    console.log(
      `${log}: ${queryStats
        .map((s) => (s.error ? `${s.id}: failed` : `${s.id}: ${s.fetched} → ${s.kept} kept`))
        .join(" · ")}`,
    );

    return NextResponse.json({
      items,
      fetched,
      capped: oncePerAuthor.length > profile.feedCap,
      funnel,
      queryStats,
    });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
