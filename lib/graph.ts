/**
 * The Follows tab: one local cache of who I follow and who follows me, and
 * three views over it. Nothing in here fetches on read. Every API call is behind
 * one of the three sync operations, and each one says what it cost.
 *
 * The followers half is the same `rg:followers` cache tab 1 uses — see
 * lib/followers.ts. Keyed on user id here; tab 1 keeps matching on usernames.
 */

// Extension included so `node --experimental-strip-types` can resolve these
// from the scratch tests; tsconfig allows it.
import { followerIdSet, getFollowerCache, syncFollowers } from "./followers.ts";

const K = {
  followings: "rg:graph:followings",
  activity: "rg:graph:activity",
  hidden: "rg:graph:hidden",
  kept: "rg:graph:kept",
  drift: "rg:graph:drift",
  checked: "rg:graph:checked",
} as const;

const DAY = 24 * 3600 * 1000;
export const INACTIVE_DAYS = 14;
const INACTIVE_MS = INACTIVE_DAYS * DAY;
const SNAPSHOT_KEEP_MS = 30 * DAY;
export const PAGE_SIZE = 200;
/** Incremental sync is one page almost always. This only stops a runaway loop. */
const INCREMENTAL_PAGE_CAP = 10;
const FULL_PAGE_CAP = 60;

/* ---------- storage ---------- */

export interface CachedUser {
  userName: string;
  name: string;
  followers: number;
  statusesCount: number;
  /** When this app first saw me following them. Not when I followed them. */
  firstSeenAt: number;
  /** When followers / statusesCount were last refreshed. Full sync only. */
  countsAsOf: number;
}

export interface FollowingsCache {
  /** User ids, newest-followed first, exactly as X returns them. */
  order: string[];
  users: Record<string, CachedUser>;
  lastIncrementalAt: number;
  lastFullAt: number;
  /**
   * When the first sync ran. Everything seen then was followed before tracking
   * began, so it gets no follow date — `firstSeenAt` would be a lie for it.
   */
  baselineAt: number;
}

export interface Snapshot {
  c: number;
  at: number;
}
export type Activity = Record<string, Snapshot[]>;

/**
 * The drift check compares my reported totals with the cached set sizes. The
 * lists never quite match the totals — protected and suspended accounts count
 * but aren't returned — so the gap measured at full sync is the zero point, and
 * only movement away from it is drift.
 */
export interface DriftState {
  offset: { followers: number; following: number } | null;
  reported: { followers: number; following: number; at: number } | null;
}

/** The inactive tab's optional bootstrap: one timeline read per account. */
export type Checked = Record<string, { lastAt: number; checkedAt: number }>;

const EMPTY_FOLLOWINGS: FollowingsCache = {
  order: [],
  users: {},
  lastIncrementalAt: 0,
  lastFullAt: 0,
  baselineAt: 0,
};

function read<T>(key: string, fallback: T): T {
  if (typeof window === "undefined") return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function write(key: string, value: unknown): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Quota. At a couple of thousand accounts this stays well under 1MB.
  }
}

export function getFollowings(): FollowingsCache {
  const stored = read<Partial<FollowingsCache>>(K.followings, {});
  return {
    ...EMPTY_FOLLOWINGS,
    ...stored,
    order: Array.isArray(stored.order) ? stored.order : [],
    users: stored.users && typeof stored.users === "object" ? stored.users : {},
  };
}

export function getActivity(): Activity {
  return read<Activity>(K.activity, {});
}

export function getHidden(): Set<string> {
  return new Set(read<string[]>(K.hidden, []));
}

export function getKept(): Set<string> {
  return new Set(read<string[]>(K.kept, []));
}

export function getDrift(): DriftState {
  return { offset: null, reported: null, ...read<Partial<DriftState>>(K.drift, {}) };
}

export function getChecked(): Checked {
  return read<Checked>(K.checked, {});
}

/** "I unfollowed": gone from the lists now. The next full sync makes it permanent. */
export function markUnfollowed(id: string): void {
  const hidden = getHidden();
  hidden.add(id);
  write(K.hidden, [...hidden]);
  setKept(id, false);
}

export function undoUnfollowed(id: string): void {
  const hidden = getHidden();
  hidden.delete(id);
  write(K.hidden, [...hidden]);
}

/** "Keep": an account I follow on purpose and don't expect back. */
export function setKept(id: string, keep: boolean): void {
  const kept = getKept();
  if (keep) kept.add(id);
  else kept.delete(id);
  write(K.kept, [...kept]);
}

export function hasCache(): boolean {
  return getFollowings().order.length > 0;
}

