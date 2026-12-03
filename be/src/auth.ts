// Single-password login (docs/SPEC.md, "Bảo mật, vận hành").
import { createHash } from "node:crypto";
import { hash, verify } from "@node-rs/argon2";
import { eq } from "drizzle-orm";
import { Hono } from "hono";
import type { MiddlewareHandler } from "hono";
import { deleteCookie, getSignedCookie, setSignedCookie } from "hono/cookie";
import { LoginRequestSchema } from "shared";
import type { Conn } from "./db/client.js";
import { settings } from "./db/schema.js";
import { type AppEnv, type Deps, fail, parseBody } from "./http.js";
import { loadSettings } from "./settings.js";

export const SESSION_COOKIE = "veyora_session";
const SESSION_MAX_AGE_S = 30 * 86_400;
export const LOGIN_MAX_FAILURES = 5;
export const LOGIN_WINDOW_MS = 15 * 60_000;

/** argon2id hash (the @node-rs/argon2 default algorithm). */
export async function setPassword(db: Conn, password: string): Promise<void> {
  await loadSettings(db);
  await db.update(settings).set({ password_hash: await hash(password) }).where(eq(settings.id, 1));
}

/** Ties a session to the current password: changing the password ends every session. */
function passwordTag(passwordHash: string): string {
  return createHash("sha256").update(passwordHash).digest("hex").slice(0, 32);
}

/**
 * Failed logins in a sliding 15-minute window, across all clients (one user, so
 * one counter). While locked, even the right password is refused. In memory:
 * a restart clears it, and it assumes a single backend process.
 */
export class LoginLimiter {
  private failures: number[] = [];
  private prune(nowMs: number) {
    this.failures = this.failures.filter((t) => nowMs - t < LOGIN_WINDOW_MS);
  }
  locked(now: Date): boolean {
    this.prune(now.getTime());
    return this.failures.length >= LOGIN_MAX_FAILURES;
  }
  fail(now: Date) {
    this.failures.push(now.getTime());
  }
  reset() {
    this.failures = [];
  }
}

export function authRoutes(deps: Deps, limiter: LoginLimiter) {
  const r = new Hono<AppEnv>();
  r.post("/login", async (c) => {
    const now = deps.now();
    if (limiter.locked(now)) fail(429, "too_many_attempts", "too many failed logins; try again later");
    const { password } = await parseBody(c, LoginRequestSchema);
    const row = await loadSettings(deps.db);
    if (row.password_hash === null) fail(503, "password_not_set", "run `pnpm --filter be set-password` first");
    if (!(await verify(row.password_hash, password))) {
      limiter.fail(now);
      fail(401, "wrong_password");
    }
    limiter.reset();
    const exp = Math.floor(now.getTime() / 1000) + SESSION_MAX_AGE_S;
    await setSignedCookie(c, SESSION_COOKIE, `${exp}_${passwordTag(row.password_hash)}`, deps.sessionSecret, {
      httpOnly: true,
      secure: deps.secureCookies,
      sameSite: "Lax",
      path: "/",
      maxAge: SESSION_MAX_AGE_S,
    });
    return c.json({ ok: true });
  });
  r.post("/logout", (c) => {
    deleteCookie(c, SESSION_COOKIE, { path: "/", secure: deps.secureCookies });
    return c.json({ ok: true });
  });
  return r;
}

const PUBLIC_PATHS = new Set(["/health", "/auth/login"]);

/** Every route except /health, /auth/login and /internal/* needs a valid session. */
export function requireSession(deps: Deps): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    if (PUBLIC_PATHS.has(c.req.path) || c.req.path.startsWith("/internal/")) return next();
    const value = await getSignedCookie(c, deps.sessionSecret, SESSION_COOKIE);
    if (typeof value !== "string") fail(401, "unauthenticated");
    const [expStr, tag] = value.split("_");
    const exp = Number(expStr);
    if (!Number.isFinite(exp) || exp * 1000 <= deps.now().getTime()) fail(401, "unauthenticated");
    const row = await loadSettings(deps.db);
    if (row.password_hash === null || tag !== passwordTag(row.password_hash)) fail(401, "unauthenticated");
    return next();
  };
}
