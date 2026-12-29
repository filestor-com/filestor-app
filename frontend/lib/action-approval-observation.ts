// An uncertain write receipt is only a UI replay guard, never authorization.
// Public request IDs and a fixed verb are the only persisted values.
export type ApprovalWrite = "start" | "approve" | "deny" | "denyRevoke";
const prefix = "filestor.action-write.";
export function readApprovalWrite(id: string): ApprovalWrite | null {
  try {
    const value = sessionStorage.getItem(prefix + id);
    return value === null ? null : ["start", "approve", "deny", "denyRevoke"].includes(value) ? value as ApprovalWrite : "approve";
  } catch { return "approve"; } // Unreadable evidence cannot establish replay safety.
}
export function rememberApprovalWrite(id: string, kind: ApprovalWrite): boolean {
  try { sessionStorage.setItem(prefix + id, kind); return sessionStorage.getItem(prefix + id) === kind; } catch { return false; }
}
export function forgetApprovalWrite(id: string): void {
  try { sessionStorage.removeItem(prefix + id); } catch { /* Retaining a guard is safe. */ }
}
