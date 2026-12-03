# be

Hono + Drizzle backend (docs/SPEC.md, M2: DB + review API).

```bash
cp ../.env.example ../.env          # fill DATABASE_URL (Neon) and SESSION_SECRET (≥ 32 chars)
pnpm --filter be db:migrate         # apply be/drizzle/*.sql
pnpm --filter be set-password       # store the argon2id hash of the login password
pnpm --filter be dev                # http://localhost:3000
```

The scripts read the environment, so export the variables (e.g. `set -a; . ../.env; set +a`) first.

- Schema: `src/db/schema.ts`. After changing it: `pnpm --filter be db:generate` (never edit the DB by hand).
- `review_logs` is append-only, also in the database: a trigger (migration 0001) refuses DELETE and
  any UPDATE other than `undone`.
- Tests run against an in-memory Postgres (PGlite) with the same migrations; no database needed.
