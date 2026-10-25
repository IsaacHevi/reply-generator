#!/usr/bin/env node

// ═══════════════════════════════════════════════════════════
//  EDIT THIS PART. Then save the file and run it. sflorimm, DanielSmidstrup, 
// ═══════════════════════════════════════════════════════════

const CONFIG = {

  // Your TwitterAPI.io key. Paste it between the quotes.
  API_KEY: "new1_fc06bbae3ea542aeb08f002607800102",

  // Which account to analyse. No @ sign.
  USERNAME: "fidexcode",

  // How many posts to keep.
  TOP: 100,

  // Date range. Format: "YYYY-MM-DD"
  // Leave as "" for no limit.
  FROM_DATE: "2026-01-01",
  TO_DATE: "",

  // What counts as "top". Pick ONE:
  //   "ratio"      views per 1,000 followers  ← best for research
  //   "views"      raw view count
  //   "likes"      raw likes
  //   "replies"    most replies
  //   "engagement" likes + replies + reposts + quotes + bookmarks
  SORT_BY: "ratio",

  // Skip low-performing posts before downloading them.
  // Saves money on big accounts. Set to 0 to keep everything.
  MIN_LIKES: 0,

  // true  = include their replies to other people
  // false = original posts only
  INCLUDE_REPLIES: false,

  // Name of the file that gets created.
  OUTPUT_FILE: "fidexcode-top-posts.md",

};

// ═══════════════════════════════════════════════════════════
//  Don't edit below here.
// ═══════════════════════════════════════════════════════════

const fs = require("fs");
const API = "https://api.twitterapi.io/twitter/tweet/advanced_search";
const sleep = ms => new Promise(r => setTimeout(r, ms));

function buildQuery(c) {
  const p = [`from:${c.USERNAME.replace(/^@/, "")}`];
  if (c.FROM_DATE) p.push(`since:${c.FROM_DATE}`);
  if (c.TO_DATE) p.push(`until:${c.TO_DATE}`);
  if (c.MIN_LIKES > 0) p.push(`min_faves:${c.MIN_LIKES}`);
  if (!c.INCLUDE_REPLIES) p.push("-filter:replies");
  return p.join(" ");
}

async function fetchPage(query, cursor) {
  const url = new URL(API);
  url.searchParams.set("query", query);
  url.searchParams.set("queryType", "Latest");
  if (cursor) url.searchParams.set("cursor", cursor);

  const res = await fetch(url, { headers: { "X-API-Key": CONFIG.API_KEY } });

  if (res.status === 401 || res.status === 403) {
    console.error("\n✗ Your API key was rejected. Check API_KEY at the top of this file.");
    process.exit(1);
  }
  if (res.status === 429) { await sleep(5000); return fetchPage(query, cursor); }
  if (!res.ok) {
    console.error(`\n✗ Server error ${res.status}: ${(await res.text()).slice(0, 200)}`);
    process.exit(1);
  }
  return res.json();
}

const num = v => typeof v === "number" ? v
  : parseInt(String(v ?? "").replace(/[^\d]/g, ""), 10) || 0;

const pick = (o, ...keys) => {
  for (const k of keys) if (o && o[k] !== undefined && o[k] !== null) return o[k];
  return 0;
};

function normalize(t) {
  const a = t.author || t.user || {};
  const views     = num(pick(t, "viewCount", "view_count", "views"));
  const likes     = num(pick(t, "likeCount", "like_count", "favorite_count"));
  const replies   = num(pick(t, "replyCount", "reply_count"));
  const reposts   = num(pick(t, "retweetCount", "retweet_count"));
  const quotes    = num(pick(t, "quoteCount", "quote_count"));
  const bookmarks = num(pick(t, "bookmarkCount", "bookmark_count"));
  const followers = num(pick(a, "followers", "followersCount", "followers_count"));
  const handle    = pick(a, "userName", "username", "screen_name") || CONFIG.USERNAME;
  const id        = pick(t, "id", "id_str", "tweetId");

  return {
    date: String(pick(t, "createdAt", "created_at", "date") || "").slice(0, 16),
    views, likes, replies, reposts, quotes, bookmarks,
    engagement: likes + replies + reposts + quotes + bookmarks,
    ratio: followers ? +(views / followers * 1000).toFixed(1) : 0,
    text: String(pick(t, "text", "full_text") || "").replace(/\s+/g, " ").trim(),
    url: pick(t, "url", "twitterUrl") || (id ? `https://x.com/${handle}/status/${id}` : ""),
  };
}

