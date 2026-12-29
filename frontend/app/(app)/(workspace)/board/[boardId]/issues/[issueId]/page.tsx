"use client";

import { useParams } from "next/navigation";
import { IssueDetailPage } from "@/components/board/issue-detail-page";

/** One issue (docs/design/board-native-ui.md § Navigation). Keyed by the
 *  issue, so another issue starts with no drafts or pending saves. */
export default function BoardIssuePage() {
  const { boardId, issueId } = useParams<{ boardId: string; issueId: string }>();
  return <IssueDetailPage key={`${boardId}/${issueId}`} boardId={boardId} issueId={issueId} />;
}
