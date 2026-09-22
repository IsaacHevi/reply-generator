"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { formatFollowers } from "./badges";
import { getFollowerCache } from "@/lib/followers";
import {
  INACTIVE_DAYS,
  activeness,
  allFollowing,
  checkActivityNow,
  driftCheck,
  driftDelta,
  followerIdsComplete,
  fullSync,
  fullSyncCost,
  getDrift,
  getActivity,
  getChecked,
  getFollowings,
  getHidden,
  hasCache,
  inactive,
  incrementalFollowers,
  incrementalFollowings,
  markUnfollowed,
  notFollowingBack,
  setKept,
  undoUnfollowed,
} from "@/lib/graph";
import type { InactiveRow, Row, SyncOutcome } from "@/lib/graph";
import { agoLabel, shortDate } from "@/lib/time";

type SubTab = "notback" | "inactive" | "all";

const SUB_TABS: { id: SubTab; label: string }[] = [
  { id: "notback", label: "Not following back" },
  { id: "inactive", label: `Inactive (${INACTIVE_DAYS}d)` },
  { id: "all", label: "All following" },
];

/**
 * Three views over one local cache. Opening this tab, or switching sub-tabs,
 * reads localStorage and nothing else. The only API calls are behind the
 * Refresh / Full sync buttons, and each says what it costs before it runs.
 */
export default function Follows() {
  const [sub, setSub] = useState<SubTab>("notback");
  // Bumped after every sync or local edit, so whichever view is mounted re-reads the cache.
  const [version, setVersion] = useState(0);
  const [mounted, setMounted] = useState(false);
  const bump = () => setVersion((v) => v + 1);

  // localStorage doesn't exist during the server render.
  useEffect(() => setMounted(true), []);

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
          <DriftBanner version={version} onSynced={bump} />
          {!hasCache() ? (
            <EmptyState onSynced={bump} />
          ) : (
            <>
              {sub === "notback" && <NotFollowingBackView version={version} onChange={bump} />}
              {sub === "inactive" && <InactiveView version={version} onChange={bump} />}
              {sub === "all" && <AllFollowingView version={version} onChange={bump} />}
            </>
          )}
        </>
      )}

      <div className="mt-8 space-y-1 text-[11px] text-neutral-600">
        <p>Unfollowing happens on X, not here. This app only records it.</p>
        <p>
          Newest-first ordering is how X behaves in practice, not a documented guarantee. If it
          changes, the All following order and the incremental refresh&apos;s stop point both break.
          Full sync keeps working regardless.
        </p>
      </div>
    </div>
  );
}

/* ---------- shared pieces ---------- */

function outcomeNote(r: SyncOutcome): string {
  const calls = `${r.calls} call${r.calls === 1 ? "" : "s"}`;
  if (!r.ok) return `failed after ${calls}: ${r.error}`;
  const parts = [calls];
  if (r.newFollowing !== undefined) parts.push(`${r.newFollowing} new following`);
  if (r.removedFollowing) parts.push(`${r.removedFollowing} no longer followed`);
  if (r.newFollowers !== undefined) {
    const n = r.newFollowers;
    parts.push(n >= 0 ? `${n} new followers` : `${-n} fewer followers`);
  }
  if (r.error) parts.push(r.error);
  return parts.join(" · ");
}

function Note({ text }: { text: string | null }) {
  if (!text) return null;
  const bad = text.startsWith("failed") || text.includes("wasn't");
  return <p className={`mt-2 text-xs ${bad ? "text-red-400" : "text-emerald-400"}`}>{text}</p>;
}

function Header({
  title,
  synced,
  info,
  children,
}: {
  title: React.ReactNode;
  synced: number;
  info?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
      <div>
        <p className="text-sm text-neutral-200">
          {title}
          {info && (
            <span title={info} className="ml-1.5 cursor-help text-neutral-500">
              ⓘ
            </span>
          )}
        </p>
        <p className="text-[11px] text-neutral-500">last synced {agoLabel(synced)}</p>
      </div>
      <div className="flex items-center gap-2">{children}</div>
    </div>
  );
}

const buttonCls =
  "rounded-md border border-white/10 px-3 py-1.5 text-xs text-neutral-300 hover:border-white/25 disabled:opacity-40";

