import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { SettingsPatchSchema } from "shared";
import type { Conn } from "./db/client.js";
import { settings } from "./db/schema.js";
import type { SettingsRow } from "./db/schema.js";
import { type AppEnv, type Deps, parseBody } from "./http.js";
import { settingsDto } from "./mapping.js";

/** The settings row, created with the defaults on first use. */
export async function loadSettings(db: Conn): Promise<SettingsRow> {
  const [row] = await db.select().from(settings).where(eq(settings.id, 1));
  if (row) return row;
  await db.insert(settings).values({ id: 1 }).onConflictDoNothing();
  const [created] = await db.select().from(settings).where(eq(settings.id, 1));
  return created!;
}

export function settingsRoutes(deps: Deps) {
  const r = new Hono<AppEnv>();
  r.get("/", async (c) => c.json(settingsDto(await loadSettings(deps.db))));
  r.patch("/", async (c) => {
    const patch = await parseBody(c, SettingsPatchSchema);
    await loadSettings(deps.db);
    if (Object.keys(patch).length > 0) await deps.db.update(settings).set(patch).where(eq(settings.id, 1));
    return c.json(settingsDto(await loadSettings(deps.db)));
  });
  return r;
}
