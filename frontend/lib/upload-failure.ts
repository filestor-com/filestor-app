import { AGENT_DISCONNECTED } from "@filestor/shared/contracts";
import { ApiError } from "./api-error";
import { WorkspaceSwitchingError } from "./workspace-drain";

function abortedUpload(reason: unknown): boolean {
  return (reason instanceof DOMException || reason instanceof Error) && reason.name === "AbortError";
}

/** Fetch rejects on a transport failure. A 4xx/5xx response is an
 * individual result and does not establish that connectivity was lost. */
export function interruptedUpload(reason: unknown): boolean {
  return reason instanceof WorkspaceSwitchingError || abortedUpload(reason) || reason instanceof TypeError;
}

/** Safe to show with the local filename, even when the response was lost. */
export function uploadFailure(file: File, reason: unknown) {
  const path = file.name;
  if (reason instanceof WorkspaceSwitchingError) return { path, error: reason.message };
  if (abortedUpload(reason)) return { path, error: "Upload stopped. Check whether the file was saved." };
  if (reason instanceof TypeError) return { path, error: "Upload not confirmed. Check your connection and refresh the folder before retrying." };
  if (reason instanceof ApiError) {
    if (reason.status === 503 && reason.code === AGENT_DISCONNECTED) {
      return { path, error: "Agent connection lost. Reconnect and check whether the file was saved before retrying." };
    }
    if (reason.status === 409 && reason.code === null) {
      return { path, error: "A file or folder already exists. Rename the local file or choose another folder." };
    }
    if (reason.status === 507) return { path, error: "Storage limit reached. Check available space and quota before retrying." };
    if (reason.status === 413) return { path, error: "File too large" };
    if (reason.status === 403) return { path, error: "Check your permission to upload here." };
    if (reason.status === 404) return { path, error: "Folder not found. Choose an existing folder." };
    if (reason.status === 400 || reason.status === 422) return { path, error: "Check the file name and destination." };
  }
  return { path, error: "Upload failed. Check the folder before retrying." };
}
