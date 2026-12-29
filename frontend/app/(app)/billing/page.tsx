import { redirect } from "next/navigation";
import { legacySettingsRedirect, type SearchParamsRecord } from "@/lib/settings-sections";

/** `/billing` moved to Settings (docs/design/ui-refresh.md Appendix A, Routes):
 *  a server redirect that keeps the query string. */
export default async function BillingRedirect({ searchParams }: { searchParams: Promise<SearchParamsRecord> }) {
  redirect(legacySettingsRedirect("billing", await searchParams));
}
