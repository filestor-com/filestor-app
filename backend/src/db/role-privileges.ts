import { Client } from "pg";

/**
 * The backend's Postgres role must not hold cluster-wide authority. A
 * superuser connection turns any SQL injection, compromised dependency or
 * leaked backend credential into control of every database on the server
 * (and, through `COPY … PROGRAM`, a shell on the database host).
 * docs/design/security-postgres-app-role.md
 */
export interface DatabaseRolePrivileges {
  /** The effective role (`current_user`). */
  role: string;
  /** The authenticated login: `session_user`, or whoever the connection is
   *  after `RESET SESSION AUTHORIZATION` / `RESET ROLE` if that differs. A
   *  connection-time `role` (or `session_authorization`) setting can make the
   *  effective role look unprivileged while any SQL can return to the login,
   *  so its privileges count too. */
  sessionRole: string;
  superuser: boolean;
  createRole: boolean;
  createDatabase: boolean;
  replication: boolean;
  bypassRowLevelSecurity: boolean;
  /** Roles any of those identities is a direct or indirect member of that
   *  carry one of the attributes above, or are predefined (`pg_*`) roles
   *  other than `pg_database_owner`. A member can use them through SET ROLE
   *  or inheritance even though its own attributes are all false. */
  privilegedMemberships: string[];
}

/** Everything that disqualifies the role, in the order it's reported. Empty
 *  for a least-privilege role. */
export function elevatedRoleAttributes(p: DatabaseRolePrivileges): string[] {
  return [
    p.superuser && "SUPERUSER",
    p.createRole && "CREATEROLE",
    p.createDatabase && "CREATEDB",
    p.replication && "REPLICATION",
    p.bypassRowLevelSecurity && "BYPASSRLS",
    ...p.privilegedMemberships.map((role) => `membership in ${role}`),
  ].filter((name): name is string => typeof name === "string");
}

/** Reads the cluster attributes and privileged memberships of every identity
 *  the connection can act as (the effective role, the session role, and the
 *  login it returns to after a reset) over one short-lived connection,
 *  before anything else (migrations included) runs as them. Attributes are
 *  the union. Every predefined role but `pg_database_owner` grants reach
 *  beyond the app's own database (server files and programs, every table,
 *  other sessions, checkpoints, maintenance, monitoring, reserved
 *  connections, …), so any such membership disqualifies; the app role joins
 *  `pg_database_owner` by owning its database, and it carries no privilege
 *  beyond that. */
export async function readDatabaseRolePrivileges(connectionString: string): Promise<DatabaseRolePrivileges> {
  const client = new Client({ connectionString });
  await client.connect();
  try {
    const before = await client.query<{ current: string; session: string }>(
      "SELECT current_user AS current, session_user AS session",
    );
    // What any SQL on this connection could return to.
    await client.query("RESET SESSION AUTHORIZATION");
    await client.query("RESET ROLE");
    const after = await client.query<{ login: string }>("SELECT session_user AS login");
    const { current, session } = before.rows[0]!;
    const login = after.rows[0]!.login;
    const identities = [...new Set([current, session, login])];

    const { rows } = await client.query<{
      rolname: string; rolsuper: boolean; rolcreaterole: boolean; rolcreatedb: boolean;
      rolreplication: boolean; rolbypassrls: boolean;
    }>(
      "SELECT rolname, rolsuper, rolcreaterole, rolcreatedb, rolreplication, rolbypassrls FROM pg_roles WHERE rolname = ANY($1::text[])",
      [identities],
    );
    if (rows.length !== identities.length) {
      throw new Error("Could not read the database role's privileges (role not found in pg_roles)");
    }
    // pg_has_role(…, 'MEMBER') covers direct and indirect membership,
    // whether or not it inherits.
    const memberships = await client.query<{ rolname: string }>(
      `SELECT r.rolname FROM pg_roles r
        WHERE NOT (r.rolname = ANY($1::text[]))
          AND EXISTS (SELECT 1 FROM unnest($1::text[]) AS id(name) WHERE pg_has_role(id.name, r.oid, 'MEMBER'))
          AND (r.rolsuper OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication OR r.rolbypassrls
               OR (r.rolname LIKE 'pg\\_%' AND r.rolname <> 'pg_database_owner'))
        ORDER BY r.rolname`,
      [identities],
    );
    const any = (attribute: keyof (typeof rows)[number]) => rows.some((row) => row[attribute] === true);
    // A connection-time `role` setting can make a predefined role itself the
    // effective identity; it then isn't one of its own memberships.
    const predefinedIdentities = identities.filter((name) => isDisqualifyingPredefinedRole(name));
    return {
      role: current,
      sessionRole: login !== current ? login : session,
      superuser: any("rolsuper"),
      createRole: any("rolcreaterole"),
      createDatabase: any("rolcreatedb"),
      replication: any("rolreplication"),
      bypassRowLevelSecurity: any("rolbypassrls"),
      privilegedMemberships: [...new Set([...predefinedIdentities, ...memberships.rows.map((m) => m.rolname)])].sort(),
    };
  } finally {
    await client.end();
  }
}

/**
 * Production refuses to boot as a role holding any elevated attribute or
 * privileged membership, so a deploy pointed at the superuser fails closed
 * instead of running every migration and request with cluster authority.
 * Development and test keep working against a superuser (the local stack,
 * CI and e2e create throwaway databases with it) and only get a warning.
 */
export async function assertLeastPrivilegeDatabaseRole(
  connectionString: string,
  env: NodeJS.ProcessEnv = process.env,
  read: (url: string) => Promise<DatabaseRolePrivileges> = readDatabaseRolePrivileges,
  warn: (message: string) => void = console.warn,
): Promise<void> {
  let privileges: DatabaseRolePrivileges;
  try {
    privileges = await read(connectionString);
  } catch (error) {
    // Outside production, initDatabase creates a missing database (Playwright
    // starts the backend before its global setup creates the run's database),
    // and the check would only warn anyway. Production databases are created
    // by db/initdb, so a missing one there is a real failure.
    if (env.NODE_ENV !== "production" && isMissingDatabase(error)) {
      warn("WARNING: the database doesn't exist yet, so its role's privileges weren't checked before it was created.");
      return;
    }
    throw error;
  }
  const elevated = elevatedRoleAttributes(privileges);
  if (elevated.length === 0) return;
  const who = privileges.sessionRole === privileges.role
    ? `"${privileges.role}"`
    : `"${privileges.role}" (logged in as "${privileges.sessionRole}")`;
  const message =
    `The backend's Postgres role ${who} holds ${elevated.join(", ")}. ` +
    "Connect as the least-privilege app role instead (POSTGRES_USER/POSTGRES_PASSWORD in backend/.env = " +
    "POSTGRES_APP_USER/POSTGRES_APP_PASSWORD in db/.env); keep the superuser for bootstrap, backups and admin. " +
    "See docs/deployment/README.md#database-bootstrap-and-backups.";
  if (env.NODE_ENV === "production") throw new Error(message);
  warn(`WARNING: ${message}`);
}

/** Every predefined role (`pg_*`) grants reach beyond the app's database,
 *  except `pg_database_owner`, which the app role holds by owning it. */
function isDisqualifyingPredefinedRole(name: string): boolean {
  return name.startsWith("pg_") && name !== "pg_database_owner";
}

/** Postgres `3D000` (invalid_catalog_name): the target database doesn't exist. */
function isMissingDatabase(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { code?: unknown }).code === "3D000";
}
