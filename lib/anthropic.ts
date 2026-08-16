export const MODEL = "claude-sonnet-5";

const URL = "https://api.anthropic.com/v1/messages";

function key(): string {
  const k = process.env.ANTHROPIC_API_KEY;
  if (!k) throw new Error("ANTHROPIC_API_KEY is not set");
  return k;
}

async function call(system: string, user: string, maxTokens: number): Promise<string> {
  const res = await fetch(URL, {
    method: "POST",
    headers: {
      "x-api-key": key(),
      "anthropic-version": "2023-06-01",
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model: MODEL,
      max_tokens: maxTokens,
      system,
      messages: [{ role: "user", content: user }],
    }),
    cache: "no-store",
  });
  const body = await res.text();
  if (!res.ok) throw new Error(`anthropic ${res.status}: ${body.slice(0, 400)}`);

  const json = JSON.parse(body);
  const text = (json?.content ?? [])
    .filter((b: { type: string }) => b.type === "text")
    .map((b: { text: string }) => b.text)
    .join("");
  return text ?? "";
}

/** Models like to wrap JSON in fences even when told not to. */
export function stripFences(raw: string): string {
  let s = raw.trim();
  if (s.startsWith("```")) {
    s = s.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  }
  const start = s.indexOf("[");
  const end = s.lastIndexOf("]");
  if (start !== -1 && end > start) s = s.slice(start, end + 1);
  return s.trim();
}

export interface GenerateResult<T> {
  items: T[];
  /** Populated only when both attempts failed to parse, so the UI can show it. */
  raw?: string;
  error?: string;
}

/**
 * Asks for a JSON array. On a parse failure it retries once with the broken
 * output fed back, then gives up and surfaces the raw text rather than
 * silently returning nothing.
 */
export async function generateArray<T>(
  system: string,
  user: string,
  maxTokens = 1024,
): Promise<GenerateResult<T>> {
  let lastRaw = "";
  let lastErr = "";

  for (let attempt = 0; attempt < 2; attempt++) {
    const prompt =
      attempt === 0
        ? user
        : `${user}\n\nYour previous response could not be parsed as JSON. It was:\n${lastRaw.slice(0, 800)}\n\nReturn only a valid JSON array this time. No prose, no fences.`;

    try {
      lastRaw = await call(system, prompt, maxTokens);
      const parsed = JSON.parse(stripFences(lastRaw));
      if (Array.isArray(parsed)) return { items: parsed as T[] };
      lastErr = "response was valid JSON but not an array";
    } catch (e) {
      lastErr = e instanceof Error ? e.message : String(e);
      // A transport-level failure won't be fixed by re-prompting.
      if (lastErr.startsWith("anthropic ")) break;
    }
  }

  return { items: [], raw: lastRaw, error: lastErr };
}
