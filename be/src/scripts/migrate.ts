// Apply the drizzle-kit migrations in be/drizzle to DATABASE_URL.
import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { createDb } from "../db/client.js";
import { requireEnv } from "../env.js";

const { db, close } = createDb(requireEnv("DATABASE_URL"));
await migrate(db as Parameters<typeof migrate>[0], {
  migrationsFolder: fileURLToPath(new URL("../../drizzle", import.meta.url)),
});
await close();
console.log("migrations applied");
