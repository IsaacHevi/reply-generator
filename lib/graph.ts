/**
 * Patch 07 — Follows tab data layer: correctness over credits.
 *
 * Each sub-tab is self-contained. Refresh fetches everything from scratch,
 * validates against /twitter/user/info, and overwrites stored data wholesale
 * only on success.
 */

export const K = {
  notback: "rg:follows:notback",
  inactive: "rg:follows:inactive",
  all: "rg:follows:all",
  hidden: "rg:follows:hidden",
  keeping: "rg:follows:keeping",
} as const;

export interface FollowsUser {
  id: string;
  userName: string;
  name: string;
  followers: number;
  statusesCount: number;
  createdAt?: string;
}

export interface NotBackUser extends FollowsUser {
  position: number; // 1 = oldest followed
}

export interface NotBackCounts {
  following: number;
  followers: number;
  followBack: number;
  dont: number;
  verified: number;
  reportedFollowing: number;
  reportedFollowers: number;
}

export interface NotBackStorage {
  users: NotBackUser[];
  verifiedAt: number;
  counts: NotBackCounts;
  warning?: string;
  calibrationWarning?: string;
}

export interface InactiveUser extends FollowsUser {
  lastActiveAt: number | null; // null if never posted or no posts found
  neverPosted?: boolean;
}

export interface UnavailableUser {
  id: string;
  userName: string;
  name: string;
  followers: number;
  statusesCount: number;
  reason: string;
}

export interface InactiveCounts {
  following: number;
  inactive: number;
  unavailable: number;
  reportedFollowing: number;
}

export interface InactiveStorage {
  users: InactiveUser[];
  unavailable: UnavailableUser[];
  checkedAt: number;
  counts: InactiveCounts;
  warning?: string;
}

export interface AllFollowingUser extends FollowsUser {
  firstSeenAt?: number;
}

export interface AllFollowingCounts {
  following: number;
  reportedFollowing: number;
}

export interface AllFollowingStorage {
  order: string[]; // newest-followed first, exactly as X returns it
  users: Record<string, AllFollowingUser>;
  syncedAt: number;
  counts: AllFollowingCounts;
  warning?: string;
}

/* ---------- storage helpers ---------- */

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
  } catch {}
}

export function cleanupLegacyGraph(): void {
  if (typeof window === "undefined") return;
  const legacyKeys = [
    "rg:graph:followings",
    "rg:graph:activity",
    "rg:graph:hidden",
    "rg:graph:kept",
    "rg:graph:drift",
    "rg:graph:checked",
  ];
  for (const k of legacyKeys) {
    try {
      window.localStorage.removeItem(k);
    } catch {}
  }
}

export function getNotBack(): NotBackStorage | null {
  return read<NotBackStorage | null>(K.notback, null);
}

export function getInactive(): InactiveStorage | null {
  return read<InactiveStorage | null>(K.inactive, null);
}

export function getAllFollowing(): AllFollowingStorage | null {
  return read<AllFollowingStorage | null>(K.all, null);
}

export function getHidden(): string[] {
  return read<string[]>(K.hidden, []);
}

export function setHidden(ids: string[]): void {
  write(K.hidden, ids);
}

export function markUnfollowed(id: string): void {
  const hidden = new Set(getHidden());
  hidden.add(id);
  setHidden([...hidden]);
  setKept(id, false);
}

export function undoUnfollowed(id: string): void {
  const hidden = new Set(getHidden());
  hidden.delete(id);
  setHidden([...hidden]);
}

export function getKeeping(): string[] {
  return read<string[]>(K.keeping, []);
}

export function setKeeping(ids: string[]): void {
  write(K.keeping, ids);
}

export function setKept(id: string, keep: boolean): void {
  const keeping = new Set(getKeeping());
  if (keep) keeping.add(id);
  else keeping.delete(id);
  setKeeping([...keeping]);
}

/* ---------- shared fetch helpers ---------- */

