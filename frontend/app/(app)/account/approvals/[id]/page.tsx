import { ActionApproval } from "@/components/account/action-approval";
export default async function ActionApprovalPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <ActionApproval key={id} id={id} />;
}
