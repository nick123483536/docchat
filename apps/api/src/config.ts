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
  jwtSecret: required("JWT_SECRET"),
  // Secure cookies are only sent over HTTPS. Off by default so `docker compose up`
  // works on http://localhost; turn on wherever the app is served over HTTPS.
  cookieSecure: process.env.COOKIE_SECURE === "true",
  minSimilarity: Number(process.env.MIN_SIMILARITY ?? 0.35),
};
