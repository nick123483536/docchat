import path from "node:path";

// All settings come from environment variables. Fail fast at start-up if a required one is missing.

function required(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required environment variable ${name}. See .env.example.`);
  }
  return value;
}

// LLM_TEMPERATURE: unset → 0 (same question, same answer). Set but empty → don't send a
// temperature at all, for models that reject it (e.g. OpenAI reasoning models).
function llmTemperature(): number | undefined {
  const raw = process.env.LLM_TEMPERATURE;
  if (raw === undefined) return 0;
  if (raw.trim() === "") return undefined;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0 || value > 2) {
    throw new Error("LLM_TEMPERATURE must be a number from 0 to 2, or empty to omit it.");
  }
  return value;
}

export const config = {
  port: Number(process.env.PORT ?? 4000),
  databaseUrl: required("DATABASE_URL"),
  jwtSecret: required("JWT_SECRET"),
  // Secure cookies are only sent over HTTPS. Off by default so `docker compose up`
  // works on http://localhost; turn on wherever the app is served over HTTPS.
  cookieSecure: process.env.COOKIE_SECURE === "true",
  minSimilarity: Number(process.env.MIN_SIMILARITY ?? 0.35),
  // Uploaded files live under <storageDir>/<userId>/. Relative to the API's working directory.
  storageDir: path.resolve(process.env.STORAGE_DIR ?? "storage"),
  // Not required at start-up, so the app still boots from a fresh clone without a key.
  // Ingest fails with a clear message instead when it's missing.
  openaiApiKey: process.env.OPENAI_API_KEY ?? "",
  // Overridable so tests (or an OpenAI-compatible proxy) can stand in for the real API.
  openaiBaseUrl: (process.env.OPENAI_BASE_URL ?? "https://api.openai.com/v1").replace(/\/+$/, ""),
  llmModel: process.env.LLM_MODEL ?? "gpt-4.1-mini",
  llmTemperature: llmTemperature(),
};

// Fixed by the schema: chunks.embedding is vector(1536).
export const EMBEDDING_MODEL = "text-embedding-3-small";
export const EMBEDDING_DIMS = 1536;
