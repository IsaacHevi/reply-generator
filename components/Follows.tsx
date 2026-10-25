"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { formatFollowers } from "./badges";
import {
  cleanupLegacyGraph,
  getHidden,
  getInactive,
  getKeeping,
  getNotBack,
  getAllFollowing,
  markUnfollowed,
  refreshAllFollowing,
  refreshInactive,
  refreshNotBack,
  setKept,
  undoUnfollowed,
} from "@/lib/graph";
import type {
  AllFollowingStorage,
  AllFollowingUser,
  FollowsUser,
  InactiveStorage,
  InactiveUser,
  NotBackStorage,
  NotBackUser,
  UnavailableUser,
} from "@/lib/graph";
import { agoLabel, shortDate } from "@/lib/time";

type SubTab = "notback" | "inactive" | "all";

const SUB_TABS: { id: SubTab; label: string }[] = [
  { id: "notback", label: "Not following back" },
  { id: "inactive", label: "Inactive (14d)" },
  { id: "all", label: "All following" },
];

export default function Follows() {
  const [sub, setSub] = useState<SubTab>("notback");
  const [version, setVersion] = useState(0);
  const [mounted, setMounted] = useState(false);
  const bump = () => setVersion((v) => v + 1);

  useEffect(() => {
    cleanupLegacyGraph();
    setMounted(true);
  }, []);

  return (
    <div>
      <nav className="mb-4 flex gap-1 rounded-lg border border-white/10 bg-black/30 p-1">
        {SUB_TABS.map((t) => (
          <button
            key={t.id}
            onClick={() => setSub(t.id)}
            className={`flex-1 rounded-md px-2 py-1.5 text-xs font-medium transition-colors ${
              sub === t.id ? "bg-white/10 text-neutral-100" : "text-neutral-500 hover:text-neutral-300"
            }`}
          >
            {t.label}
          </button>
        ))}
      </nav>

      {mounted && (
        <>
          {sub === "notback" && <NotFollowingBackView version={version} onChange={bump} />}
          {sub === "inactive" && <InactiveView version={version} onChange={bump} />}
          {sub === "all" && <AllFollowingView version={version} onChange={bump} />}
        </>
      )}

      <div className="mt-8 space-y-1 text-[11px] text-neutral-600">
        <p>Unfollowing happens on X, not here. This app only records it.</p>
        <p>
          Newest-first ordering is how X behaves in practice, not a documented guarantee. If it
          changes, the All following order breaks.
        </p>
      </div>
    </div>
  );
}

/* ---------- shared UI helpers ---------- */

const buttonCls =
  "rounded-md border border-white/10 px-3 py-1.5 text-xs text-neutral-300 hover:border-white/25 disabled:opacity-40";

const smallBtn = "rounded px-2 py-1 text-xs text-neutral-400 hover:bg-white/10 hover:text-neutral-200";

function Header({
  title,
  synced,
  reportedLabel,
  children,
}: {
  title: React.ReactNode;
  synced?: number;
  reportedLabel?: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
      <div>
        <p className="text-sm font-medium text-neutral-200">{title}</p>
        <p className="text-[11px] text-neutral-500">
          {synced ? `last synced ${agoLabel(synced)}` : "not synced yet"}
          {reportedLabel && ` · ${reportedLabel}`}
        </p>
      </div>
      <div className="flex items-center gap-2">{children}</div>
    </div>
  );
}

function AmberBanner({ text }: { text?: string }) {
  if (!text) return null;
  return (
    <div className="mb-3 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
      {text}
    </div>
  );
}

function ErrorNote({ text }: { text: string | null }) {
  if (!text) return null;
  return <p className="mt-2 text-xs text-red-400">{text}</p>;
}

function OpenOnX({ userName }: { userName: string }) {
  return (
    <a
      href={`https://x.com/${userName}`}
      target="_blank"
      rel="noreferrer"
      className="text-xs text-sky-400 hover:text-sky-300"
    >
      Open on X
    </a>
  );
}

function Account({ user }: { user: { name: string; userName: string; followers: number } }) {
  return (
    <div className="min-w-0">
      <p className="truncate text-sm text-neutral-100">
        {user.name || user.userName} <span className="text-neutral-500">@{user.userName}</span>
      </p>
      <p className="text-[11px] text-neutral-500">{formatFollowers(user.followers)} followers</p>
    </div>
  );
}

