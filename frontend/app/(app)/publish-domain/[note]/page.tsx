"use client";

import { useCallback } from "react";
import { useParams } from "next/navigation";
import { PublishedNote } from "@/components/notes/published-note";
import { usePublicPublishActions } from "@/lib/hooks";

/** Internal target for custom publish domains. Middleware rewrites
 *  https://<verified-domain>/<noteSlug> here while preserving the public URL. */
export default function PublishDomainPage() {
  const { note } = useParams<{ note: string }>();
  const publish = usePublicPublishActions();
  const domain = typeof window === "undefined" ? "" : window.location.hostname;
  const load = useCallback(() => publish.contentByDomain(domain, note), [publish, domain, note]);
  const makeAssetUrl = useCallback(
    (relPath: string) => publish.assetUrlByDomain(domain, note, relPath),
    [publish, domain, note],
  );
  return <PublishedNote load={load} makeAssetUrl={makeAssetUrl} />;
}
