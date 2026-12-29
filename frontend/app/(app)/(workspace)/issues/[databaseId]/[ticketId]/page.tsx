import { TicketDetail } from "@/components/issues/ticket-detail";

export default async function Issue({ params }: { params: Promise<{ databaseId: string; ticketId: string }> }) {
  const { databaseId, ticketId } = await params;
  return <TicketDetail key={JSON.stringify([databaseId, ticketId])} db={databaseId} id={ticketId} />;
}
