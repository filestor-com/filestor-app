import { API_TOKEN_ACTION_APPROVAL_PATH_PATTERN, apiTokenActionApprovalPath } from "@filestor/shared/api-tokens";
import { API_TOKEN_REVIEW_PATH } from "./api-token-ui";
import { HOME_PATH } from "./landing";
/** Full document entry is required to install the review referrer policy. */
export function enterTokenReview() { window.location.replace(API_TOKEN_REVIEW_PATH); }
/** Called only with the Model-validated result of an explicit Google action. */
export function navigateTokenGoogle(url: string) { window.location.assign(url); }

/** A fixed relative destination, never an arbitrary callback URL. */
export const approvalReturnPath = (value: unknown): string | null => typeof value === "string" && API_TOKEN_ACTION_APPROVAL_PATH_PATTERN.test(value) ? value : null;
/** Ordinary login must replace the document to install approval headers. */
export function enterApprovalReturn(value: unknown): boolean {
  const path = approvalReturnPath(value);
  if (!path) return false;
  window.location.replace(path);
  return true;
}
export function enterActionApproval(id: string) {
  const path = approvalReturnPath(apiTokenActionApprovalPath(id));
  if (path) window.location.replace(path);
}
const APPROVAL_RETURN_KEY = "filestor.approval-return";
export function rememberApprovalReturn(search: string, storage: Pick<Storage, "getItem" | "setItem" | "removeItem">): string | null {
  const params = new URLSearchParams(search), values = params.getAll("returnTo");
  let destination: string | null = null;
  try {
    if (!values.length) destination = approvalReturnPath(storage.getItem(APPROVAL_RETURN_KEY));
    else if (values.length === 1) destination = approvalReturnPath(values[0]);
    if (destination) storage.setItem(APPROVAL_RETURN_KEY, destination); else storage.removeItem(APPROVAL_RETURN_KEY);
  } catch { destination = values.length === 1 ? approvalReturnPath(values[0]) : destination; }
  return destination;
}
export function consumeApprovalReturn(value: unknown, storage: Pick<Storage, "removeItem">): string {
  try { storage.removeItem(APPROVAL_RETURN_KEY); } catch { /* fixed path only, even if browser storage is unavailable */ }
  return approvalReturnPath(value) ?? HOME_PATH;
}
export const approvalReturnStorage = {
  getItem: (key: string) => window.sessionStorage.getItem(key),
  setItem: (key: string, value: string) => window.sessionStorage.setItem(key, value),
  removeItem: (key: string) => window.sessionStorage.removeItem(key),
};
