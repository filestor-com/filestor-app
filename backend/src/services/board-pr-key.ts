// Which board issue a pull request belongs to (docs/design/board-github-pr-links.md,
// L2): the first of this board's issue keys in its head branch, then its
// title, as `KEY-12` in any case, as a whole word. Pure: the pull request's
// text is read here and never stored.

/** Branch names and titles past this many characters aren't searched further. */
const MAX_TEXT = 1_024;

function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * The issue number the pull request names for a board with key `boardKey`,
 * or null. `headLabel` is GitHub's `owner:branch`; only the branch is
 * searched. Word boundaries are any character other than a letter or a
 * digit, so `sung/token-3-presets` and `TOKEN-3: presets` match TOKEN-3, and
 * `TOKEN-31` or `XTOKEN-3` don't match TOKEN-3.
 */
export function pullRequestIssueNumber(boardKey: string, headLabel: string, title: string): bigint | null {
  const key = boardKey.trim();
  if (key.length === 0) return null;
  const pattern = new RegExp(`(?<![\\p{L}\\p{N}])${escape(key)}-([1-9][0-9]{0,15})(?![\\p{L}\\p{N}])`, "iu");
  const colon = headLabel.indexOf(":");
  const branch = colon >= 0 ? headLabel.slice(colon + 1) : headLabel;
  for (const text of [branch, title]) {
    const match = pattern.exec(text.slice(0, MAX_TEXT));
    if (match) return BigInt(match[1]!);
  }
  return null;
}

/** A board key followed by an issue number: 2–10 letters and digits starting
 *  with a letter, as board keys are (BOARD_KEY_PATTERN), as a whole word. */
const ANY_KEY = /(?<![\p{L}\p{N}])([A-Za-z][A-Za-z0-9]{1,9})-([1-9][0-9]{0,15})(?![\p{L}\p{N}])/gu;

/**
 * PRLINK-10: the board keys a pull request names, first the branch's then
 * the title's, in order and without repeats, uppercased as keys are stored.
 * The caller links the pull request to the first that is a board of the
 * workspace.
 */
export function pullRequestKeys(headLabel: string, title: string): string[] {
  const colon = headLabel.indexOf(":");
  const branch = colon >= 0 ? headLabel.slice(colon + 1) : headLabel;
  const keys: string[] = [];
  for (const text of [branch, title]) {
    for (const match of text.slice(0, MAX_TEXT).matchAll(ANY_KEY)) {
      const key = match[1]!.toUpperCase();
      if (!keys.includes(key)) keys.push(key);
    }
  }
  return keys;
}
