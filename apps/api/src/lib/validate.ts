import type { Response } from "express";
import type { z } from "zod";

// Parses a request body with a zod schema. On failure, sends a 400 with the first
// problem and returns undefined, so handlers can do: `if (!body) return;`.
export function parseBody<T extends z.ZodType>(schema: T, body: unknown, res: Response): z.infer<T> | undefined {
  const result = schema.safeParse(body);
  if (!result.success) {
    res.status(400).json({ error: result.error.issues[0]?.message ?? "Invalid request" });
    return undefined;
  }
  return result.data;
}
