"use client";

import Feed from "./Feed";
import type { ConnectProfile } from "@/lib/connect-profiles";

/**
 * Tab 1 and the AI Search tab, from one config. Everything the connect feed
 * does — the follower cache check, the 24h window, one-post-per-author, the
 * dedupe engine, the feed cap, the daily counter, the funnel log — lives in
 * Feed and the connect route and is inherited by every profile.
 *
 * The only things that differ are in lib/connect-profiles.ts.
 */
export default function ConnectTab({ profile }: { profile: ConnectProfile }) {
  return (
    <Feed
      tab={profile.tab}
      endpoint={`/api/feed/connect?profile=${profile.id}`}
      // Dismissed ids, history and the daily counter are all keyed off the tab
      // id, so the two profiles never read each other's.
      scope={profile.tab}
      connectProfile={profile}
      useFollowerCache
      useQuerySet
      dailyTarget={profile.dailyTarget}
      emptyText={profile.emptyText}
    />
  );
}
