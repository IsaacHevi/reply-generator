import { PROFILES, PROFILE_LIST, allQueries, otherProfile, profileById } from "../lib/connect-profiles.ts";
import { CONNECT_QUERIES, NICHE_TOKENS, activeQueries, hasNicheToken } from "../lib/queries.ts";

let pass = 0;
let fail = 0;
function check(name: string, cond: boolean, extra = "") {
  if (cond) { pass++; console.log(`  ok   ${name}`); }
  else { fail++; console.log(`  FAIL ${name} ${extra}`); }
}

console.log("tab 1 is untouched:");
check("saas runs exactly the existing query array", PROFILES.saas.queries === CONNECT_QUERIES);
check("saas gate is exactly the existing token list", PROFILES.saas.nicheTokens === NICHE_TOKENS);
check("saas tab id is still 'connect'", PROFILES.saas.tab === "connect");
check("saas feed cap is still 40", PROFILES.saas.feedCap === 40);
check(
  "the new marketing tokens did NOT widen tab 1's gate",
  !hasNicheToken("let's connect — SEO, marketing, growth", PROFILES.saas.nicheTokens),
);
check(
  "a marketing post that names no dev niche is still off-niche for tab 1",
  !hasNicheToken("looking to connect with content marketers", NICHE_TOKENS),
);

console.log("ai search profile:");
check("ai search gate accepts SEO", hasNicheToken(`"let's connect" if you do SEO`, PROFILES.aisearch.nicheTokens));
check("ai search gate accepts programmatic seo", hasNicheToken("we run programmatic SEO", PROFILES.aisearch.nicheTokens));
check("ai search gate still inherits the saas tokens", hasNicheToken("building in public", PROFILES.aisearch.nicheTokens));
check("ai search gate still rejects a crypto follow train", !hasNicheToken("gm drop your wallet 🚀 retweet", PROFILES.aisearch.nicheTokens));
check("three measured queries are ungated", PROFILES.aisearch.queries.filter((q) => !q.nicheGate).length === 3);
check("nine queries in total", PROFILES.aisearch.queries.length === 9);
check("every ai query is enabled so it accumulates data", PROFILES.aisearch.queries.every((q) => q.enabled));

const DEAD = ["AEO", "AI visibility", "LLM SEO", `"AI search"`, "SEO marketers", "GEO"];
for (const phrase of DEAD) {
  check(
    `zero-volume query stays out: ${phrase}`,
    !PROFILES.aisearch.queries.some((q) => q.phrase.includes(phrase)),
  );
}

console.log("ids and lookup:");
const ids = allQueries().map((q) => q.id);
check("no id collides across the two profiles", new Set(ids).size === ids.length);
check("ai ids are all prefixed", PROFILES.aisearch.queries.every((q) => q.id.startsWith("ai-")));
check("profileById falls back to saas", profileById("nonsense").id === "saas");
check("otherProfile flips both ways", otherProfile("saas").id === "aisearch" && otherProfile("aisearch").id === "saas");
check("both profiles are listed", PROFILE_LIST.length === 2);

console.log("the off-list is shared but scoped by profile:");
check(
  "disabling an ai query leaves tab 1 alone",
  activeQueries(["ai-lc-seo"], PROFILES.saas.queries).length === CONNECT_QUERIES.length,
);
check(
  "disabling an ai query removes it from ai search",
  activeQueries(["ai-lc-seo"], PROFILES.aisearch.queries).length === PROFILES.aisearch.queries.length - 1,
);
check(
  "disabling a tab 1 query leaves ai search alone",
  activeQueries(["lc-saas"], PROFILES.aisearch.queries).length === PROFILES.aisearch.queries.length,
);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
