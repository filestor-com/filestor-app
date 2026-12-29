// G3d access loss (docs/design/board-github.md § G3 contract): a binding's
// pull requests are withheld while it is paused for access, was unlinked
// after losing access (a revoked binding is never a retained snapshot), or
// its account is suspended or removed. Copies are no longer quarantined
// (docs/design/board-github-imports-removed.md, PR 3d). The binding facts
// (board-github-facts.repository.ts) read it for every board-file read.
import { sql, type SQL } from "drizzle-orm";

/** A binding `gb` (with its account `ga`) that lost access. The board-file
 *  adapters receive it per binding as a Postgres fact (S1j-1). */
export const BINDING_QUARANTINED_SQL = `((gb.status = 'paused' AND gb.pause_reason = 'access')
  OR (gb.status IN ('unlinked', 'removing') AND gb.last_error_code = 'BOARD_GITHUB_ACCESS_LOST')
  OR ga.status IN ('suspended', 'removed'))`;

/** A linked pull request (alias `p`) whose own binding lost access: it is
 *  withheld wherever it is linked, even from another repository's copy. */
export const PR_UNAVAILABLE_SQL = `EXISTS (SELECT 1 FROM board_github_binding pb
    LEFT JOIN board_github_account pa ON pa.organization_id = pb.organization_id AND pa.id = pb.account_id
  WHERE pb.organization_id = p.organization_id AND pb.id = p.binding_id
    AND ((pb.status = 'paused' AND pb.pause_reason = 'access') OR (pb.status IN ('unlinked', 'removing') AND pb.last_error_code = 'BOARD_GITHUB_ACCESS_LOST')
      OR COALESCE(pa.status IN ('suspended', 'removed'), false)))`;
export const PR_UNAVAILABLE: SQL = sql.raw(PR_UNAVAILABLE_SQL);
