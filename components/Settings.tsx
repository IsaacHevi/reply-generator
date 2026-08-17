"use client";

import { useEffect, useRef, useState } from "react";
import {
  DEFAULT_SETTINGS,
  exportAll,
  getHistory,
  getSettings,
  importAll,
  saveSettings,
  setQueryEnabled,
} from "@/lib/store";
import { getFollowerCache, lastSyncedLabel, syncFollowers } from "@/lib/followers";
import { CONNECT_QUERIES } from "@/lib/queries";

export default function SettingsPanel({ onClose }: { onClose: () => void }) {
  const [maxPages, setMaxPages] = useState(DEFAULT_SETTINGS.maxPages);
  const [autoDraft, setAutoDraft] = useState(DEFAULT_SETTINGS.autoDraft);
  const [disabledQueries, setDisabledQueries] = useState<string[]>([]);
  const [requireBlueCheck, setRequireBlueCheck] = useState(DEFAULT_SETTINGS.requireBlueCheck);
  const [minFollowers, setMinFollowers] = useState(DEFAULT_SETTINGS.minFollowers);
  const [historyCount, setHistoryCount] = useState(0);
  const [note, setNote] = useState<string | null>(null);
  const [followers, setFollowers] = useState({ count: 0, synced: "never" });
  const [syncing, setSyncing] = useState<"none" | "incremental" | "full">("none");
  const [followerNote, setFollowerNote] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const s = getSettings();
    setMaxPages(s.maxPages);
    setAutoDraft(s.autoDraft);
    setDisabledQueries(s.disabledQueries);
    setRequireBlueCheck(s.requireBlueCheck);
    setMinFollowers(s.minFollowers);
    setHistoryCount(getHistory().length);
    readFollowerCache();
  }, []);

  function toggleQuery(id: string, enabled: boolean) {
    setDisabledQueries(setQueryEnabled(id, enabled).disabledQueries);
  }

  function readFollowerCache() {
    const cache = getFollowerCache();
    setFollowers({ count: cache.usernames.length, synced: lastSyncedLabel(cache) });
  }

  async function sync(full: boolean) {
    setSyncing(full ? "full" : "incremental");
    setFollowerNote(null);
    const result = await syncFollowers(full);
    readFollowerCache();
    setFollowerNote(
      result.ok
        ? `${full ? "rebuilt" : "synced"} — ${result.added} new, ${result.total} total, ${result.pages} call${
            result.pages === 1 ? "" : "s"
          }`
        : `sync failed: ${result.error}`,
    );
    setSyncing("none");
  }

  function download() {
    const blob = new Blob([JSON.stringify(exportAll(), null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `reply-generator-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  async function upload(file: File) {
    const result = importAll(await file.text());
    if (result.ok) {
      setNote(`imported ${result.added} new entries`);
      setHistoryCount(getHistory().length);
    } else {
      setNote(result.error);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/70 p-8" onClick={onClose}>
      <div
        onClick={(e) => e.stopPropagation()}
        className="max-h-full w-full max-w-md overflow-y-auto rounded-xl border border-white/10 bg-neutral-900 p-5"
      >
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-medium">Settings</h2>
          <button onClick={onClose} className="text-neutral-500 hover:text-neutral-200">
            ×
          </button>
        </div>

        <div className="mt-5 space-y-5 text-sm">
          <div>
            <label className="block text-neutral-300">
              max pages per fetch
              <input
                type="number"
                min={1}
                max={10}
                value={maxPages}
                onChange={(e) => {
                  const v = Math.min(10, Math.max(1, Number(e.target.value) || 1));
                  setMaxPages(v);
                  saveSettings({ maxPages: v });
                }}
                className="ml-3 w-16 rounded-md border border-white/10 bg-black/40 px-2 py-1 outline-none focus:border-white/30"
              />
            </label>
            <p className="mt-1 text-xs text-neutral-600">
              each page is an api call. start at 1 when testing a new query — credits are real. connect
              ignores this: it runs one page per query.
            </p>
          </div>

          <div>
            <label className="flex items-center gap-2 text-neutral-300">
              <input
                type="checkbox"
                checked={autoDraft}
                onChange={(e) => {
                  setAutoDraft(e.target.checked);
                  saveSettings({ autoDraft: e.target.checked });
                }}
                className="h-4 w-4 accent-white"
              />
              auto-draft the 8 freshest cards
            </label>
            <p className="mt-1 text-xs text-neutral-600">
              off means every card is a click. the rest always wait for "Draft replies" or "Draft next 10".
            </p>
          </div>

          <div>
            <p className="text-neutral-300">
              connect queries
              <span className="ml-2 font-mono text-xs text-neutral-500">
                {CONNECT_QUERIES.length - disabledQueries.length}/{CONNECT_QUERIES.length} on
              </span>
            </p>
            <p className="mt-1 text-xs text-neutral-600">
              one search each, one page each. switch off the ones that stop producing — the per-query
              breakdown under refresh tells you which.
            </p>
            <div className="mt-2 space-y-1">
              {CONNECT_QUERIES.map((q) => {
                const on = !disabledQueries.includes(q.id);
                return (
                  <label key={q.id} className="flex items-center gap-2 text-xs">
                    <input
                      type="checkbox"
                      checked={on}
                      onChange={(e) => toggleQuery(q.id, e.target.checked)}
                      className="h-3.5 w-3.5 shrink-0 accent-white"
                    />
                    <span className={`shrink-0 font-mono ${on ? "text-neutral-400" : "text-neutral-600"}`}>
                      {q.id}
                    </span>
                    <span className={`min-w-0 truncate ${on ? "text-neutral-300" : "text-neutral-600"}`}>
                      {q.phrase}
                    </span>
                    {q.nicheGate && (
                      <span className="ml-auto shrink-0 text-[10px] text-neutral-600" title="post must name a niche">
                        gated
                      </span>
                    )}
                  </label>
                );
              })}
            </div>
          </div>

          <div>
            <p className="text-neutral-300">connect author filters</p>
            <p className="mt-1 text-xs text-neutral-600">
              both off by default — cards show the badge and the follower count instead, and tag an author
              with neither as low signal. turn them back on if the feed fills up with noise.
            </p>
            <label className="mt-2 flex items-center gap-2 text-neutral-300">
              <input
                type="checkbox"
                checked={requireBlueCheck}
                onChange={(e) => {
                  setRequireBlueCheck(e.target.checked);
                  saveSettings({ requireBlueCheck: e.target.checked });
                }}
                className="h-4 w-4 accent-white"
              />
              require a blue check
            </label>
            <label className="mt-2 block text-neutral-300">
              minimum followers
              <input
                type="number"
                min={0}
                step={10}
                value={minFollowers}
                onChange={(e) => {
                  const v = Math.max(0, Math.floor(Number(e.target.value) || 0));
                  setMinFollowers(v);
                  saveSettings({ minFollowers: v });
                }}
                className="ml-3 w-20 rounded-md border border-white/10 bg-black/40 px-2 py-1 outline-none focus:border-white/30"
              />
            </label>
            <p className="mt-1 text-xs text-neutral-600">0 means no floor. connect only.</p>
          </div>

          <div>
            <p className="text-neutral-300">follower cache</p>
            <p className="mt-1 text-xs text-neutral-600">
              {followers.count
                ? `${followers.count} followers cached · synced ${followers.synced}`
                : "empty — connect can't filter out people who already follow you"}
            </p>
            <div className="mt-2 flex gap-2">
              <button
                onClick={() => void sync(false)}
                disabled={syncing !== "none"}
                className="rounded-md bg-white/10 px-3 py-1.5 hover:bg-white/20 disabled:opacity-40"
              >
                {syncing === "incremental" ? "syncing…" : "Sync now"}
              </button>
              <button
                onClick={() => void sync(true)}
                disabled={syncing !== "none"}
                className="rounded-md border border-white/10 px-3 py-1.5 hover:border-white/25 disabled:opacity-40"
              >
                {syncing === "full" ? "rebuilding…" : "Rebuild"}
              </button>
            </div>
            <p className="mt-1 text-xs text-neutral-600">
              sync is usually one call. rebuild walks every page, about five at your size.
            </p>
            {followerNote && <p className="mt-2 text-xs text-emerald-400">{followerNote}</p>}
          </div>

          <div>
            <p className="text-neutral-300">backup</p>
            <p className="mt-1 text-xs text-neutral-600">
              {historyCount} replies in history. everything lives in this browser, so a wipe loses it all.
            </p>
            <div className="mt-2 flex gap-2">
              <button onClick={download} className="rounded-md bg-white/10 px-3 py-1.5 hover:bg-white/20">
                Export JSON
              </button>
              <button
                onClick={() => fileRef.current?.click()}
                className="rounded-md border border-white/10 px-3 py-1.5 hover:border-white/25"
              >
                Import JSON
              </button>
              <input
                ref={fileRef}
                type="file"
                accept="application/json"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void upload(f);
                  e.target.value = "";
                }}
              />
            </div>
            <p className="mt-1 text-xs text-neutral-600">import merges, it never overwrites what's already here.</p>
            {note && <p className="mt-2 text-xs text-emerald-400">{note}</p>}
          </div>
        </div>
      </div>
    </div>
  );
}
