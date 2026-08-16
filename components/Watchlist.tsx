"use client";

import { useEffect, useState } from "react";
import Feed from "./Feed";
import { addList, dismissScope, getLists, removeList, renameList } from "@/lib/store";
import type { ListEntry } from "@/lib/types";

export default function Watchlist() {
  const [lists, setLists] = useState<ListEntry[]>([]);
  const [active, setActive] = useState<string | null>(null);
  const [url, setUrl] = useState("");
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [draftLabel, setDraftLabel] = useState("");

  useEffect(() => {
    const stored = getLists();
    setLists(stored);
    setActive((prev) => prev ?? stored[0]?.id ?? null);
  }, []);

  async function add() {
    const trimmed = url.trim();
    if (!trimmed) return;
    setAdding(true);
    setError(null);
    setNote(null);
    try {
      const res = await fetch("/api/lists/validate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ url: trimmed }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error ?? `http ${res.status}`);
        return;
      }
      const next = addList({
        id: data.id,
        url: trimmed,
        label: data.label || data.id,
        addedAt: Date.now(),
      });
      setLists(next);
      setActive(data.id);
      setUrl("");
      setNote(
        `added — ${data.count}${data.hasMore ? "+" : ""} members${
          data.names?.length ? `: ${data.names.slice(0, 4).join(", ")}…` : ""
        }`,
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setAdding(false);
    }
  }

  function remove(id: string) {
    const next = removeList(id);
    setLists(next);
    if (active === id) setActive(next[0]?.id ?? null);
  }

  function commitLabel(id: string) {
    const label = draftLabel.trim();
    if (label) setLists(renameList(id, label));
    setEditing(null);
  }

  return (
    <div>
      <div className="mb-4 rounded-xl border border-white/10 bg-neutral-900/40 p-4">
        <div className="flex flex-wrap gap-2">
          <input
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && void add()}
            placeholder="https://x.com/i/lists/2080965491783250357"
            className="min-w-0 flex-1 rounded-md border border-white/10 bg-black/40 px-3 py-2 text-sm outline-none placeholder:text-neutral-600 focus:border-white/30"
          />
          <button
            onClick={() => void add()}
            disabled={adding}
            className="rounded-md bg-white/10 px-3 py-2 text-sm font-medium hover:bg-white/20 disabled:opacity-40"
          >
            {adding ? "checking…" : "Add list"}
          </button>
        </div>
        {error && <p className="mt-2 text-sm text-red-400">{error}</p>}
        {note && <p className="mt-2 text-sm text-emerald-400">{note}</p>}

        {lists.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-2">
            {lists.map((l) => (
              <div
                key={l.id}
                className={`flex items-center gap-2 rounded-md border px-2.5 py-1.5 text-sm ${
                  active === l.id
                    ? "border-white/30 bg-white/10 text-neutral-100"
                    : "border-white/10 text-neutral-400 hover:border-white/20"
                }`}
              >
                {editing === l.id ? (
                  <input
                    autoFocus
                    value={draftLabel}
                    onChange={(e) => setDraftLabel(e.target.value)}
                    onBlur={() => commitLabel(l.id)}
                    onKeyDown={(e) => e.key === "Enter" && commitLabel(l.id)}
                    className="w-32 rounded bg-black/40 px-1 outline-none"
                  />
                ) : (
                  <button onClick={() => setActive(l.id)} onDoubleClick={() => { setEditing(l.id); setDraftLabel(l.label); }}>
                    {l.label}
                  </button>
                )}
                <button
                  onClick={() => remove(l.id)}
                  title="remove list"
                  className="text-neutral-600 hover:text-red-400"
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        )}
        {lists.length > 0 && (
          <p className="mt-2 text-[11px] text-neutral-600">double-click a label to rename it</p>
        )}
      </div>

      {active ? (
        <Feed
          key={active}
          tab="watchlist"
          endpoint="/api/feed/watchlist"
          scope={dismissScope("watchlist", active)}
          extraBody={{ listId: active }}
          resetKey={active}
          showOriginalsToggle
          emphasizeAge
          dailyTarget={15}
          emptyText="nothing in the last 12 hours that you haven't already hit."
        />
      ) : (
        <p className="py-12 text-center text-sm text-neutral-500">add a list url to get started.</p>
      )}
    </div>
  );
}
