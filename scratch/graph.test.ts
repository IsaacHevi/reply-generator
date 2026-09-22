/**
 * lib/graph.ts: the inactive rule, snapshot pruning, drift, the set difference,
 * and the three syncs' page-walking. Stubs localStorage and fetch.
 */

let pass = 0;
let fail = 0;
function check(name: string, cond: boolean, extra = "") {
  if (cond) { pass++; console.log(`  ok   ${name}`); }
  else { fail++; console.log(`  FAIL ${name} ${extra}`); }
}

const store = new Map<string, string>();
(globalThis as any).window = {
  localStorage: {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
  },
};

const user = (id: string, statusesCount = 10, followers = 100) => ({
  id, userName: `u${id}`, name: `User ${id}`, followers, statusesCount,
});

// Pages served newest first, like X. `followings` / `followers` are arrays of pages.
let followings: ReturnType<typeof user>[][] = [];
let followers: ReturnType<typeof user>[][] = [];
let reported = { followers: 0, following: 0 };
const calls: string[] = [];

(globalThis as any).fetch = async (url: string, init: any) => {
  const body = JSON.parse(init.body ?? "{}");
  const idx = body.cursor ? Number(body.cursor) : 0;
  const json = (data: unknown) => ({ ok: true, json: async () => data });
  if (url === "/api/follows/info") { calls.push("info"); return json(reported); }
  if (url === "/api/follows/page") {
    calls.push(`followings:${idx}`);
    return json({ users: followings[idx] ?? [], hasNextPage: idx < followings.length - 1, nextCursor: String(idx + 1) });
  }
  if (url === "/api/followers") {
    calls.push(`followers:${idx}`);
    const page = followers[idx] ?? [];
    return json({
      usernames: page.map((u) => u.userName.toLowerCase()),
      ids: page.map((u) => u.id),
      hasNextPage: idx < followers.length - 1,
      nextCursor: String(idx + 1),
    });
  }
  throw new Error(`unexpected ${url}`);
};

const g = await import("../lib/graph.ts");
const DAY = 24 * 3600 * 1000;

console.log("inactive rule:");
const t0 = Date.parse("2026-09-01T00:00:00Z");
check("one snapshot is unknown", g.activeness([{ c: 5, at: t0 }]).status === "unknown");
check("13 days apart is unknown", g.activeness([{ c: 5, at: t0 }, { c: 5, at: t0 + 13 * DAY }]).status === "unknown");
const inact = g.activeness([{ c: 5, at: t0 }, { c: 5, at: t0 + 14 * DAY }]);
check("equal across 14 days is inactive", inact.status === "inactive" && (inact as any).since === t0);
check("any increase is active", g.activeness([{ c: 5, at: t0 }, { c: 6, at: t0 + 14 * DAY }]).status === "active");
check("a decrease is active too", g.activeness([{ c: 5, at: t0 }, { c: 4, at: t0 + 20 * DAY }]).status === "active");
check(
  "compares against the newest snapshot 14+ days older, not the oldest",
  g.activeness([{ c: 1, at: t0 }, { c: 5, at: t0 + 7 * DAY }, { c: 5, at: t0 + 21 * DAY }]).status === "inactive",
);

console.log("pruning:");
const now = t0 + 60 * DAY;
const snaps = [0, 10, 20, 35, 40, 50, 55, 60].map((d) => ({ c: d, at: t0 + d * DAY }));
const kept = g.pruneSnapshots(snaps, now).map((s) => (s.at - t0) / DAY);
check("keeps the latest, the anchor and what's between", JSON.stringify(kept) === "[40,50,55,60]", JSON.stringify(kept));
check("the anchor survives pruning", g.anchorSnapshot(g.pruneSnapshots(snaps, now))?.at === t0 + 40 * DAY);
const young = [0, 7].map((d) => ({ c: 1, at: now - 7 * DAY + d * DAY }));
check("no anchor yet: keeps the recent ones", g.pruneSnapshots(young, now).length === 2);

console.log("drift:");
check("no check yet is null", g.driftDelta({ offset: null, reported: null }, { followers: 5, following: 5 }) === null);
const d = g.driftDelta(
  { offset: { followers: 2, following: 0 }, reported: { followers: 99, following: 50, at: 0 } },
  { followers: 100, following: 50 },
);
check("measures against the full-sync zero point", d?.followers === -3 && d?.following === 0, JSON.stringify(d));

