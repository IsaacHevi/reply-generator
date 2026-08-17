import {
  CONNECT_QUERIES,
  activeQueries,
  hasNicheToken,
  isLowSignal,
  mergeQueryResults,
  newestPerAuthor,
  passesNicheGate,
} from "../lib/queries.ts";
import type { ConnectQuery } from "../lib/queries.ts";
import type { Tweet } from "../lib/types.ts";

let pass = 0;
let fail = 0;
function check(name: string, cond: boolean, extra = "") {
  if (cond) { pass++; console.log(`  ok   ${name}`); }
  else { fail++; console.log(`  FAIL ${name} ${extra}`); }
}

const q = (id: string, nicheGate: boolean): ConnectQuery => ({ id, phrase: id, nicheGate, enabled: true });

function tweet(id: string, text: string, userName = "someone", minutesAgo = 0): Tweet {
  return {
    id,
    text,
    createdAt: new Date(Date.now() - minutesAgo * 60_000).toISOString(),
    author: { userName, name: userName, followers: 500, isBlueVerified: true, description: "" },
  };
}

console.log("niche gate:");
check("plain saas mention passes", hasNicheToken("drop your project — I build SaaS"));
check("case is ignored", hasNicheToken("BUILDING IN PUBLIC over here"));
check("crypto follow-train fails", !hasNicheToken("drop your project 🚀 gm to the moon, retweet for retweet"));
check("empty text fails", !hasNicheToken(""));

console.log("query set:");
check("all queries on by default", activeQueries().length === CONNECT_QUERIES.length);
check("disabling removes one", activeQueries(["lc-saas"]).length === CONNECT_QUERIES.length - 1);
check("disabled id is gone", !activeQueries(["lc-saas"]).some((x) => x.id === "lc-saas"));
check("unknown disabled id is harmless", activeQueries(["nope"]).length === CONNECT_QUERIES.length);
check("every query id is unique", new Set(CONNECT_QUERIES.map((x) => x.id)).size === CONNECT_QUERIES.length);

console.log("merge:");
const shared = tweet("1", "let's connect, I'm in SaaS");
const merged = mergeQueryResults([
  { query: q("a", false), tweets: [shared] },
  { query: q("b", false), tweets: [shared, tweet("2", "let's connect")] },
]);
check("same post appears once", merged.length === 2, String(merged.length));
check("both queries are credited", merged[0].matchedQueries.join(",") === "a,b", merged[0].matchedQueries.join(","));
check("second post keeps its one query", merged[1].matchedQueries.join(",") === "b");

const gated = mergeQueryResults([
  { query: q("gated", true), tweets: [tweet("3", "drop your project 🚀 gm"), tweet("4", "drop your project, I ship SaaS")] },
]);
check("gate drops the off-niche post", !gated.some((m) => m.tweet.id === "3"), JSON.stringify(gated.map((m) => m.tweet.id)));
check("gate keeps the on-niche post", gated.some((m) => m.tweet.id === "4"));

const offNiche = tweet("5", "drop your project 🚀 gm");
const mixed = mergeQueryResults([
  { query: q("gated", true), tweets: [offNiche] },
  { query: q("open", false), tweets: [offNiche] },
]);
check("an ungated query can still claim a post the gate rejected", mixed.length === 1 && mixed[0].matchedQueries.join(",") === "open", JSON.stringify(mixed.map((m) => m.matchedQueries)));

const withRejects = mergeQueryResults(
  [{ query: q("gated", true), tweets: [tweet("3", "drop your project 🚀 gm"), tweet("4", "drop your project, I ship SaaS")] }],
  { keepGateRejects: true },
);
check("keepGateRejects keeps the rejected post", withRejects.length === 2, String(withRejects.length));
check("the rejected post is the one with no queries", !passesNicheGate(withRejects.find((m) => m.tweet.id === "3")!));
check("the on-niche post still passes", passesNicheGate(withRejects.find((m) => m.tweet.id === "4")!));
check("filtering by the gate matches the default merge", withRejects.filter(passesNicheGate).length === gated.length);

console.log("one per author:");
const spam = newestPerAuthor([
  { tweet: tweet("6", "old", "spammer", 300), matchedQueries: ["a"] },
  { tweet: tweet("7", "new", "spammer", 5), matchedQueries: ["a"] },
  { tweet: tweet("8", "other", "someone-else", 60), matchedQueries: ["a"] },
]);
check("one entry per author", spam.length === 2, String(spam.length));
check("the newest post wins", spam.some((m) => m.tweet.id === "7") && !spam.some((m) => m.tweet.id === "6"));
check("handle casing doesn't split an author", newestPerAuthor([
  { tweet: tweet("9", "a", "Spammer", 10), matchedQueries: ["a"] },
  { tweet: tweet("10", "b", "spammer", 5), matchedQueries: ["a"] },
]).length === 1);

console.log("low signal tag:");
check("no check and few followers is low signal", isLowSignal({ followers: 12, isBlueVerified: false }));
check("a blue check is never low signal", !isLowSignal({ followers: 3, isBlueVerified: true }));
check("50+ followers is never low signal", !isLowSignal({ followers: 50, isBlueVerified: false }));
check("49 followers and no check is low signal", isLowSignal({ followers: 49, isBlueVerified: false }));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