const fmt = n => n >= 1e6 ? (n / 1e6).toFixed(1) + "M"
              : n >= 1e3 ? (n / 1e3).toFixed(1) + "K" : String(n);

function writeMarkdown(rows, c, totalFetched) {
  const labels = {
    ratio: "views per 1,000 followers", views: "views", likes: "likes",
    replies: "replies", engagement: "total engagement",
  };
  const range = c.FROM_DATE || c.TO_DATE
    ? `${c.FROM_DATE || "the beginning"} → ${c.TO_DATE || "today"}`
    : "all time";

  let md = `# Top ${rows.length} posts — @${c.USERNAME}\n\n`;
  md += `**Ranked by:** ${labels[c.SORT_BY] || c.SORT_BY}  \n`;
  md += `**Date range:** ${range}  \n`;
  md += `**Posts scanned:** ${totalFetched}  \n`;
  md += `**Generated:** ${new Date().toISOString().slice(0, 10)}\n\n---\n\n`;

  md += `| # | Views | Likes | Replies | Per 1k | Date | Post |\n`;
  md += `|---|-------|-------|---------|--------|------|------|\n`;
  rows.forEach((r, i) => {
    md += `| ${i + 1} | ${fmt(r.views)} | ${fmt(r.likes)} | ${fmt(r.replies)} `
        + `| ${r.ratio} | ${r.date.slice(0, 10)} | [link](${r.url}) |\n`;
  });

  md += `\n---\n\n## Full text\n\n`;
  rows.forEach((r, i) => {
    md += `### ${i + 1}. ${fmt(r.views)} views · ${fmt(r.likes)} likes · ${r.ratio} per 1k\n\n`;
    md += `${r.text}\n\n`;
    md += `<sub>${r.date} · [open on X](${r.url})</sub>\n\n`;
  });

  fs.writeFileSync(c.OUTPUT_FILE, md);
}

(async () => {
  if (CONFIG.API_KEY === "paste_your_key_here" || !CONFIG.API_KEY) {
    console.error("✗ Add your TwitterAPI.io key to API_KEY at the top of this file.");
    process.exit(1);
  }

  const query = buildQuery(CONFIG);
  console.log(`Searching: ${query}\n`);

  const rows = [];
  let cursor = null;

  for (let page = 0; page < 40; page++) {
    const data = await fetchPage(query, cursor);
    const batch = data.tweets || data.data || [];
    if (!batch.length) break;

    rows.push(...batch.map(normalize));
    process.stdout.write(`\rFetched ${rows.length} posts…`);

    cursor = data.next_cursor || data.cursor || null;
    if (!(data.has_next_page ?? Boolean(cursor)) || !cursor) break;
    await sleep(300);
  }
  console.log("");

  if (!rows.length) {
    console.error("\n✗ No posts found. Try widening the dates or setting MIN_LIKES to 0.");
    process.exit(0);
  }

  if (CONFIG.SORT_BY === "ratio" && !rows.some(r => r.ratio)) {
    console.log("! No follower data returned — falling back to sorting by views.");
    CONFIG.SORT_BY = "views";
  }
  if (CONFIG.SORT_BY === "views" && !rows.some(r => r.views)) {
    console.log("! No view counts returned — falling back to sorting by likes.");
    CONFIG.SORT_BY = "likes";
  }

  rows.sort((a, b) => b[CONFIG.SORT_BY] - a[CONFIG.SORT_BY]);
  const top = rows.slice(0, CONFIG.TOP);

  writeMarkdown(top, CONFIG, rows.length);
  console.log(`\n✓ Done. Wrote ${top.length} posts to ${CONFIG.OUTPUT_FILE}`);
})();