import { redirect } from "next/navigation";
import { cookbook } from "@/app/docs/cookbook/_cookbook";

/** `/docs/cookbook` opens the first series' landing page. */
export default function CookbookPage() {
  const [first] = cookbook();
  redirect(first ? first.pages[0].path : "/docs");
}
