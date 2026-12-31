import type { SupportPage, SupportTicket, SupportSummary } from "@filestor/shared/contracts";
import type { SupportService, Thread, TicketRow } from "../../services/support.service";

function summary(ticket: Omit<TicketRow, "message"> & { attachmentCount: number }): SupportSummary {
  const { number, name, email, status, subject, category, createdAt, updatedAt } = ticket;
  return { number, name, email, status, subject, category, attachmentCount: ticket.attachmentCount, createdAt: createdAt.toISOString(), updatedAt: updatedAt.toISOString() };
}

export function supportPage(result: Awaited<ReturnType<SupportService["list"]>>): SupportPage {
  const counts = { open: 0, "in-progress": 0, resolved: 0, closed: 0 };
  for (const row of result.counts) counts[row.status] = row.total;
  return { tickets: result.rows.map(summary), counts, hasMore: result.hasMore };
}

export function supportThread({ ticket, replies, files }: Thread): SupportTicket {
  const attachments = (reply: string | null) => files.filter(f => f.replyId === reply)
    .map(({ id, name, size }) => ({ id, name, size }));
  const originalFiles = attachments(null);
  return {
    ...summary({ ...ticket, attachmentCount: originalFiles.length }), guest: ticket.guest, message: ticket.message, files: originalFiles,
    replies: replies.map(({ id, fromSupport, staffAuthor, message, createdAt }) => ({
      id, fromSupport, staffAuthor, message, createdAt: createdAt.toISOString(), files: attachments(id),
    })),
  };
}