/** Tab 1's cache predates ids. Until a full sync, sub-tab 1 can't be trusted. */
export function followerIdsComplete(): boolean {
  return getFollowerCache().idsComplete;
}

/* ---------- pure rules (tested in scratch/graph.test.ts) ---------- */

/**
 * The newest snapshot at least 14 days older than the latest one. That is the
 * only snapshot the inactive rule ever compares against.
 */
export function anchorSnapshot(snaps: Snapshot[]): Snapshot | null {
  if (snaps.length < 2) return null;
  const sorted = [...snaps].sort((a, b) => b.at - a.at);
  const latest = sorted[0];
  return sorted.find((s) => latest.at - s.at >= INACTIVE_MS) ?? null;
}

/**
 * Keep the latest, the anchor, and anything between them from the last 30 days.
 * The anchor only ever moves forward as syncs accumulate, so nothing older is
 * ever read again.
 */
export function pruneSnapshots(snaps: Snapshot[], now = Date.now()): Snapshot[] {
  if (snaps.length <= 1) return snaps;
  const sorted = [...snaps].sort((a, b) => b.at - a.at);
  const latest = sorted[0];
  const anchor = anchorSnapshot(sorted);
  return sorted
    .filter(
      (s) =>
        s === latest ||
        s === anchor ||
        ((!anchor || s.at > anchor.at) && now - s.at <= SNAPSHOT_KEEP_MS),
    )
    .sort((a, b) => a.at - b.at);
}

export type Activeness =
  | { status: "inactive"; since: number }
  | { status: "active" }
  | { status: "unknown" };

/** Equal post count across 14+ days → inactive. Any change, up or down → active. */
export function activeness(snaps: Snapshot[] | undefined): Activeness {
  if (!snaps?.length) return { status: "unknown" };
  const latest = snaps.reduce((a, b) => (b.at > a.at ? b : a));
  const anchor = anchorSnapshot(snaps);
  if (!anchor) return { status: "unknown" };
  return latest.c === anchor.c ? { status: "inactive", since: anchor.at } : { status: "active" };
}

/** Negative means fewer than cached — someone left and the cache still has them. */
export function driftDelta(
  drift: DriftState,
  cached: { followers: number; following: number },
): { followers: number; following: number } | null {
  if (!drift.reported) return null;
  const off = drift.offset ?? { followers: 0, following: 0 };
  return {
    followers: drift.reported.followers - cached.followers - off.followers,
    following: drift.reported.following - cached.following - off.following,
  };
}

/* ---------- views: zero API calls ---------- */

export interface Row {
  id: string;
  /** 1 is the account I followed first. Stable across both sort orders. */
  position: number;
  user: CachedUser;
  /** Set only for accounts followed after tracking began. */
  followedApprox?: number;
}

export function allFollowing(cache = getFollowings()): Row[] {
  const n = cache.order.length;
  return cache.order
    .map((id, i) => {
      const user = cache.users[id];
      if (!user) return null;
      const row: Row = { id, position: n - i, user };
      if (cache.baselineAt && user.firstSeenAt > cache.baselineAt) row.followedApprox = user.firstSeenAt;
      return row;
    })
    .filter((r): r is Row => r !== null);
}

export interface NotFollowingBack {
  following: number;
  followBack: number;
  dont: number;
  /** Not hidden, not kept. */
  rows: Row[];
  kept: Row[];
}

/** A set difference over two cached lists. */
export function notFollowingBack(
  cache = getFollowings(),
  followerIds = followerIdSet(),
  hidden = getHidden(),
  kept = getKept(),
): NotFollowingBack {
  const all = allFollowing(cache);
  const dontRows = all.filter((r) => !followerIds.has(r.id));
  const visible = dontRows.filter((r) => !hidden.has(r.id));
  return {
    following: all.length,
    followBack: all.length - dontRows.length,
    dont: dontRows.length,
    rows: visible.filter((r) => !kept.has(r.id)),
    kept: visible.filter((r) => kept.has(r.id)),
  };
}

export interface InactiveRow extends Row {
  since: number;
  /** Came from the one-call-per-account bootstrap, not from snapshots. */
  viaCheck?: number;
}

export interface InactiveView {
  rows: InactiveRow[];
  /** Earliest full sync on record, or 0 if none. */
  baselineAt: number;
  /** Followed accounts that don't yet have two snapshots 14 days apart. */
  unmeasured: number;
}

