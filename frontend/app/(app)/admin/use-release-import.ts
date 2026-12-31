"use client";

// Import release (FIX-86, docs/design/fix-86-agent-release-automation.md):
// the admin pastes the manifest the release workflow printed, sees each row
// with whether its signature verifies against this frontend's release keys and
// whether it is already published, and publishes the rest in one click through
// the existing publish call. A row already published, in the catalog or by this
// page, is skipped, so importing again after a failure publishes only what is
// left.
import { useEffect, useMemo, useRef, useState } from "react";
import type { AgentInstallerRelease } from "@filestor/shared/agent-installers";
import { parseReleaseKeys, verifyReleaseSignature } from "@/lib/agent-release-envelope";
import { parseReleaseManifest, releaseTarget } from "@/lib/agent-release-manifest";
import type { AgentRelease } from "@/lib/api";
import { useAdminActions } from "@/lib/hooks";

export type ImportRow = {
  release: AgentInstallerRelease;
  target: string;
  /** Null while the signature is being checked. */
  verified: boolean | null;
  published: boolean;
};

/** The operator's release keys, inlined at build time; null when unset or
 *  malformed, which refuses every import (fail closed, as installers do). */
function releaseKeys() {
  return parseReleaseKeys(process.env.NEXT_PUBLIC_AGENT_RELEASE_PUBLIC_KEYS);
}

/** `published` is the catalog the admin page shows; `onPublished` reloads it. */
export function useReleaseImport(published: readonly AgentRelease[], onPublished: () => Promise<void>) {
  const adminActions = useAdminActions();
  // A new page or session must not continue an old manifest's batch.
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const [text, setText] = useState("");
  const [checked, setChecked] = useState<{ text: string; results: boolean[] } | null>(null);
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  // Rows this page published, whether or not the catalog reload after them
  // succeeded: the backend keeps every publish, so a retry against a stale
  // catalog must not publish them twice.
  const [publishedHere, setPublishedHere] = useState<ReadonlySet<string>>(() => new Set());

  const keys = useMemo(releaseKeys, []);
  const parsed = useMemo(() => (text.trim() ? parseReleaseManifest(text) : null), [text]);
  const releases = parsed && "releases" in parsed ? parsed.releases : null;

  useEffect(() => {
    if (!releases || !keys) return;
    let cancelled = false;
    void Promise.all(releases.map((release) => verifyReleaseSignature(release, keys))).then((results) => {
      if (!cancelled) setChecked({ text, results });
    });
    return () => {
      cancelled = true;
    };
  }, [releases, keys, text]);

  const publishedTargets = useMemo(() => new Set([...published.map(releaseTarget), ...publishedHere]), [published, publishedHere]);
  const rows: ImportRow[] = (releases ?? []).map((release, index) => ({
    release,
    target: releaseTarget(release),
    verified: checked?.text === text ? checked.results[index]! : null,
    published: publishedTargets.has(releaseTarget(release)),
  }));
  const pending = rows.filter((row) => !row.published);
  const unverified = rows.some((row) => row.verified !== true);

  let problem = "";
  if (parsed && "error" in parsed) problem = parsed.error;
  else if (rows.length > 0 && !keys) problem = "This site has no release keys (NEXT_PUBLIC_AGENT_RELEASE_PUBLIC_KEYS), so it can't check the manifest.";
  else if (rows.some((row) => row.verified === false)) problem = "Some releases aren't signed with this site's release key. Nothing will be published.";

  const canPublish = !importing && !problem && rows.length > 0 && !unverified && pending.length > 0;

  function changeText(value: string): void {
    setText(value);
    setError("");
    setNotice("");
  }

  async function handleImport(): Promise<void> {
    if (!canPublish) return;
    setImporting(true);
    setError("");
    setNotice("");
    let count = 0;
    try {
      for (const row of pending) {
        if (!mounted.current) return;
        try {
          await adminActions.agentReleases.create(row.release);
        } catch (err) {
          const message = (err as Error).message || "failed";
          setError(`Couldn't publish ${row.target}: ${message}. ${count} published; import again to publish the rest.`);
          return;
        }
        count += 1;
        setPublishedHere((targets) => new Set(targets).add(row.target));
      }
      setNotice(`Published ${count} release${count === 1 ? "" : "s"}.`);
      setText("");
    } finally {
      // The catalog decides which rows are published, also after a failure.
      if (mounted.current) await onPublished();
      setImporting(false);
    }
  }

  return { text, setText: changeText, rows, problem, error, notice, importing, canPublish, pendingCount: pending.length, handleImport };
}
