// GitHub board import DTOs (docs/design/board-github.md § G2 contract).
// Pure domain → DTO mapping; repository links are built from stored names.
import {
  GITHUB_COPIED_FAMILIES, GITHUB_NOT_COPIED_FAMILIES, GITHUB_PULL_REQUEST_LINK_COPIED, GITHUB_PULL_REQUEST_LINK_NOT_COPIED,
  type GitHubBinding, type GitHubBindingList, type GitHubImportPreview, type GitHubImportStart,
} from "@filestor/shared/board-github";
import type { GitHubBindingRecord } from "../../services/board-github-ports";
import type { GitHubImportPreviewResult, GitHubImportStartResult } from "../../services/board-github-import.service";

const repositoryUrl = (fullName: string) => `https://github.com/${fullName.split("/").map(encodeURIComponent).join("/")}`;

/** A binding on the wire. The import-only fields went with their columns
 *  (migration 0086) once SDK #191 stopped requiring them
 *  (docs/design/board-github-imports-removed.md, "SDK operations"). */
export function toGitHubBindingDto(binding: GitHubBindingRecord): GitHubBinding {
  return {
    id: binding.id,
    boardId: binding.boardId,
    accountId: binding.accountId,
    accountLogin: binding.accountLogin,
    repository: { id: binding.repositoryId, fullName: binding.repositoryFullName, private: binding.repositoryPrivate, htmlUrl: repositoryUrl(binding.repositoryFullName) },
    mode: binding.mode,
    status: binding.status,
    pauseReason: binding.pauseReason,
    lastErrorCode: binding.lastErrorCode,
    generation: Number(binding.generation),
    startedAt: binding.startedAt.toISOString(),
    finishedAt: binding.finishedAt?.toISOString() ?? null,
  };
}

export function toGitHubBindingListDto(bindings: GitHubBindingRecord[]): GitHubBindingList {
  return { items: bindings.map(toGitHubBindingDto) };
}

export function toGitHubImportPreviewDto(preview: GitHubImportPreviewResult): GitHubImportPreview {
  const r = preview.repository;
  return {
    board: { id: preview.board.id, name: preview.board.name, readMode: preview.board.readMode },
    account: { id: preview.account.id, login: preview.account.login, status: preview.account.status },
    repository: { id: r.id, fullName: r.fullName, private: r.private, archived: r.archived, htmlUrl: r.htmlUrl },
    audience: {
      readMode: preview.audience.readMode,
      readers: { ...preview.audience.readers },
      groups: preview.audience.groups.map((g) => ({ id: g.id, name: g.name })),
    },
    families: preview.mode === "pull_requests"
      ? { copied: [...GITHUB_PULL_REQUEST_LINK_COPIED], notCopied: [...GITHUB_PULL_REQUEST_LINK_NOT_COPIED] }
      : { copied: [...GITHUB_COPIED_FAMILIES], notCopied: [...GITHUB_NOT_COPIED_FAMILIES] },
    existingBinding: preview.existingBinding ? toGitHubBindingDto(preview.existingBinding) : null,
    exclusions: preview.exclusions,
    boardIssuesRemaining: preview.boardIssuesRemaining,
    previewDigest: preview.previewDigest,
    syncAvailable: preview.syncAvailable,
  };
}

export function toGitHubImportStartDto(start: GitHubImportStartResult): GitHubImportStart {
  return { binding: toGitHubBindingDto(start.binding), jobId: start.jobId };
}
