"use client";

import { PublishManager } from "@/components/publishing/publish-manager";

/** Settings → Publishing (docs/design/ui-refresh.md § 5.7): the handle, site
 *  template, custom domain and published pages, moved from the Notes rail. */
export default function PublishingSettingsPage() {
  return <PublishManager />;
}
