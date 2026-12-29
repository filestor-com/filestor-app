import { ApiError } from "../api-error";

/**
 * Create the intermediate folders of a nested note target ("ideas/Plan")
 * one by one. Reuse a conflicting name only for a confirmed directory.
 * The create call is injected, so this stays free of data access; the
 * ViewModels that create notes pass their file-create command.
 */
export async function ensureFolders(
  createEntry: (body: {
    parentPath: string;
    name: string;
    type: "file" | "directory";
  }) => Promise<{ path: string }>,
  parentPath: string,
  folders: string[],
  info: (path: string) => Promise<{ type: string }>,
): Promise<string> {
  let directory = parentPath;
  for (const folder of folders) {
    try {
      const created = await createEntry({ parentPath: directory, name: folder, type: "directory" });
      directory = created.path;
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 409 && error.code === null)) throw error;
      const path = `${directory}/${folder}`;
      if ((await info(path)).type !== "directory") throw error;
      directory = path;
    }
  }
  return directory;
}
