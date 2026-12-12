import { config } from "../config.ts";
import { OpenAIError, UserFacingError } from "../lib/errors.ts";

const MAX_ATTEMPTS = 4;
const BASE_DELAY_MS = 500;
const MAX_DELAY_MS = 20_000;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function isRetryableStatus(status: number): boolean {
  return status === 429 || status >= 500;
}

// Exponential backoff with jitter: ~0.5s, 1s, 2s (+ up to 50% random), so many
// jobs that hit a rate limit together don't all retry at the same instant.
// Honours Retry-After when OpenAI sends one.
function retryDelayMs(attempt: number, retryAfter: string | null): number {
  const seconds = retryAfter ? Number(retryAfter) : NaN;
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(seconds * 1000, MAX_DELAY_MS);
  const base = BASE_DELAY_MS * 2 ** (attempt - 1);
  return Math.min(base + Math.random() * base * 0.5, MAX_DELAY_MS);
}

// OpenAI error bodies look like {"error": {"code": "...", "type": "...", "message": "..."}};
// Gemini's look like {"error": {"code": 404, "status": "NOT_FOUND", "message": "..."}},
// sometimes wrapped in an array. Keep only an identifier-like code, type or status; drop the message.
async function openAIErrorCode(res: Response): Promise<string | undefined> {
  const parsed: unknown = await res.json().catch(() => undefined);
  const body: unknown = Array.isArray(parsed) ? parsed[0] : parsed;
  if (typeof body !== "object" || body === null || !("error" in body)) return undefined;
  const { error } = body;
  if (typeof error !== "object" || error === null) return undefined;
  for (const key of ["code", "type", "status"]) {
    const value: unknown = key in error ? (error as Record<string, unknown>)[key] : undefined;
    if (typeof value === "string" && /^[a-z0-9_]{1,64}$/i.test(value)) return value;
  }
  return undefined;
}

/**
 * POSTs JSON to an OpenAI-compatible endpoint (config.openaiBaseUrl) and returns the parsed JSON body.
 * Each attempt has its own timeout. Retries on 429, 5xx, timeouts and network
 * errors. Other 4xx (bad key, bad request) fail at once: retrying won't help.
 */
export async function postOpenAI(endpoint: string, body: unknown, timeoutMs: number): Promise<unknown> {
  if (!config.openaiApiKey) {
    throw new UserFacingError("The server has no OpenAI API key configured (OPENAI_API_KEY).");
  }

  let lastError: unknown;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    let retryAfter: string | null = null;
    try {
      const res = await fetch(`${config.openaiBaseUrl}${endpoint}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${config.openaiApiKey}` },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (res.ok) return await res.json();

      lastError = new OpenAIError(endpoint, res.status, await openAIErrorCode(res));
      if (!isRetryableStatus(res.status)) throw lastError;
      retryAfter = res.headers.get("retry-after");
    } catch (err) {
      if (err === lastError) throw err; // non-retryable HTTP error from above
      lastError = err; // timeout (AbortSignal) or network failure: retry
    }
    if (attempt < MAX_ATTEMPTS) await sleep(retryDelayMs(attempt, retryAfter));
  }
  throw lastError;
}
