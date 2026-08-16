/**
 * lib/followers.ts drives its own pagination loop, and the stop-early rule is
 * the part that's easy to get wrong. Stubs localStorage and fetch.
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

let calls = 0;
let pages: string[][] = [];
(globalThis as any).fetch = async (_url: string, init: any) => {
  const { cursor } = JSON.parse(init.body);
  const idx = cursor ? Number(cursor) : 0;
  calls++;
  return {
    ok: true,
    json: async () => ({
      usernames: pages[idx] ?? [],
      hasNextPage: idx < pages.length - 1,
      nextCursor: String(idx + 1),
    }),
  };
};

const { getFollowerCache, syncFollowers, isStale, followerSet } = await import("../lib/followers.ts");

function seed(usernames: string[], syncedAt: number) {
  store.set("rg:followers", JSON.stringify({ usernames, syncedAt }));
}

console.log("full sync:");
store.clear();
calls = 0;
pages = [["aaa", "bbb"], ["ccc", "ddd"], ["eee"]];
let r = await syncFollowers(true);
check("walks every page", calls === 3, `calls=${calls}`);
check("collects all names", getFollowerCache().usernames.join(",") === "aaa,bbb,ccc,ddd,eee", getFollowerCache().usernames.join(","));
check("reports total", r.total === 5, String(r.total));
check("stamps syncedAt", getFollowerCache().syncedAt > 0);

console.log("incremental sync:");
// Two brand new followers on page 1, the rest already known.
store.clear();
seed(["ccc", "ddd", "eee"], Date.now() - 24 * 3600 * 1000);
calls = 0;
pages = [["new1", "new2", "ccc"], ["ddd", "eee"]];
r = await syncFollowers(false);
check("stops on the page containing a known name", calls === 1, `calls=${calls}`);
check("adds only the new names", r.added === 2, String(r.added));
check("keeps the old names", followerSet().has("eee"));
check("has the new names", followerSet().has("new1") && followerSet().has("new2"));

console.log("incremental with no overlap on page 1:");
store.clear();
seed(["old1"], Date.now() - 24 * 3600 * 1000);
calls = 0;
pages = [["n1", "n2"], ["n3", "old1"], ["never-reached"]];
r = await syncFollowers(false);
check("keeps paging until it recognises something", calls === 2, `calls=${calls}`);
check("never reads the page past the overlap", !followerSet().has("never-reached"));

console.log("empty cache:");
store.clear();
calls = 0;
pages = [["a"], ["b"], ["c"]];
r = await syncFollowers(false);
check("an empty cache can't stop early, so it walks on", calls === 3, `calls=${calls}`);

console.log("staleness:");
seed(["a"], Date.now());
check("fresh cache is not stale", !isStale());
seed(["a"], Date.now() - 13 * 3600 * 1000);
check("13h old cache is stale", isStale());
seed([], Date.now());
check("empty cache is always stale", isStale());

console.log("failure handling:");
store.clear();
seed(["keep-me"], 1);
(globalThis as any).fetch = async () => ({ ok: false, json: async () => ({ error: "402 out of credits" }) });
r = await syncFollowers(false);
check("reports the failure", !r.ok && r.error?.includes("402"), JSON.stringify(r));
check("does not wipe the existing cache", followerSet().has("keep-me"));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
