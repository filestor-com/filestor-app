"use client";

import { useRef, type FormEvent } from "react";
import { ADD_STORAGE_ANCHOR } from "@/lib/settings-sections";
import { useAnchorArrival } from "@/components/settings/use-anchor-arrival";
import type { StorageAgent } from "@/lib/api";
import { AgentTab, type AgentTabUpdate } from "./agent-tab";
import type { StorageProvider } from "./use-storage-admin";

const PROVIDER_LABELS: Record<StorageProvider, string> = {
  r2: "Cloudflare R2",
  s3: "Amazon S3",
  agent: "Local Drive Agent",
};

/** "Add storage" — the provider picker plus the R2/S3 create form, with
 *  the agent enrollment pane (`AgentTab`) embedded when provider=agent.
 *  Props-driven view; all state and handlers come from `useStorageAdmin`. */
export function AddStorageSection({
  canManage,
  provider,
  setProvider,
  name,
  setName,
  bucket,
  setBucket,
  endpoint,
  setEndpoint,
  region,
  setRegion,
  accessKeyId,
  setAccessKeyId,
  secretAccessKey,
  setSecretAccessKey,
  prefix,
  setPrefix,
  busy,
  agents,
  onAgentTabChange,
  onSubmit,
}: {
  canManage: boolean;
  provider: StorageProvider;
  setProvider: (p: StorageProvider) => void;
  name: string;
  setName: (v: string) => void;
  bucket: string;
  setBucket: (v: string) => void;
  endpoint: string;
  setEndpoint: (v: string) => void;
  region: string;
  setRegion: (v: string) => void;
  accessKeyId: string;
  setAccessKeyId: (v: string) => void;
  secretAccessKey: string;
  setSecretAccessKey: (v: string) => void;
  prefix: string;
  setPrefix: (v: string) => void;
  busy: string | null;
  agents: StorageAgent[];
  onAgentTabChange: (update: AgentTabUpdate) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}) {
  const section = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  // Arriving from the sidebar's "Add storage volume" (`#add-storage`):
  // bring the card into view and put focus on its heading (§ 4.2).
  useAnchorArrival(ADD_STORAGE_ANCHOR, () => {
    section.current?.scrollIntoView?.({ block: "start" });
    heading.current?.focus({ preventScroll: true });
  }, canManage);

  if (!canManage) {
    return (
      <section id={ADD_STORAGE_ANCHOR} className="rounded-[var(--radius-panel)] border border-dashed border-border bg-bg-primary px-4 py-5 text-sm text-text-secondary">
        Only admins and owners can connect storage roots.
      </section>
    );
  }

  return (
    <section ref={section} id={ADD_STORAGE_ANCHOR} aria-labelledby={`${ADD_STORAGE_ANCHOR}-heading`} className="scroll-mt-4 rounded-[var(--radius-panel)] border border-border bg-bg-secondary p-5">
      <h2 ref={heading} id={`${ADD_STORAGE_ANCHOR}-heading`} tabIndex={-1} className="text-base font-semibold text-text-primary outline-none">Add storage</h2>
      <p className="mt-1 text-sm text-text-secondary">Cloudflare R2, Amazon S3, or a local drive agent.</p>

      <div className="mt-4 grid grid-cols-3 gap-2">
        {(["r2", "s3", "agent"] as const).map((p) => (
          <button
            key={p}
            type="button"
            onClick={() => setProvider(p)}
            className={`rounded-[var(--radius-button)] border px-3 py-2 text-sm transition-colors ${
              provider === p
                ? "border-accent bg-bg-hover text-accent"
                : "border-border text-text-secondary hover:bg-bg-hover"
            }`}
          >
            {PROVIDER_LABELS[p]}
          </button>
        ))}
      </div>

      <AgentTab
        active={provider === "agent"}
        agents={agents}
        onChange={onAgentTabChange}
      />
      {provider !== "agent" && (
        <form onSubmit={onSubmit} className="mt-4 grid gap-4">
          {provider === "r2" && (
            <div className="rounded-[var(--radius-input)] border border-yellow-400 bg-yellow-200 px-3 py-2 text-xs text-red-700">
              <strong>CORS Policy REQUIRED.</strong> Please add this CORS Policy in R2 Settings:
              <pre className="mt-2 overflow-x-auto whitespace-pre font-mono text-[11px] leading-snug">{`[
  {
    "AllowedOrigins": [
      "https://www.filestor.com"
    ],
    "AllowedMethods": [
      "GET"
    ]
  }
]`}</pre>
            </div>
          )}
          {provider === "s3" && (
            <div className="rounded-[var(--radius-input)] border border-yellow-400 bg-yellow-200 px-3 py-2 text-xs text-red-700">
              <strong>CORS Policy REQUIRED.</strong> Please add this CORS Policy in S3 Settings:
              <pre className="mt-2 overflow-x-auto whitespace-pre font-mono text-[11px] leading-snug">{`[
  {
    "AllowedHeaders": ["*"],
    "AllowedMethods": ["GET", "HEAD"],
    "AllowedOrigins": ["https://www.filestor.com"],
    "ExposeHeaders": ["ETag"],
    "MaxAgeSeconds": 3000
  }
]`}</pre>
            </div>
          )}
          <label className="block text-sm text-text-secondary">
            <span className="mb-1 block">Display name</span>
            <input
              type="text"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="Team Files"
              className="w-full rounded-[var(--radius-input)] border border-border bg-bg-primary px-3 py-2 text-sm text-text-primary outline-none focus:border-accent"
              required
            />
          </label>

          <div className="grid gap-3">
            <label className="block text-sm text-text-secondary">
              <span className="mb-1 block">Bucket</span>
              <input
                type="text"
                value={bucket}
                onChange={(event) => setBucket(event.target.value)}
                placeholder="my-bucket"
                className="w-full rounded-[var(--radius-input)] border border-border bg-bg-primary px-3 py-2 text-sm text-text-primary outline-none focus:border-accent"
                required
              />
            </label>
            {provider === "s3" && (
              <label className="block text-sm text-text-secondary">
                <span className="mb-1 block">Region</span>
                <input
                  type="text"
                  value={region}
                  onChange={(event) => setRegion(event.target.value)}
                  placeholder="us-east-1"
                  className="w-full rounded-[var(--radius-input)] border border-border bg-bg-primary px-3 py-2 text-sm text-text-primary outline-none focus:border-accent"
                  required
                />
              </label>
            )}
            <label className="block text-sm text-text-secondary">
              <span className="mb-1 block">
                {provider === "r2" ? "S3-compatible endpoint" : "Endpoint (optional)"}
              </span>
              <input
                type="url"
                value={endpoint}
                onChange={(event) => setEndpoint(event.target.value)}
                placeholder={
                  provider === "r2"
                    ? "https://account-id.r2.cloudflarestorage.com"
                    : "https://s3.us-east-1.amazonaws.com (leave blank for default)"
                }
                className="w-full rounded-[var(--radius-input)] border border-border bg-bg-primary px-3 py-2 text-sm text-text-primary outline-none focus:border-accent"
                required={provider === "r2"}
              />
            </label>
            <div className="grid gap-3 md:grid-cols-2">
              <label className="block text-sm text-text-secondary">
                <span className="mb-1 block">Access key ID</span>
                <input
                  type="text"
                  value={accessKeyId}
                  onChange={(event) => setAccessKeyId(event.target.value)}
                  className="w-full rounded-[var(--radius-input)] border border-border bg-bg-primary px-3 py-2 text-sm text-text-primary outline-none focus:border-accent"
                  autoComplete="off"
                  required
                />
              </label>
              <label className="block text-sm text-text-secondary">
                <span className="mb-1 block">Secret access key</span>
                <input
                  type="password"
                  value={secretAccessKey}
                  onChange={(event) => setSecretAccessKey(event.target.value)}
                  className="w-full rounded-[var(--radius-input)] border border-border bg-bg-primary px-3 py-2 text-sm text-text-primary outline-none focus:border-accent"
                  autoComplete="off"
                  required
                />
              </label>
            </div>
            <label className="block text-sm text-text-secondary">
              <span className="mb-1 block">Prefix (optional)</span>
              <input
                type="text"
                value={prefix}
                onChange={(event) => setPrefix(event.target.value)}
                placeholder="folder/subfolder"
                className="w-full rounded-[var(--radius-input)] border border-border bg-bg-primary px-3 py-2 text-sm text-text-primary outline-none focus:border-accent"
              />
            </label>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={busy === "create"}
              className="rounded-[var(--radius-button)] bg-accent px-5 py-2 text-sm font-semibold text-text-on-accent transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-60"
            >
              {busy === "create" ? "Adding..." : "Add storage"}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
