import { IssueListPage } from "@/components/issues/issue-list";

export default async function Database({ params }: { params: Promise<{ databaseId: string }> }) {
  const { databaseId } = await params;
  return <IssueListPage key={databaseId} db={databaseId} />;
}
