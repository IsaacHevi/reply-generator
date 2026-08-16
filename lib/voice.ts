export const VOICE_RULES = `VOICE (applies to every candidate, no exceptions):
- lowercase where it reads naturally. not forced-all-lowercase, but never Title Case Sentences.
- short. punchy. usually one or two lines.
- no hashtags, ever.
- no em-dashes. no "in today's landscape", no "game-changer", no "let's dive in", no "the reality is".
- no emoji unless the parent post is heavily emoji'd, and then at most one.
- never start with "Great point" / "This is so true" / "Absolutely".
- write like a person typing fast on a laptop, not like a brand account.`;

/** Appended to every system prompt so the model always returns parseable output. */
export const JSON_ONLY = `OUTPUT FORMAT:
Return a JSON array and nothing else. No prose before or after it, no markdown code fences.`;

export function doNotReuseBlock(recent: string[]): string {
  if (!recent.length) return "";
  const lines = recent.map((r) => `- ${r.replace(/\s+/g, " ").trim()}`).join("\n");
  return `\n\nDO-NOT-REUSE. These are shapes he has already used. Do not repeat their openings, their structure, or their point:\n${lines}`;
}
