import type { NextFunction, Request, Response } from "express";
import { pool } from "../db/pool.ts";
import { readCookie } from "../lib/cookies.ts";
import { UUID } from "../lib/storage.ts";
import { AUTH_COOKIE, sessionCookieOptions, verifySession } from "../services/auth.ts";

// Puts the verified user id on req.userId. Every route that touches documents
// or chunks must take the user id from here, never from the request body.
//
// Besides checking the token, it checks the account still exists (one primary-key
// lookup). A token stays valid for 7 days, so without this a session of a deleted
// account would keep working until it expired, failing in confusing ways.
// Deleting an account therefore ends all of its sessions.
export async function requireAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  const token = readCookie(req.headers.cookie, AUTH_COOKIE);
  const verified = token ? verifySession(token) : undefined;
  const userId = verified && UUID.test(verified) ? verified : undefined;
  const exists = userId ? (await pool.query("SELECT 1 FROM users WHERE id = $1", [userId])).rowCount === 1 : false;
  if (!userId || !exists) {
    if (userId) res.clearCookie(AUTH_COOKIE, sessionCookieOptions); // account is gone: end the session
    res.status(401).json({ error: "Please log in" });
    return;
  }
  req.userId = userId;
  next();
}

// For handlers mounted behind requireAuth: returns the id as a plain string.
export function authedUserId(req: Request): string {
  if (!req.userId) throw new Error("authedUserId called on a route without requireAuth");
  return req.userId;
}
