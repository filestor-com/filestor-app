import { IssueBoundary } from "@/components/issues/issue-boundary";

export default function IssuesLayout({ children }: { children: React.ReactNode }) {
  return <IssueBoundary>{children}</IssueBoundary>;
}
