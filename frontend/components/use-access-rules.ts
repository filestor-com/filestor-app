import { useEffect, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { Group, GroupAcl } from "@/lib/api";
import { useGroupActions, useRootActions, useRoots } from "@/lib/hooks";
import { findOwningRoot } from "@/lib/roots";
import { relativeToRoot } from "@filestor/shared/paths";

type ReadMode = "open" | "restricted";

// Group grants are read-scope only: a grant lets the group's viewers see
// this path on a restricted root. Whether anyone can edit comes from their
// organization role, never from a grant — so there is no level to pick.
export type GroupAccessRow = {
  group: Group;
  enabled: boolean;
  exactAcl: GroupAcl | null;
  inheritedAcl: GroupAcl | null;
  effectiveAcl: GroupAcl | null;
  dirty: boolean;
};

export function useAccessRules(open: boolean, path: string | null, onClose: () => void, onSaved?: () => void) {
  const groupActions = useGroupActions();
  const rootActions = useRootActions();
  const queryClient = useQueryClient();
  const { data: roots } = useRoots();
  const root = useMemo(() => findOwningRoot(roots ?? [], path), [roots, path]);
  const relativePath = root && path ? relativeToRoot(root.path, path) : null;
  const [rows, setRows] = useState<GroupAccessRow[]>([]);
  const [readMode, setReadMode] = useState<ReadMode>("open");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setRows([]);
    setReadMode(root?.readMode ?? "open");
    setError(null);
    if (!root || relativePath === null) return;

    let cancelled = false;
    setLoading(true);
    groupActions
      .list()
      .then(async (groups) => {
        const aclRows = await Promise.all(
          groups.map(async (group) => ({
            group,
            acls: await groupActions.listAcls(group.id),
          })),
        );
        if (cancelled) return;
        setRows(
          aclRows.map(({ group, acls }) => {
            const rootAcls = acls.filter((acl) => acl.rootId === root.id);
            const exactAcl = rootAcls.find((acl) => acl.path === relativePath) ?? null;
            const inheritedAcl = closestCoveringAcl(
              rootAcls.filter((acl) => acl.path !== relativePath),
              relativePath,
            );
            const effectiveAcl = closestCoveringAcl(rootAcls, relativePath);
            return {
              group,
              enabled: Boolean(exactAcl),
              exactAcl,
              inheritedAcl,
              effectiveAcl,
              dirty: false,
            };
          }),
        );
      })
      .catch((err: Error) => {
        if (!cancelled) setError(err.message ?? "Failed to load access rules");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, root, relativePath]);

  const selectedGroups = rows.filter((row) => row.enabled || row.effectiveAcl);

  function updateRow(groupId: string, patch: Partial<Pick<GroupAccessRow, "enabled">>) {
    setRows((current) =>
      current.map((row) => (row.group.id === groupId ? { ...row, ...patch, dirty: true } : row)),
    );
  }

  async function save(): Promise<void> {
    if (!root || relativePath === null) return;
    setSaving(true);
    setError(null);
    try {
      for (const row of rows) {
        if (!row.dirty) continue;
        if (row.enabled) {
          if (!row.exactAcl) await groupActions.setAcl(row.group.id, root.id, relativePath);
        } else if (row.exactAcl) {
          await groupActions.removeAcl(row.group.id, root.id, relativePath);
        }
      }
      if (readMode !== root.readMode) {
        await rootActions.updateReadMode(root.id, readMode);
      }
      await queryClient.invalidateQueries({ queryKey: ["roots"] });
      onSaved?.();
      onClose();
    } catch (err) {
      setError((err as Error).message ?? "Failed to save access");
    } finally {
      setSaving(false);
    }
  }

  return { root, relativePath, rows, readMode, setReadMode, loading, saving, error, selectedGroups, updateRow, save };
}

/** The most specific grant covering `relativePath` (longest path wins). */
function closestCoveringAcl(acls: GroupAcl[], relativePath: string): GroupAcl | null {
  const covering = acls.filter((acl) => coversPath(acl.path, relativePath));
  return covering.sort((a, b) => b.path.length - a.path.length)[0] ?? null;
}

function coversPath(aclPath: string, relativePath: string): boolean {
  if (aclPath === "") return true;
  if (aclPath === relativePath) return true;
  return relativePath.startsWith(`${aclPath}/`);
}
