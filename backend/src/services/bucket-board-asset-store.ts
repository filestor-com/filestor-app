// BucketBoardAssetStore: Board image objects in the workspace's own bucket
// (S1h-2, docs/design/board-storage-sqlite-r2.md sections 3, 7 and 15). An
// infrastructure adapter behind the BoardAssetStore port, constructed only at
// a composition root.
//
// The generated key `board-assets/v1/<org>/<board>/<asset>` is unchanged, so
// asset records, write intents and purge manifests keep working as they are;
// the store maps it to `.filestor/boards/<board>/assets/<asset>` in the root
// that holds the board. A list prefix names one board or a whole workspace
// (for workspace purges), and the cursor walks bucket boards in ID order; an
// exact key lists itself when the object exists, as key purges check.
import { BOARD_ASSET_KEY_PREFIX } from "@filestor/shared/boards";
import type { Root } from "../types";
import {
  boardAssetObjectKey, isBoardAssetKey, type BoardAssetStore, type BoardBucketObjects, type BoardImageMediaType,
} from "./board-asset-ports";

/** Catalog facts: which root holds a bucket board. */
export interface BucketBoardRoots {
  /** The root holding a bucket board's directory, or null when the board is
   *  unknown or not a bucket board. */
  boardRoot(organizationId: string, boardId: string): Promise<Root | null>;
  /** Every bucket board of the workspace with its root. */
  bucketBoards(organizationId: string): Promise<Array<{ boardId: string; root: Root }>>;
}

interface ParsedKey { organizationId: string; boardId: string | null; assetId: string | null }

function parse(key: string): ParsedKey {
  if (!isBoardAssetKey(key)) throw new Error("Not a board asset key");
  const [organizationId, boardId, assetId] = key.slice(BOARD_ASSET_KEY_PREFIX.length).split("/");
  return { organizationId: organizationId!, boardId: boardId || null, assetId: assetId || null };
}

const objectKey = (boardId: string, assetId: string) => `.filestor/boards/${boardId}/assets/${assetId.toLowerCase()}`;

export class BucketBoardAssetStore implements BoardAssetStore {
  constructor(private readonly objects: BoardBucketObjects, private readonly roots: BucketBoardRoots) {}

  private async locate(key: string): Promise<{ root: Root; key: string } | null> {
    const parsed = parse(key);
    if (parsed.boardId === null || parsed.assetId === null) throw new Error("Not a board asset object key");
    const root = await this.roots.boardRoot(parsed.organizationId, parsed.boardId);
    return root ? { root, key: objectKey(parsed.boardId, parsed.assetId) } : null;
  }

  async put(key: string, bytes: Uint8Array, mediaType: BoardImageMediaType, signal: AbortSignal): Promise<void> {
    const target = await this.locate(key);
    if (!target) throw new Error("Board is not stored in a bucket");
    await this.objects.putBoardObject(target.root, target.key, bytes, null, { contentType: mediaType, signal });
  }

  async get(key: string, signal?: AbortSignal): Promise<{ body: ReadableStream<Uint8Array>; byteSize: number | null } | null> {
    const target = await this.locate(key);
    return target ? this.objects.getBoardObjectStream(target.root, target.key, signal) : null;
  }

  async delete(key: string, signal?: AbortSignal): Promise<void> {
    const target = await this.locate(key);
    if (target) await this.objects.deleteBoardObject(target.root, target.key, signal);
  }

  /** A prefix names one board (`…/<org>/<board>/`) or a workspace
   *  (`…/<org>/`). The cursor is the board being listed and that board's own
   *  continuation token. */
  async list(prefix: string, cursor: string | null, signal?: AbortSignal): Promise<{ keys: string[]; nextCursor: string | null }> {
    const parsed = parse(prefix);
    if (parsed.assetId !== null) {
      // An exact key, as key-manifest purges check before and after deleting:
      // the key itself when the object exists, nothing otherwise.
      const root = await this.roots.boardRoot(parsed.organizationId, parsed.boardId!);
      if (!root) return { keys: [], nextCursor: null };
      const page = await this.objects.listBoardAssets(root, parsed.boardId!, null, signal, parsed.assetId.toLowerCase());
      return { keys: page.assetIds.length > 0 ? [prefix] : [], nextCursor: null };
    }
    const boards = parsed.boardId !== null
      ? await this.roots.boardRoot(parsed.organizationId, parsed.boardId).then((root) => (root ? [{ boardId: parsed.boardId!, root }] : []))
      : (await this.roots.bucketBoards(parsed.organizationId)).sort((a, b) => a.boardId.localeCompare(b.boardId));
    const position = cursor === null ? null : (JSON.parse(cursor) as { board: string; token: string | null });
    let index = position === null ? 0 : boards.findIndex((b) => b.boardId === position.board);
    if (index < 0 && position !== null) index = boards.findIndex((b) => b.boardId > position.board);
    if (index < 0 || index >= boards.length) return { keys: [], nextCursor: null };
    const { boardId, root } = boards[index]!;
    const page = await this.objects.listBoardAssets(root, boardId, position?.board === boardId ? position.token : null, signal);
    const keys = page.assetIds.map((assetId) => boardAssetObjectKey(parsed.organizationId, boardId, assetId));
    const next = page.nextCursor !== null
      ? { board: boardId, token: page.nextCursor }
      : index + 1 < boards.length ? { board: boards[index + 1]!.boardId, token: null } : null;
    return { keys, nextCursor: next === null ? null : JSON.stringify(next) };
  }
}
