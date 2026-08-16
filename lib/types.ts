export type TabId = "connect" | "replies" | "watchlist";

export interface TweetAuthor {
  userName: string;
  name: string;
  followers: number;
  isBlueVerified: boolean;
  description: string;
  profilePicture?: string;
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
}

export interface ApiError {
  error: string;
}
