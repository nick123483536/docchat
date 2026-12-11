import type { NextFunction, Request, Response } from "express";
import { readCookie } from "../lib/cookies.ts";
import { AUTH_COOKIE, verifySession } from "../services/auth.ts";

// Puts the verified user id on req.userId. Every route that touches documents
// or chunks must take the user id from here, never from the request body.
export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const token = readCookie(req.headers.cookie, AUTH_COOKIE);
  const userId = token ? verifySession(token) : undefined;
  if (!userId) {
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
