import { useState } from "react";
import { SUPPORT_LIMITS as limits, type SupportStatus } from "@filestor/shared/contracts";

type Draft = { files: File[]; message: string; error: string; status?: SupportStatus };
const empty: Draft = { files: [], message: "", error: "" };

/** Keep unsent files and text with the case, even while another row is open. */
export function useTicketDrafts() {
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});

  function forKey(key: string, existing: number, comment: boolean) {
    const current = drafts[key] ?? empty;
    function update(patch: Partial<Draft>) {
      setDrafts(all => ({ ...all, [key]: { ...(all[key] ?? empty), ...patch } }));
    }
    function add(files: File[]) {
      const oversized = files.find(f => f.size > limits.fileBytes);
      if (oversized) return update({ error: `File "${oversized.name}" exceeds the 10 MB limit.` });
      if (files.some(f => !f.size)) return update({ error: "Choose a non-empty file." });
      if (existing + current.files.length + files.length > limits.files) {
        return update({ error: comment ? "Maximum 5 attachments allowed per comment." : "Maximum 5 attachments allowed." });
      }
      update({ files: [...current.files, ...files], error: "" });
    }
    return {
      ...current, add, update,
      remove: (index: number) => update({ files: current.files.filter((_, i) => i !== index), error: "" }),
      full: current.files.length + existing >= limits.files,
      canPost: Boolean(current.message.trim() || current.files.length),
      clear: () => update({ ...empty, status: undefined }),
    };
  }
  return {
    form: (existing: number) => forKey("form", existing, false),
    comment: (number: number) => forKey(String(number), 0, true),
  };
}

export type TicketDraft = ReturnType<ReturnType<typeof useTicketDrafts>["comment"]>;
