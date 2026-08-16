import { NextResponse } from "next/server";
import { X_HANDLE } from "@/lib/identity";
import { advancedSearch, myRecentTweets, sinceTime, tweetsByIds } from "@/lib/twitterapi";
import { sinceSec, tweetTimeMs, withinHours } from "@/lib/time";
import type { FeedItem, Tweet } from "@/lib/types";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const COMMENT_WINDOW_HOURS = 24;
/** A comment landing today can sit on a post from last Tuesday. */
const MY_POSTS_WINDOW_HOURS = 24 * 7;

const EMOJI_ONLY = /^[\p{Extended_Pictographic}\p{Emoji_Component}\s\p{P}]+$/u;

function isLowValue(text: string): boolean {
  const trimmed = text.replace(/@\w+/g, "").trim();
  if (!trimmed) return true;
  if (EMOJI_ONLY.test(trimmed)) return true;
  return trimmed.split(/\s+/).filter(Boolean).length < 4;
}

export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({}));
    const dismissed = new Set<string>(body?.dismissed ?? []);
    const maxPages = Math.min(Number(body?.maxPages) || 5, 10);
    // Roots resolved on previous refreshes, so each one is only looked up once.
    const rootChecks: Record<string, boolean> =
      body?.rootChecks && typeof body.rootChecks === "object" ? body.rootChecks : {};

    const [incoming, mine] = await Promise.all([
      advancedSearch(`to:${X_HANDLE} ${sinceTime(sinceSec(COMMENT_WINDOW_HOURS))}`, { maxPages }),
      myRecentTweets(X_HANDLE, MY_POSTS_WINDOW_HOURS, maxPages),
    ]);

    // My originals, not my replies. These are the threads I actually own.
    const myRootPostIds = new Set(mine.filter((t) => !t.inReplyToId).map((t) => t.id));

    // Anything I've replied to is answered. Everything else is still open.
    const answered = new Set<string>();
    for (const t of mine) if (t.inReplyToId) answered.add(t.inReplyToId);

    const candidates = incoming
      .filter((t) => t.author.userName.toLowerCase() !== X_HANDLE.toLowerCase())
      .filter((t) => withinHours(t.createdAt, COMMENT_WINDOW_HOURS))
      .filter((t) => !answered.has(t.id))
      .filter((t) => !dismissed.has(t.id));

    /*
     * `to:` catches every reply aimed at me anywhere, including replies to
     * comments I left under a stranger's post. A comment is mine only if the
     * root of its conversation is a post I authored.
     */
    const newRootChecks: Record<string, boolean> = {};
    const unresolved = [
      ...new Set(
        candidates
          .map((t) => t.conversationId || "")
          .filter((id) => id && !myRootPostIds.has(id) && rootChecks[id] === undefined),
      ),
    ];

    const rootTweets = new Map<string, Tweet>(mine.map((t) => [t.id, t]));
    if (unresolved.length) {
      const fetched = await tweetsByIds(unresolved);
      for (const t of fetched) {
        rootTweets.set(t.id, t);
        newRootChecks[t.id] =
          t.author.userName.toLowerCase() === X_HANDLE.toLowerCase() && !t.inReplyToId;
      }
      // An id that came back with nothing is not mine as far as we can prove.
      for (const id of unresolved) if (newRootChecks[id] === undefined) newRootChecks[id] = false;
    }

    const isMyThread = (t: Tweet): boolean => {
      const root = t.conversationId;
      // Never keep a comment whose root can't be resolved. A false positive here
      // puts a stranger's thread in the feed, which is the whole bug.
      if (!root) return false;
      if (myRootPostIds.has(root)) return true;
      return (newRootChecks[root] ?? rootChecks[root]) === true;
    };

    const mineOnly = candidates.filter(isMyThread);

    const items: FeedItem[] = mineOnly
      .sort((a, b) => tweetTimeMs(b.createdAt) - tweetTimeMs(a.createdAt))
      .map((tweet) => ({
        tweet,
        parentText: rootTweets.get(tweet.conversationId || "")?.text,
        lowValue: isLowValue(tweet.text),
      }));

    const funnel = {
      fetched: incoming.length,
      unanswered: candidates.length,
      notMyThread: candidates.length - mineOnly.length,
      shown: items.length,
    };
    console.log(
      `replies: fetched ${funnel.fetched} → unanswered ${funnel.unanswered} → on my own posts ${funnel.shown} (dropped ${funnel.notMyThread} not my thread)`,
    );

    return NextResponse.json({ items, fetched: incoming.length, funnel, rootChecks: newRootChecks });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
