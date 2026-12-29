"use client";

import { useCallback } from "react";
import { useParams } from "next/navigation";
import { PublishedNote } from "@/components/notes/published-note";
import { usePublicPublishActions } from "@/lib/hooks";

/** Canonical (secret-token) public page for a published note: /p/<token>. */
export default function PublishTokenPage() {
  const { token } = useParams<{ token: string }>();
  const publish = usePublicPublishActions();
  const load = useCallback(() => publish.content(token), [publish, token]);
  const makeAssetUrl = useCallback(
    (relPath: string) => publish.assetUrl(token, relPath),
    [publish, token],
  );
  return <PublishedNote load={load} makeAssetUrl={makeAssetUrl} />;
}