export async function fetchMyCounts(): Promise<{ followers: number; following: number }> {
  const res = await fetch("/api/follows/info", {
    method: "POST",
    headers: { "content-type": "application/json" },
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data?.error ?? `HTTP ${res.status}`);
  return {
    followers: Number(data?.followers) || 0,
    following: Number(data?.following) || 0,
  };
}

async function fetchAllList(list: "followings" | "followers"): Promise<FollowsUser[]> {
  const users: FollowsUser[] = [];
  const seenIds = new Set<string>();
  let cursor: string | undefined = undefined;
  let pageNum = 1;
  const backoffs = [2000, 4000, 8000, 16000];

  while (true) {
    let pageData: { users: FollowsUser[]; hasNextPage: boolean; nextCursor: string } | null = null;
    let succeeded = false;

    for (let attempt = 0; attempt <= 4; attempt++) {
      if (attempt > 0) {
        await new Promise((resolve) => setTimeout(resolve, backoffs[attempt - 1]));
      }

      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 30000);

        const res: Response = await fetch("/api/follows/page", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ list, cursor }),
          signal: controller.signal,
        });
        clearTimeout(timer);

        if (!res.ok) {
          const errData = await res.json().catch(() => ({}));
          throw new Error(errData?.error ?? `HTTP ${res.status}`);
        }

        pageData = await res.json();
        succeeded = true;
        break;
      } catch (_e) {
        // Retry
      }
    }

    if (!succeeded || !pageData) {
      throw new Error(`Refresh failed on page ${pageNum} of ${list} — nothing was changed.`);
    }

    for (const u of pageData.users) {
      if (!seenIds.has(u.id)) {
        seenIds.add(u.id);
        users.push(u);
      }
    }

    if (!pageData.hasNextPage || !pageData.nextCursor) {
      break;
    }
    cursor = pageData.nextCursor;
    pageNum++;
  }

  return users;
}

export async function fetchAllFollowings(): Promise<FollowsUser[]> {
  return fetchAllList("followings");
}

export async function fetchAllFollowers(): Promise<FollowsUser[]> {
  return fetchAllList("followers");
}

export async function fetchValidatedList(
  list: "followings" | "followers",
  reportedCount: number,
): Promise<{ users: FollowsUser[]; warning?: string }> {
  const isAccepted = (len: number) => {
    const diff = Math.abs(len - reportedCount);
    return diff <= 3 || (reportedCount > 0 && diff / reportedCount <= 0.01);
  };

  let users = await fetchAllList(list);
  if (isAccepted(users.length)) {
    return { users };
  }

  // Refetch the list once from the start
  users = await fetchAllList(list);
  if (isAccepted(users.length)) {
    return { users };
  }

  const label = list === "followers" ? "followers" : "following";
  const warning = `X reports ${reportedCount.toLocaleString()} ${label}, fetched ${users.length.toLocaleString()}. Counts can lag by a few minutes — refresh again if it persists.`;
  return { users, warning };
}

/* ---------- concurrent pool runner ---------- */

export async function runConcurrentPool<T, R>(
  items: T[],
  concurrency: number,
  spacingMs: number,
  fn: (item: T) => Promise<R>,
  onResult: (result: R, doneCount: number, total: number) => void,
  shouldCancel: () => boolean,
): Promise<{ cancelled: boolean; results: R[] }> {
  if (items.length === 0) return { cancelled: false, results: [] };

  const results: R[] = [];
  let nextIndex = 0;
  let inFlight = 0;
  let doneCount = 0;
  let lastStartTime = 0;
  let isCancelled = false;

  return new Promise((resolve) => {
    function scheduleNext() {
      if (isCancelled || shouldCancel()) {
        isCancelled = true;
        if (inFlight === 0) {
          resolve({ cancelled: true, results });
        }
        return;
      }

      if (nextIndex >= items.length) {
        if (inFlight === 0) {
          resolve({ cancelled: false, results });
        }
        return;
      }

      while (inFlight < concurrency && nextIndex < items.length && !isCancelled) {
        const now = Date.now();
        const timeSinceLast = now - lastStartTime;
        if (timeSinceLast < spacingMs) {
          setTimeout(scheduleNext, spacingMs - timeSinceLast);
          return;
        }

        const itemIndex = nextIndex++;
        const item = items[itemIndex];
        inFlight++;
        lastStartTime = Date.now();

        fn(item)
          .then((res) => {
            inFlight--;
            doneCount++;
            if (!isCancelled && !shouldCancel()) {
              results.push(res);
              onResult(res, doneCount, items.length);
            }
            scheduleNext();
          })
          .catch((_err) => {
            inFlight--;
            doneCount++;
            scheduleNext();
          });
      }
    }

    scheduleNext();
  });
}

async function checkRelationshipApi(
  targetUserName: string,
): Promise<{ following: boolean; followed_by: boolean }> {
  const res = await fetch("/api/follows/check", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ targetUserName }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data?.error ?? `HTTP ${res.status}`);
  return data;
}

