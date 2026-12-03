import type { Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { z } from "zod";
import type { Db } from "./db/client.js";

export interface Deps {
  db: Db;
  sessionSecret: string;
  /** Server clock. Injected so tests can move time. */
  now: () => Date;
  secureCookies: boolean;
}

export type AppEnv = { Variables: Record<string, never> };

export class HttpError extends Error {
  constructor(
    readonly status: ContentfulStatusCode,
    readonly code: string,
    message?: string,
  ) {
    super(message ?? code);
  }
}

export function fail(status: ContentfulStatusCode, code: string, message?: string): never {
  throw new HttpError(status, code, message);
}

/** Parse a JSON body with a zod schema; 400 on bad JSON or invalid fields. */
export async function parseBody<S extends z.ZodType>(c: Context, schema: S): Promise<z.output<S>> {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    fail(400, "invalid_json");
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    throw new HttpError(400, "invalid_body", parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
  }
  return parsed.data;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A uuid route param; anything else is a 404 (never reaches Postgres as a bad uuid). */
export function uuidParam(c: Context, name: string): string {
  const v = c.req.param(name);
  if (!v || !UUID_RE.test(v)) fail(404, "not_found");
  return v;
}

export function isUuid(v: string): boolean {
  return UUID_RE.test(v);
}

/** Postgres error code of a driver error (postgres-js and PGlite both set `code`, possibly on `cause`). */
export function pgCode(err: unknown): string | undefined {
  for (let e: unknown = err; e && typeof e === "object"; e = (e as { cause?: unknown }).cause) {
    const code = (e as { code?: unknown }).code;
    if (typeof code === "string" && /^[0-9A-Z]{5}$/.test(code)) return code;
  }
  return undefined;
}

/** Escape LIKE wildcards (default escape character `\`). */
export function escapeLike(s: string): string {
  return s.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}
