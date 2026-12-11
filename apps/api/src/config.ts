// All settings come from environment variables. Fail fast at start-up if a required one is missing.

function required(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required environment variable ${name}. See .env.example.`);
  }
  return value;
}

export const config = {
  port: Number(process.env.PORT ?? 4000),
  databaseUrl: required("DATABASE_URL"),
  minSimilarity: Number(process.env.MIN_SIMILARITY ?? 0.35),
};
