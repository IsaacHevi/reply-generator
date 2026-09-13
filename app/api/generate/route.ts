import { NextResponse } from "next/server";
import { generateArray } from "@/lib/anthropic";
import {
  AISEARCH_SYSTEM,
  CONNECT_SYSTEM,
  REPLIES_SYSTEM,
  REPLIES_SYSTEM_LOW_VALUE,
  WATCHLIST_SYSTEM,
  aisearchUser,
  connectUser,
  repliesUser,
  watchlistUser,
} from "@/lib/prompts";
import {
  HISTORY_DEPTH,
  PROMPT_HISTORY_DEPTH,
  annotate,
  negativesBlock,
  scoreAll,
} from "@/lib/dedupe";
import type { Candidate, FeedItem, TabId } from "@/lib/types";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

interface RawCandidate {
  text?: unknown;
  mentionsProduct?: unknown;
  risk?: unknown;
  route?: unknown;
}

function clean(items: RawCandidate[]): Candidate[] {
  return items
    .filter((c) => c && typeof c.text === "string" && (c.text as string).trim())
    .map((c) => ({
      text: (c.text as string).trim(),
      mentionsProduct: typeof c.mentionsProduct === "boolean" ? c.mentionsProduct : undefined,
      risk: c.risk === "high" ? ("high" as const) : c.risk === "low" ? ("low" as const) : undefined,
      route: typeof c.route === "string" ? c.route : undefined,
    }));
}

function promptFor(tab: TabId, item: FeedItem, history: string[]) {
  switch (tab) {
    case "connect":
      return { system: CONNECT_SYSTEM, user: connectUser(item, history) };
    case "aisearch":
      return { system: AISEARCH_SYSTEM, user: aisearchUser(item, history) };
    case "replies":
      return {
        system: item.lowValue ? REPLIES_SYSTEM_LOW_VALUE : REPLIES_SYSTEM,
        user: repliesUser(item, history),
      };
    case "watchlist":
      return { system: WATCHLIST_SYSTEM, user: watchlistUser(item, history) };
  }
}

export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({}));
    const tab = body?.tab as TabId;
    const item = body?.item as FeedItem;
    if (!tab || !item?.tweet?.text) {
      return NextResponse.json({ error: "tab and item are required" }, { status: 400 });
    }

    const history: string[] = Array.isArray(body?.history)
      ? body.history.filter((h: unknown) => typeof h === "string").slice(0, HISTORY_DEPTH)
      : [];
    const promptHistory = history.slice(0, PROMPT_HISTORY_DEPTH);

    const { system, user } = promptFor(tab, item, promptHistory);

    const first = await generateArray<RawCandidate>(system, user);
    if (first.error && !first.items.length) {
      return NextResponse.json(
        { error: `generation failed: ${first.error}`, raw: first.raw },
        { status: 502 },
      );
    }

    let candidates = clean(first.items);

    // One regeneration pass, with the too-close candidates named as negatives.
    const scored = scoreAll(candidates, history);
    const rejected = scored.filter((s) => s.verdict.rejected).map((s) => s.candidate.text);

    if (rejected.length) {
      const retry = await generateArray<RawCandidate>(system, user + negativesBlock(rejected));
      const retried = clean(retry.items);
      if (retried.length) {
        const keep = scored.filter((s) => !s.verdict.rejected).map((s) => s.candidate);
        const retriedScored = scoreAll(retried, history);
        const fresh = retriedScored.filter((s) => !s.verdict.rejected).map((s) => s.candidate);
        // Anything still too close is shown flagged, not dropped. I decide.
        const stillClose = retriedScored.filter((s) => s.verdict.rejected).map((s) => s.candidate);
        candidates = [...keep, ...fresh, ...stillClose].slice(0, Math.max(candidates.length, retried.length));
      }
    }

    return NextResponse.json({
      candidates: annotate(candidates, history),
      regenerated: rejected.length > 0,
    });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
