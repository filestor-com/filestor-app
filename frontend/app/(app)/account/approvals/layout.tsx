"use client";
import { useApprovalReturnArrival } from "@/components/account/use-approval-return-arrival";
export default function ApprovalLayout({ children }: { children: React.ReactNode }) {
  useApprovalReturnArrival();
  return children;
}
