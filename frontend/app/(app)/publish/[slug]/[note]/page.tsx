"use client";

import { useCallback } from "react";
import { useParams } from "next/navigation";
import { PublishedNote } from "@/components/notes/published-note";
import { usePublicPublishActions } from "@/lib/hooks";

/** Pretty-alias public page: /publish/<userSlug>/<noteSlug>. Lives under the
 *  static "publish" prefix, so it can never shadow the app's single-segment
 *  routes (/explorer, /notes, …). */
export default function PublishSlugPage() {
  const { slug, note } = useParams<{ slug: string; note: string }>();
  const publish = usePublicPublishActions();
  const load = useCallback(() => publish.contentBySlug(slug, note), [publish, slug, note]);
  const makeAssetUrl = useCallback(
    (relPath: string) => publish.assetUrlBySlug(slug, note, relPath),
    [publish, slug, note],
  );
  return <PublishedNote load={load} makeAssetUrl={makeAssetUrl} />;
}
