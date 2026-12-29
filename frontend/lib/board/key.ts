import { BOARD_KEY_PATTERN } from "@filestor/shared/boards";

/** A board key suggested from its name: the initials of a several-word
 *  name, else the first letters, uppercased (`Operations` → `OPER`,
 *  `Field Ops Team` → `FOT`). Empty when no valid key can be derived. */
export function suggestBoardKey(name: string): string {
  const words = name.toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean);
  const first = words.findIndex((word) => /^[A-Z]/.test(word));
  if (first < 0) return "";
  const usable = words.slice(first);
  const key = usable.length > 1 ? usable.map((word) => word[0]).join("").slice(0, 4) : usable[0].slice(0, 4);
  const padded = key.length >= 2 ? key : usable.join("").slice(0, 4);
  return BOARD_KEY_PATTERN.test(padded) ? padded : "";
}

/** A key as typed: uppercase, letters and digits only, at most 10. */
export function normalizeBoardKey(value: string): string {
  return value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 10);
}
