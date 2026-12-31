"use client";

import { PublishManager } from "@/components/publishing/publish-manager";

/** Settings → Publishing (docs/design/ui-refresh.md § 5.7): the handle, site
 *  template and custom domain. */
export default function PublishingSettingsPage() {
  return <PublishManager />;
}