function RowShell({ children }: { children: React.ReactNode }) {
  return (
    <li className="flex items-center justify-between gap-3 rounded-lg border border-white/5 bg-neutral-900/40 px-3 py-2">
      {children}
    </li>
  );
}

function useUnfollow(onChange: () => void) {
  const [last, setLast] = useState<{ id: string; userName: string } | null>(null);
  return {
    last,
    mark(user: { id: string; userName: string }) {
      markUnfollowed(user.id);
      setLast(user);
      onChange();
    },
    undo() {
      if (!last) return;
      undoUnfollowed(last.id);
      setLast(null);
      onChange();
    },
  };
}

function UndoBar({ user, onUndo }: { user: { userName: string } | null; onUndo: () => void }) {
  if (!user) return null;
  return (
    <p className="mb-2 text-xs text-neutral-400">
      marked @{user.userName} as unfollowed ·{" "}
      <button className="text-sky-400 hover:text-sky-300" onClick={onUndo}>
        undo
      </button>
    </p>
  );
}

function daysAgo(ms: number): string {
  const days = Math.floor((Date.now() - ms) / (24 * 3600 * 1000));
  if (days <= 0) return "today";
  if (days === 1) return "1 day ago";
  return `${days} days ago`;
}

/* ---------- Sub-tab 1: Not following back ---------- */

