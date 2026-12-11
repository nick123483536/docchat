import { OpenAIError, UserFacingError } from "./errors.ts";

/**
 * Logs an error without its content. Error messages can carry user data: an
 * OpenAI error body can echo the input, and a Postgres error's `detail` can
 * include row values. Deleted content must not survive in logs, so we log only
 * the error's class, its code/status, and the stack frames (file and line).
 * Messages are logged only for our own error classes, whose messages are fixed
 * strings written in this codebase.
 */
export function logError(context: string, err: unknown): void {
  console.error(`${context}: ${describeError(err)}`);
}

export function describeError(err: unknown): string {
  if (!(err instanceof Error)) return `non-Error thrown (${typeof err})`;
  const parts = [err.name];
  if (err instanceof UserFacingError || err instanceof OpenAIError) parts.push(JSON.stringify(err.message));
  const code = codeOf(err) ?? codeOf(err.cause); // e.g. pg "23505", Node "ECONNREFUSED"
  if (code) parts.push(`code=${code}`);
  const frames = (err.stack ?? "").split("\n").filter((line) => line.startsWith("    at "));
  return [parts.join(" "), ...frames.slice(0, 8)].join("\n");
}

function codeOf(value: unknown): string | undefined {
  if (typeof value !== "object" || value === null || !("code" in value)) return undefined;
  const code = String(value.code);
  return /^[A-Za-z0-9_.-]{1,40}$/.test(code) ? code : undefined;
}
