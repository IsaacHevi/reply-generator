import type { Tweet, TweetAuthor } from "./types";

const BASE = "https://api.twitterapi.io";

function key(): string {
  const k = process.env.TWITTERAPI_IO_KEY;
  if (!k) throw new Error("TWITTERAPI_IO_KEY is not set");
  return k;
}

async function get<T>(path: string, params: Record<string, string | undefined>): Promise<T> {
  const url = new URL(BASE + path);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== "") url.searchParams.set(k, v);
  }
  const res = await fetch(url, {
    headers: { "X-API-Key": key() },
    cache: "no-store",
  });
  const body = await res.text();
  if (!res.ok) {
    throw new Error(`twitterapi.io ${res.status} on ${path}: ${body.slice(0, 300)}`);
  }
  try {
    return JSON.parse(body) as T;
  } catch {
    throw new Error(`twitterapi.io returned non-JSON on ${path}: ${body.slice(0, 300)}`);
  }
}

/* eslint-disable @typescript-eslint/no-explicit-any */

function normalizeAuthor(a: any): TweetAuthor {
  return {
    userName: a?.userName ?? a?.screen_name ?? a?.username ?? "",
    name: a?.name ?? "",
    followers: Number(a?.followers ?? a?.followers_count ?? 0) || 0,
    isBlueVerified: Boolean(a?.isBlueVerified ?? a?.isVerified ?? a?.verified ?? false),
    description: a?.description ?? "",
    profilePicture: a?.profilePicture ?? a?.profile_image_url_https ?? undefined,
    // Account creation. Not every endpoint returns it, so the card treats it as optional.
    createdAt: a?.createdAt ?? a?.created_at ?? undefined,
  };
}

/** Field names drift between endpoints, so everything funnels through here. */
export function normalizeTweet(t: any): Tweet {
  const inReplyToId = t?.inReplyToId ?? t?.in_reply_to_status_id ?? t?.inReplyToStatusId ?? null;
  return {
    id: String(t?.id ?? t?.id_str ?? ""),
    text: t?.text ?? t?.full_text ?? "",
    createdAt: t?.createdAt ?? t?.created_at ?? "",
    author: normalizeAuthor(t?.author ?? t?.user ?? {}),
    inReplyToId: inReplyToId ? String(inReplyToId) : null,
    conversationId: t?.conversationId ? String(t.conversationId) : null,
    isReply: Boolean(t?.isReply ?? (inReplyToId ? true : false)),
    isRetweet: Boolean(t?.retweeted_status ?? t?.retweetedTweet ?? /^RT @/.test(t?.text ?? "")),
    retweetCount: Number(t?.retweetCount ?? 0) || 0,
    replyCount: Number(t?.replyCount ?? 0) || 0,
    likeCount: Number(t?.likeCount ?? 0) || 0,
    viewCount: Number(t?.viewCount ?? 0) || 0,
  };
}

interface Page {
  tweets: any[];
  has_next_page?: boolean;
  next_cursor?: string;
}

function readPage(raw: any): Page {
  const tweets = raw?.tweets ?? raw?.data?.tweets ?? raw?.data ?? [];
  return {
    tweets: Array.isArray(tweets) ? tweets : [],
    has_next_page: Boolean(raw?.has_next_page),
    next_cursor: raw?.next_cursor ?? "",
  };
}

export interface PaginateOptions {
  /** Hard cap so one bad query cannot drain credits. */
  maxPages?: number;
  /**
   * Called with each page's normalized tweets. Return true to stop paginating,
   * e.g. once results have fallen out of the time window.
   */
  stopWhen?: (pageTweets: Tweet[], all: Tweet[]) => boolean;
}

async function paginate(
  path: string,
  params: Record<string, string | undefined>,
  opts: PaginateOptions = {},
): Promise<Tweet[]> {
  const maxPages = opts.maxPages ?? 5;
  const out: Tweet[] = [];
  let cursor: string | undefined;

  for (let page = 0; page < maxPages; page++) {
    const raw = await get<any>(path, { ...params, cursor });
    const { tweets, has_next_page, next_cursor } = readPage(raw);
    const normalized = tweets.map(normalizeTweet).filter((t) => t.id);
    out.push(...normalized);

    if (opts.stopWhen?.(normalized, out)) break;
    if (!has_next_page || !next_cursor) break;
    cursor = next_cursor;
  }
  return out;
}

