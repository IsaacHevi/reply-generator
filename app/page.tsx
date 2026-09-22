"use client";

import { useEffect, useState } from "react";
import Feed from "@/components/Feed";
import Follows from "@/components/Follows";
import SettingsPanel from "@/components/Settings";
import Watchlist from "@/components/Watchlist";
import { IDENTITY } from "@/lib/identity";
import { cleanupAiSearchTab } from "@/lib/store";
import type { TabId } from "@/lib/types";

/** Follows isn't a reply tab, so it stays out of TabId and the history it keys. */
type PageTab = TabId | "follows";

const TABS: { id: PageTab; label: string }[] = [
  { id: "connect", label: "Connect" },
  { id: "replies", label: "My Replies" },
  { id: "watchlist", label: "Watchlist" },
  { id: "follows", label: "Follows" },
];

export default function Page() {
  const [tab, setTab] = useState<PageTab>("connect");
  const [settingsOpen, setSettingsOpen] = useState(false);

  useEffect(() => cleanupAiSearchTab(), []);

  return (
    <main className="mx-auto max-w-3xl px-4 pb-24">
      <header className="flex items-center justify-between pt-8 pb-4">
        <div>
          <h1 className="text-xl font-semibold">Reply Generator</h1>
          <p className="text-xs text-neutral-500">
            @{IDENTITY.handle} · drafts only, never posts
          </p>
        </div>
        <button
          onClick={() => setSettingsOpen(true)}
          className="rounded-md border border-white/10 px-3 py-1.5 text-sm text-neutral-300 hover:border-white/25"
        >
          Settings
        </button>
      </header>

      <nav className="mb-4 flex gap-1 rounded-lg border border-white/10 bg-neutral-900/40 p-1">
        {TABS.map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            className={`flex-1 rounded-md px-3 py-2 text-sm font-medium transition-colors ${
              tab === t.id ? "bg-white/10 text-neutral-50" : "text-neutral-400 hover:text-neutral-200"
            }`}
          >
            {t.label}
          </button>
        ))}
      </nav>

      {tab === "connect" && (
        <Feed
          tab="connect"
          endpoint="/api/feed/connect"
          scope="connect"
          useFollowerCache
          useQuerySet
          dailyTarget={25}
          emptyText="no fresh connect posts that pass the filters."
        />
      )}

      {tab === "replies" && (
        <Feed
          tab="replies"
          endpoint="/api/feed/replies"
          scope="replies"
          useRootChecks
          dailyTarget={25}
          emptyText="inbox zero — nothing unanswered in the last 24 hours."
        />
      )}

      {tab === "watchlist" && <Watchlist />}

      {tab === "follows" && <Follows />}

      {settingsOpen && <SettingsPanel onClose={() => setSettingsOpen(false)} />}
    </main>
  );
}
