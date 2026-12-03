import { serve } from "@hono/node-server";
import { createApp } from "./app.js";
import { createDb } from "./db/client.js";
import { requireEnv } from "./env.js";

const sessionSecret = requireEnv("SESSION_SECRET");
if (sessionSecret.length < 32) throw new Error("SESSION_SECRET must be at least 32 characters");

const { db } = createDb(requireEnv("DATABASE_URL"));
const app = createApp({
  db,
  sessionSecret,
  now: () => new Date(),
  // Browsers accept Secure cookies on http://localhost, so this stays on in dev too.
  secureCookies: process.env.COOKIE_SECURE !== "false",
});

const port = Number(process.env.PORT ?? 3000);
serve({ fetch: app.fetch, port });
console.log(`be listening on :${port}`);
