"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  AgeBadge,
  NoCheckDot,
  Pill,
  SimilarityBadge,
  VerifiedBadge,
  formatAccountAge,
  formatFollowers,
} from "./badges";
import { isLowSignal } from "@/lib/queries";
import { tweetUrl } from "@/lib/twitterapi";
import { HISTORY_DEPTH } from "@/lib/dedupe";
import { addHistory, dedupeHistory } from "@/lib/store";
import type { Candidate, FeedItem, TabId } from "@/lib/types";

interface Props {
  item: FeedItem;
  tab: TabId;
  /** Set by the feed for the freshest cards, and by "Draft next 10". */
  autoDraft: boolean;
  /** Large age badge for the watchlist, where being early is most of the play. */
  emphasizeAge?: boolean;
  alreadyUsed?: boolean;
  /** The follower cache failed, so "already follows me" couldn't be checked. */
  followerCheckUnverified?: boolean;
  onDismiss: (tweetId: string) => void;
  onCopied: () => void;
}

export default function FeedCard({
  item,
  tab,
  autoDraft,
  emphasizeAge,
  alreadyUsed,
  followerCheckUnverified,
  onDismiss,
  onCopied,
}: Props) {
  const { tweet } = item;
  // The verified/follower filters are gone, so the card carries the signal instead.
  const lowSignal = isLowSignal(tweet.author);
  const accountAge = formatAccountAge(tweet.author.createdAt);
  const [candidates, setCandidates] = useState<Candidate[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [raw, setRaw] = useState<string | null>(null);
  const [used, setUsed] = useState(Boolean(alreadyUsed));
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null);
  const [showParent, setShowParent] = useState(false);
  const [regenerated, setRegenerated] = useState(false);

  const requested = useRef(false);

  const generate = useCallback(async () => {
    setLoading(true);
    setError(null);
    setRaw(null);
    try {
      const res = await fetch("/api/generate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        // Scoped per tab for the connect profiles: their vocabularies differ,
        // and comparing across them rejects good replies over shared words.
        body: JSON.stringify({ tab, item, history: dedupeHistory(tab, HISTORY_DEPTH) }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error ?? `http ${res.status}`);
        if (data?.raw) setRaw(data.raw);
        return;
      }
      setCandidates(data.candidates ?? []);
      setRegenerated(Boolean(data.regenerated));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [item, tab]);

  // 50 posts is 50 Claude calls if everything drafts eagerly. Only the freshest
  // cards draft on arrival; the rest wait for a click or for "Draft next 10".
  useEffect(() => {
    if (!autoDraft || requested.current) return;
    requested.current = true;
    void generate();
  }, [autoDraft, generate]);

  async function copy(candidate: Candidate, idx: number) {
    try {
      await navigator.clipboard.writeText(candidate.text);
    } catch {
      // Clipboard can fail over http. Fall through so history still records it.
    }
    setCopiedIdx(idx);
    setUsed(true);
    addHistory({
      tab,
      parentId: tweet.id,
      parentAuthor: tweet.author.userName,
      text: candidate.text,
    });
    onCopied();
  }

  return (
    <div
      className={`rounded-xl border border-white/10 bg-neutral-900/60 p-4 transition-opacity ${
        used ? "opacity-45" : ""
      }`}
    >
      {item.parentText && (
        <div className="mb-3 rounded-lg border border-white/5 bg-black/30 p-2 text-xs text-neutral-400">
          <button
            onClick={() => setShowParent((v) => !v)}
            className="mb-1 text-[10px] uppercase tracking-wide text-neutral-500 hover:text-neutral-300"
          >
            {showParent ? "hide" : "show"} your post
          </button>
          <p className={showParent ? "whitespace-pre-wrap" : "line-clamp-1"}>{item.parentText}</p>
        </div>
      )}

      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="truncate font-medium text-neutral-100">{tweet.author.name}</span>
            {tweet.author.isBlueVerified ? <VerifiedBadge /> : <NoCheckDot />}
            <span className="truncate text-sm text-neutral-500">@{tweet.author.userName}</span>
            <span className="text-sm text-neutral-600">·</span>
            <span className="text-sm text-neutral-500">{formatFollowers(tweet.author.followers)} followers</span>
            {accountAge && (
              <>
                <span className="text-sm text-neutral-600">·</span>
                <span title={tweet.author.createdAt} className="text-sm text-neutral-500">
                  {accountAge}
                </span>
              </>
            )}
            {lowSignal && (
              <Pill tone="amber" title="under 50 followers and no blue check">
                low signal
              </Pill>
            )}
            {followerCheckUnverified && (
              <span
                title="couldn't check whether they already follow you"
                className="ml-0.5 inline-block h-1.5 w-1.5 rounded-full bg-neutral-600"
              />
            )}
          </div>
          {item.lowValue && (
            <div className="mt-1">
              <Pill tone="violet">low value — one-word reply is fine</Pill>
            </div>
          )}
          {((item.matchedQueries && item.matchedQueries.length > 0) || item.alsoIn) && (
            <div className="mt-1 flex flex-wrap gap-1">
              {item.matchedQueries?.map((q) => (
                <Pill key={q}>{q}</Pill>
              ))}
              {item.alsoIn && (
                <Pill tone="violet" title="this post is in both feeds — pick an angle, reply once">
                  also in {item.alsoIn}
                </Pill>
              )}
            </div>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <AgeBadge createdAt={tweet.createdAt} large={emphasizeAge} />
          <a
            href={tweetUrl(tweet.author.userName, tweet.id)}
            target="_blank"
            rel="noreferrer"
            className="rounded-md border border-white/10 px-2 py-1 text-xs text-neutral-300 hover:border-white/25 hover:text-white"
          >
            Open on X ↗
          </a>
        </div>
      </div>

      <p className="mt-3 whitespace-pre-wrap text-[15px] leading-relaxed text-neutral-200">{tweet.text}</p>

      <div className="mt-4 space-y-2">
        {loading && <p className="text-sm text-neutral-500">drafting…</p>}

        {error && (
          <div className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-300">
            <p>{error}</p>
            {raw && <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap text-xs text-red-200/70">{raw}</pre>}
            <button onClick={() => void generate()} className="mt-2 text-xs underline">
              try again
            </button>
          </div>
        )}

        {candidates?.map((c, i) => (
          <div
            key={i}
            className={`rounded-lg border p-3 ${
              c.risk === "high" ? "border-amber-500/50 bg-amber-500/5" : "border-white/10 bg-black/20"
            }`}
          >
            <p className="whitespace-pre-wrap text-[15px] leading-relaxed text-neutral-100">{c.text}</p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <button
                onClick={() => void copy(c, i)}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                  copiedIdx === i
                    ? "bg-emerald-500/20 text-emerald-300"
                    : "bg-white/10 text-neutral-100 hover:bg-white/20"
                }`}
              >
                {copiedIdx === i ? "copied ✓" : "Copy"}
              </button>
              <SimilarityBadge similarity={c.similarity} flag={c.flag} />
              {c.route && <Pill>{c.route}</Pill>}
              {c.mentionsProduct && <Pill tone="violet">names Transpose</Pill>}
              {c.risk === "high" && <Pill tone="amber">high risk</Pill>}
              <span className="ml-auto font-mono text-[10px] text-neutral-600">{c.text.length} chars</span>
            </div>
          </div>
        ))}

        {candidates && candidates.length === 0 && !loading && !error && (
          <p className="text-sm text-neutral-500">no candidates came back.</p>
        )}
      </div>

      <div className="mt-3 flex items-center gap-3 text-xs">
        <button
          onClick={() => void generate()}
          disabled={loading}
          className={
            candidates || loading
              ? "text-neutral-500 hover:text-neutral-200 disabled:opacity-40"
              : "rounded-md bg-white/10 px-2.5 py-1 font-medium text-neutral-100 hover:bg-white/20"
          }
        >
          {candidates ? "regenerate" : "Draft replies"}
        </button>
        <button
          onClick={() => onDismiss(tweet.id)}
          className={
            used
              ? "rounded-md bg-white/10 px-2.5 py-1 font-medium text-neutral-100 hover:bg-white/20"
              : "text-neutral-600 hover:text-neutral-300"
          }
        >
          {used ? "Dismiss" : "skip"}
        </button>
        {regenerated && <span className="text-neutral-600">regenerated past a dupe</span>}
      </div>
    </div>
  );
}
