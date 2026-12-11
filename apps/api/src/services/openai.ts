import { config } from "../config.ts";
import { UserFacingError } from "../lib/errors.ts";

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

/**
 * POSTs JSON to an OpenAI endpoint and returns the parsed JSON body.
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

      const detail = (await res.text()).slice(0, 500);
      lastError = new Error(`OpenAI ${endpoint} returned ${res.status}: ${detail}`);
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