/** A button that spends credits, with its estimate on the face. */
function RefreshButton({
  cost,
  run,
  onDone,
}: {
  cost: number;
  run: () => Promise<SyncOutcome>;
  onDone: (note: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <button
      disabled={busy}
      className={buttonCls}
      onClick={async () => {
        setBusy(true);
        try {
          onDone(outcomeNote(await run()));
        } finally {
          setBusy(false);
        }
      }}
    >
      {busy ? "refreshing…" : `Refresh · ~${cost} call${cost === 1 ? "" : "s"}`}
    </button>
  );
}

/**
 * Full sync always asks first. When nothing says how big the lists are, the
 * first click spends one call to find out, then asks.
 */
function FullSyncButton({
  label = "Full sync",
  onSynced,
  onNote,
}: {
  label?: string;
  onSynced: () => void;
  onNote: (note: string) => void;
}) {
  // Read on every render: any other sync changes the list sizes it's based on.
  const cost = fullSyncCost();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  async function measure() {
    setBusy("checking size…");
    const r = await driftCheck();
    setBusy(null);
    if (!r.ok) return onNote(outcomeNote(r));
    setConfirming(true);
  }

  async function run() {
    setConfirming(false);
    setBusy("syncing…");
    try {
      const r = await fullSync();
      onNote(outcomeNote(r));
      onSynced();
    } finally {
      setBusy(null);
    }
  }

  if (busy) return <button disabled className={buttonCls}>{busy}</button>;
  if (cost === null) {
    return (
      <button className={buttonCls} onClick={() => void measure()}>
        {label} · check size first (1 call)
      </button>
    );
  }
  if (confirming) {
    return (
      <span className="flex items-center gap-1.5 text-xs text-neutral-300">
        {label} · ~{cost} calls · confirm?
        <button className="rounded-md bg-white/10 px-2 py-1 font-medium hover:bg-white/20" onClick={() => void run()}>
          Yes
        </button>
        <button className="px-1 text-neutral-500 hover:text-neutral-300" onClick={() => setConfirming(false)}>
          Cancel
        </button>
      </span>
    );
  }
  return (
    <button className={buttonCls} onClick={() => setConfirming(true)}>
      {label} · ~{cost} calls
    </button>
  );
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

function Account({ row, countsAge }: { row: Row; countsAge?: boolean }) {
  return (
    <div className="min-w-0">
      <p className="truncate text-sm text-neutral-100">
        {row.user.name || row.user.userName}{" "}
        <span className="text-neutral-500">@{row.user.userName}</span>
      </p>
      <p className="text-[11px] text-neutral-500">
        {formatFollowers(row.user.followers)} followers
        {countsAge && ` · as of ${agoLabel(row.user.countsAsOf)}`}
      </p>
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

const smallBtn = "rounded px-2 py-1 text-xs text-neutral-400 hover:bg-white/10 hover:text-neutral-200";

/** "I unfollowed" with an undo, since the row vanishes on click. */
function useUnfollow(onChange: () => void) {
  const [last, setLast] = useState<Row | null>(null);
  return {
    last,
    mark(row: Row) {
      markUnfollowed(row.id);
      setLast(row);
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

function UndoBar({ row, onUndo }: { row: Row | null; onUndo: () => void }) {
  if (!row) return null;
  return (
    <p className="mb-2 text-xs text-neutral-400">
      marked @{row.user.userName} as unfollowed ·{" "}
      <button className="text-sky-400 hover:text-sky-300" onClick={onUndo}>
        undo
      </button>
    </p>
  );
}

/* ---------- top of tab ---------- */

function EmptyState({ onSynced }: { onSynced: () => void }) {
  const [note, setNote] = useState<string | null>(null);
  return (
    <div className="rounded-xl border border-white/10 bg-neutral-900/40 p-6 text-center">
      <p className="text-sm text-neutral-300">Nothing cached yet.</p>
      <p className="mt-1 text-xs text-neutral-500">
        One full sync fetches both lists. After that, all three views read the cache for free.
      </p>
      <div className="mt-4 flex justify-center">
        <FullSyncButton onSynced={onSynced} onNote={setNote} />
      </div>
      <Note text={note} />
    </div>
  );
}

function DriftBanner({ version, onSynced }: { version: number; onSynced: () => void }) {
  const [note, setNote] = useState<string | null>(null);
  const delta = useMemo(() => {
    void version;
    return driftDelta(getDrift(), {
      followers: getFollowerCache().usernames.length,
      following: getFollowings().order.length,
    });
  }, [version]);

  if (!delta || !hasCache() || (delta.followers === 0 && delta.following === 0)) {
    return note ? <Note text={note} /> : null;
  }

  const lines: string[] = [];
  if (delta.followers < 0) lines.push(`${-delta.followers} fewer followers than cached — someone unfollowed you.`);
  if (delta.followers > 0) lines.push(`${delta.followers} more followers than cached — the refresh missed some.`);
  if (delta.following < 0) lines.push(`${-delta.following} fewer following than cached — you unfollowed someone on X.`);
  if (delta.following > 0) lines.push(`${delta.following} more following than cached — the refresh missed some.`);

  return (
    <div className="mb-4 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
      {lines.map((l) => (
        <p key={l}>{l}</p>
      ))}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <span>Full sync recommended.</span>
        <FullSyncButton onSynced={onSynced} onNote={setNote} />
      </div>
      <Note text={note} />
    </div>
  );
}

/* ---------- sub-tab 1 ---------- */

function NotFollowingBackView({ version, onChange }: { version: number; onChange: () => void }) {
  const [sortBy, setSortBy] = useState<"oldest" | "followers">("oldest");
  const [showKept, setShowKept] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const unfollow = useUnfollow(onChange);

  const view = useMemo(() => {
    void version;
    return notFollowingBack();
  }, [version]);
  const idsReady = useMemo(() => {
    void version;
    return followerIdsComplete();
  }, [version]);

  const synced = useMemo(() => {
    void version;
    const f = getFollowings();
    return Math.min(Math.max(f.lastIncrementalAt, f.lastFullAt), getFollowerCache().syncedAt);
  }, [version]);

  const sort = (rows: Row[]) =>
    sortBy === "oldest"
      ? [...rows].sort((a, b) => a.position - b.position)
      : [...rows].sort((a, b) => b.user.followers - a.user.followers);

  return (
    <div>
      <Header
        title={
          idsReady ? (
            <>
              {view.following} following · {view.followBack} follow back · {view.dont} don&apos;t
            </>
          ) : (
            "Not following back"
          )
        }
        synced={synced}
      >
        <RefreshButton
          cost={3}
          onDone={(n) => {
            setNote(n);
            onChange();
          }}
          run={async () => {
            const a = await incrementalFollowings();
            const b = await incrementalFollowers();
            const c = await driftCheck();
            const calls = a.calls + b.calls + c.calls;
            const failed = [a, b, c].find((r) => !r.ok);
            return {
              ok: !failed,
              calls,
              newFollowing: a.newFollowing,
              newFollowers: b.newFollowers,
              error: failed?.error,
            };
          }}
        />
      </Header>
      <Note text={note} />

      {!idsReady ? (
        <div className="rounded-lg border border-white/10 bg-neutral-900/40 p-4 text-xs text-neutral-400">
          <p>
            The follower cache was built before it stored user ids, so this list can&apos;t be
            trusted yet — it would show people who do follow you. One full sync fixes it.
          </p>
          <div className="mt-3">
            <FullSyncButton onSynced={onChange} onNote={setNote} />
          </div>
        </div>
      ) : (
        <>
          <div className="mb-2 flex items-center gap-2 text-xs text-neutral-500">
            sort
            {(["oldest", "followers"] as const).map((s) => (
              <button
                key={s}
                onClick={() => setSortBy(s)}
                className={`rounded px-2 py-0.5 ${sortBy === s ? "bg-white/10 text-neutral-200" : "hover:text-neutral-300"}`}
              >
                {s === "oldest" ? "oldest followed" : "follower count"}
              </button>
            ))}
          </div>
          <UndoBar row={unfollow.last} onUndo={unfollow.undo} />

          {view.rows.length === 0 ? (
            <p className="py-8 text-center text-sm text-neutral-500">everyone you follow follows back.</p>
          ) : (
            <ul className="space-y-1.5">
              {sort(view.rows).map((row) => (
                <RowShell key={row.id}>
                  <Account row={row} countsAge />
                  <div className="flex shrink-0 items-center gap-1">
                    <OpenOnX userName={row.user.userName} />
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

          {view.kept.length > 0 && (
            <div className="mt-6">
              <button
                onClick={() => setShowKept((s) => !s)}
                className="text-xs text-neutral-500 hover:text-neutral-300"
              >
                {showKept ? "▾" : "▸"} Keeping ({view.kept.length})
              </button>
              {showKept && (
                <ul className="mt-2 space-y-1.5 opacity-70">
                  {sort(view.kept).map((row) => (
                    <RowShell key={row.id}>
                      <Account row={row} countsAge />
                      <div className="flex shrink-0 items-center gap-1">
                        <OpenOnX userName={row.user.userName} />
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

/* ---------- sub-tab 2 ---------- */

const INACTIVE_INFO =
  `Inactive = the post count (posts, replies and reposts; not likes) hasn't changed in at least ${INACTIVE_DAYS} days. ` +
  "Counts are snapshotted on each full sync, so resolution follows how often you full-sync: " +
  `with weekly syncs, "${INACTIVE_DAYS} days" really means somewhere between ${INACTIVE_DAYS} and ${INACTIVE_DAYS + 7}.`;

function InactiveView({ version, onChange }: { version: number; onChange: () => void }) {
  const [note, setNote] = useState<string | null>(null);
  const unfollow = useUnfollow(onChange);
  const view = useMemo(() => {
    void version;
    return inactive();
  }, [version]);
  const lastFullAt = useMemo(() => {
    void version;
    return getFollowings().lastFullAt;
  }, [version]);

  const readyAt = view.baselineAt + INACTIVE_DAYS * 24 * 3600 * 1000;
  const waiting = !view.baselineAt || Date.now() < readyAt;

  return (
    <div>
      <Header title={`Inactive (${INACTIVE_DAYS}d) · ${view.rows.length}`} synced={lastFullAt} info={INACTIVE_INFO}>
        <FullSyncButton label="Refresh · full sync" onSynced={onChange} onNote={setNote} />
      </Header>
      <Note text={note} />

      {waiting && (
        <div className="mb-3 rounded-lg border border-white/10 bg-neutral-900/40 p-3 text-xs text-neutral-400">
          {view.baselineAt ? (
            <p>
              Baseline recorded {shortDate(view.baselineAt)}. Inactive accounts will appear from{" "}
              {shortDate(readyAt)}. Run a full sync at least once a week until then.
            </p>
          ) : (
            <p>No baseline yet. Run a full sync to record one; inactive accounts appear {INACTIVE_DAYS} days after.</p>
          )}
        </div>
      )}
      {!waiting && view.unmeasured > 0 && (
        <p className="mb-2 text-[11px] text-neutral-500">
          {view.unmeasured} account{view.unmeasured === 1 ? "" : "s"} followed too recently to judge yet.
        </p>
      )}
      {view.unmeasured > 0 && <CheckNow version={version} onChange={onChange} />}

      <UndoBar row={unfollow.last} onUndo={unfollow.undo} />
      {view.rows.length === 0 ? (
        !waiting && <p className="py-8 text-center text-sm text-neutral-500">nobody you follow has gone quiet.</p>
      ) : (
        <ul className="space-y-1.5">
          {view.rows.map((row) => (
            <RowShell key={row.id}>
              <div className="min-w-0">
                <Account row={row} />
                <p className="text-[11px] text-amber-300/80">{inactiveLabel(row)}</p>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <OpenOnX userName={row.user.userName} />
                <button className={smallBtn} onClick={() => unfollow.mark(row)}>
                  I unfollowed
                </button>
              </div>
            </RowShell>
          ))}
        </ul>
      )}
    </div>
  );
}

function inactiveLabel(row: InactiveRow): string {
  if (!row.viaCheck) return `no activity since at least ${shortDate(row.since)}`;
  const checked = `checked ${shortDate(row.viaCheck)}`;
  return row.since ? `last post ${shortDate(row.since)} · ${checked}` : `no posts visible · ${checked}`;
}

/**
 * The bootstrap: one timeline read per account that snapshots can't judge yet.
 * Exact count, a confirm, progress, and a stop button — it's the expensive path.
 */
function CheckNow({ version, onChange }: { version: number; onChange: () => void }) {
  const [confirming, setConfirming] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const stop = useRef(false);

  // Accounts snapshots can't judge yet, not marked unfollowed, not checked this week.
  const ids = useMemo(() => {
    void version;
    const hidden = getHidden();
    const activity = getActivity();
    const checked = getChecked();
    const weekAgo = Date.now() - 7 * 24 * 3600 * 1000;
    return allFollowing()
      .filter(
        (r) =>
          !hidden.has(r.id) &&
          activeness(activity[r.id]).status === "unknown" &&
          !((checked[r.id]?.checkedAt ?? 0) > weekAgo),
      )
      .map((r) => r.id);
  }, [version]);

  async function run() {
    setConfirming(false);
    stop.current = false;
    setProgress({ done: 0, total: ids.length });
    const r = await checkActivityNow(
      ids,
      (done, total) => {
        setProgress({ done, total });
        if (done % 10 === 0) onChange();
      },
      () => stop.current,
    );
    setProgress(null);
    setNote(outcomeNote(r));
    onChange();
  }

  if (!ids.length && !note) return null;

  if (progress) {
    return (
      <p className="mb-3 flex items-center gap-2 text-xs text-neutral-400">
        checking {progress.done}/{progress.total}…
        <button className="text-red-400 hover:text-red-300" onClick={() => (stop.current = true)}>
          stop
        </button>
      </p>
    );
  }

  return (
    <div className="mb-3 text-xs text-neutral-500">
      {confirming ? (
        <span className="flex flex-wrap items-center gap-1.5 text-neutral-300">
          Read the timeline of {ids.length} accounts, one call each — {ids.length} calls. Confirm?
          <button className="rounded-md bg-white/10 px-2 py-1 font-medium hover:bg-white/20" onClick={() => void run()}>
            Yes
          </button>
          <button className="px-1 text-neutral-500 hover:text-neutral-300" onClick={() => setConfirming(false)}>
            Cancel
          </button>
        </span>
      ) : ids.length === 0 ? null : (
        <>
          <button className="text-sky-400/80 hover:text-sky-300" onClick={() => setConfirming(true)}>
            Check now instead (~{ids.length} calls)
          </button>
          <span className="ml-1.5">— most of the time, waiting two weeks is the right call.</span>
        </>
      )}
      <Note text={note} />
    </div>
  );
}

/* ---------- sub-tab 3 ---------- */

function AllFollowingView({ version, onChange }: { version: number; onChange: () => void }) {
  const [oldestFirst, setOldestFirst] = useState(true);
  const [q, setQ] = useState("");
  const [note, setNote] = useState<string | null>(null);

  const rows = useMemo(() => {
    void version;
    return allFollowing();
  }, [version]);
  const hidden = useMemo(() => {
    void version;
    return getHidden();
  }, [version]);
  const synced = useMemo(() => {
    void version;
    const f = getFollowings();
    return Math.max(f.lastIncrementalAt, f.lastFullAt);
  }, [version]);

  const needle = q.trim().toLowerCase().replace(/^@/, "");
  const shown = rows
    .filter(
      (r) =>
        !needle || r.user.userName.toLowerCase().includes(needle) || r.user.name.toLowerCase().includes(needle),
    )
    .sort((a, b) => (oldestFirst ? a.position - b.position : b.position - a.position));

  return (
    <div>
      <Header title={`All following · ${rows.length}`} synced={synced}>
        <RefreshButton
          cost={1}
          run={incrementalFollowings}
          onDone={(n) => {
            setNote(n);
            onChange();
          }}
        />
      </Header>
      <Note text={note} />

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
              className={`rounded px-2 py-1 ${oldestFirst === v ? "bg-white/10 text-neutral-200" : "hover:text-neutral-300"}`}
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
                <span className="w-10 shrink-0 text-right font-mono text-xs text-neutral-600">#{row.position}</span>
                <div className="min-w-0">
                  <Account row={row} />
                  {(row.followedApprox || hidden.has(row.id)) && (
                    <p className="text-[11px] text-neutral-500">
                      {row.followedApprox && `followed ~${shortDate(row.followedApprox)}`}
                      {row.followedApprox && hidden.has(row.id) && " · "}
                      {hidden.has(row.id) && "marked unfollowed"}
                    </p>
                  )}
                </div>
              </div>
              <OpenOnX userName={row.user.userName} />
            </RowShell>
          ))}
        </ul>
      )}
    </div>
  );
}
