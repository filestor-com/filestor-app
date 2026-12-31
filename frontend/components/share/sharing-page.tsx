"use client";

import { Globe, Link2 } from "lucide-react";
import { PublishedPages } from "@/components/publishing/published-pages";
import { PageHeader } from "@/components/shell/page-header";
import { useShellRoleGeneration } from "@/components/shell/shell-role";
import { WorkspacePage } from "@/components/shell/workspace-page";
import { SHARING_NAVIGATION } from "@/lib/sharing-navigation";
import { PublicLinksCard } from "./public-links-card";

export function SharingPage({ section }: { section: keyof typeof SHARING_NAVIGATION }) {
  const generation = useShellRoleGeneration();
  const { label, parent } = SHARING_NAVIGATION[section];
  const Icon = section === "Notes" ? Globe : Link2;
  return (
    <WorkspacePage>
      <PageHeader title={label} crumbs={[{ name: section, href: parent }]} icon={<Icon size={20} aria-hidden />} />
      {section === "Notes" ? <PublishedPages key={generation} /> : <PublicLinksCard key={generation} kind="download" />}
    </WorkspacePage>
  );
}
