"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { HOME_PATH } from "@/lib/landing";
import { AUTH_ENABLED, isAppAdminUser, useAppSession } from "@/lib/auth-client";
import type { AgentRelease } from "@/lib/api";
import { useAdminActions } from "@/lib/hooks";

export function useAdminPage() {
  const adminActions = useAdminActions();
  const router = useRouter();
  const { data: session, isPending } = useAppSession();

  const [releases, setReleases] = useState<AgentRelease[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [retentionDays, setRetentionDays] = useState<number | null>(null);
  const [retentionInput, setRetentionInput] = useState<string>("");
  const [form, setForm] = useState({
    version: "",
    channel: "stable",
    os: "linux",
    arch: "amd64",
    url: "",
    sha256: "",
    ed25519Signature: "",
    mandatory: false,
    releaseNotes: "",
  });

  const isAdmin = isAppAdminUser(session?.user as { appRole?: string } | null | undefined);

  useEffect(() => {
    if (!AUTH_ENABLED) {
      router.replace(HOME_PATH);
      return;
    }
    // Signed-out visitors never get here: the workspace shell sends them to
    // login first (docs/design/ui-refresh.md Appendix A, Session).
    if (isPending || !session?.user?.id) return;
    if (!isAdmin) {
      router.replace(HOME_PATH);
      return;
    }

    let cancelled = false;
    adminActions.agentReleases
      .list()
      .then((data) => {
        if (cancelled) return;
        setReleases(data);
        setLoading(false);
      })
      .catch((err: Error) => {
        if (cancelled) return;
        setError(err.message ?? "Failed to load releases");
        setLoading(false);
      });
    adminActions.audit
      .getRetention()
      .then((r) => {
        if (cancelled) return;
        setRetentionDays(r.retentionDays);
        setRetentionInput(String(r.retentionDays));
      })
      .catch((err: Error) => {
        if (cancelled) return;
        // Non-fatal — main admin surface is releases; surface a separate error.
        console.error("Failed to load audit retention", err);
      });
    return () => {
      cancelled = true;
    };
  }, [session?.user?.id, isPending, isAdmin, router]);

  async function handleSaveRetention(): Promise<void> {
    setBusy("retention");
    setError("");
    try {
      const parsed = Number.parseInt(retentionInput, 10);
      if (!Number.isFinite(parsed)) {
        throw new Error("Retention must be a whole number of days");
      }
      const res = await adminActions.audit.setRetention(parsed);
      setRetentionDays(res.retentionDays);
      setRetentionInput(String(res.retentionDays));
    } catch (err) {
      setError((err as Error).message ?? "Couldn't save retention");
    } finally {
      setBusy(null);
    }
  }

  async function refresh(): Promise<void> {
    try {
      setReleases(await adminActions.agentReleases.list());
    } catch (err) {
      setError((err as Error).message ?? "Failed to load releases");
    }
  }

  async function handlePublish(): Promise<void> {
    setBusy("publish");
    setError("");
    const releaseNotes = form.releaseNotes.trim();
    try {
      await adminActions.agentReleases.create({
        version: form.version.trim(),
        channel: form.channel.trim(),
        os: form.os,
        arch: form.arch,
        url: form.url.trim(),
        sha256: form.sha256.trim(),
        ed25519Signature: form.ed25519Signature.trim(),
        mandatory: form.mandatory,
        ...(releaseNotes ? { releaseNotes } : {}),
      });
      setForm((f) => ({ ...f, version: "", url: "", sha256: "", ed25519Signature: "", releaseNotes: "" }));
      await refresh();
    } catch (err) {
      setError((err as Error).message ?? "Failed to publish");
    } finally {
      setBusy(null);
    }
  }

  async function handleDelete(id: string): Promise<void> {
    setBusy(`delete-${id}`);
    try {
      await adminActions.agentReleases.delete(id);
      await refresh();
    } catch (err) {
      setError((err as Error).message ?? "Failed to delete");
    } finally {
      setBusy(null);
    }
  }

  return { isPending, releases, loading, error, busy, retentionDays, retentionInput, setRetentionInput, form, setForm, handleSaveRetention, handlePublish, handleDelete, refresh };
}
