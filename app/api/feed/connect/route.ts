import { NextResponse } from "next/server";
import { X_HANDLE } from "@/lib/identity";
import { advancedSearch, repliedToIds, sinceTime } from "@/lib/twitterapi";
import { sinceSec, tweetTimeMs, withinHours } from "@/lib/time";
import type { FeedItem } from "@/lib/types";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const FEED_CAP = 50;
const WINDOW_HOURS = 24;

export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({}));
    const dismissed = new Set<string>(body?.dismissed ?? []);
    const maxPages = Math.min(Number(body?.maxPages) || 5, 10);

    // Sent by the client because the follower cache lives in localStorage.
    const followers = new Set<string>(
      (Array.isArray(body?.followers) ? body.followers : []).map((f: string) => String(f).toLowerCase()),
    );
    const followerCacheOk = Boolean(body?.followerCacheOk) && followers.size > 0;

    const since = sinceSec(WINDOW_HOURS);
    const query = `"let's connect" SaaS ${sinceTime(since)} lang:en -filter:replies`;

    const [tweets, alreadyReplied] = await Promise.all([
      advancedSearch(query, { maxPages }),
      repliedToIds(X_HANDLE, WINDOW_HOURS),
    ]);

    // The operators are a hint. The object is the truth.
    const qualifying = tweets
      .filter((t) => t.author.isBlueVerified)
      .filter((t) => t.author.followers > 50)
      .filter((t) => withinHours(t.createdAt, WINDOW_HOURS))
      .filter((t) => !t.isReply && !t.isRetweet)
      .filter((t) => t.author.userName.toLowerCase() !== X_HANDLE.toLowerCase())
      .filter((t) => !dismissed.has(t.id))
      .filter((t) => !alreadyReplied.has(t.id));

    // No point replying to claim the niche at someone who already follows me.
    const kept = followerCacheOk
      ? qualifying.filter((t) => !followers.has(t.author.userName.toLowerCase()))
      : qualifying;

    const items: FeedItem[] = kept
      .sort((a, b) => tweetTimeMs(b.createdAt) - tweetTimeMs(a.createdAt))
      .slice(0, FEED_CAP)
      .map((tweet) => ({ tweet }));

    const funnel = {
      fetched: tweets.length,
      qualifying: qualifying.length,
      alreadyFollow: qualifying.length - kept.length,
      shown: items.length,
      followerCacheOk,
    };
    console.log(
      `connect: fetched ${funnel.fetched} → passing filters ${funnel.qualifying} → already follow ${funnel.alreadyFollow} → SHOWN ${funnel.shown}${
        followerCacheOk ? "" : " (follower cache unavailable)"
      }`,
    );

    return NextResponse.json({
      items,
      fetched: tweets.length,
      capped: kept.length > FEED_CAP,
      funnel,
      query,
    });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
