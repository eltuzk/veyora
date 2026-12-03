import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { setPassword } from "../src/auth.js";
import { createApp } from "../src/app.js";
import type { App } from "../src/app.js";
import type { Db } from "../src/db/client.js";
import * as schema from "../src/db/schema.js";

export const PASSWORD = "correct horse battery";
const MIGRATIONS = fileURLToPath(new URL("../drizzle", import.meta.url));

let shared: { client: PGlite; db: Db } | null = null;

/** One in-memory Postgres per test file, migrated once. */
async function database(): Promise<{ client: PGlite; db: Db }> {
  if (!shared) {
    const client = new PGlite();
    const db = drizzle(client, { schema });
    await migrate(db, { migrationsFolder: MIGRATIONS });
    shared = { client, db: db as unknown as Db };
  }
  return shared;
}

export interface Harness {
  db: Db;
  app: App;
  clock: { now: Date };
  /** Move the server clock forward. */
  advance(ms: number): void;
  /** Request with the session cookie (if logged in) and a JSON body. */
  req(method: string, path: string, body?: unknown, headers?: Record<string, string>): Promise<Response>;
  json<T = unknown>(method: string, path: string, body?: unknown): Promise<{ status: number; body: T }>;
  login(password?: string): Promise<Response>;
  logout(): void;
}

/** Fresh tables, a password set, a clock at `start` (default 2026-12-03 10:00 in Hanoi). */
export async function harness(start = new Date("2026-12-03T10:00:00+07:00")): Promise<Harness> {
  const { db } = await database();
  await db.execute(sql`truncate review_logs, cards, notes, decks, settings, notification_log`);
  await setPassword(db, PASSWORD);
  const clock = { now: start };
  const app = createApp({ db, sessionSecret: "x".repeat(32), now: () => clock.now, secureCookies: true });
  let cookie: string | null = null;

  const req: Harness["req"] = (method, path, body, headers = {}) => {
    const h: Record<string, string> = { ...headers };
    if (cookie) h.cookie = cookie;
    if (body !== undefined) h["content-type"] = "application/json";
    return Promise.resolve(
      app.request(path, { method, headers: h, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) }),
    );
  };

  return {
    db,
    app,
    clock,
    advance(ms) {
      clock.now = new Date(clock.now.getTime() + ms);
    },
    req,
    async json(method, path, body) {
      const res = await req(method, path, body);
      const text = await res.text();
      return { status: res.status, body: text ? JSON.parse(text) : null };
    },
    async login(password = PASSWORD) {
      const res = await req("POST", "/auth/login", { password });
      const set = res.headers.get("set-cookie");
      if (res.status === 200 && set) cookie = set.split(";")[0]!;
      return res;
    },
    logout() {
      cookie = null;
    },
  };
}
