import type { TransferFailure } from "@/lib/hooks";

/** Only a classified move conflict carries safe, actionable guidance. */
export function MoveConflicts({ failures }: { failures: readonly TransferFailure[] }) {
  const conflicts = failures.filter((failure) => failure.conflict);
  if (conflicts.length === 0) return null;
  return (
    <span className="mt-1 block max-h-32 overflow-y-auto break-words">
      {conflicts[0].error}
      {conflicts.map(({ path }, index) => (
        <bdi key={index} className="block font-medium">{path.slice(path.lastIndexOf("/") + 1)}</bdi>
      ))}
    </span>
  );
}
