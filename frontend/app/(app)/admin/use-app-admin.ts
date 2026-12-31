"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useAppSession } from "@/lib/auth-client";
import { canOpenAppAdmin } from "@/lib/app-admin";
import { HOME_PATH } from "@/lib/landing";

export function useAppAdmin() {
  const router = useRouter();
  const session = useAppSession();
  const userId = session.data?.user?.id;
  const allowed = canOpenAppAdmin(session);
  useEffect(() => {
    if (!session.isPending && !allowed) router.replace(userId ? HOME_PATH : "/login");
  }, [session.isPending, allowed, userId, router]);

  const current = session.data?.session;
  return allowed ? JSON.stringify([userId, current?.id, current?.activeOrganizationId]) : null;
}
