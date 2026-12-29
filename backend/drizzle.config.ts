import { defineConfig } from "drizzle-kit";
import { databaseUrlFromEnv } from "./src/db/connection-config";

// Built from POSTGRES_* (backend/.env) — no DATABASE_URL knob. Falls back to
// the local dev DB when those aren't set, so `drizzle-kit` stays usable in a
// bare checkout.
let url: string;
try {
  url = databaseUrlFromEnv();
} catch {
  url = "postgres://postgres:postgres@127.0.0.1:54320/filestor";
}

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/db/schema.ts",
  out: "./drizzle",
  dbCredentials: {
    url,
  },
});
