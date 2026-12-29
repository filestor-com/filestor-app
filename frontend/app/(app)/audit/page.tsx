import { redirect } from "next/navigation";
import { legacySettingsRedirect, type SearchParamsRecord } from "@/lib/settings-sections";

/** `/audit` moved to Settings (docs/design/ui-refresh.md Appendix A, Routes):
 *  a server redirect that keeps the query string. */
export default async function AuditLogRedirect({ searchParams }: { searchParams: Promise<SearchParamsRecord> }) {
  redirect(legacySettingsRedirect("audit-log", await searchParams));
}