async function checkLastTweetsApi(
  userName: string,
): Promise<{ status: "ok" | "unavailable"; lastActiveAt?: number; tweetsCount?: number; reason?: string }> {
  const res = await fetch("/api/follows/last-tweets", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ userName }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data?.error ?? `HTTP ${res.status}`);
  return data;
}

/* ---------- sub-tab 1: not following back ---------- */

export async function refreshNotBack(
  onProgress?: (note: string) => void,
): Promise<NotBackStorage> {
  onProgress?.("Checking totals…");
  const counts = await fetchMyCounts();

  onProgress?.("Fetching following list…");
  const valFollowings = await fetchValidatedList("followings", counts.following);

  onProgress?.("Fetching followers list…");
  const valFollowers = await fetchValidatedList("followers", counts.followers);

  const warnings: string[] = [];
  if (valFollowings.warning) warnings.push(valFollowings.warning);
  if (valFollowers.warning) warnings.push(valFollowers.warning);
  const warning = warnings.length ? warnings.join(" · ") : undefined;

  const N = valFollowings.users.length;
  const followersIdSet = new Set(valFollowers.users.map((u) => u.id));

  // Candidates = followings whose id is not in followers
  const candidateUsers: NotBackUser[] = [];
  valFollowings.users.forEach((u, idx) => {
    if (!followersIdSet.has(u.id)) {
      candidateUsers.push({ ...u, position: N - idx });
    }
  });

  const dontCount = candidateUsers.length;
  const followBackCount = N - dontCount;

  // Calibration before verification
  onProgress?.("Calibrating relationship check…");
  let targetFollowsMeKey: "following" | "followed_by" | null = null;
  let calibrationWarning: string | undefined = undefined;

  const nonMutual = valFollowers.users.find((u) => !valFollowings.users.some((f) => f.id === u.id));
  const testFollower = nonMutual || valFollowers.users[0];

  if (!testFollower) {
    calibrationWarning = "No followers fetched — skipped relationship verification.";
  } else {
    try {
      const calRes = await checkRelationshipApi(testFollower.userName);
      if (calRes.followed_by === true && calRes.following === false) {
        targetFollowsMeKey = "followed_by";
      } else if (calRes.following === true && calRes.followed_by === false) {
        targetFollowsMeKey = "following";
      } else if (calRes.followed_by === true && calRes.following === true && !nonMutual) {
        let calibrated = false;
        for (const candidateTest of valFollowers.users.slice(1, 4)) {
          const testRes = await checkRelationshipApi(candidateTest.userName);
          if (testRes.followed_by !== testRes.following) {
            targetFollowsMeKey = testRes.followed_by ? "followed_by" : "following";
            calibrated = true;
            break;
          }
        }
        if (!calibrated) {
          calibrationWarning = "Could not calibrate verification endpoint (ambiguous response) — skipped relationship verification.";
        }
      } else {
        calibrationWarning = "Unexpected relationship response shape — skipped relationship verification.";
      }
    } catch (_e) {
      calibrationWarning = "Calibration check failed — skipped relationship verification.";
    }
  }

  // Candidate verification
  let survivingUsers: NotBackUser[] = [];
  if (targetFollowsMeKey && candidateUsers.length > 0) {
    onProgress?.(`Verifying ${dontCount} candidate accounts…`);
    const key = targetFollowsMeKey;
    const surviving: NotBackUser[] = [];

    await runConcurrentPool(
      candidateUsers,
      4,
      300,
      async (candidate) => {
        try {
          const res = await checkRelationshipApi(candidate.userName);
          return { candidate, followsMe: res[key] === true };
        } catch {
          return { candidate, followsMe: false };
        }
      },
      (res, done, total) => {
        if (!res.followsMe) {
          surviving.push(res.candidate);
        }
        onProgress?.(`Verifying candidates: ${done} / ${total} checked…`);
      },
      () => false,
    );

    survivingUsers = surviving;
  } else {
    survivingUsers = candidateUsers;
  }

  // Prune hidden and keeping of IDs no longer in followings
  const followingIdSet = new Set(valFollowings.users.map((u) => u.id));
  setHidden(getHidden().filter((id) => followingIdSet.has(id)));
  setKeeping(getKeeping().filter((id) => followingIdSet.has(id)));

  const data: NotBackStorage = {
    users: survivingUsers,
    verifiedAt: Date.now(),
    counts: {
      following: N,
      followers: valFollowers.users.length,
      followBack: followBackCount,
      dont: dontCount,
      verified: targetFollowsMeKey ? dontCount : 0,
      reportedFollowing: counts.following,
      reportedFollowers: counts.followers,
    },
    warning,
    calibrationWarning,
  };

  write(K.notback, data);
  return data;
}