export function inactive(
  cache = getFollowings(),
  activity = getActivity(),
  hidden = getHidden(),
  checked = getChecked(),
): InactiveView {
  const rows: InactiveRow[] = [];
  let unmeasured = 0;
  let baselineAt = 0;
  for (const snaps of Object.values(activity)) {
    for (const s of snaps) if (!baselineAt || s.at < baselineAt) baselineAt = s.at;
  }

  for (const row of allFollowing(cache)) {
    if (hidden.has(row.id)) continue;
    const a = activeness(activity[row.id]);
    if (a.status === "inactive") {
      rows.push({ ...row, since: a.since });
      continue;
    }
    if (a.status === "active") continue;
    unmeasured++;
    // Snapshots win once they exist; until then the bootstrap can answer.
    const c = checked[row.id];
    if (c && c.checkedAt - c.lastAt >= INACTIVE_MS) {
      rows.push({ ...row, since: c.lastAt, viaCheck: c.checkedAt });
    }
  }
  rows.sort((a, b) => a.since - b.since);
  return { rows, baselineAt, unmeasured };
}

/* ---------- cost estimates ---------- */

/** Pages for a list of `n`, never less than one call. */
function pagesFor(n: number): number {
  return Math.max(1, Math.ceil(n / PAGE_SIZE));
}

/**
 * Both lists in full plus the info call that resets the drift zero point.
 * Null when neither the cache nor a drift check knows how big the lists are.
 */
export function fullSyncCost(): number | null {
  const cachedFollowing = getFollowings().order.length;
  const cachedFollowers = getFollowerCache().usernames.length;
  const reported = getDrift().reported;
  const following = Math.max(cachedFollowing, reported?.following ?? 0);
  const followers = Math.max(cachedFollowers, reported?.followers ?? 0);
  if (!following && !followers) return null;
  return pagesFor(following) + pagesFor(followers) + 1;
}

/* ---------- sync operations: the only places that spend credits ---------- */

export interface SyncOutcome {
  ok: boolean;
  calls: number;
  newFollowing?: number;
  newFollowers?: number;
  removedFollowing?: number;
  error?: string;
}

interface ApiUser {
  id: string;
  userName: string;
  name: string;
  followers: number;
  statusesCount: number;
}

async function post<T>(path: string, body: unknown = {}): Promise<T> {
  const res = await fetch(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data?.error ?? `http ${res.status}`);
  return data as T;
}

function followingsPage(cursor?: string) {
  return post<{ users: ApiUser[]; hasNextPage: boolean; nextCursor: string }>("/api/follows/page", {
    list: "followings",
    cursor,
  });
}

function cachedUser(u: ApiUser, firstSeenAt: number, now: number): CachedUser {
  return {
    userName: u.userName,
    name: u.name,
    followers: u.followers,
    statusesCount: u.statusesCount,
    firstSeenAt,
    countsAsOf: now,
  };
}

/**
 * Page from the top and stop at the first page holding a known id. Catches new
 * follows, not unfollows. Refuses on an empty cache, where "incremental" would
 * quietly walk every page — that is a full sync and should say so.
 */
export async function incrementalFollowings(): Promise<SyncOutcome> {
  const cache = getFollowings();
  if (!cache.order.length) {
    return { ok: false, calls: 0, error: "no following cache yet — run a full sync first" };
  }
  const known = new Set(cache.order);
  const fresh: ApiUser[] = [];
  const freshIds = new Set<string>();
  let calls = 0;
  let cursor: string | undefined;

  try {
    while (calls < INCREMENTAL_PAGE_CAP) {
      const page = await followingsPage(cursor);
      calls++;
      let overlapped = false;
      for (const u of page.users) {
        if (known.has(u.id)) overlapped = true;
        else if (!freshIds.has(u.id)) {
          freshIds.add(u.id);
          fresh.push(u);
        }
      }
      if (overlapped || !page.hasNextPage || !page.nextCursor) break;
      cursor = page.nextCursor;
    }
  } catch (e) {
    return { ok: false, calls, error: e instanceof Error ? e.message : String(e) };
  }

  const now = Date.now();
  const users = { ...cache.users };
  for (const u of fresh) users[u.id] = cachedUser(u, now, now);
  write(K.followings, {
    ...cache,
    order: [...fresh.map((u) => u.id), ...cache.order],
    users,
    lastIncrementalAt: now,
  });
  return { ok: true, calls, newFollowing: fresh.length };
}

/** Tab 1's incremental follower sync, which now records ids as well. */
export async function incrementalFollowers(): Promise<SyncOutcome> {
  const before = getFollowerCache().usernames.length;
  const r = await syncFollowers(false);
  return {
    ok: r.ok,
    calls: r.pages,
    newFollowers: r.ok ? r.total - before : 0,
    error: r.error,
  };
}

