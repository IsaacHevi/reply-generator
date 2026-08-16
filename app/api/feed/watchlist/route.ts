import { NextResponse } from "next/server";
import { X_HANDLE } from "@/lib/identity";
import { listTweets, repliedToIds } from "@/lib/twitterapi";
import { tweetTimeMs, withinHours } from "@/lib/time";
import type { FeedItem, Tweet } from "@/lib/types";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const WINDOW_HOURS = 12;
/** Keep paging until this many posts qualify, not until a fixed page count. */
const TARGET = 50;
const HARD_PAGE_CAP = 25;

export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({}));
    const listId = String(body?.listId ?? "").trim();
    if (!/^\d+$/.test(listId)) {
      return NextResponse.json({ error: "listId must be numeric" }, { status: 400 });
    }
    const dismissed = new Set<string>(body?.dismissed ?? []);
    const originalsOnly = body?.originalsOnly !== false;

    const alreadyRepliedPromise = repliedToIds(X_HANDLE, 24);

    // Filters that don't depend on the async cross-check, so the pagination
    // loop can count qualifying posts as it goes.
    const passesLocally = (t: Tweet, requireOriginal: boolean): boolean =>
      withinHours(t.createdAt, WINDOW_HOURS) &&
      !t.isRetweet &&
      (!requireOriginal || !t.inReplyToId) &&
      t.author.userName.toLowerCase() !== X_HANDLE.toLowerCase() &&
      !dismissed.has(t.id);

    const tweets = await listTweets(listId, {
      maxPages: HARD_PAGE_CAP,
      stopWhen: (page, all) => {
        // The list is newest-first, so once the newest post on a page has aged
        // out, every page after it has too.
        const newest = Math.max(0, ...page.map((t) => tweetTimeMs(t.createdAt)));
        if (newest && Date.now() - newest > WINDOW_HOURS * 3600 * 1000) return true;
        return all.filter((t) => passesLocally(t, originalsOnly)).length >= TARGET;
      },
    });

    const alreadyReplied = await alreadyRepliedPromise;

    const inWindow = tweets.filter((t) => withinHours(t.createdAt, WINDOW_HOURS));
    const notRetweets = inWindow.filter((t) => !t.isRetweet);
    const originals = notRetweets.filter((t) => !t.inReplyToId);
    const base = originalsOnly ? originals : notRetweets;
    const notDismissed = base
      .filter((t) => t.author.userName.toLowerCase() !== X_HANDLE.toLowerCase())
      .filter((t) => !dismissed.has(t.id));
    const kept = notDismissed.filter((t) => !alreadyReplied.has(t.id));

    const items: FeedItem[] = kept
      .sort((a, b) => tweetTimeMs(b.createdAt) - tweetTimeMs(a.createdAt))
      .map((tweet) => ({ tweet }));

    const funnel = {
      fetched: tweets.length,
      inWindow: inWindow.length,
      notRetweets: notRetweets.length,
      originals: originals.length,
      /** How many more posts the feed would hold with the toggle off. */
      repliesHidden: originalsOnly ? notRetweets.length - originals.length : 0,
      notDismissed: notDismissed.length,
      shown: items.length,
    };
    console.log(
      `list ${listId}: fetched ${funnel.fetched} → in ${WINDOW_HOURS}h window ${funnel.inWindow} → not retweets ${funnel.notRetweets} → ${
        originalsOnly ? `not replies ${funnel.originals}` : `including replies ${funnel.notRetweets}`
      } → not dismissed ${funnel.notDismissed} → not already replied ${kept.length} → SHOWN ${funnel.shown}`,
    );

    return NextResponse.json({ items, fetched: tweets.length, funnel });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
