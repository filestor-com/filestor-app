import { IdentityChangedError } from "../identity-epoch";
import {
  copyIntoNoteAttachments,
  markdownForCopiedAttachment,
  planAttachInsert,
  type AttachFileRef,
  type AttachWire,
} from "./attach";

export type AttachEditor = {
  replaceSelection: (text: string, caret?: number) => void;
  getSelectionText: () => string;
  setCursor?: (pos: number) => void;
};

export class AttachInsertError extends Error {
  constructor(message: string, public readonly retryFiles: AttachFileRef[]) {
    super(message);
    this.name = "AttachInsertError";
  }
}

/**
 * Insert one or more Explorer files into the note editor at the caret.
 * Returns the names that failed (caller can alert). Selection label is only
 * applied to the first file when the selection is a single line of plain text.
 * Persist retryFiles on failure: completed copies are reused even when the
 * original request forced a copy, and successful inserts are excluded.
 */
export async function insertExplorerFilesIntoNote(opts: {
  /** Backend surface for the copy path — injected so this module stays
   *  api-free; `useNotesActions().insertExplorerFilesIntoNote` binds it. */
  wire: AttachWire;
  editor: AttachEditor;
  notePath: string;
  noteDir: string;
  noteRootPath: string;
  files: AttachFileRef[];
  forceCopy?: boolean;
  /** When true, move caret to end before inserting (Explorer handoff). */
  caretAtEnd?: boolean;
  docLength?: number;
  /** False once the identity that started this insert is gone: the loop
   *  stops, and nothing more is copied or inserted. */
  isCurrent?: () => boolean;
}): Promise<{ inserted: string[]; failed: Array<{ name: string; error: string }>; retryFiles: AttachFileRef[] }> {
  const {
    wire,
    editor,
    notePath,
    noteDir,
    noteRootPath,
    files,
    forceCopy = false,
    caretAtEnd = false,
    docLength = 0,
    isCurrent = () => true,
  } = opts;

  if (caretAtEnd && editor.setCursor) editor.setCursor(docLength);

  const rawSel = editor.getSelectionText();
  const selectionLabel =
    rawSel && !rawSel.includes("\n") && rawSel.trim().length > 0 ? rawSel.trim() : null;

  const inserted: string[] = [];
  const failed: Array<{ name: string; error: string }> = [];
  const retryFiles: AttachFileRef[] = [];

  for (let i = 0; i < files.length; i++) {
    if (!isCurrent()) throw new IdentityChangedError();
    const file = files[i];
    const label = i === 0 ? selectionLabel : null;
    let retryFile = file;
    try {
      const prepared = file.copiedAttachment;
      if (prepared?.notePath === notePath) {
        editor.replaceSelection(`${markdownForCopiedAttachment(noteDir, prepared, prepared.embed, prepared.label)}\n`);
        inserted.push(prepared.name);
        continue;
      }
      const plan = planAttachInsert({
        notePath,
        noteDir,
        noteRootPath,
        file,
        forceCopy,
        selectionLabel: label,
      });
      if (plan.kind === "skip") continue;

      if (plan.kind === "wikilink" || plan.kind === "asset") {
        editor.replaceSelection(`${plan.markdown}\n`);
        inserted.push(file.name);
        continue;
      }

      // copy
      const copied = await copyIntoNoteAttachments(wire, noteDir, plan.sourcePath, plan.name);
      if (!isCurrent()) throw new IdentityChangedError();
      retryFile = {
        ...file,
        copiedAttachment: { ...copied, notePath, embed: plan.embed, label: plan.label },
      };
      const md = markdownForCopiedAttachment(noteDir, copied, plan.embed, plan.label);
      editor.replaceSelection(`${md}\n`);
      inserted.push(copied.name);
    } catch (e) {
      if (e instanceof IdentityChangedError) throw e;
      retryFiles.push(retryFile);
      failed.push({
        name: file.name,
        error: e instanceof Error ? e.message : "Attach failed",
      });
    }
  }

  return { inserted, failed, retryFiles };
}