/**
 * X killed the `since:` / `until:` operators. Unix *seconds*, inline in the
 * query string, is the only thing that works. Never pass these as params.
 */
export function sinceTime(unixSeconds: number): string {
  return `since_time:${unixSeconds}`;
}

export function untilTime(unixSeconds: number): string {
  return `until_time:${unixSeconds}`;
}

export function advancedSearch(query: string, opts?: PaginateOptions): Promise<Tweet[]> {
  return paginate("/twitter/tweet/advanced_search", { query, queryType: "Latest" }, opts);
}

export function listTweets(listId: string, opts?: PaginateOptions): Promise<Tweet[]> {
  return paginate("/twitter/list/tweets", { listId }, opts);
}

/**
 * Note the snake_case: this endpoint wants `list_id` while /list/tweets wants
 * `listId`. One page (20 members) is enough to prove the list exists, and
 * paginating further would just burn credits on a validation call.
 */
export async function listMembers(
  listId: string,
): Promise<{ count: number; hasMore: boolean; names: string[]; listName?: string }> {
  const raw = await get<any>("/twitter/list/members", { list_id: listId });
  const members: any[] = Array.isArray(raw?.members) ? raw.members : [];
  return {
    count: members.length,
    hasMore: Boolean(raw?.has_next_page),
    names: members.map((m) => m?.userName ?? m?.name ?? "").filter(Boolean),
    listName: raw?.name ?? raw?.list?.name ?? undefined,
  };
}

/**
 * The fields the Follows tab keeps per account. The list endpoints send
 * `followers_count` / `statuses_count`; /user/info sends camelCase. Both land here.
 */
export interface GraphUser {
  id: string;
  userName: string;
  name: string;
  followers: number;
  statusesCount: number;
  createdAt?: string;
}

function normalizeGraphUser(u: any): GraphUser {
  return {
    id: String(u?.id ?? u?.id_str ?? ""),
    userName: String(u?.userName ?? u?.screen_name ?? ""),
    name: String(u?.name ?? ""),
    followers: Number(u?.followers ?? u?.followers_count ?? 0) || 0,
    statusesCount: Number(u?.statusesCount ?? u?.statuses_count ?? 0) || 0,
    createdAt: u?.createdAt ?? u?.created_at ?? undefined,
  };
}

export interface UserPage {
  users: GraphUser[];
  hasNextPage: boolean;
  nextCursor: string;
}

/**
 * One page of followers or followings, newest first. That ordering is what
 * makes incremental sync possible: once a page contains an account we already
 * have, everything after it is older and therefore already cached.
 */
export async function userListPage(
  list: "followers" | "followings",
  userName: string,
  cursor?: string,
  pageSize = 200,
): Promise<UserPage> {
  const raw = await get<any>(`/twitter/user/${list}`, {
    userName,
    pageSize: String(pageSize),
    cursor,
  });
  const rows: any[] = Array.isArray(raw?.[list]) ? raw[list] : [];
  return {
    users: rows.map(normalizeGraphUser).filter((u) => u.id && u.userName),
    hasNextPage: Boolean(raw?.has_next_page),
    nextCursor: raw?.next_cursor ?? "",
  };
}

/** Tab 1 matches on lowercase usernames; the Follows tab needs the ids too. */
export async function followersPage(
  userName: string,
  cursor?: string,
  pageSize = 200,
): Promise<{ usernames: string[]; ids: string[]; hasNextPage: boolean; nextCursor: string }> {
  const page = await userListPage("followers", userName, cursor, pageSize);
  return {
    usernames: page.users.map((u) => u.userName.toLowerCase()),
    ids: page.users.map((u) => u.id),
    hasNextPage: page.hasNextPage,
    nextCursor: page.nextCursor,
  };
}

/** My own totals, for the drift check. One call. */
export async function userCounts(userName: string): Promise<{ followers: number; following: number }> {
  const raw = await get<any>("/twitter/user/info", { userName });
  const d = raw?.data ?? raw ?? {};
  return {
    followers: Number(d?.followers ?? d?.followers_count ?? 0) || 0,
    following: Number(d?.following ?? d?.friends_count ?? 0) || 0,
  };
}

