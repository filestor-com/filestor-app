export const SUPPORT_CATEGORIES = {
  general: "General Inquiry",
  billing: "Billing",
  technical: "Technical Support",
  bug: "Bug Report",
  "feature-request": "Feature Request",
} as const;
export const SUPPORT_STATUSES = {
  open: "Open", "in-progress": "In Progress", resolved: "Resolved", closed: "Closed",
} as const;
export type SupportCategory = keyof typeof SUPPORT_CATEGORIES;
export type SupportStatus = keyof typeof SUPPORT_STATUSES;
export type SupportFilter = SupportStatus | "active" | "done" | "all";
export const activeTicket = (status: SupportStatus) => status === "open" || status === "in-progress";
export const SUPPORT_LIMITS = {
  subject: 200, message: 20_000, files: 5, fileBytes: 10 * 1024 ** 2,
  ticketFiles: 25, ticketBytes: 50 * 1024 ** 2, replies: 200,
};
export type SupportScope = { userId: string; staff: boolean };
export type SupportLookup = { number: number; email: string; token: string };
export type SupportReceipt = { number: number; emailed: boolean; token?: string };
export type SupportDraft = { subject: string; category: SupportCategory; message: string };
export type SupportSummary = Omit<SupportDraft, "message"> & {
  number: number; name: string; email: string; status: SupportStatus;
  createdAt: string; updatedAt: string; attachmentCount: number;
};
export type SupportPage = {
  tickets: SupportSummary[]; counts: Record<SupportStatus, number>; hasMore: boolean;
};
export type SupportFile = { id: string; name: string; size: number };
export type SupportReply = {
  staffAuthor?: { name: string; email: string };
  id: string; fromSupport: boolean; message: string; createdAt: string; files: SupportFile[];
};
export type SupportTicket = SupportSummary & {
  guest: boolean; message: string; files: SupportFile[]; replies: SupportReply[];
};
