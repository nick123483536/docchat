import bcrypt from "bcrypt";
import type { CookieOptions } from "express";
import jwt from "jsonwebtoken";
import { config } from "../config.ts";

export const AUTH_COOKIE = "docchat_session";
const SESSION_SECONDS = 7 * 24 * 60 * 60; // 7 days

// Cost 12 is about 250 ms per hash: slow for anyone brute-forcing stolen hashes,
// still fine for one login.
const BCRYPT_COST = 12;

export function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, BCRYPT_COST);
}

// Used when the email doesn't exist, so a failed login takes as long either way
// and response time doesn't reveal which emails have accounts.
const DUMMY_HASH = bcrypt.hashSync("dummy-password-for-timing", BCRYPT_COST);

export function verifyPassword(password: string, hash: string | undefined): Promise<boolean> {
  return bcrypt.compare(password, hash ?? DUMMY_HASH).then((ok) => ok && hash !== undefined);
}

// The token carries only the user id. Everything else is looked up in the database.
export function signSession(userId: string): string {
  return jwt.sign({}, config.jwtSecret, {
    subject: userId,
    expiresIn: SESSION_SECONDS,
    algorithm: "HS256",
  });
}

// Returns the user id, or undefined if the token is missing, forged or expired.
export function verifySession(token: string): string | undefined {
  try {
    // Pin the algorithm so a token can't pick a weaker one (e.g. "none").
    const payload = jwt.verify(token, config.jwtSecret, { algorithms: ["HS256"] });
    return typeof payload === "object" && typeof payload.sub === "string" ? payload.sub : undefined;
  } catch {
    return undefined;
  }
}

export const sessionCookieOptions: CookieOptions = {
  httpOnly: true, // page JavaScript can't read it, so an XSS bug can't steal the session
  sameSite: "lax", // not sent on cross-site POSTs, which blocks CSRF
  secure: config.cookieSecure,
  path: "/",
};

export const SESSION_MAX_AGE_MS = SESSION_SECONDS * 1000;
