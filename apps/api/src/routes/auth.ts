import { Router } from "express";
import { z } from "zod";
import { pool } from "../db/pool.ts";
import { parseBody } from "../lib/validate.ts";
import { authedUserId, requireAuth } from "../middleware/requireAuth.ts";
import {
  AUTH_COOKIE,
  hashPassword,
  SESSION_MAX_AGE_MS,
  sessionCookieOptions,
  signSession,
  verifyPassword,
} from "../services/auth.ts";

// Emails are trimmed and lower-cased so "Ann@X.com " and "ann@x.com" are one account.
const email = z
  .string({ error: "Email is required" })
  .trim()
  .toLowerCase()
  .max(254, "Email is too long")
  .pipe(z.email("Enter a valid email address"));

const credentials = z.object({
  email,
  password: z
    .string({ error: "Password is required" })
    .min(8, "Password must be at least 8 characters")
    // bcrypt ignores everything after 72 bytes, so refuse longer passwords
    // rather than silently checking only part of them.
    .refine((p) => Buffer.byteLength(p, "utf8") <= 72, "Password must be at most 72 bytes"),
});

const loginBody = z.object({
  email,
  password: z.string({ error: "Password is required" }).min(1, "Password is required"),
});

type UserRow = { id: string; email: string; password_hash: string; created_at: Date };

export const authRouter = Router();

authRouter.post("/signup", async (req, res) => {
  const body = parseBody(credentials, req.body, res);
  if (!body) return;

  const passwordHash = await hashPassword(body.password);
  try {
    const { rows } = await pool.query<Pick<UserRow, "id" | "email">>(
      "INSERT INTO users (email, password_hash) VALUES ($1, $2) RETURNING id, email",
      [body.email, passwordHash],
    );
    const user = rows[0]!;
    res.cookie(AUTH_COOKIE, signSession(user.id), { ...sessionCookieOptions, maxAge: SESSION_MAX_AGE_MS });
    res.status(201).json({ user });
  } catch (err) {
    // 23505 = unique_violation on users.email
    if (typeof err === "object" && err !== null && "code" in err && err.code === "23505") {
      res.status(409).json({ error: "An account with this email already exists" });
      return;
    }
    throw err;
  }
});

authRouter.post("/login", async (req, res) => {
  const body = parseBody(loginBody, req.body, res);
  if (!body) return;

  const { rows } = await pool.query<Pick<UserRow, "id" | "email" | "password_hash">>(
    "SELECT id, email, password_hash FROM users WHERE email = $1",
    [body.email],
  );
  const user = rows[0];
  // Always run bcrypt (against a dummy hash if there's no user) and give the same
  // message for "no such email" and "wrong password", so login can't be used to
  // find out who has an account.
  const passwordOk = await verifyPassword(body.password, user?.password_hash);
  if (!user || !passwordOk) {
    res.status(401).json({ error: "Invalid email or password" });
    return;
  }
  res.cookie(AUTH_COOKIE, signSession(user.id), { ...sessionCookieOptions, maxAge: SESSION_MAX_AGE_MS });
  res.json({ user: { id: user.id, email: user.email } });
});

authRouter.post("/logout", (_req, res) => {
  res.clearCookie(AUTH_COOKIE, sessionCookieOptions);
  res.status(204).end();
});

authRouter.get("/me", requireAuth, async (req, res) => {
  const { rows } = await pool.query<Pick<UserRow, "id" | "email" | "created_at">>(
    "SELECT id, email, created_at FROM users WHERE id = $1",
    [authedUserId(req)],
  );
  const user = rows[0];
  if (!user) {
    // Valid token but the account is gone (e.g. deleted): end the session.
    res.clearCookie(AUTH_COOKIE, sessionCookieOptions);
    res.status(401).json({ error: "Please log in" });
    return;
  }
  res.json({ user: { id: user.id, email: user.email, createdAt: user.created_at } });
});
