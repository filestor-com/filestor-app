type UploadFailureProps = { failures: readonly { path: string; error: string }[] };

export function DroppedUploadFailures({ failures }: UploadFailureProps) {
  return (
    <>
      {failures.length === 1 ? "Check this upload" : `Check these ${failures.length} uploads`}
      <UploadFailures failures={failures} />
    </>
  );
}

export function UploadFailures({ failures }: UploadFailureProps) {
  return (
    <ul className="mt-1 max-h-40 space-y-1 overflow-y-auto [overflow-wrap:anywhere]">
      {failures.map(({ path, error }, index) => (
        <li key={index}>
          <bdi className="font-medium">{path}</bdi> — {error}
        </li>
      ))}
    </ul>
  );
}
