// Copy into Board response shaping (docs/design/board-legacy-notes.md):
// pure projection of the preview's domain result onto the shared DTO.
import type { NoteCopyPreview } from "@filestor/shared/board-note-copy";
import type { NoteCopyPreviewResult } from "../../services/board-note-copy.service";

export function toNoteCopyPreviewDto(result: NoteCopyPreviewResult): NoteCopyPreview {
  const { parsed } = result;
  return {
    source: result.source,
    target: result.target ? { boardId: result.target.id, name: result.target.name, key: result.target.key } : null,
    canCreateBoard: result.canCreateBoard,
    audience: result.audience,
    columns: parsed.columns.map((column, index) => ({ ...column, suggested: result.suggestions[index] })),
    cards: parsed.cards.map((card, index) => ({ ...card, proposedTitle: result.titles[index].title, titleTooLong: result.titles[index].tooLong })),
    lossReport: parsed.loss,
    lossReportDigest: result.lossReportDigest,
    counts: {
      lines: parsed.lines.length,
      columns: parsed.columns.length,
      cards: parsed.cards.length,
      checked: parsed.cards.filter((card) => card.done).length,
      lost: parsed.loss.length,
    },
  };
}
