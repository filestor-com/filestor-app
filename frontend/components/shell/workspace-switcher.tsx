"use client";

import { useState } from "react";
import { ChevronDown, Plus, RotateCw } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { Menu, MenuItem, MenuRadioGroup, MenuRadioItem, MenuSeparator } from "@/components/ui/menu";
import { PromptDialog } from "@/components/ui/prompt-dialog";
import { cx, focusRing } from "@/components/ui/styles";
import { useWorkspaceSwitcher } from "./use-workspace-switcher";

/**
 * The sidebar header's workspace switcher (docs/design/ui-refresh.md § 4.2;
 * PR 16c): the active workspace's name as a menu button listing the user's
 * workspaces (the active one checked) and, for those who may, Create
 * organization…. Choosing one starts the switch, whose progress the shell's
 * switch dialog shows. Under the dev auth bypass it is a plain label.
 */
export function WorkspaceSwitcher({ fallbackName }: { fallbackName: string | null }) {
  const model = useWorkspaceSwitcher();
  const [creating, setCreating] = useState(false);
  const name = model.activeName ?? fallbackName ?? (model.status === "ready" ? "Choose a workspace" : "Workspace");

  const label = (
    <>
      <Avatar name={name} size={22} />
      <span className="min-w-0 flex-1 truncate text-body font-semibold text-text-primary" title={name}>
        {name}
      </span>
    </>
  );

  if (!model.available) {
    return <div className="flex min-w-0 flex-1 items-center gap-2">{label}</div>;
  }

  return (
    <>
      <Menu
        label="Workspaces"
        trigger={
          <button
            type="button"
            aria-label={`Workspace: ${name}`}
            disabled={model.busy}
            className={cx(
              "flex min-w-0 flex-1 items-center gap-2 rounded-[var(--radius-button)] px-1 py-1 text-left hover:bg-bg-hover disabled:opacity-60",
              "max-md:min-h-11",
              focusRing,
            )}
          >
            {label}
            <ChevronDown size={14} aria-hidden="true" className="shrink-0 text-text-muted" />
          </button>
        }
      >
        {model.status === "ready" && model.organizations.length > 0 && (
          <MenuRadioGroup label="Switch workspace" value={model.activeId ?? ""} onValueChange={model.select}>
            {model.organizations.map((organization) => (
              <MenuRadioItem key={organization.id} value={organization.id}>
                {organization.name}
              </MenuRadioItem>
            ))}
          </MenuRadioGroup>
        )}
        {model.status === "loading" && (
          <MenuItem disabled>Loading workspaces…</MenuItem>
        )}
        {model.status === "error" && (
          <MenuItem icon={<RotateCw size={14} />} onSelect={model.reload}>Couldn&apos;t load workspaces. Retry</MenuItem>
        )}
        {model.canCreate && (
          <>
            <MenuSeparator />
            <MenuItem icon={<Plus size={14} />} onSelect={() => setCreating(true)}>Create organization…</MenuItem>
          </>
        )}
      </Menu>
      <PromptDialog
        open={creating}
        title="Create organization"
        label="Organization name"
        message="You'll switch to it once it's created; your open work is saved first."
        submitLabel="Create and switch"
        requiredMessage="Enter a name."
        onSubmit={(value) => {
          setCreating(false);
          model.create(value);
        }}
        onCancel={() => setCreating(false)}
      />
    </>
  );
}
