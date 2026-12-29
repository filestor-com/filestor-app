import { TICKET_KEY_MAX, TICKET_LEVELS, TICKET_LIMIT } from "./issues";

export interface TicketIdentity {
  id: string;
  parentId: string | null;
  number: number;
  nextChild: number;
}

export interface TicketPath extends TicketIdentity {
  path: number[];
  key: string;
}

export function compareTicketPaths(a: TicketPath, b: TicketPath) {
  for (let i = 0; i < Math.min(a.path.length, b.path.length); i++) {
    if (a.path[i] !== b.path[i]) return a.path[i]! - b.path[i]!;
  }
  return a.path.length - b.path.length;
}

/** Parent chains are bounded even for malformed customer-owned snapshots.
 *  Resolve each ID once and derive display keys only from the current tree. */
export function ticketPaths(prefix: string, rows: TicketIdentity[], nextRoot: number) {
  const invalid = (): never => { throw new Error("Invalid ticket hierarchy"); };
  const counter = (n: number) => Number.isInteger(n) && n >= 1 && n <= TICKET_LIMIT + 1;
  if (!counter(nextRoot) || rows.length > TICKET_LIMIT) invalid();
  const byId = new Map(rows.map((row) => [row.id, row]));
  if (byId.size !== rows.length) invalid();
  const paths = new Map<string, TicketPath>();
  const keys = new Map<string, TicketPath>();
  for (const row of rows) {
    const missing: TicketIdentity[] = [];
    let cursor: TicketIdentity | undefined = row;
    while (cursor && !paths.has(cursor.id)) {
      if (!cursor.id || missing.length >= TICKET_LEVELS || !counter(cursor.nextChild)) invalid();
      missing.push(cursor);
      cursor = cursor.parentId === null ? undefined : byId.get(cursor.parentId) ?? invalid();
    }
    while (missing.length) {
      const child = missing.pop()!;
      const parent = child.parentId === null ? null : paths.get(child.parentId) ?? invalid();
      if (!counter(child.number) || child.number >= (parent?.nextChild ?? nextRoot)) invalid();
      const path = [...(parent?.path ?? []), child.number];
      const key = prefix + "-" + path.join(".");
      if (path.length > TICKET_LEVELS || key.length > TICKET_KEY_MAX || keys.has(key)) invalid();
      const item = { ...child, path, key };
      keys.set(key, item);
      paths.set(item.id, item);
    }
  }
  return { byId: paths, byKey: keys };
}
