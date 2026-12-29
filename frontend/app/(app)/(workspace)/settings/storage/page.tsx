"use client";

import { PageHeader } from "@/components/shell/page-header";
import { AddStorageSection } from "@/components/storage/add-storage-section";
import { RemoveStorageDialog } from "@/components/storage/remove-storage-dialog";
import { RootsSection } from "@/components/storage/roots-section";
import { useStorageAdmin } from "@/components/storage/use-storage-admin";

export default function StoragePage() {
  const s = useStorageAdmin();

  if (s.loading) {
    return (
      <div className="flex min-h-48 items-center justify-center">
        <div className="text-text-secondary">Loading storage roots...</div>
      </div>
    );
  }

  return (
    <>
      <div className="flex flex-col gap-6">
        <PageHeader
          title="Storage"
          meta="Add local drive agent, Cloudflare R2, and Amazon S3 to your workspace."
        />

      {s.error && (
        <div className="rounded-[var(--radius-input)] border border-red-500/40 bg-red-500/5 px-3 py-2 text-sm text-danger">
          {s.error}
        </div>
      )}

      <RootsSection
        roots={s.roots}
        agents={s.agents}
        canManage={s.canManage}
        versioning={s.versioning}
        cors={s.cors}
        busy={s.busy}
        onToggleVersioning={(root) => { void s.handleToggleVersioning(root); }}
        onRemove={s.setRemoveTarget}
      />

      <AddStorageSection
        canManage={s.canManage}
        provider={s.provider}
        setProvider={s.setProvider}
        name={s.name}
        setName={s.setName}
        bucket={s.bucket}
        setBucket={s.setBucket}
        endpoint={s.endpoint}
        setEndpoint={s.setEndpoint}
        region={s.region}
        setRegion={s.setRegion}
        accessKeyId={s.accessKeyId}
        setAccessKeyId={s.setAccessKeyId}
        secretAccessKey={s.secretAccessKey}
        setSecretAccessKey={s.setSecretAccessKey}
        prefix={s.prefix}
        setPrefix={s.setPrefix}
        busy={s.busy}
        agents={s.agents}
        onAgentTabChange={s.handleAgentTabChange}
        onSubmit={(event) => { void s.handleCreate(event); }}
      />
      </div>
      <RemoveStorageDialog
        open={s.removeTarget !== null}
        root={s.removeTarget}
        onClose={() => s.setRemoveTarget(null)}
        onRemoved={s.refreshAfterRemove}
      />
    </>
  );
}