/** One call. Records my reported totals; the banner reads the delta. */
export async function driftCheck(): Promise<SyncOutcome> {
  try {
    const counts = await post<{ followers: number; following: number }>("/api/follows/info");
    write(K.drift, { ...getDrift(), reported: { ...counts, at: Date.now() } });
    return { ok: true, calls: 1 };
  } catch (e) {
    return { ok: false, calls: 1, error: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * Every page of both lists. Rebuilds both sets (catching unfollows either way),
 * refreshes every count, appends a snapshot per account, preserves firstSeenAt,
 * and finishes with an info call that becomes the new drift zero point.
 *
 * Followings are fetched into memory first and written last, so a failure
 * part-way leaves the old cache untouched.
 */
export async function fullSync(): Promise<SyncOutcome> {
  let calls = 0;
  const pages: ApiUser[] = [];
  const seen = new Set<string>();
  let cursor: string | undefined;

  try {
    while (calls < FULL_PAGE_CAP) {
      const page = await followingsPage(cursor);
      calls++;
      for (const u of page.users) {
        if (seen.has(u.id)) continue;
        seen.add(u.id);
        pages.push(u);
      }
      if (!page.hasNextPage || !page.nextCursor) break;
      cursor = page.nextCursor;
    }
  } catch (e) {
    return { ok: false, calls, error: `following list: ${e instanceof Error ? e.message : String(e)}` };
  }

  const followerBefore = getFollowerCache().usernames.length;
  const followers = await syncFollowers(true);
  calls += followers.pages;
  if (!followers.ok) {
    return { ok: false, calls, error: `followers list: ${followers.error}` };
  }

  const now = Date.now();
  const cache = getFollowings();
  const users: Record<string, CachedUser> = {};
  for (const u of pages) users[u.id] = cachedUser(u, cache.users[u.id]?.firstSeenAt ?? now, now);
  const removedFollowing = cache.order.filter((id) => !seen.has(id)).length;
  const newFollowing = pages.filter((u) => !cache.users[u.id]).length;

  write(K.followings, {
    order: pages.map((u) => u.id),
    users,
    lastIncrementalAt: now,
    lastFullAt: now,
    baselineAt: cache.baselineAt || now,
  } satisfies FollowingsCache);

  // A snapshot per account, pruned; accounts I no longer follow drop out.
  const prev = getActivity();
  const activity: Activity = {};
  for (const u of pages) {
    activity[u.id] = pruneSnapshots([...(prev[u.id] ?? []), { c: u.statusesCount, at: now }], now);
  }
  write(K.activity, activity);

  // "I unfollowed" is now either confirmed by X or still pending; drop the confirmed.
  write(K.hidden, [...getHidden()].filter((id) => seen.has(id)));
  write(K.kept, [...getKept()].filter((id) => seen.has(id)));
  const checked = getChecked();
  write(K.checked, Object.fromEntries(Object.entries(checked).filter(([id]) => seen.has(id))));

  const result: SyncOutcome = {
    ok: true,
    calls,
    newFollowing,
    removedFollowing,
    newFollowers: followers.total - followerBefore,
  };

  const drift = await driftCheck();
  result.calls += drift.calls;
  const reported = getDrift().reported;
  if (drift.ok && reported) {
    write(K.drift, {
      reported,
      offset: {
        followers: reported.followers - followers.total,
        following: reported.following - pages.length,
      },
    } satisfies DriftState);
  } else {
    result.error = `synced, but the drift baseline wasn't recorded: ${drift.error}`;
  }
  return result;
}

/**
 * The inactive bootstrap: one timeline read per account, one at a time so the
 * caller can show progress and stop. Results are saved as they arrive.
 */
export async function checkActivityNow(
  ids: string[],
  onProgress: (done: number, total: number) => void,
  shouldStop: () => boolean,
): Promise<SyncOutcome> {
  const cache = getFollowings();
  let calls = 0;
  for (const id of ids) {
    if (shouldStop()) break;
    const user = cache.users[id];
    if (!user) continue;
    try {
      const { lastAt } = await post<{ lastAt: number }>("/api/follows/last-tweets", {
        userName: user.userName,
      });
      calls++;
      write(K.checked, { ...getChecked(), [id]: { lastAt, checkedAt: Date.now() } });
    } catch (e) {
      calls++;
      return { ok: false, calls, error: `@${user.userName}: ${e instanceof Error ? e.message : String(e)}` };
    }
    onProgress(calls, ids.length);
  }
  return { ok: true, calls };
}
