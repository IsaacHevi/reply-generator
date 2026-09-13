"use client";

import { useCallback, useEffect, useState } from "react";
import FeedCard from "./FeedCard";
import { tweetTimeMs } from "@/lib/time";
import { ensureFollowersFresh, followerSet } from "@/lib/followers";
import {
  dismiss,
  getDismissed,
  getLastFeed,
  getRootChecks,
  getSettings,
  mergeRootChecks,
  saveSettings,
  setLastFeed,
  usedParentIds,
  usedToday,
  usedTodayTotal,
} from "@/lib/store";
import { otherProfile } from "@/lib/connect-profiles";
import type { ConnectProfile } from "@/lib/connect-profiles";
import { isConnectTab } from "@/lib/types";
import type { FeedItem, QueryStat, TabId } from "@/lib/types";

interface Funnel {
  fetched?: number;
  unique?: number;
  onNiche?: number;
  notFollowing?: number;
  notReplied?: number;
  duplicateAuthors?: number;
  followerCacheOk?: boolean;
  queriesRun?: number;
  queriesFailed?: number;
  unanswered?: number;
  notMyThread?: number;
  inWindow?: number;
  notRetweets?: number;
  originals?: number;
  repliesHidden?: number;
  notDismissed?: number;
  shown?: number;
  lowSignal?: number;
}

interface Props {
  tab: TabId;
  endpoint: string;
  /** localStorage bucket for dismissed ids. Watchlist passes one per list. */
  scope: string;
  /** Extra body fields for the fetch, e.g. { listId }. */
  extraBody?: Record<string, unknown>;
  emphasizeAge?: boolean;
  emptyText: string;
  dailyTarget: number;
  /** Bumping this from the parent forces a refetch (list switch). */
  resetKey?: string;
  /** Tab 1: drop authors who already follow me. */
  useFollowerCache?: boolean;
  /** Tab 1: send the enabled connect queries and show the per-query breakdown. */
  useQuerySet?: boolean;
  /**
   * Connect tabs: which profile this feed is running. Drives the shared
   * replied-set that is sent to the route, and the "also in …" tag.
   */
  connectProfile?: ConnectProfile;
  /** Tab 2: cache which conversation roots are my own posts. */
  useRootChecks?: boolean;
  /** Tab 3: let me see what the "originals only" filter is hiding. */
  showOriginalsToggle?: boolean;
}

const COPY_WARN_THRESHOLD = 100;
/** Freshest cards draft on arrival. The rest are one click each. */
const AUTO_DRAFT_COUNT = 8;
const DRAFT_BATCH = 10;

