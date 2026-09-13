import { isConnectTab } from "./types";
import type { HistoryEntry, ListEntry, Settings, TabId } from "./types";

const K = {
  history: "rg:history",
  dismissed: "rg:dismissed",
  lists: "rg:lists",
  settings: "rg:settings",
  rootCheck: "rg:rootcheck",
  lastFeed: "rg:lastfeed",
} as const;

export const DEFAULT_SETTINGS: Settings = {
  oldestFirst: false,
  maxPages: 5,
  autoDraft: true,
  originalsOnly: true,
  disabledQueries: [],
};

/**
 * Settings that no longer exist. They were author filters on tab 1 and they are
 * gone, so a value left in someone's stored settings must never come back — it
 * is stripped on read and dropped on the next write.
 */
const RETIRED_SETTINGS = ["requireBlueCheck", "minFollowers"] as const;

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
    // Quota or private mode. Nothing useful to do here.
  }
}

/* ---------- history ---------- */

export function getHistory(): HistoryEntry[] {
  return read<HistoryEntry[]>(K.history, []);
}

/** Newest first, which is what both the dedupe window and the prompt block want. */
export function recentReplyTexts(tab: TabId, limit: number): string[] {
  return getHistory()
    .filter((h) => h.tab === tab)
    .sort((a, b) => b.usedAt - a.usedAt)
    .slice(0, limit)
    .map((h) => h.text);
}

/** Dedupe checks run across every tab, not just the current one. */
export function allRecentReplyTexts(limit: number): string[] {
  return getHistory()
    .sort((a, b) => b.usedAt - a.usedAt)
    .slice(0, limit)
    .map((h) => h.text);
}

/**
 * What the anti-repeat engine compares a candidate against.
 *
 * The two connect profiles get their own window. They produce different
 * vocabulary, and running the similarity check across both would reject good
 * AI-search replies for overlapping with tab 1 on words like "connect" and
 * "building". Every other tab still compares against everything.
 */
export function dedupeHistory(tab: TabId, limit: number): string[] {
  return isConnectTab(tab) ? recentReplyTexts(tab, limit) : allRecentReplyTexts(limit);
}

export function addHistory(entry: Omit<HistoryEntry, "id" | "usedAt">): HistoryEntry {
  const full: HistoryEntry = {
    ...entry,
    id: `${entry.parentId}:${Date.now()}`,
    usedAt: Date.now(),
  };
  write(K.history, [full, ...getHistory()]);
  return full;
}

export function usedToday(tab: TabId): number {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const t = start.getTime();
  return getHistory().filter((h) => h.tab === tab && h.usedAt >= t).length;
}

export function usedTodayTotal(): number {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const t = start.getTime();
  return getHistory().filter((h) => h.usedAt >= t).length;
}

/**
 * The shared replied-set: every post that already has a copied reply, from any
 * tab. Cards render dimmed off it, and the connect route is sent it so that
 * copying a reply in one profile drops the post out of the other profile's next
 * refresh. One reply per post, globally — that is the rule that stops two
 * different pitches going to the same person.
 *
 * Derived from history rather than stored beside it, so it can't drift and an
 * existing install needs no migration to pick it up.
 */
export function usedParentIds(): Set<string> {
  return new Set(getHistory().map((h) => h.parentId));
}

/* ---------- last feed per profile (the "also in …" tag) ---------- */

/**
 * The ids a profile showed on its last refresh. The two query sets overlap, and
 * a post in both feeds is one choice of angle, not two opportunities — so each
 * tab tags what the other one is also showing.
 */
export function getLastFeed(profileId: string): Set<string> {
  return new Set(read<string[]>(`${K.lastFeed}:${profileId}`, []));
}

export function setLastFeed(profileId: string, ids: string[]): void {
  write(`${K.lastFeed}:${profileId}`, ids);
}

/* ---------- dismissed ---------- */

type DismissedMap = Record<string, string[]>;

/** Tab 3 keeps one bucket per list so switching lists never mixes results. */
export function dismissScope(tab: TabId, listId?: string): string {
  return tab === "watchlist" && listId ? `list:${listId}` : tab;
}

export function getDismissed(scope: string): Set<string> {
  const map = read<DismissedMap>(K.dismissed, {});
  return new Set(map[scope] ?? []);
}

export function dismiss(scope: string, tweetId: string): void {
  const map = read<DismissedMap>(K.dismissed, {});
  const bucket = new Set(map[scope] ?? []);
  bucket.add(tweetId);
  map[scope] = [...bucket];
  write(K.dismissed, map);
}

