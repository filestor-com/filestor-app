"use client";

import { useOnboarding } from "./use-onboarding";

export default function OnboardingPage() {
  const { name, setName, bucket, setBucket, endpoint, setEndpoint, accessKeyId, setAccessKeyId, secretAccessKey, setSecretAccessKey, prefix, setPrefix, error, submitting, checking, isPending, handleSubmit, handleSkip } = useOnboarding();

  if (checking || isPending) {
    return (
      <main className="flex h-screen items-center justify-center bg-bg-primary">
        <div className="text-text-secondary">Loading...</div>
      </main>
    );
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-bg-primary px-6 py-10">
      <form
        onSubmit={(event) => { event.preventDefault(); void handleSubmit(); }}
        className="w-full max-w-lg space-y-5 rounded-[var(--radius-panel)] border border-border bg-bg-secondary p-8 shadow-sm"
      >
        <div>
          <h1 className="text-xl font-title font-medium text-text-primary">Connect your first storage</h1>
          <p className="mt-1 text-sm text-text-secondary">
            Link a Cloudflare R2 bucket so Filestor has somewhere to browse. You can connect more locations later
            from your workspace settings.
          </p>
        </div>

        {error && (
          <div className="rounded-[var(--radius-input)] border border-red-500/40 bg-red-500/5 px-3 py-2 text-sm text-danger">
            {error}
          </div>
        )}

        <label className="block text-sm text-text-secondary">
          <span className="mb-1 block">Display name</span>
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="w-full rounded-[var(--radius-input)] border border-border bg-bg-primary px-3 py-2 text-sm text-text-primary outline-none focus:border-accent"
          />
        </label>

        <label className="block text-sm text-text-secondary">
          <span className="mb-1 block">Bucket</span>
          <input
            type="text"
            value={bucket}
            onChange={(e) => setBucket(e.target.value)}
            placeholder="my-bucket"
            className="w-full rounded-[var(--radius-input)] border border-border bg-bg-primary px-3 py-2 text-sm text-text-primary outline-none focus:border-accent"
            required
          />
        </label>

        <label className="block text-sm text-text-secondary">
          <span className="mb-1 block">S3-compatible endpoint</span>
          <input
            type="url"
            value={endpoint}
            onChange={(e) => setEndpoint(e.target.value)}
            placeholder="https://account-id.r2.cloudflarestorage.com"
            className="w-full rounded-[var(--radius-input)] border border-border bg-bg-primary px-3 py-2 text-sm text-text-primary outline-none focus:border-accent"
            required
          />
        </label>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <label className="block text-sm text-text-secondary">
            <span className="mb-1 block">Access key ID</span>
            <input
              type="text"
              value={accessKeyId}
              onChange={(e) => setAccessKeyId(e.target.value)}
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
              onChange={(e) => setSecretAccessKey(e.target.value)}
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
            onChange={(e) => setPrefix(e.target.value)}
            placeholder="folder/subfolder"
            className="w-full rounded-[var(--radius-input)] border border-border bg-bg-primary px-3 py-2 text-sm text-text-primary outline-none focus:border-accent"
          />
        </label>

        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <button
            type="button"
            onClick={handleSkip}
            className="text-sm font-medium text-text-secondary transition-colors hover:text-text-primary"
          >
            Skip for now
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="rounded-[var(--radius-button)] bg-accent px-5 py-2 text-sm font-semibold text-text-on-accent transition-colors hover:bg-accent-hover disabled:opacity-60"
          >
            {submitting ? "Connecting..." : "Connect R2 bucket"}
          </button>
        </div>
      </form>
    </main>
  );
}
