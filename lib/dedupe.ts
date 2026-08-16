/**
 * The anti-spam engine. Tab 1 fires the same shape of reply at dozens of
 * accounts a day, so the only thing keeping it from reading like a bot is
 * refusing to ship a candidate that looks like something already sent.
 */

const STOPWORDS = new Set([
  "a", "an", "and", "are", "as", "at", "be", "but", "by", "for", "from", "had", "has", "have",
  "he", "her", "his", "i", "if", "in", "into", "is", "it", "its", "me", "my", "of", "on", "or",
  "our", "she", "so", "that", "the", "their", "them", "then", "there", "these", "they", "this",
  "to", "too", "up", "was", "we", "were", "what", "when", "which", "who", "will", "with", "you",
  "your", "im", " im", "just", "get", "got",
]);

export const SIMILARITY_LIMIT = 0.5;
export const HISTORY_DEPTH = 60;
/** How many past replies get pushed into the prompt as shapes to avoid. */
export const PROMPT_HISTORY_DEPTH = 40;

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w && !STOPWORDS.has(w));
}

/** Word trigrams. Short replies fall back to unigrams so they stay comparable. */
export function fingerprint(text: string): Set<string> {
  const words = tokenize(text);
  if (words.length < 3) return new Set(words);
  const grams = new Set<string>();
  for (let i = 0; i <= words.length - 3; i++) {
    grams.add(`${words[i]} ${words[i + 1]} ${words[i + 2]}`);
  }
  return grams;
}

export function jaccard(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let shared = 0;
  for (const g of a) if (b.has(g)) shared++;
  return shared / (a.size + b.size - shared);
}

/** Raw first three words, stopwords included — openings are what give a bot away. */
function opening(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 3)
    .join(" ");
}

export interface DedupeVerdict {
  /** Highest Jaccard overlap found against history. */
  similarity: number;
  /** True when the candidate should be regenerated. */
  rejected: boolean;
  reason?: "overlap" | "opening";
}

export function checkCandidate(text: string, history: string[]): DedupeVerdict {
  const recent = history.slice(0, HISTORY_DEPTH);
  const fp = fingerprint(text);
  const open = opening(text);

  let worst = 0;
  for (const past of recent) {
    const score = jaccard(fp, fingerprint(past));
    if (score > worst) worst = score;
    if (open && opening(past) === open) {
      return { similarity: Math.max(worst, score), rejected: true, reason: "opening" };
    }
  }

  return {
    similarity: worst,
    rejected: worst > SIMILARITY_LIMIT,
    reason: worst > SIMILARITY_LIMIT ? "overlap" : undefined,
  };
}

export interface ScoredCandidate<T> {
  candidate: T;
  verdict: DedupeVerdict;
}

export function scoreAll<T extends { text: string }>(
  candidates: T[],
  history: string[],
): ScoredCandidate<T>[] {
  return candidates.map((candidate) => ({ candidate, verdict: checkCandidate(candidate.text, history) }));
}

/** Candidates that survived a regeneration pass still get shown, just flagged amber. */
export function annotate<T extends { text: string }>(
  candidates: T[],
  history: string[],
): (T & { similarity: number; flag: "ok" | "similar" })[] {
  return scoreAll(candidates, history).map(({ candidate, verdict }) => ({
    ...candidate,
    similarity: Number(verdict.similarity.toFixed(2)),
    flag: verdict.rejected ? ("similar" as const) : ("ok" as const),
  }));
}

export function negativesBlock(rejected: string[]): string {
  if (!rejected.length) return "";
  const lines = rejected.map((r) => `- ${r.replace(/\s+/g, " ").trim()}`).join("\n");
  return `\n\nREJECTED. You already produced these and they were too close to replies he has sent before. Write something structurally different, with a different opening and a different angle:\n${lines}`;
}
