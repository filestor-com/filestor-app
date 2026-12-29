// Board image DTOs (docs/design/board-assets.md § Upload and read endpoints).
// Pure mapping; content paths are authorized on every request, never public
// or presigned URLs, and appear only for ready assets.
import type { BoardAsset, BoardAssetStatus } from "@filestor/shared/boards";
import type { BoardAssetRecord } from "../../services/board-asset-ports";

export function boardAssetContentPath(asset: BoardAssetRecord): string {
  return `/api/boards/${encodeURIComponent(asset.boardId)}/issues/${encodeURIComponent(asset.issueId)}/assets/${encodeURIComponent(asset.id)}/content`;
}

export function toBoardAssetDto(asset: BoardAssetRecord): BoardAsset {
  return { id: asset.id, mediaType: asset.mediaType!, byteSize: asset.byteSize, contentPath: boardAssetContentPath(asset), metadataStripped: true };
}

export function toBoardAssetStatusDto(asset: BoardAssetRecord): BoardAssetStatus {
  if (asset.state === "ready") return { id: asset.id, state: "ready", contentPath: boardAssetContentPath(asset) };
  if (asset.state === "failed") return { id: asset.id, state: "failed", ...(asset.errorCode ? { errorCode: asset.errorCode } : {}) };
  return { id: asset.id, state: "pending" };
}
