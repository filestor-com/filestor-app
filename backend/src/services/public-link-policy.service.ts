import { canWriteFiles, type BillingWriteGate } from "./access-policy.service";
import type { FileSystemService } from "./filesystem.service";

/** Transport-neutral verdict for "may this member mint a public link
 *  (share or publish) for `path`". The route maps `status` onto the
 *  Elysia `set` object; the wording comes from the caller's
 *  `missingMessage`/`nonFileMessage` so share vs publish keep their
 *  distinct copy. */
export type PublicLinkSource =
  | { ok: true; filename: string }
  | { ok: false; status: number; error: string };

/** Ordering preserved verbatim from the route-layer helper this
 *  replaces: billing/permission write-gate FIRST (deny before any
 *  storage round-trip leaks existence), then the extension gate, then
 *  the storage stat. Errors from `getFileInfo` collapse to 404. */
export async function resolvePublicLinkSource(params: {
  organizationId: string;
  member: { role: string };
  billingAuthorized: boolean;
  path: string;
  fsService: FileSystemService;
  billingWriteGate: BillingWriteGate;
  requireMarkdown?: boolean;
  missingMessage: string;
  nonFileMessage: string;
}): Promise<PublicLinkSource> {
  if (!(await canWriteFiles(params.member, params.organizationId, params.billingWriteGate, params.billingAuthorized))) {
    return { ok: false, status: 403, error: "Forbidden" };
  }
  if (params.requireMarkdown && !/\.(md|markdown)$/i.test(params.path)) {
    return { ok: false, status: 400, error: "Only Markdown notes can be published" };
  }
  try {
    const info = await params.fsService.getFileInfo(params.organizationId, params.path);
    if (info.type !== "file") {
      return { ok: false, status: 400, error: params.nonFileMessage };
    }
    return { ok: true, filename: info.name };
  } catch {
    return { ok: false, status: 404, error: params.missingMessage };
  }
}
