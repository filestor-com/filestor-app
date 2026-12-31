"use client";

import { SupportCenter } from "@/components/support/support-center";
import { useAppSession } from "@/lib/auth-client";
import { canOpenAppAdmin } from "@/lib/app-admin";

export default function AdminSupportPage() {
  const session = useAppSession();
  if (!canOpenAppAdmin(session) || !session.data) return null;
  return <SupportCenter key={session.data.session.id} user={session.data.user} staff />;
}
