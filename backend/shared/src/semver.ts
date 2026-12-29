const SEMVER_RE = /^(?:v)?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;
const RELEASE_VERSION_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

type ParsedSemver = { core: [number, number, number]; prerelease: string[] };

function parseSemver(value: string): ParsedSemver | null {
  const match = value.match(SEMVER_RE);
  if (!match) return null;
  return {
    core: [Number(match[1]), Number(match[2]), Number(match[3])],
    prerelease: match[4] ? match[4].split(".") : [],
  };
}

/** Compare semantic versions. Invalid inputs sort below valid versions. */
export function compareSemver(left: string, right: string): number {
  const a = parseSemver(left);
  const b = parseSemver(right);
  if (!a || !b) {
    if (a) return 1;
    if (b) return -1;
    return left === right ? 0 : left < right ? -1 : 1;
  }

  for (let index = 0; index < a.core.length; index++) {
    if (a.core[index] !== b.core[index]) return a.core[index] - b.core[index];
  }
  if (a.prerelease.length === 0 || b.prerelease.length === 0) {
    if (a.prerelease.length === b.prerelease.length) return 0;
    return a.prerelease.length === 0 ? 1 : -1;
  }

  const length = Math.min(a.prerelease.length, b.prerelease.length);
  for (let index = 0; index < length; index++) {
    const x = a.prerelease[index];
    const y = b.prerelease[index];
    if (x === y) continue;
    const xNumeric = /^\d+$/.test(x);
    const yNumeric = /^\d+$/.test(y);
    if (xNumeric && yNumeric) return Number(x) - Number(y);
    if (xNumeric) return -1;
    if (yNumeric) return 1;
    return x < y ? -1 : 1;
  }
  return a.prerelease.length - b.prerelease.length;
}

export function isSemver(value: string): boolean {
  // Preserve the release-upload contract: comparison tolerates common
  // display forms, while persisted agent releases remain the strict form
  // historically accepted by the backend.
  return RELEASE_VERSION_RE.test(value);
}

/** K/1 decision 26: a numeric identifier the comparator converts exactly and
 *  spells one way: `0`, or 1–15 digits without a leading zero (at most
 *  999,999,999,999,999 < 2^53 − 1). */
const SAFE_NUMERIC_IDENTIFIER = /^(?:0|[1-9]\d{0,14})$/;

/** Whether `compareSemver` orders `value` exactly against every other value
 *  for which this also holds (K/1 decision 26). True for a value the
 *  comparator does not parse as semver (it sorts such values by their string,
 *  which is deterministic); for a parsed value every core number and every
 *  all-digit prerelease identifier must be a safe numeric identifier.
 *  `compareSemver` itself is unchanged. */
export function semverOrderingIsExact(value: string): boolean {
  const match = value.match(SEMVER_RE);
  if (!match) return true;
  const numeric = [match[1]!, match[2]!, match[3]!, ...(match[4] ? match[4].split(".").filter((part) => /^\d+$/.test(part)) : [])];
  return numeric.every((part) => SAFE_NUMERIC_IDENTIFIER.test(part));
}

/** K/1 decision 26: the release-input rule for a new `version` that is
 *  already strict semver (`isSemver`): every core number and every all-digit
 *  prerelease identifier is a safe numeric identifier. */
export function hasSafeSemverIdentifiers(value: string): boolean {
  return isSemver(value) && semverOrderingIsExact(value);
}
