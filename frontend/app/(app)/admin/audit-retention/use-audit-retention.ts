import { useEffect, useState } from "react";
import { useAdminActions } from "@/lib/hooks";

export function useAuditRetention() {
  const { audit } = useAdminActions();
  const [retentionDays, setRetentionDays] = useState<number | null>(null);
  const [retentionInput, setRetentionInput] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    audit.getRetention().then(({ retentionDays }) => {
      if (cancelled) return;
      setRetentionDays(retentionDays);
      setRetentionInput(String(retentionDays));
    }).catch((err: Error) => {
      if (!cancelled) setError(err.message || "Couldn't load audit retention.");
    });
    return () => { cancelled = true; };
  }, [audit]);

  async function handleSaveRetention() {
    if (saving || retentionDays === null) return;
    const days = Number(retentionInput);
    if (!retentionInput || !Number.isInteger(days)) {
      setError("Retention must be a whole number of days");
      return;
    }
    if (days < 7 || days > 3650) {
      setError("Enter a value between 7 and 3650 days.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      const result = await audit.setRetention(days);
      setRetentionDays(result.retentionDays);
      setRetentionInput(String(result.retentionDays));
    } catch (err) {
      setError((err as Error).message || "Couldn't save retention.");
    } finally {
      setSaving(false);
    }
  }

  return { retentionDays, retentionInput, setRetentionInput, error, saving, handleSaveRetention };
}
