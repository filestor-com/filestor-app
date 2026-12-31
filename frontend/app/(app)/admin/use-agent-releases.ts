"use client";

import { useEffect, useState } from "react";
import type { AgentRelease } from "@/lib/api";
import { useAdminActions } from "@/lib/hooks";

export function useAgentReleases() {
  const adminActions = useAdminActions();
  const [releases, setReleases] = useState<AgentRelease[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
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

  useEffect(() => {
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
    return () => {
      cancelled = true;
    };
  }, [adminActions]);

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

  return { releases, loading, error, busy, form, setForm, handlePublish, handleDelete, refresh };
}