function NotFollowingBackView({ version, onChange }: { version: number; onChange: () => void }) {
  const [sortBy, setSortBy] = useState<"oldest" | "followers">("oldest");
  const [showKept, setShowKept] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progressNote, setProgressNote] = useState<string | null>(null);
  const [errorNote, setErrorNote] = useState<string | null>(null);

  const unfollow = useUnfollow(onChange);

  const data: NotBackStorage | null = useMemo(() => {
    void version;
    return getNotBack();
  }, [version]);

  const hiddenSet = useMemo(() => {
    void version;
    return new Set(getHidden());
  }, [version]);

  const keptSet = useMemo(() => {
    void version;
    return new Set(getKeeping());
  }, [version]);

  async function handleRefresh() {
    setBusy(true);
    setErrorNote(null);
    setProgressNote("Starting refresh…");
    try {
      await refreshNotBack((note) => setProgressNote(note));
      setProgressNote(null);
      onChange();
    } catch (e: any) {
      setProgressNote(null);
      setErrorNote(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  // Cost estimation: ceil(following/200) + ceil(followers/200) + 1 + candidate count
  const costEstimate = useMemo(() => {
    if (!data?.counts) return null;
    const { following, followers, dont } = data.counts;
    return Math.ceil(following / 200) + Math.ceil(followers / 200) + 1 + dont;
  }, [data]);

  const visibleRows = useMemo(() => {
    if (!data?.users) return [];
    return data.users.filter((u) => !hiddenSet.has(u.id));
  }, [data, hiddenSet]);

  const mainRows = useMemo(() => {
    return visibleRows.filter((u) => !keptSet.has(u.id));
  }, [visibleRows, keptSet]);

  const keptRows = useMemo(() => {
    return visibleRows.filter((u) => keptSet.has(u.id));
  }, [visibleRows, keptSet]);

  const sort = (rows: NotBackUser[]) =>
    sortBy === "oldest"
      ? [...rows].sort((a, b) => a.position - b.position)
      : [...rows].sort((a, b) => b.followers - a.followers);

  return (
    <div>
      <Header
        title={
          data?.counts ? (
            `${data.counts.following} following · ${data.counts.followBack} follow back · ${data.counts.dont} don't · ${data.counts.verified} verified`
          ) : (
            "Not following back"
          )
        }
        synced={data?.verifiedAt}
        reportedLabel={
          data?.counts
            ? `X profile: ${data.counts.reportedFollowing} following, ${data.counts.reportedFollowers} followers`
            : undefined
        }
      >
        <button disabled={busy} onClick={handleRefresh} className={buttonCls}>
          {busy
            ? "refreshing…"
            : costEstimate !== null
            ? `Refresh · ~${costEstimate} call${costEstimate === 1 ? "" : "s"}`
            : "Refresh"}
        </button>
      </Header>

      {progressNote && <p className="mb-2 text-xs text-sky-400">{progressNote}</p>}
      <AmberBanner text={data?.warning} />
      <AmberBanner text={data?.calibrationWarning} />
      <ErrorNote text={errorNote} />

      {!data ? (
        <div className="rounded-xl border border-white/10 bg-neutral-900/40 p-6 text-center">
          <p className="text-sm text-neutral-300">No data cached yet.</p>
          <p className="mt-1 text-xs text-neutral-500">
            Click Refresh to fetch your following and followers from scratch.
          </p>
        </div>
      ) : (
        <>
          <div className="mb-2 flex items-center gap-2 text-xs text-neutral-500">
            sort
            {(["oldest", "followers"] as const).map((s) => (
              <button
                key={s}
                onClick={() => setSortBy(s)}
                className={`rounded px-2 py-0.5 ${
                  sortBy === s ? "bg-white/10 text-neutral-200" : "hover:text-neutral-300"
                }`}
              >
                {s === "oldest" ? "oldest followed" : "follower count"}
              </button>
            ))}
          </div>

          <UndoBar user={unfollow.last} onUndo={unfollow.undo} />

          {mainRows.length === 0 ? (
            <p className="py-8 text-center text-sm text-neutral-500">everyone you follow follows back.</p>
          ) : (
            <ul className="space-y-1.5">
              {sort(mainRows).map((row) => (
                <RowShell key={row.id}>
                  <Account user={row} />
                  <div className="flex shrink-0 items-center gap-1">
                    <OpenOnX userName={row.userName} />
                    <button className={smallBtn} onClick={() => unfollow.mark(row)}>
                      I unfollowed
                    </button>
                    <button
                      className={smallBtn}
                      onClick={() => {
                        setKept(row.id, true);
                        onChange();
                      }}
                    >
                      Keep
                    </button>
                  </div>
                </RowShell>
              ))}
            </ul>
          )}

          {keptRows.length > 0 && (
            <div className="mt-6">
              <button
                onClick={() => setShowKept((s) => !s)}
                className="text-xs text-neutral-500 hover:text-neutral-300"
              >
                {showKept ? "▾" : "▸"} Keeping ({keptRows.length})
              </button>
              {showKept && (
                <ul className="mt-2 space-y-1.5 opacity-70">
                  {sort(keptRows).map((row) => (
                    <RowShell key={row.id}>
                      <Account user={row} />
                      <div className="flex shrink-0 items-center gap-1">
                        <OpenOnX userName={row.userName} />
                        <button className={smallBtn} onClick={() => unfollow.mark(row)}>
                          I unfollowed
                        </button>
                        <button
                          className={smallBtn}
                          onClick={() => {
                            setKept(row.id, false);
                            onChange();
                          }}
                        >
                          Unkeep
                        </button>
                      </div>
                    </RowShell>
                  ))}
                </ul>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}

/* ---------- Sub-tab 2: Inactive (14d) ---------- */

function InactiveView({ version, onChange }: { version: number; onChange: () => void }) {
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [liveInactive, setLiveInactive] = useState<InactiveUser[] | null>(null);
  const [liveUnavailable, setLiveUnavailable] = useState<UnavailableUser[] | null>(null);
  const [errorNote, setErrorNote] = useState<string | null>(null);
  const stopRef = useRef(false);

  const unfollow = useUnfollow(onChange);

  const data: InactiveStorage | null = useMemo(() => {
    void version;
    return getInactive();
  }, [version]);

  const hiddenSet = useMemo(() => {
    void version;
    return new Set(getHidden());
  }, [version]);

  async function handleRefresh() {
    setBusy(true);
    setErrorNote(null);
    stopRef.current = false;
    setProgress({ done: 0, total: data?.counts?.following || 0 });
    setLiveInactive([]);
    setLiveUnavailable([]);

    try {
      const res = await refreshInactive(
        (done, total, currentInactive, currentUnavailable) => {
          setProgress({ done, total });
          setLiveInactive(currentInactive);
          setLiveUnavailable(currentUnavailable);
        },
        () => stopRef.current,
      );

      if (res.cancelled) {
        setErrorNote("Refresh cancelled — previous data untouched.");
      } else {
        onChange();
      }
    } catch (e: any) {
      setErrorNote(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
      setProgress(null);
      setLiveInactive(null);
      setLiveUnavailable(null);
    }
  }

  // Button label: Refresh · ~N calls where N = ceil(following/200) + following count
  const costEstimate = useMemo(() => {
    if (!data?.counts?.following) return null;
    return Math.ceil(data.counts.following / 200) + data.counts.following;
  }, [data]);

  const inactiveList = (busy && liveInactive ? liveInactive : data?.users || []).filter(
    (u) => !hiddenSet.has(u.id),
  );

  const unavailableList = (busy && liveUnavailable ? liveUnavailable : data?.unavailable || []).filter(
    (u) => !hiddenSet.has(u.id),
  );

  return (
    <div>
      <Header
        title={
          data?.counts ? (
            `${data.counts.following} following · ${data.counts.inactive} inactive · ${data.counts.unavailable} unavailable`
          ) : (
            "Inactive (14d)"
          )
        }
        synced={data?.checkedAt}
        reportedLabel={
          data?.counts?.reportedFollowing ? `X profile: ${data.counts.reportedFollowing} following` : undefined
        }
      >
        <button disabled={busy} onClick={handleRefresh} className={buttonCls}>
          {busy
            ? "refreshing…"
            : costEstimate !== null
            ? `Refresh · ~${costEstimate} call${costEstimate === 1 ? "" : "s"}`
            : "Refresh"}
        </button>
      </Header>

      {progress && (
        <div className="mb-3 flex items-center justify-between rounded-lg border border-sky-500/20 bg-sky-500/10 px-3 py-2 text-xs text-sky-200">
          <span>
            Checking accounts: {progress.done} / {progress.total}
          </span>
          <button
            onClick={() => {
              stopRef.current = true;
            }}
            className="rounded bg-red-500/20 px-2 py-0.5 text-red-300 hover:bg-red-500/30"
          >
            Cancel
          </button>
        </div>
      )}

      <AmberBanner text={data?.warning} />
      <ErrorNote text={errorNote} />

      {!data && !busy ? (
        <div className="rounded-xl border border-white/10 bg-neutral-900/40 p-6 text-center">
          <p className="text-sm text-neutral-300">No activity checked yet.</p>
          <p className="mt-1 text-xs text-neutral-500">
            Click Refresh to directly inspect recent activity for every followed account.
          </p>
        </div>
      ) : (
        <>
          <UndoBar user={unfollow.last} onUndo={unfollow.undo} />

          {inactiveList.length === 0 && !busy ? (
            <p className="py-8 text-center text-sm text-neutral-500">nobody you follow has gone quiet.</p>
          ) : (
            <ul className="space-y-1.5">
              {inactiveList.map((row) => (
                <RowShell key={row.id}>
                  <div className="min-w-0">
                    <Account user={row} />
                    <p className="text-[11px] text-amber-300/80">
                      {row.neverPosted
                        ? "never posted"
                        : row.lastActiveAt
                        ? `last active ${shortDate(row.lastActiveAt)} (${daysAgo(row.lastActiveAt)})`
                        : "no posts found"}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <OpenOnX userName={row.userName} />
                    <button className={smallBtn} onClick={() => unfollow.mark(row)}>
                      I unfollowed
                    </button>
                  </div>
                </RowShell>
              ))}
            </ul>
          )}

          {unavailableList.length > 0 && (
            <div className="mt-6">
              <p className="mb-2 text-xs font-medium text-neutral-400">
                Unavailable ({unavailableList.length})
              </p>
              <ul className="space-y-1.5 opacity-80">
                {unavailableList.map((row) => (
                  <RowShell key={row.id}>
                    <div className="min-w-0">
                      <Account user={row} />
                      <p className="text-[11px] text-red-400/80">{row.reason}</p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <OpenOnX userName={row.userName} />
                      <button className={smallBtn} onClick={() => unfollow.mark(row)}>
                        I unfollowed
                      </button>
                    </div>
                  </RowShell>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </div>
  );
}

/* ---------- Sub-tab 3: All following ---------- */

function AllFollowingView({ version, onChange }: { version: number; onChange: () => void }) {
  const [oldestFirst, setOldestFirst] = useState(true);
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [errorNote, setErrorNote] = useState<string | null>(null);

  const data: AllFollowingStorage | null = useMemo(() => {
    void version;
    return getAllFollowing();
  }, [version]);

  const hiddenSet = useMemo(() => {
    void version;
    return new Set(getHidden());
  }, [version]);

  async function handleRefresh() {
    setBusy(true);
    setErrorNote(null);
    try {
      await refreshAllFollowing();
      onChange();
    } catch (e: any) {
      setErrorNote(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  // Cost estimate: ceil(following/200) + 1
  const costEstimate = useMemo(() => {
    if (!data?.counts?.following) return null;
    return Math.ceil(data.counts.following / 200) + 1;
  }, [data]);

  const rows = useMemo(() => {
    if (!data?.order || !data.users) return [];
    const N = data.order.length;
    return data.order
      .map((id, idx) => {
        const u = data.users[id];
        if (!u) return null;
        return {
          ...u,
          position: N - idx, // position 1 is oldest followed
        };
      })
      .filter((r): r is AllFollowingUser & { position: number } => r !== null);
  }, [data]);

  const needle = q.trim().toLowerCase().replace(/^@/, "");
  const shown = useMemo(() => {
    return rows
      .filter(
        (r) =>
          !needle ||
          r.userName.toLowerCase().includes(needle) ||
          r.name.toLowerCase().includes(needle),
      )
      .sort((a, b) => (oldestFirst ? a.position - b.position : b.position - a.position));
  }, [rows, needle, oldestFirst]);

  return (
    <div>
      <Header
        title={data?.counts ? `${data.counts.following} following` : "All following"}
        synced={data?.syncedAt}
        reportedLabel={
          data?.counts?.reportedFollowing ? `X profile: ${data.counts.reportedFollowing} following` : undefined
        }
      >
        <button disabled={busy} onClick={handleRefresh} className={buttonCls}>
          {busy
            ? "refreshing…"
            : costEstimate !== null
            ? `Refresh · ~${costEstimate} call${costEstimate === 1 ? "" : "s"}`
            : "Refresh"}
        </button>
      </Header>

      <AmberBanner text={data?.warning} />
      <ErrorNote text={errorNote} />

      {!data ? (
        <div className="rounded-xl border border-white/10 bg-neutral-900/40 p-6 text-center">
          <p className="text-sm text-neutral-300">No following list cached yet.</p>
          <p className="mt-1 text-xs text-neutral-500">
            Click Refresh to fetch your complete followings list.
          </p>
        </div>
      ) : (
        <>
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="search name or @handle"
              className="min-w-0 flex-1 rounded-md border border-white/10 bg-black/40 px-3 py-1.5 text-sm outline-none placeholder:text-neutral-600 focus:border-white/30"
            />
            <div className="flex gap-1 text-xs text-neutral-500">
              {[true, false].map((v) => (
                <button
                  key={String(v)}
                  onClick={() => setOldestFirst(v)}
                  className={`rounded px-2 py-1 ${
                    oldestFirst === v ? "bg-white/10 text-neutral-200" : "hover:text-neutral-300"
                  }`}
                >
                  {v ? "Oldest first" : "Newest first"}
                </button>
              ))}
            </div>
          </div>

          <p className="mb-2 text-[11px] text-neutral-600">
            X doesn&apos;t expose when you followed someone, only the order. The number is the reliable
            part; a date appears only for accounts followed after this app started tracking.
          </p>

          {shown.length === 0 ? (
            <p className="py-8 text-center text-sm text-neutral-500">no match.</p>
          ) : (
            <ul className="space-y-1.5">
              {shown.map((row) => (
                <RowShell key={row.id}>
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="w-10 shrink-0 text-right font-mono text-xs text-neutral-600">
                      #{row.position}
                    </span>
                    <div className="min-w-0">
                      <Account user={row} />
                      {(row.firstSeenAt || hiddenSet.has(row.id)) && (
                        <p className="text-[11px] text-neutral-500">
                          {row.firstSeenAt && `followed ~${shortDate(row.firstSeenAt)}`}
                          {row.firstSeenAt && hiddenSet.has(row.id) && " · "}
                          {hiddenSet.has(row.id) && "marked unfollowed"}
                        </p>
                      )}
                    </div>
                  </div>
                  <OpenOnX userName={row.userName} />
                </RowShell>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