export function undismiss(scope: string, tweetId: string): void {
  const map = read<DismissedMap>(K.dismissed, {});
  map[scope] = (map[scope] ?? []).filter((id) => id !== tweetId);
  write(K.dismissed, map);
}

/* ---------- conversation roots (tab 2) ---------- */

/**
 * `{ [conversationId]: isMyOriginalPost }`. Cached so a root is only ever
 * looked up once, however many times its thread turns up again.
 */
export function getRootChecks(): Record<string, boolean> {
  return read<Record<string, boolean>>(K.rootCheck, {});
}

export function mergeRootChecks(incoming: Record<string, boolean>): void {
  if (!incoming || !Object.keys(incoming).length) return;
  write(K.rootCheck, { ...getRootChecks(), ...incoming });
}

/* ---------- lists ---------- */

export function getLists(): ListEntry[] {
  return read<ListEntry[]>(K.lists, []);
}

export function addList(entry: ListEntry): ListEntry[] {
  const lists = getLists().filter((l) => l.id !== entry.id);
  const next = [...lists, entry];
  write(K.lists, next);
  return next;
}

export function removeList(id: string): ListEntry[] {
  const next = getLists().filter((l) => l.id !== id);
  write(K.lists, next);
  return next;
}

export function renameList(id: string, label: string): ListEntry[] {
  const next = getLists().map((l) => (l.id === id ? { ...l, label } : l));
  write(K.lists, next);
  return next;
}

/* ---------- settings ---------- */

export function getSettings(): Settings {
  const stored = read<Partial<Settings>>(K.settings, {});
  for (const key of RETIRED_SETTINGS) delete (stored as Record<string, unknown>)[key];
  return {
    ...DEFAULT_SETTINGS,
    ...stored,
    disabledQueries: Array.isArray(stored.disabledQueries) ? stored.disabledQueries : [],
  };
}

/** Connect tabs: flip one query on or off. Ids are unique across both profiles. */
export function setQueryEnabled(id: string, enabled: boolean): Settings {
  const off = new Set(getSettings().disabledQueries);
  if (enabled) off.delete(id);
  else off.add(id);
  return saveSettings({ disabledQueries: [...off] });
}

/** An old backup can carry retired keys in `patch`, so strip there too. */
export function saveSettings(patch: Partial<Settings>): Settings {
  const next = { ...getSettings(), ...patch };
  for (const key of RETIRED_SETTINGS) delete (next as Record<string, unknown>)[key];
  write(K.settings, next);
  return next;
}

/* ---------- export / import ---------- */

export interface Backup {
  version: 2;
  exportedAt: string;
  history: HistoryEntry[];
  dismissed: DismissedMap;
  lists: ListEntry[];
  settings: Settings;
}

export function exportAll(): Backup {
  return {
    version: 2,
    exportedAt: new Date().toISOString(),
    history: getHistory(),
    dismissed: read<DismissedMap>(K.dismissed, {}),
    lists: getLists(),
    settings: getSettings(),
  };
}

/** Merges rather than clobbers, so importing an old backup can't lose today's work. */
export function importAll(raw: string): { ok: true; added: number } | { ok: false; error: string } {
  let parsed: Partial<Backup>;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, error: "that isn't valid JSON" };
  }
  if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.history)) {
    return { ok: false, error: "no history array in that file" };
  }

  const existing = getHistory();
  const seen = new Set(existing.map((h) => h.id));
  const incoming = parsed.history.filter((h) => h && h.id && !seen.has(h.id));
  write(K.history, [...incoming, ...existing].sort((a, b) => b.usedAt - a.usedAt));

  if (parsed.dismissed && typeof parsed.dismissed === "object") {
    const current = read<DismissedMap>(K.dismissed, {});
    for (const [scope, ids] of Object.entries(parsed.dismissed)) {
      current[scope] = [...new Set([...(current[scope] ?? []), ...(ids ?? [])])];
    }
    write(K.dismissed, current);
  }

  if (Array.isArray(parsed.lists)) {
    const byId = new Map(getLists().map((l) => [l.id, l]));
    for (const l of parsed.lists) if (l?.id) byId.set(l.id, l);
    write(K.lists, [...byId.values()]);
  }

  if (parsed.settings) saveSettings(parsed.settings);

  return { ok: true, added: incoming.length };
}
