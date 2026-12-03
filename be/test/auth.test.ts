import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { setPassword } from "../src/auth.js";
import { settings } from "../src/db/schema.js";
import { harness, type Harness } from "./harness.js";

let h: Harness;
beforeEach(async () => {
  h = await harness();
});

describe("auth", () => {
  it("/health needs no session; other routes do", async () => {
    expect((await h.req("GET", "/health")).status).toBe(200);
    expect((await h.json("GET", "/decks")).body).toEqual({ error: "unauthenticated" });
    expect((await h.req("GET", "/settings")).status).toBe(401);
  });

  it("stores an argon2id hash, never the password", async () => {
    const [row] = await h.db.select().from(settings);
    expect(row!.password_hash).toMatch(/^\$argon2id\$/);
    expect((await h.login()).status).toBe(200);
    const s = await h.json<Record<string, unknown>>("GET", "/settings");
    expect(s.body.password_set).toBe(true);
    expect(s.body).not.toHaveProperty("password_hash");
  });

  it("logs in with the right password: httpOnly, Secure, SameSite=Lax cookie", async () => {
    expect((await h.login("wrong password")).status).toBe(401);
    const res = await h.login();
    expect(res.status).toBe(200);
    const cookie = res.headers.get("set-cookie")!;
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/Secure/);
    expect(cookie).toMatch(/SameSite=Lax/);
    expect((await h.req("GET", "/decks")).status).toBe(200);
  });

  it("refuses a forged cookie", async () => {
    const res = await h.req("GET", "/decks", undefined, { cookie: "veyora_session=99999999999_abc.c2lnbmF0dXJl" });
    expect(res.status).toBe(401);
  });

  it("locks out after 5 failures in 15 minutes, even for the right password", async () => {
    for (let i = 0; i < 5; i++) expect((await h.login("nope")).status).toBe(401);
    expect((await h.login()).status).toBe(429);
    h.advance(15 * 60_000);
    expect((await h.login()).status).toBe(200);
  });

  it("session ends after 30 days, on password change, and on logout", async () => {
    await h.login();
    h.advance(29 * 86_400_000);
    expect((await h.req("GET", "/decks")).status).toBe(200);
    h.advance(2 * 86_400_000);
    expect((await h.req("GET", "/decks")).status).toBe(401);

    await h.login();
    await setPassword(h.db, "another password");
    expect((await h.req("GET", "/decks")).status).toBe(401);

    await h.login("another password");
    const out = await h.req("POST", "/auth/logout");
    expect(out.headers.get("set-cookie")).toMatch(/Max-Age=0/);
  });

  it("503 until a password is set", async () => {
    await h.db.update(settings).set({ password_hash: null }).where(eq(settings.id, 1));
    expect((await h.login()).status).toBe(503);
  });
});
