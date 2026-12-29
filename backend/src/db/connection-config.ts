/**
 * Postgres connection config — built from discrete POSTGRES_* env vars.
 *
 * The app has NO `DATABASE_URL` knob. Host/port/user/password/db come from
 * backend/.env (the single source of backend config); compose injects the
 * same vars into the backend container via env_file. This is the one place
 * that assembles them into the connection string the `pg` driver wants.
 *
 * Credentials are percent-encoded, so passwords containing URL-unsafe
 * characters (@ : / ? # space …) work without manual escaping.
 *
 * TLS: `POSTGRES_SSLMODE` (and optionally `POSTGRES_SSLROOTCERT`) are appended
 * as `sslmode` / `sslrootcert` query params, which `pg` parses natively. The
 * default compose topology puts Postgres on a private Docker network where
 * plaintext is fine, so omitting them keeps the existing behavior — but the
 * moment the database sits across a network you don't fully control (separate
 * host, peered VPC, another datacenter) it needs `POSTGRES_SSLMODE=verify-full`
 * plus a CA path. Note that migration 0016 requires the `pg_textsearch`
 * extension, so the target is a self-hosted Postgres either way.
 *
 * `uselibpqcompat=true` is appended with it, and is load-bearing. Without it
 * `pg-connection-string` collapses `prefer` / `require` / `verify-ca` into
 * `verify-full` (with a deprecation warning) — so `POSTGRES_SSLMODE=require`
 * against the self-signed cert on a self-hosted Postgres would hard-fail at
 * boot with SELF_SIGNED_CERT_IN_CHAIN instead of doing what libpq (and this
 * file's docs) say it does. With the flag set, each mode means what the
 * Postgres documentation says it means, with one driver caveat: `prefer`
 * cannot fall back to plaintext the way libpq does — node-postgres has no
 * downgrade path, so it behaves as "TLS without certificate verification."
 */
export function databaseUrlFromEnv(env: NodeJS.ProcessEnv = process.env): string {
  const host = env.POSTGRES_HOST;
  const user = env.POSTGRES_USER;
  const password = env.POSTGRES_PASSWORD;
  // `||` (not `??`) so an empty-string env var falls back to the default
  // rather than producing a malformed URL (empty port) or a silent
  // wrong-database connection (empty db name → pg uses the username).
  const db = env.POSTGRES_DB || "filestor";
  const port = env.POSTGRES_PORT || "5432";

  const missing = (
    [
      ["POSTGRES_HOST", host],
      ["POSTGRES_USER", user],
      ["POSTGRES_PASSWORD", password],
    ] as const
  )
    .filter(([, v]) => !v)
    .map(([k]) => k);

  if (missing.length > 0) {
    throw new Error(
      `Missing Postgres config: ${missing.join(", ")}. Set these in backend/.env ` +
        `(copy backend/.env.example). In-container/compose: POSTGRES_HOST=postgres-filestor, ` +
        `POSTGRES_PORT=5432. Backend run directly on the host: POSTGRES_HOST=127.0.0.1, ` +
        `POSTGRES_PORT=54320.`,
    );
  }

  if (env.NODE_ENV === "production" && isPlaceholderPostgresPassword(password!)) {
    throw new Error(
      "POSTGRES_PASSWORD is a known placeholder. The backend connects as the least-privilege " +
        "app role (POSTGRES_USER=filestor_app, never the superuser), so generate a unique " +
        "password (e.g. `openssl rand -hex 24`) and use it as POSTGRES_PASSWORD here and as " +
        "POSTGRES_APP_PASSWORD in db/.env, which creates the role on first boot (for an existing " +
        "role, also run ALTER ROLE filestor_app PASSWORD ... as the superuser). " +
        "See docs/deployment/README.md#database-bootstrap-and-backups.",
    );
  }

  const enc = encodeURIComponent;
  const base = `postgres://${enc(user!)}:${enc(password!)}@${host}:${port}/${enc(db)}`;

  const sslMode = env.POSTGRES_SSLMODE?.trim();
  if (!sslMode) return base;
  if (!SSL_MODES.includes(sslMode)) {
    throw new Error(
      `Invalid POSTGRES_SSLMODE "${sslMode}". Expected one of: ${SSL_MODES.join(", ")}.`,
    );
  }
  const params = new URLSearchParams({ sslmode: sslMode, uselibpqcompat: "true" });
  const rootCert = env.POSTGRES_SSLROOTCERT?.trim();
  if (rootCert) params.set("sslrootcert", rootCert);
  return `${base}?${params.toString()}`;
}

/** Passwords the repository's own examples and docs have shipped, plus the
 *  stock Postgres defaults. A production backend refuses them at boot: these
 *  values are public (docs/design/security-postgres-exposure.md). Compared
 *  case-insensitively after trimming. */
const PLACEHOLDER_POSTGRES_PASSWORDS = new Set([
  "change-me",
  "changeme",
  "change_me",
  "<password>",
  "<app-role password>",
  "password",
  "postgres",
  "filestor",
  "filestor_admin",
  "filestor_app",
]);

export function isPlaceholderPostgresPassword(password: string): boolean {
  return PLACEHOLDER_POSTGRES_PASSWORDS.has(password.trim().toLowerCase());
}

/** The `sslmode` values `pg-connection-string` understands. Rejecting anything
 *  else at boot beats silently connecting in plaintext because of a typo like
 *  `POSTGRES_SSLMODE=required`. Note `verify-ca` REQUIRES `POSTGRES_SSLROOTCERT`
 *  under libpq-compat — the driver throws a descriptive error without it. */
const SSL_MODES = ["disable", "prefer", "require", "no-verify", "verify-ca", "verify-full"];
