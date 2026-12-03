// Set the login password: `pnpm --filter be set-password` then type it (min 8 chars).
// Stores only the argon2id hash in settings.password_hash. Existing sessions end.
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { createDb } from "../db/client.js";
import { requireEnv } from "../env.js";
import { setPassword } from "../auth.js";

const rl = createInterface({ input: stdin, output: stdout });
const password = await rl.question("New password: ");
rl.close();
if (password.length < 8) {
  console.error("password must be at least 8 characters");
  process.exit(1);
}
const { db, close } = createDb(requireEnv("DATABASE_URL"));
await setPassword(db, password);
await close();
console.log("password set");
