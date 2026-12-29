// Board rank planning (docs/design/board-m1-domain.md § Patch, ordering and
// retry rules). Pure bigint arithmetic, never JavaScript numbers. Ranks are
// positive; S = 2^32 spacing; MAX = 2^63 - 1.
import { BOARD_RANK_MAX, BOARD_RANK_SPACING } from "@filestor/shared/boards";

export interface RankedRow {
  id: string;
  rank: bigint;
}

export type RankPlan =
  /** Only the moved or created row gets this rank. */
  | { kind: "single"; rank: bigint }
  /** Rewrite these existing rows (order preserved) and give the moved or
   *  created row `rank`. At most 256 neighbours are touched. */
  | { kind: "rebalance"; rank: bigint; neighbours: RankedRow[] }
  /** No window up to 256 neighbours has room: 409 BOARD_ORDER_DENSE. */
  | { kind: "dense" };

const WINDOWS = [64, 128, 256] as const;

/** Midpoint between a predecessor (0 at the start) and the anchor, or an
 *  append at max + S; null when there is no positive integer gap. */
export function simpleRank(predecessor: bigint | null, anchor: bigint | null, max: bigint | null): bigint | null {
  if (anchor === null) {
    const next = (max ?? 0n) + BOARD_RANK_SPACING;
    return next <= BOARD_RANK_MAX ? next : null;
  }
  const low = predecessor ?? 0n;
  if (anchor - low < 2n) return null;
  return low + (anchor - low) / 2n;
}

/** Local rebalance around insertion index `position` in `ordered` (every
 *  other row of the board in rank order, the moved row excluded). */
export function rebalance(ordered: readonly RankedRow[], position: number): RankPlan {
  for (const window of WINDOWS) {
    const size = Math.min(window, ordered.length);
    let lo = Math.max(0, position - Math.floor(size / 2));
    const hi = Math.min(ordered.length, lo + size);
    lo = Math.max(0, hi - size);
    const left = lo === 0 ? 0n : ordered[lo - 1]!.rank;
    const right = hi === ordered.length ? BOARD_RANK_MAX : ordered[hi]!.rank;
    const rows = hi - lo + 1;
    const spread = (right - left) / BigInt(rows + 1);
    const step = spread < BOARD_RANK_SPACING ? spread : BOARD_RANK_SPACING;
    if (step < 2n) {
      if (size === ordered.length) break;
      continue;
    }
    const neighbours: RankedRow[] = [];
    let rank = 0n;
    let j = 1n;
    for (let index = lo; index <= hi; index++) {
      if (index === position) rank = left + j * step;
      else neighbours.push({ id: ordered[index > position ? index - 1 : index]!.id, rank: left + j * step });
      j += 1n;
    }
    // `index` walks result slots lo..hi; slot `position` is the new row and
    // the existing rows keep their relative order around it.
    return { kind: "rebalance", rank, neighbours };
  }
  return { kind: "dense" };
}