console.log("incremental on an empty cache:");
let r = await g.incrementalFollowings();
check("refuses rather than silently walking every page", !r.ok && r.calls === 0 && calls.length === 0);

console.log("full sync:");
followings = [[user("5"), user("4")], [user("3"), user("2"), user("1")]];
followers = [[user("4"), user("9")], [user("2")]];
reported = { followers: 4, following: 6 }; // one protected follower, one protected following
r = await g.fullSync();
check("ok", r.ok, JSON.stringify(r));
check("costs every page of both lists plus info", r.calls === 5 && calls.join() === "followings:0,followings:1,followers:0,followers:1,info", calls.join());
let cache = g.getFollowings();
check("keeps X's newest-first order", cache.order.join() === "5,4,3,2,1");
check("snapshots every account", Object.keys(g.getActivity()).length === 5);
check("records the drift zero point", g.getDrift().offset?.followers === 1 && g.getDrift().offset?.following === 1);
check("no drift right after a full sync", g.driftDelta(g.getDrift(), { followers: 3, following: 5 })?.followers === 0);
const baseline = cache.baselineAt;
check("pre-tracking accounts get no follow date", g.allFollowing().every((row) => row.followedApprox === undefined));

console.log("views:");
let nfb = g.notFollowingBack();
check("set difference", nfb.rows.map((x) => x.id).join() === "5,3,1", nfb.rows.map((x) => x.id).join());
check("header counts", nfb.following === 5 && nfb.followBack === 2 && nfb.dont === 3);
check("position 1 is the first account followed", g.allFollowing().find((x) => x.id === "1")?.position === 1);
g.markUnfollowed("3");
g.setKept("5", true);
nfb = g.notFollowingBack();
check("I unfollowed hides it", !nfb.rows.some((x) => x.id === "3") && !nfb.kept.some((x) => x.id === "3"));
check("Keep moves it to the kept section", nfb.kept.map((x) => x.id).join() === "5" && nfb.rows.map((x) => x.id).join() === "1");

console.log("incremental:");
calls.length = 0;
followings = [[user("7"), user("6"), user("5")], [user("4"), user("3")]];
await new Promise((res) => setTimeout(res, 2));
r = await g.incrementalFollowings();
check("stops at the first page with a known id", r.ok && r.calls === 1 && r.newFollowing === 2, JSON.stringify(r));
cache = g.getFollowings();
check("prepends the new ids", cache.order.join() === "7,6,5,4,3,2,1");
check("new follows get an approximate date", g.allFollowing().find((x) => x.id === "7")?.followedApprox !== undefined);
check("baseline is unchanged", cache.baselineAt === baseline);

console.log("full sync again, after unfollows and a relabel:");
calls.length = 0;
followings = [[user("7", 11), user("6"), user("5"), user("4"), user("1")]]; // 3 and 2 gone
followers = [[user("4"), user("9")]];
reported = { followers: 3, following: 6 };
const seen7 = g.getFollowings().users["7"].firstSeenAt;
r = await g.fullSync();
cache = g.getFollowings();
check("drops the unfollowed", cache.order.join() === "7,6,5,4,1" && r.removedFollowing === 2, JSON.stringify(r));
check("preserves firstSeenAt", cache.users["7"].firstSeenAt === seen7);
check("refreshes counts", cache.users["7"].statusesCount === 11);
check("confirmed unfollows leave the hidden list", !g.getHidden().has("3"));
check("activity for dropped accounts is pruned", !("3" in g.getActivity()));

console.log("partial failure:");
const before = store.get("rg:graph:followings");
followings = [[user("8")], [user("7")]];
const realFetch = (globalThis as any).fetch;
(globalThis as any).fetch = async (url: string, init: any) => {
  if (url === "/api/follows/page" && JSON.parse(init.body).cursor) {
    return { ok: false, json: async () => ({ error: "402 out of credits" }) };
  }
  return realFetch(url, init);
};
r = await g.fullSync();
check("reports the failure", !r.ok && r.error?.includes("402"), JSON.stringify(r));
check("leaves the cache untouched", store.get("rg:graph:followings") === before);
(globalThis as any).fetch = realFetch;

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
