export const HOUR = 3600;

export function nowSec(): number {
  return Math.floor(Date.now() / 1000);
}

export function sinceSec(hoursAgo: number): number {
  return nowSec() - Math.floor(hoursAgo * HOUR);
}

/**
 * twitterapi.io hands back a couple of shapes ("Wed Aug 13 09:12:44 +0000 2025"
 * and plain ISO). Date.parse handles both; anything else becomes 0 so the
 * window filters drop it rather than letting a NaN through.
 */
export function tweetTimeMs(createdAt: string): number {
  const t = Date.parse(createdAt);
  return Number.isNaN(t) ? 0 : t;
}

export function withinHours(createdAt: string, hours: number): boolean {
  const t = tweetTimeMs(createdAt);
  if (!t) return false;
  return Date.now() - t <= hours * HOUR * 1000;
}

export function relativeAge(createdAt: string): string {
  const t = tweetTimeMs(createdAt);
  if (!t) return "?";
  const secs = Math.max(0, Math.floor((Date.now() - t) / 1000));
  if (secs < 60) return `${secs}s`;
  const mins = Math.floor(secs / 60);
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h`;
  return `${Math.floor(hrs / 24)}d`;
}

export function ageBucket(createdAt: string): "fresh" | "normal" | "stale" {
  const t = tweetTimeMs(createdAt);
  if (!t) return "stale";
  const hrs = (Date.now() - t) / 1000 / HOUR;
  if (hrs < 1) return "fresh";
  if (hrs <= 6) return "normal";
  return "stale";
}

/** "3h ago" for a stored ms timestamp; "never" for 0. */
export function agoLabel(ms: number): string {
  if (!ms) return "never";
  const mins = Math.floor((Date.now() - ms) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

/** "Sep 8". */
export function shortDate(ms: number): string {
  return new Date(ms).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}
