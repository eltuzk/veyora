import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { authRoutes, LoginLimiter, requireSession } from "./auth.js";
import { type AppEnv, type Deps, HttpError } from "./http.js";
import { cardRoutes } from "./routes/cards.js";
import { deckRoutes } from "./routes/decks.js";
import { noteRoutes } from "./routes/notes.js";
import { reviewRoutes } from "./routes/reviews.js";
import { studyRoutes } from "./routes/study.js";
import { settingsRoutes } from "./settings.js";

export type { Deps } from "./http.js";

export function createApp(deps: Deps) {
  const app = new Hono<AppEnv>();

  app.onError((err, c) => {
    if (err instanceof HttpError) {
      return c.json({ error: err.code, ...(err.message !== err.code ? { message: err.message } : {}) }, err.status);
    }
    if (err instanceof HTTPException) return err.getResponse();
    console.error(err);
    return c.json({ error: "internal" }, 500);
  });
  app.notFound((c) => c.json({ error: "not_found" }, 404));

  app.use("*", requireSession(deps));
  app.get("/health", (c) => c.json({ ok: true }));
  app.route("/auth", authRoutes(deps, new LoginLimiter()));
  app.route("/decks", deckRoutes(deps));
  app.route("/notes", noteRoutes(deps));
  app.route("/study", studyRoutes(deps));
  app.route("/reviews", reviewRoutes(deps));
  app.route("/cards", cardRoutes(deps));
  app.route("/settings", settingsRoutes(deps));
  return app;
}

export type App = ReturnType<typeof createApp>;
