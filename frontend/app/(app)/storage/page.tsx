import { redirect } from "next/navigation";
import { legacySettingsRedirect, type SearchParamsRecord } from "@/lib/settings-sections";

/** `/storage` moved to Settings (docs/design/ui-refresh.md Appendix A, Routes):
 *  a server redirect that keeps the query string. */
export default async function StorageRedirect({ searchParams }: { searchParams: Promise<SearchParamsRecord> }) {
  redirect(legacySettingsRedirect("storage", await searchParams));
}
