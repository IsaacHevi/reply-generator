import { checkCandidate, fingerprint, jaccard } from "../lib/dedupe.ts";
import { stripFences } from "../lib/anthropic.ts";
import { relativeAge, ageBucket, withinHours } from "../lib/time.ts";
import { extractListId } from "../lib/lists.ts";

let pass = 0;
let fail = 0;
function check(name: string, cond: boolean, extra = "") {
  if (cond) { pass++; console.log(`  ok   ${name}`); }
  else { fail++; console.log(`  FAIL ${name} ${extra}`); }
}

const history = [
  "solo dev here, building a tool that turns linkedin posts into tweets. always down to connect",
  "same boat. shipping micro saas alone and marketing is the hard part",
  "indie hacking and building in public, that's my lane",
];

console.log("dedupe:");
// near-duplicate of history[0]
const dupe = "solo dev here, building a tool that turns linkedin posts into tweets. down to connect";
const v1 = checkCandidate(dupe, history);
check("near-duplicate is rejected", v1.rejected, JSON.stringify(v1));
check("near-duplicate scores high", v1.similarity > 0.5, String(v1.similarity));

// same opening, different body
const sameOpen = "solo dev here. mostly writing rust these days and arguing about pricing";
const v2 = checkCandidate(sameOpen, history);
check("matching first three words is rejected", v2.rejected && v2.reason === "opening", JSON.stringify(v2));

// genuinely different
const fresh = "pricing was the thing that broke me. took four rewrites before anyone paid";
const v3 = checkCandidate(fresh, history);
check("distinct candidate passes", !v3.rejected, JSON.stringify(v3));
check("distinct candidate scores low", v3.similarity <= 0.5, String(v3.similarity));

check("empty history never rejects", !checkCandidate(dupe, []).rejected);
check("jaccard of identical sets is 1", jaccard(fingerprint("a b c d"), fingerprint("a b c d")) === 1);
check("short text falls back to unigrams", fingerprint("hey there").size > 0);

console.log("anthropic:");
check("strips json fences", stripFences('```json\n[{"text":"hi"}]\n```') === '[{"text":"hi"}]');
check("strips bare fences", stripFences('```\n[1,2]\n```') === "[1,2]");
check("extracts array from prose", stripFences('Here you go:\n[{"text":"hi"}]\nHope that helps') === '[{"text":"hi"}]');
check("passes through clean json", stripFences('[1]') === "[1]");

console.log("time:");
const mins14 = new Date(Date.now() - 14 * 60_000).toISOString();
const hrs3 = new Date(Date.now() - 3 * 3600_000).toISOString();
const hrs11 = new Date(Date.now() - 11 * 3600_000).toISOString();
check("14m ago", relativeAge(mins14) === "14m", relativeAge(mins14));
check("3h ago", relativeAge(hrs3) === "3h", relativeAge(hrs3));
check("under 1h is fresh", ageBucket(mins14) === "fresh");
check("3h is normal", ageBucket(hrs3) === "normal");
check("11h is stale", ageBucket(hrs11) === "stale");
check("11h is outside a 6h window", !withinHours(hrs11, 6));
check("3h is inside a 12h window", withinHours(hrs3, 12));
check("twitter date format parses", relativeAge("Wed Aug 13 09:12:44 +0000 2025") !== "?");
check("garbage date is dropped by window filter", !withinHours("not a date", 24));

console.log("lists:");
check("extracts id from url", extractListId("https://x.com/i/lists/2080965491783250357") === "2080965491783250357");
check("extracts id with query string", extractListId("https://x.com/i/lists/2080965491783250357?s=20") === "2080965491783250357");
check("rejects a url with no id", extractListId("https://x.com/i/lists/") === null);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
