"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { FILE_NAME_MAX_BYTES, OBJECT_KEY_MAX_BYTES, RESERVED_ROOT_DIR, fileNameIssue } from "@filestor/shared/paths";
import { ApiError } from "@/lib/api-error";
import { identityTicket } from "@/lib/identity-epoch";
import { WorkspaceSwitchingError } from "@/lib/workspace-drain";

function nameError(name: string, parent: string, marker: boolean) {
  switch (fileNameIssue(name, "entry")) {
    case "empty":
    case "blank": return "Enter a name with at least one non-space character.";
    case "dot": return "The names . and .. are reserved. Add another character.";
    case "separator": return "Enter one name without / or \\. Open the destination folder first.";
    case "control": return "Remove control characters from the name.";
    case "unicode": return "Replace invalid Unicode characters in the name.";
    case "encoding": return "Remove percent-encoded dots, separators or control characters.";
    case "length": return `Shorten the name to ${FILE_NAME_MAX_BYTES} UTF-8 bytes or fewer.`;
  }
  // A bucket root's path includes its configured key prefix. The server
  // also checks folder markers and all descendants when renaming a tree.
  const bucket = parent.match(/^(?:r2|s3):\/\/[^/]+\/?/);
  if (bucket) {
    const prefix = parent.slice(bucket[0].length).replace(/\/+$/, "");
    const key = (prefix ? prefix + "/" : "") + name + (marker ? "/" : "");
    if (new TextEncoder().encode(key).length > OBJECT_KEY_MAX_BYTES) {
      return `The path exceeds ${OBJECT_KEY_MAX_BYTES} UTF-8 bytes. Shorten the name or choose a shallower folder.`;
    }
  }
  return null;
}

type NameOptions = {
  parent: string;
  initialName: string;
  marker?: boolean;
  needsConsent?: boolean;
  write: (name: string) => Promise<unknown>;
  failure: (error: unknown) => string;
  onClose: () => void;
};

/** Key each form by its source or parent, opening and identity. Editing
 *  withdraws consent to agent replacement, as does a failed attempt. */
export function useEntryName({ parent, initialName, marker = false, needsConsent, write, failure, onClose }: NameOptions) {
  const [owner] = useState(identityTicket);
  const [name, setName] = useState(initialName);
  const [acknowledged, setAcknowledged] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const active = useRef(false);
  const canSubmit = !pending && (!needsConsent || acknowledged);

  useLayoutEffect(() => () => { active.current = false; }, []);

  function edit(next: string) {
    setName(next);
    setAcknowledged(false);
    setError(null);
  }

  function close() {
    active.current = false;
    if (owner.current()) onClose();
  }

  async function submit() {
    if (!canSubmit || active.current || !owner.current()) return;
    const invalid = nameError(name, parent, marker);
    if (invalid) {
      setError(invalid);
      setAcknowledged(false);
      return;
    }
    active.current = true;
    setPending(true);
    setError(null);
    try {
      await write(name);
    } catch (reason) {
      if (!active.current || !owner.current()) return;
      active.current = false;
      setPending(false);
      setAcknowledged(false);
      if (reason instanceof WorkspaceSwitchingError) setError(reason.message);
      else if (reason instanceof ApiError && reason.status === 400 && name.toLowerCase() === RESERVED_ROOT_DIR) {
        setError("Filestor reserves .filestor at the top of each volume. Choose another name.");
      } else setError(failure(reason));
      return;
    }
    if (active.current) close();
  }

  return { name, edit, acknowledged, setAcknowledged, pending, canSubmit, error, submit, close };
}
