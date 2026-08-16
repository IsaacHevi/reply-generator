/**
 * Cache of everyone who already follows me, so tab 1 can drop them.
 *
 * The per-candidate alternative (/twitter/user/check_follow_relationship) is a
 * paid call per post per refresh, and its `following` / `followed_by` fields are
 * easy to invert. A cached set is cheaper, reusable, and can't be read backwards.
 */

const KEY = "rg:followers";
const STALE_AFTER_MS = 12 * 3600 * 1000;
/** ~1K followers is 5 pages. The cap is only here to stop a runaway loop. */
const HARD_PAGE_CAP = 30;

export interface FollowerCache {
  usernames: string[];
  syncedAt: number;
}

const EMPTY: FollowerCache = { usernames: [], syncedAt: 0 };

export function getFollowerCache(): FollowerCache {
  if (typeof window === "undefined") return EMPTY;
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return EMPTY;
    const parsed = JSON.parse(raw) as Partial<FollowerCache>;
    return {
      usernames: Array.isArray(parsed.usernames) ? parsed.usernames : [],
      syncedAt: Number(parsed.syncedAt) || 0,
    };
  } catch {
    return EMPTY;
  }
}

function writeCache(cache: FollowerCache): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(KEY, JSON.stringify(cache));
  } catch {
    // Quota. The banner will tell me the cache is unusable.
  }
}

export function followerSet(): Set<string> {
  return new Set(getFollowerCache().usernames);
}

export function isStale(cache = getFollowerCache()): boolean {
  return !cache.usernames.length || Date.now() - cache.syncedAt > STALE_AFTER_MS;
}

async function fetchPage(cursor?: string): Promise<{
  usernames: string[];
  hasNextPage: boolean;
  nextCursor: string;
}> {
  const res = await fetch("/api/followers", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ cursor }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data?.error ?? `http ${res.status}`);
  return data;
}

export interface SyncResult {
  ok: boolean;
  added: number;
  total: number;
  pages: number;
  error?: string;
}

/**
 * `full` walks every page. Otherwise this stops at the first page containing a
 * name already in the cache, which at a normal follow rate is one call.
 */
export async function syncFollowers(full = false): Promise<SyncResult> {
  const cache = getFollowerCache();
  const known = new Set(cache.usernames);
  const merged = new Set(full ? [] : cache.usernames);
  const startingSize = merged.size;

  let cursor: string | undefined;
  let pages = 0;

  try {
    for (; pages < HARD_PAGE_CAP; pages++) {
      const page = await fetchPage(cursor);
      let overlapped = false;

      for (const name of page.usernames) {
        if (!full && known.has(name)) overlapped = true;
        merged.add(name);
      }

      // Newest-first ordering means everything past a known name is known too.
      if (!full && overlapped) break;
      if (!page.hasNextPage || !page.nextCursor) break;
      cursor = page.nextCursor;
    }
  } catch (e) {
    return {
      ok: false,
      added: merged.size - startingSize,
      total: cache.usernames.length,
      pages,
      error: e instanceof Error ? e.message : String(e),
    };
  }

  const next: FollowerCache = { usernames: [...merged], syncedAt: Date.now() };
  writeCache(next);
  return { ok: true, added: merged.size - startingSize, total: merged.size, pages: pages + 1 };
}

/** Called before a tab 1 refresh. Only spends credits when the cache has gone stale. */
export async function ensureFollowersFresh(): Promise<{ ok: boolean; error?: string }> {
  const cache = getFollowerCache();
  if (!isStale(cache)) return { ok: true };
  const result = await syncFollowers(!cache.usernames.length);
  return { ok: result.ok && result.total > 0, error: result.error };
}

export function lastSyncedLabel(cache = getFollowerCache()): string {
  if (!cache.syncedAt) return "never";
  const mins = Math.floor((Date.now() - cache.syncedAt) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}
