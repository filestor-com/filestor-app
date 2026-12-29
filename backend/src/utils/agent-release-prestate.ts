/** K/1b reviewed release pre-state keys (docs/design/api-token-platform-authority.md
 *  §6.2 decision 7, §6.3 decision 9). One pure helper maps the raw catalog
 *  rows to the canonical tuples a platform impact fingerprint binds. The
 *  impact read port (find-or-create and redemption) and AgentReleaseService's
 *  handler-time compare-and-set both call it, and the display projector reads
 *  only these keys, so no displayed statement depends on an unbound read.
 *  Every key carries the FULL stored values (never a truncated display form),
 *  so the keyed fingerprint binds every byte of a long legacy value.
 *  Leaf module: no import, no configuration. */

/** The catalog columns a pre-state depends on, as stored. */
export interface ReleasePreStateRow {
  readonly id: string;
  readonly version: string;
  readonly channel: string;
  readonly os: string;
  readonly arch: string;
  readonly url: string;
  readonly sha256: string;
  readonly mandatory: string;
}

/** The publish pre-state query: the effective tuple and the lowercased input
 *  hash (the same values the handler stores and compares). */
export interface ReleaseTupleQuery {
  readonly channel: string;
  readonly os: string;
  readonly arch: string;
  readonly sha256: string;
}

const key = (parts: readonly string[]) => JSON.stringify(parts);
const sorted = (keys: string[]) => keys.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

/** Publish (decision 7): `["tuple", channel, os, arch]`, `["release", id,
 *  version]` for every row of that tuple, and `["sha", id, version, channel,
 *  os, arch]` for every row anywhere whose stored hash, lowercased, equals the
 *  lowercased input hash. */
export function releaseTuplePreStateIds(query: ReleaseTupleQuery, tuple: readonly Pick<ReleasePreStateRow, "id" | "version">[],
  sameHash: readonly Pick<ReleasePreStateRow, "id" | "version" | "channel" | "os" | "arch">[]): string[] {
  return sorted([
    key(["tuple", query.channel, query.os, query.arch]),
    ...tuple.map(row => key(["release", row.id, row.version])),
    ...sameHash.map(row => key(["sha", row.id, row.version, row.channel, row.os, row.arch])),
  ]);
}

/** Delete (decision 9): `["target", id, version, channel, os, arch, sha256,
 *  mandatory, url]` with the full stored values, or `["target", id, ""]` when
 *  the reviewed ID names no row, plus `["release", id, version]` for every row
 *  of the target's tuple (which binds what remains). */
export function releaseTargetPreStateIds(id: string, target: ReleasePreStateRow | null,
  tuple: readonly Pick<ReleasePreStateRow, "id" | "version">[]): string[] {
  return sorted([
    target ? key(["target", target.id, target.version, target.channel, target.os, target.arch, target.sha256, target.mandatory, target.url])
      : key(["target", id, ""]),
    ...tuple.map(row => key(["release", row.id, row.version])),
  ]);
}

/** The decoded keys of either kind. A malformed key fails closed. */
export interface ReleasePreState {
  readonly tuple: readonly [string, string, string] | null;
  readonly releases: readonly { readonly id: string; readonly version: string }[];
  readonly sameHash: readonly { readonly id: string; readonly version: string; readonly channel: string; readonly os: string; readonly arch: string }[];
  readonly target: ReleasePreStateRow | { readonly id: string; readonly absent: true } | null;
}

export function parseReleasePreState(ids: readonly string[] | null): ReleasePreState {
  if (!Array.isArray(ids)) throw new Error("Invalid release pre-state");
  let tuple: ReleasePreState["tuple"] = null, target: ReleasePreState["target"] = null;
  const releases: Array<{ id: string; version: string }> = [];
  const sameHash: Array<{ id: string; version: string; channel: string; os: string; arch: string }> = [];
  for (const id of ids) {
    const parts = JSON.parse(id) as unknown;
    if (!Array.isArray(parts) || parts.some(part => typeof part !== "string")) throw new Error("Invalid release pre-state");
    const [kind, ...rest] = parts as string[];
    if (kind === "tuple" && rest.length === 3 && tuple === null) tuple = [rest[0]!, rest[1]!, rest[2]!];
    else if (kind === "release" && rest.length === 2) releases.push({ id: rest[0]!, version: rest[1]! });
    else if (kind === "sha" && rest.length === 5) sameHash.push({ id: rest[0]!, version: rest[1]!, channel: rest[2]!, os: rest[3]!, arch: rest[4]! });
    else if (kind === "target" && rest.length === 2 && rest[1] === "" && target === null) target = { id: rest[0]!, absent: true };
    else if (kind === "target" && rest.length === 8 && target === null) {
      const [rowId, version, channel, os, arch, sha256, mandatory, url] = rest as [string, string, string, string, string, string, string, string];
      target = { id: rowId, version, channel, os, arch, sha256, mandatory, url };
    } else throw new Error("Invalid release pre-state");
  }
  return { tuple, releases, sameHash, target };
}
