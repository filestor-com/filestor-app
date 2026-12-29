"use client";
import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { useAppSession } from "@/lib/auth-client";
import { approvalReturnPath, approvalReturnStorage, consumeApprovalReturn, rememberApprovalReturn } from "@/lib/api-token-navigation";
/** Google completes directly at the approval route instead of revisiting login. */
export function useApprovalReturnArrival() {
  const pathname = usePathname(), session = useAppSession();
  useEffect(() => {
    if (!session.isPending && session.data?.user.id && approvalReturnPath(pathname)
      && rememberApprovalReturn("", approvalReturnStorage) === pathname) consumeApprovalReturn(pathname, approvalReturnStorage);
  }, [pathname, session.isPending, session.data?.user.id]);
}