/* ---------- sub-tab 2: inactive (14d) ---------- */

export async function refreshInactive(
  onProgress?: (checked: number, total: number, partialInactive: InactiveUser[], partialUnavailable: UnavailableUser[]) => void,
  shouldCancel?: () => boolean,
): Promise<{ cancelled: boolean; data?: InactiveStorage }> {
  const counts = await fetchMyCounts();
  if (shouldCancel?.()) return { cancelled: true };

  const valFollowings = await fetchValidatedList("followings", counts.following);
  if (shouldCancel?.()) return { cancelled: true };

  const followingUsers = valFollowings.users;
  const total = followingUsers.length;

  const inactiveUsers: InactiveUser[] = [];
  const unavailableUsers: UnavailableUser[] = [];
  const DAY_MS = 24 * 3600 * 1000;
  const INACTIVE_MS = 14 * DAY_MS;

  const { cancelled } = await runConcurrentPool(
    followingUsers,
    4,
    300,
    async (user) => {
      try {
        const res = await checkLastTweetsApi(user.userName);
        return { user, res };
      } catch (err: any) {
        return {
          user,
          res: {
            status: "unavailable" as const,
            reason: err instanceof Error ? err.message : String(err),
          },
        };
      }
    },
    (result, done, totalCount) => {
      const { user, res } = result;
      if (res.status === "unavailable") {
        unavailableUsers.push({
          id: user.id,
          userName: user.userName,
          name: user.name,
          followers: user.followers,
          statusesCount: user.statusesCount,
          reason: res.reason || "unavailable",
        });
      } else {
        const lastAt = res.lastActiveAt;
        if (!lastAt || lastAt === 0) {
          inactiveUsers.push({
            ...user,
            lastActiveAt: null,
            neverPosted: user.statusesCount === 0 || res.tweetsCount === 0,
          });
        } else if (Date.now() - lastAt >= INACTIVE_MS) {
          inactiveUsers.push({
            ...user,
            lastActiveAt: lastAt,
            neverPosted: false,
          });
        }
      }

      onProgress?.(done, totalCount, [...inactiveUsers], [...unavailableUsers]);
    },
    shouldCancel || (() => false),
  );

  if (cancelled || shouldCancel?.()) {
    return { cancelled: true };
  }

  // Prune hidden of IDs no longer in followings
  const followingIdSet = new Set(followingUsers.map((u) => u.id));
  setHidden(getHidden().filter((id) => followingIdSet.has(id)));

  inactiveUsers.sort((a, b) => (a.lastActiveAt ?? 0) - (b.lastActiveAt ?? 0));

  const data: InactiveStorage = {
    users: inactiveUsers,
    unavailable: unavailableUsers,
    checkedAt: Date.now(),
    counts: {
      following: total,
      inactive: inactiveUsers.length,
      unavailable: unavailableUsers.length,
      reportedFollowing: counts.following,
    },
    warning: valFollowings.warning,
  };

  write(K.inactive, data);
  return { cancelled: false, data };
}

/* ---------- sub-tab 3: all following ---------- */

export async function refreshAllFollowing(): Promise<AllFollowingStorage> {
  const counts = await fetchMyCounts();
  const valFollowings = await fetchValidatedList("followings", counts.following);
  const fetchedUsers = valFollowings.users; // newest-first

  const prev = getAllFollowing();
  const isFirstSync = !prev || !prev.order || prev.order.length === 0;
  const now = Date.now();

  const userMap: Record<string, AllFollowingUser> = {};
  for (const u of fetchedUsers) {
    if (isFirstSync) {
      userMap[u.id] = { ...u, firstSeenAt: undefined };
    } else {
      const prevUser = prev.users[u.id];
      userMap[u.id] = {
        ...u,
        firstSeenAt: prevUser?.firstSeenAt !== undefined ? prevUser.firstSeenAt : now,
      };
    }
  }

  // Prune hidden
  const followingIdSet = new Set(fetchedUsers.map((u) => u.id));
  setHidden(getHidden().filter((id) => followingIdSet.has(id)));

  const data: AllFollowingStorage = {
    order: fetchedUsers.map((u) => u.id),
    users: userMap,
    syncedAt: now,
    counts: {
      following: fetchedUsers.length,
      reportedFollowing: counts.following,
    },
    warning: valFollowings.warning,
  };

  write(K.all, data);
  return data;
}
