import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { cards } from "../db/schema.js";
import { type AppEnv, type Deps, fail, uuidParam } from "../http.js";
import { cardDto } from "../mapping.js";

export function cardRoutes(deps: Deps) {
  const r = new Hono<AppEnv>();
  for (const [action, suspended] of [
    ["suspend", true],
    ["unsuspend", false],
  ] as const) {
    r.post(`/:id/${action}`, async (c) => {
      const [row] = await deps.db.update(cards).set({ suspended }).where(eq(cards.id, uuidParam(c, "id"))).returning();
      if (!row) fail(404, "not_found");
      return c.json(cardDto(row));
    });
  }
  return r;
}