export default function Feed({
  tab,
  endpoint,
  scope,
  extraBody,
  emphasizeAge,
  emptyText,
  dailyTarget,
  resetKey,
  useFollowerCache,
  useQuerySet,
  useRootChecks,
  showOriginalsToggle,
  connectProfile,
}: Props) {
  const [items, setItems] = useState<FeedItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [funnel, setFunnel] = useState<Funnel | null>(null);
  const [queryStats, setQueryStats] = useState<QueryStat[] | null>(null);
  const [oldestFirst, setOldestFirst] = useState(false);
  const [originalsOnly, setOriginalsOnly] = useState(true);
  const [count, setCount] = useState(0);
  const [total, setTotal] = useState(0);
  const [usedParents, setUsedParents] = useState<Set<string>>(new Set());
  const [hasRun, setHasRun] = useState(false);
  const [followerCacheOk, setFollowerCacheOk] = useState(true);
  const [draftThrough, setDraftThrough] = useState(AUTO_DRAFT_COUNT);

  const syncCounters = useCallback(() => {
    setCount(usedToday(tab));
    setTotal(usedTodayTotal());
    setUsedParents(usedParentIds());
  }, [tab]);

  useEffect(() => {
    const s = getSettings();
    setOldestFirst(s.oldestFirst);
    setOriginalsOnly(s.originalsOnly);
    setDraftThrough(s.autoDraft ? AUTO_DRAFT_COUNT : 0);
    syncCounters();
  }, [syncCounters]);

  // Switching lists must not show the previous list's results.
  useEffect(() => {
    setItems([]);
    setFunnel(null);
    setQueryStats(null);
    setError(null);
    setHasRun(false);
  }, [resetKey]);

  const refresh = useCallback(
    async (overrides?: { originalsOnly?: boolean }) => {
      setLoading(true);
      setError(null);
      try {
        const body: Record<string, unknown> = {
          dismissed: [...getDismissed(scope)],
          maxPages: getSettings().maxPages,
          ...extraBody,
        };

        if (useFollowerCache) {
          const status = await ensureFollowersFresh();
          setFollowerCacheOk(status.ok);
          body.followers = [...followerSet()];
          body.followerCacheOk = status.ok;
        }
        if (useQuerySet) body.disabledQueries = getSettings().disabledQueries;
        // One reply per post, globally. A post replied to in the other connect
        // tab is spent, whichever angle it was replied with.
        if (connectProfile) body.replied = [...usedParentIds()];
        if (useRootChecks) body.rootChecks = getRootChecks();
        if (showOriginalsToggle) body.originalsOnly = overrides?.originalsOnly ?? originalsOnly;

        const res = await fetch(endpoint, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        });
        const data = await res.json();
        if (!res.ok) {
          setError(data?.error ?? `http ${res.status}`);
          return;
        }

        if (useRootChecks && data.rootChecks) mergeRootChecks(data.rootChecks);

        let incoming: FeedItem[] = data.items ?? [];
        if (connectProfile) {
          // The two query sets overlap. A post in both feeds is a choice of
          // angle, not two opportunities, so say so on the card.
          const twin = otherProfile(connectProfile.id);
          const alsoThere = getLastFeed(twin.id);
          incoming = incoming.map((i) =>
            alsoThere.has(i.tweet.id) ? { ...i, alsoIn: twin.label } : i,
          );
          setLastFeed(connectProfile.id, incoming.map((i) => i.tweet.id));
        }

        setItems(incoming);
        setFunnel(data.funnel ?? null);
        setQueryStats(data.queryStats ?? null);
        setDraftThrough(getSettings().autoDraft ? AUTO_DRAFT_COUNT : 0);
        setHasRun(true);
        syncCounters();
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        setLoading(false);
      }
      // extraBody is a fresh object each render, so it's compared by value.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    },
    [
      endpoint,
      scope,
      JSON.stringify(extraBody ?? {}),
      syncCounters,
      useFollowerCache,
      useQuerySet,
      useRootChecks,
      showOriginalsToggle,
      originalsOnly,
      connectProfile,
    ],
  );

  function onDismiss(tweetId: string) {
    dismiss(scope, tweetId);
    setItems((prev) => prev.filter((i) => i.tweet.id !== tweetId));
  }

  function toggleOrder() {
    const next = !oldestFirst;
    setOldestFirst(next);
    saveSettings({ oldestFirst: next });
  }

  function toggleOriginals() {
    const next = !originalsOnly;
    setOriginalsOnly(next);
    saveSettings({ originalsOnly: next });
    if (hasRun) void refresh({ originalsOnly: next });
  }

  const ordered = [...items].sort((a, b) => {
    const delta = tweetTimeMs(b.tweet.createdAt) - tweetTimeMs(a.tweet.createdAt);
    return oldestFirst ? -delta : delta;
  });

  const undrafted = Math.max(0, ordered.length - draftThrough);

  return (
    <div>
      <div className="sticky top-0 z-10 -mx-4 mb-4 flex flex-wrap items-center gap-3 border-b border-white/10 bg-[#0a0a0b]/90 px-4 py-3 backdrop-blur">
        <button
          onClick={() => void refresh()}
          disabled={loading}
          className="rounded-md bg-white/10 px-3 py-1.5 text-sm font-medium hover:bg-white/20 disabled:opacity-40"
        >
          {loading ? "fetching…" : "Refresh"}
        </button>

        <button
          onClick={toggleOrder}
          className="rounded-md border border-white/10 px-2.5 py-1.5 text-xs text-neutral-300 hover:border-white/25"
          title="sort order"
        >
          {oldestFirst ? "oldest first ↑" : "newest first ↓"}
        </button>

        {showOriginalsToggle && (
          <button
            onClick={toggleOriginals}
            className={`rounded-md border px-2.5 py-1.5 text-xs ${
              originalsOnly
                ? "border-white/25 bg-white/10 text-neutral-100"
                : "border-white/10 text-neutral-400 hover:border-white/25"
            }`}
            title="hide posts that are themselves replies"
          >
            originals only {originalsOnly ? "on" : "off"}
            {originalsOnly && funnel?.repliesHidden ? ` · hiding ${funnel.repliesHidden}` : ""}
          </button>
        )}

        <span className="font-mono text-xs text-neutral-400">
          {count} / {dailyTarget} today
        </span>

        {total > COPY_WARN_THRESHOLD && (
          <span className="rounded-md bg-amber-500/15 px-2 py-1 text-xs text-amber-300">
            {total} copies today — volume is what gets you throttled
          </span>
        )}
      </div>

      {funnel && (
        <p className="mb-3 font-mono text-[11px] text-neutral-600">{describeFunnel(tab, funnel)}</p>
      )}

      {queryStats && queryStats.length > 0 && (
        <p className="mb-3 font-mono text-[11px] leading-relaxed text-neutral-600">
          {queryStats.map((s, i) => (
            <span key={s.id}>
              {i > 0 && <span className="text-neutral-700"> · </span>}
              <span
                title={s.error ?? undefined}
                className={s.error ? "text-red-400" : s.kept > 0 ? "text-neutral-400" : undefined}
              >
                {s.error ? `${s.id}: failed` : `${s.id}: ${s.fetched} → ${s.kept} kept`}
              </span>
            </span>
          ))}
        </p>
      )}

      {useFollowerCache && !followerCacheOk && (
        <div className="mb-4 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-200">
          follower cache unavailable — results may include people who already follow you. rebuild it in
          settings.
        </div>
      )}

      {error && (
        <div className="mb-4 rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-300">{error}</div>
      )}

      {!hasRun && !loading && !error && (
        <p className="py-12 text-center text-sm text-neutral-500">hit refresh when you want to burn credits.</p>
      )}

      {hasRun && ordered.length === 0 && !loading && <p className="py-12 text-center text-sm text-neutral-500">{emptyText}</p>}

      <div className="space-y-4">
        {ordered.map((item, i) => (
          <FeedCard
            key={item.tweet.id}
            item={item}
            tab={tab}
            autoDraft={i < draftThrough}
            emphasizeAge={emphasizeAge}
            alreadyUsed={usedParents.has(item.tweet.id)}
            followerCheckUnverified={Boolean(useFollowerCache) && !followerCacheOk}
            onDismiss={onDismiss}
            onCopied={syncCounters}
          />
        ))}
      </div>

      {undrafted > 0 && (
        <div className="mt-6 flex flex-col items-center gap-1">
          <button
            onClick={() => setDraftThrough((n) => n + DRAFT_BATCH)}
            className="rounded-md bg-white/10 px-4 py-2 text-sm font-medium hover:bg-white/20"
          >
            Draft next {Math.min(DRAFT_BATCH, undrafted)}
          </button>
          <span className="text-xs text-neutral-600">{undrafted} cards without drafts</span>
        </div>
      )}
    </div>
  );
}

