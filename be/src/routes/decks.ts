import { asc, eq } from "drizzle-orm";
import { Hono } from "hono";
import { DeckCreateSchema, DeckUpdateSchema } from "shared";
import { decks, notes } from "../db/schema.js";
import { type AppEnv, type Deps, fail, parseBody, pgCode, uuidParam } from "../http.js";
import { deckDto } from "../mapping.js";

const UNIQUE_VIOLATION = "23505";

export function deckRoutes(deps: Deps) {
  const { db } = deps;
  const r = new Hono<AppEnv>();

  r.get("/", async (c) => c.json((await db.select().from(decks).orderBy(asc(decks.name))).map(deckDto)));

  r.get("/:id", async (c) => {
    const [row] = await db.select().from(decks).where(eq(decks.id, uuidParam(c, "id")));
    if (!row) fail(404, "not_found");
    return c.json(deckDto(row));
  });

  r.post("/", async (c) => {
    const { name } = await parseBody(c, DeckCreateSchema);
    try {
      const [row] = await db.insert(decks).values({ name }).returning();
      return c.json(deckDto(row!), 201);
    } catch (err) {
      if (pgCode(err) === UNIQUE_VIOLATION) fail(409, "deck_exists");
      throw err;
    }
  });

  /** Renames this deck only; subdecks keep their own full names. */
  r.patch("/:id", async (c) => {
    const id = uuidParam(c, "id");
    const { name } = await parseBody(c, DeckUpdateSchema);
    try {
      const [row] = await db.update(decks).set({ name }).where(eq(decks.id, id)).returning();
      if (!row) fail(404, "not_found");
      return c.json(deckDto(row));
    } catch (err) {
      if (pgCode(err) === UNIQUE_VIOLATION) fail(409, "deck_exists");
      throw err;
    }
  });

  /** Only an empty deck can be deleted: deleting notes would mean deleting review history. */
  r.delete("/:id", async (c) => {
    const id = uuidParam(c, "id");
    return db.transaction(async (tx) => {
      const [deck] = await tx.select().from(decks).where(eq(decks.id, id)).for("update");
      if (!deck) fail(404, "not_found");
      const [note] = await tx.select({ id: notes.id }).from(notes).where(eq(notes.deck_id, id)).limit(1);
      if (note) fail(409, "deck_not_empty", "move or delete its notes first");
      await tx.delete(decks).where(eq(decks.id, id));
      return c.body(null, 204);
    });
  });

  return r;
}
