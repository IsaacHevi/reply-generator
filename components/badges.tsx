"use client";

import { ageBucket, relativeAge, tweetTimeMs } from "@/lib/time";

const AGE_STYLE: Record<string, string> = {
  fresh: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
  normal: "bg-white/5 text-neutral-300 border-white/10",
  stale: "bg-amber-500/15 text-amber-300 border-amber-500/30",
};

export function AgeBadge({ createdAt, large = false }: { createdAt: string; large?: boolean }) {
  const bucket = ageBucket(createdAt);
  return (
    <span
      title={createdAt}
      className={`inline-flex items-center rounded-md border font-mono tabular-nums ${AGE_STYLE[bucket]} ${
        large ? "px-2.5 py-1 text-base font-semibold" : "px-1.5 py-0.5 text-xs"
      }`}
    >
      {relativeAge(createdAt)}
    </span>
  );
}

export function SimilarityBadge({ similarity, flag }: { similarity?: number; flag?: string }) {
  if (similarity === undefined) return null;
  const similar = flag === "similar";
  return (
    <span
      title={similar ? "too close to something you already sent" : "reads as new"}
      className={`inline-flex items-center rounded px-1.5 py-0.5 font-mono text-[10px] ${
        similar ? "bg-amber-500/15 text-amber-300" : "bg-emerald-500/15 text-emerald-300"
      }`}
    >
      sim {similarity.toFixed(2)}
    </span>
  );
}

export function VerifiedBadge() {
  return (
    <svg viewBox="0 0 24 24" aria-label="verified" className="h-4 w-4 shrink-0 fill-sky-400">
      <path d="M22.25 12c0-1.43-.88-2.67-2.19-3.34.46-1.39.2-2.9-.81-3.91s-2.52-1.27-3.91-.81C14.67 2.63 13.43 1.75 12 1.75s-2.67.88-3.34 2.19c-1.39-.46-2.9-.2-3.91.81s-1.27 2.52-.81 3.91C2.63 9.33 1.75 10.57 1.75 12s.88 2.67 2.19 3.34c-.46 1.39-.2 2.9.81 3.91s2.52 1.27 3.91.81c.67 1.31 1.91 2.19 3.34 2.19s2.67-.88 3.34-2.19c1.39.46 2.9.2 3.91-.81s1.27-2.52.81-3.91c1.31-.67 2.19-1.91 2.19-3.34zm-11.71 4.2L6.8 12.46l1.41-1.42 2.26 2.26 4.8-5.23 1.47 1.36-6.2 6.77z" />
    </svg>
  );
}

/** Stands where the blue check would be, so "no badge" reads as a fact, not an omission. */
export function NoCheckDot() {
  return (
    <span
      title="no blue check"
      aria-label="not verified"
      className="inline-block h-3 w-3 shrink-0 rounded-full border border-neutral-600"
    />
  );
}

export function Pill({
  children,
  tone = "neutral",
  title,
}: {
  children: React.ReactNode;
  tone?: "neutral" | "violet" | "amber";
  title?: string;
}) {
  const styles = {
    neutral: "bg-white/5 text-neutral-400",
    violet: "bg-violet-500/15 text-violet-300",
    amber: "bg-amber-500/15 text-amber-300",
  }[tone];
  return (
    <span title={title} className={`inline-flex items-center rounded px-1.5 py-0.5 text-[10px] ${styles}`}>
      {children}
    </span>
  );
}

export function formatFollowers(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(n >= 10_000 ? 0 : 1)}K`;
  return String(n);
}

/**
 * Age for young accounts, join month for settled ones — a three-week-old account
 * is the thing worth spotting. Null when the endpoint didn't return a date.
 */
export function formatAccountAge(createdAt?: string): string | null {
  const t = tweetTimeMs(createdAt ?? "");
  if (!t) return null;
  const days = Math.floor((Date.now() - t) / 86_400_000);
  if (days < 0) return null;
  if (days < 90) return `${days}d old`;
  return `joined ${new Date(t).toLocaleDateString("en-US", { month: "short", year: "numeric" })}`;
}