export async function checkFollowRelationship(
  sourceUserName: string,
  targetUserName: string,
): Promise<{ following: boolean; followed_by: boolean }> {
  const raw = await get<any>("/twitter/user/check_follow_relationship", {
    source_user_name: sourceUserName,
    target_user_name: targetUserName,
  });
  const d = raw?.data ?? raw ?? {};
  return {
    following: Boolean(d?.following),
    followed_by: Boolean(d?.followed_by),
  };
}

export interface UserActivityStatus {
  status: "ok" | "unavailable";
  lastActiveAt?: number;
  tweetsCount?: number;
  reason?: string;
}

function parseUnavailableReason(msg: string): string {
  if (/protect/i.test(msg)) return "protected account";
  if (/suspend/i.test(msg)) return "suspended";
  if (/not found|deleted|deactivated/i.test(msg)) return "account deleted / not found";
  return msg.length > 50 ? msg.slice(0, 50) + "…" : msg;
}

export async function getUserLastTweets(userName: string): Promise<UserActivityStatus> {
  try {
    const raw = await get<any>("/twitter/user/last_tweets", { userName, includeReplies: "true" });
    if (raw?.error || raw?.status === "error") {
      const msg = String(raw?.message ?? raw?.error ?? "unavailable");
      return { status: "unavailable", reason: parseUnavailableReason(msg) };
    }
    const tweets: any[] = raw?.data?.tweets ?? raw?.tweets ?? [];
    let latest = 0;
    for (const t of Array.isArray(tweets) ? tweets : []) {
      const ms = Date.parse(t?.createdAt ?? t?.created_at ?? "");
      if (!Number.isNaN(ms) && ms > latest) latest = ms;
    }
    return {
      status: "ok",
      lastActiveAt: latest > 0 ? latest : undefined,
      tweetsCount: tweets.length,
    };
  } catch (e: any) {
    const msg = e instanceof Error ? e.message : String(e);
    if (
      msg.includes("403") ||
      msg.includes("404") ||
      /protect|suspend|not found|deleted|deactivated|unavailable/i.test(msg)
    ) {
      return { status: "unavailable", reason: parseUnavailableReason(msg) };
    }
    throw e;
  }
}

/**
 * Newest post or reply on the first page of someone's timeline, in ms, or 0 if
 * the page is empty. The pinned tweet comes back separately and is ignored — an
 * old pin would otherwise read as the latest activity. Max rather than first,
 * in case the page is not strictly ordered.
 */
export async function lastTweetAt(userName: string): Promise<number> {
  const res = await getUserLastTweets(userName);
  return res.lastActiveAt ?? 0;
}

/** Used by tab 2 when a conversation root isn't already in the `from:` results. */
export async function tweetsByIds(ids: string[]): Promise<Tweet[]> {
  const unique = [...new Set(ids.filter(Boolean))];
  if (!unique.length) return [];
  const out: Tweet[] = [];
  for (let i = 0; i < unique.length; i += 100) {
    const raw = await get<any>("/twitter/tweets", { tweet_ids: unique.slice(i, i + 100).join(",") });
    const tweets = raw?.tweets ?? raw?.data ?? [];
    out.push(...(Array.isArray(tweets) ? tweets : []).map(normalizeTweet).filter((t) => t.id));
  }
  return out;
}

/**
 * Every tab needs "did I already reply to this?". One cheap search over my own
 * recent output, reduced to the set of things it was replying to.
 */
export async function repliedToIds(handle: string, hoursBack: number, maxPages = 3): Promise<Set<string>> {
  const since = Math.floor(Date.now() / 1000) - Math.floor(hoursBack * 3600);
  const mine = await advancedSearch(`from:${handle} ${sinceTime(since)}`, { maxPages });
  const ids = new Set<string>();
  for (const t of mine) if (t.inReplyToId) ids.add(t.inReplyToId);
  return ids;
}

/** Same query as above, but the caller wants the tweets themselves (tab 2). */
export async function myRecentTweets(handle: string, hoursBack: number, maxPages = 3): Promise<Tweet[]> {
  const since = Math.floor(Date.now() / 1000) - Math.floor(hoursBack * 3600);
  return advancedSearch(`from:${handle} ${sinceTime(since)}`, { maxPages });
}

export function tweetUrl(userName: string, id: string): string {
  return `https://x.com/${userName}/status/${id}`;
}