/** One line telling me which filter ate the feed. */
function describeFunnel(tab: TabId, f: Funnel): string {
  if (isConnectTab(tab)) {
    const parts = [
      `${f.queriesRun ?? 0} queries${f.queriesFailed ? ` (${f.queriesFailed} failed)` : ""}`,
      `fetched ${f.fetched ?? 0}`,
      `unique ${f.unique ?? 0}`,
      `in 24h ${f.inWindow ?? 0}`,
      `niche gate ${f.onNiche ?? 0}`,
      `originals ${f.originals ?? 0}`,
    ];
    if (f.followerCacheOk) parts.push(`not following you ${f.notFollowing ?? 0}`);
    parts.push(`not dismissed ${f.notDismissed ?? 0}`, `not replied ${f.notReplied ?? 0}`);
    if (f.duplicateAuthors) parts.push(`same author −${f.duplicateAuthors}`);
    parts.push(`${f.shown ?? 0} shown`);
    return parts.join(" → ") + (f.lowSignal ? ` · ${f.lowSignal} low signal` : "");
  }
  if (tab === "replies") {
    return `fetched ${f.fetched ?? 0} → unanswered ${f.unanswered ?? 0} → dropped ${
      f.notMyThread ?? 0
    } not your thread → ${f.shown ?? 0} shown`;
  }
  return `fetched ${f.fetched ?? 0} → in window ${f.inWindow ?? 0} → not retweets ${
    f.notRetweets ?? 0
  } → originals ${f.originals ?? 0} → not dismissed ${f.notDismissed ?? 0} → ${f.shown ?? 0} shown`;
}
