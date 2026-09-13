export type TabId = "connect" | "aisearch" | "replies" | "watchlist";

/** The two connect profiles share one engine; these are their tab ids. */
export const CONNECT_TABS: TabId[] = ["connect", "aisearch"];
export function isConnectTab(tab: TabId): boolean {
  return CONNECT_TABS.includes(tab);
}

export interface TweetAuthor {
  userName: string;
  name: string;
  followers: number;
  isBlueVerified: boolean;
  description: string;
  profilePicture?: string;
  /** When the *account* was created, not the tweet. Absent on some endpoints. */
  createdAt?: string;
}

export interface Tweet {
  id: string;
  text: string;
  createdAt: string;
  author: TweetAuthor;
  inReplyToId?: string | null;
  conversationId?: string | null;
  isReply?: boolean;
  isRetweet?: boolean;
  retweetCount?: number;
  replyCount?: number;
  likeCount?: number;
  viewCount?: number;
}

/** A tweet plus whatever context the tab needs to render its card. */
export interface FeedItem {
  tweet: Tweet;
  /** Tab 2 only: the text of my own post this comment is sitting under. */
  parentText?: string;
  /** Tab 2 only: fewer than 4 words or pure emoji -> one candidate is plenty. */
  lowValue?: boolean;
  /** Connect tabs only: which of the connect queries surfaced this post. */
  matchedQueries?: string[];
  /** Connect tabs only: label of the other profile when this post is in both feeds. */
  alsoIn?: string;
}

/** Connect tabs: one line per query after a refresh, so dead queries are visible. */
export interface QueryStat {
  id: string;
  fetched: number;
  kept: number;
  error?: string;
}

export interface Candidate {
  text: string;
  /** Tab 1 only. */
  mentionsProduct?: boolean;
  /** Tab 3 only. */
  risk?: "low" | "high";
  /** Tab 2/3 only: which of the three routes this candidate took. */
  route?: string;
  /** Set by lib/dedupe.ts, not by the model. */
  similarity?: number;
  flag?: "ok" | "similar";
}

export interface HistoryEntry {
  id: string;
  tab: TabId;
  parentId: string;
  parentAuthor: string;
  text: string;
  usedAt: number;
}

export interface ListEntry {
  id: string;
  url: string;
  label: string;
  addedAt: number;
}

export interface Settings {
  oldestFirst: boolean;
  maxPages: number;
  /** Draft candidates for the freshest cards automatically. Off = every card is a click. */
  autoDraft: boolean;
  /** Tab 3: hide list posts that are themselves replies. */
  originalsOnly: boolean;
  /** Connect tabs: query ids switched off. Stored as the off-list so new queries default on. */
  disabledQueries: string[];
}

export interface ApiError {
  error: string;
}
