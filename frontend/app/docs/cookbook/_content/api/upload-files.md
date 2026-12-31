---
order: 31
path: /docs/cookbook/api/upload-files
navTitle: Upload Files
title: Upload files and save text files
description: Create folders, upload without replacing existing files and save text from a script.
---

Create a folder, upload a PDF and save a Markdown file. Use a disposable folder and check each response before moving on.

## Decide first

**Protect existing files.** Explorer asks the server to refuse an occupied upload name. Direct API uploads replace existing files by default. These examples use `exclusive=true` for uploads and `exclusive: true` for folder creation. Verify server support first. Older servers can rewrite an existing folder marker even when asked to refuse it.

| Call | Effect |
| --- | --- |
| [Upload](/docs/api/files#upload) with `exclusive=true` | An existing file returns `409`. Current R2 and S3 roots also check for a folder at that path. The refused upload adds no S3 version. |
| [Create](/docs/api/files#create) a file | Always uses exclusive creation. A duplicate returns `409`. |
| Create a folder on R2 or S3 | With `exclusive: true` an existing file, folder marker or child prefix returns `409`. Without it, S3 can rewrite a marker. R2 reuses the exact folder and can refuse another spelling with `409`. Check the original path before retrying. An agent refuses existing entries. |
| [Save text](/docs/api/files#save-text) | Replaces the entire contents of an existing text file. To add a local text file without replacing anything, upload it with `exclusive=true`. |

R2 and S3 can protect an exact key with a conditional write. A folder check cannot lock the entire prefix. Keep a backup before intentional replacements. [Existing share links](/docs/sharing) can expose the new contents, so revoke unwanted links first. See [recovery options](/docs/cookbook/app/recover-a-deleted-or-overwritten-file).

**Check size and space.** The server's default file limit is 25 MiB. Agent uploads also have a 32 MiB ceiling. The lower limit applies. A proxy or multipart request limit can reject the whole request earlier. Check available storage even for a small file.

**Choose one name.** Use a nonblank filename up to 255 UTF-8 bytes. Avoid `.`, `..`, `/`, `\`, control characters and a root's reserved `.filestor`. Create and Rename also reject malformed Unicode and percent-encoded dots, separators and controls. On R2 and S3 the full key can use up to 1,024 UTF-8 bytes, including the configured prefix, separators and folder markers. Capitalization and Unicode spelling can distinguish files. Agents follow the host filesystem.

## Before you start

- Use the **Files read and write** template with `files:write`, `files:read` and `roots:read`. Your role must be editor, admin or owner. Group grants never let a viewer write. See [Create an API token](/docs/cookbook/api/create-a-token).
- Set the full folder path from steps 1–2 in [Browse and download files](/docs/cookbook/api/browse-and-download).

  ```sh
  export FOLDER='r2://acme-files/projects'
  ```

- `curl` and `jq`.

## Steps

1. **Create a folder.**

   ```sh
   jq -n --arg parent "$FOLDER" '{parentPath: $parent, name: "reports", type: "directory", exclusive: true}' \
     | curl -sS -w '\nHTTP %{http_code}\n' -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
         -H 'Content-Type: application/json' --data-binary @- "$FILESTOR_BASE_URL/api/files/create"
   ```

   A successful answer is `HTTP 201` with the new folder ([FileEntry](/docs/api/files#object-fileentry)).

   ```json
   { "name": "reports", "path": "r2://acme-files/projects/reports", "type": "directory", "size": 0, "mimeType": null, … }
   ```

   Continue only after `201`. If the name is taken, choose another folder and update the target below.

   ```sh
   export TARGET="$FOLDER/reports"
   ```

2. **Upload a file without replacing it.** Send the folder as `targetDir`, the local PDF as `file` and the protection flag as a multipart field.

   ```sh
   curl -sS -w '\nHTTP %{http_code}\n' -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
     --form-string "targetDir=$TARGET" --form-string 'exclusive=true' -F 'file=@./q3-report.pdf' \
     "$FILESTOR_BASE_URL/api/files/upload"
   ```

   A successful answer is `HTTP 201` with the uploaded file.

   ```json
   { "name": "q3-report.pdf", "path": "r2://acme-files/projects/reports/q3-report.pdf", "type": "file", "size": 482113, "mimeType": "application/pdf", … }
   ```

3. **Check the uploaded file.** Use the returned path to [download a copy](/docs/cookbook/api/browse-and-download) and compare the bytes with your local PDF. If you need a second copy, set a different form filename, such as `-F 'file=@./q3-report.pdf;filename=report-2026-q3.pdf'`. Keep `exclusive=true`.

4. **Create a text file.** For a new empty document, use the file creation endpoint.

   ```sh
   jq -n --arg parent "$TARGET" '{parentPath: $parent, name: "summary.md", type: "file"}' \
     | curl -sS -w '\nHTTP %{http_code}\n' -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
         -H 'Content-Type: application/json' --data-binary @- "$FILESTOR_BASE_URL/api/files/create"
   ```

   A successful answer is `HTTP 201` with the new, empty file. On `HTTP 409`, stop. Never proceed to Save text after a conflict. Choose another name and use the same new path in step 5.

5. **Save the text.** Only continue after step 4 returns `201` and while you control the destination. This call replaces the file with your local `summary.md` as UTF-8. If others might edit it, upload your local file to a free name as in step 2 instead.

   ```sh
   jq -n --arg path "$TARGET/summary.md" --rawfile content summary.md '{path: $path, content: $content}' \
     | curl -sS -w '\nHTTP %{http_code}\n' -X PUT -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
         -H 'Content-Type: application/json' --data-binary @- "$FILESTOR_BASE_URL/api/files/text"
   ```

   A successful answer is `HTTP 200` with the updated file, its `size` now the content's length in bytes.

   ```json
   { "name": "summary.md", "path": "r2://acme-files/projects/reports/summary.md", "type": "file", "size": 1840, "mimeType": "text/markdown", … }
   ```

[Search](/docs/cookbook/api/search-files) updates names in the background. Finding the new text can require reindexing.

## Check that it worked

List the folder and check the exact names and sizes. For uncertain uploads, compare the downloaded bytes too.

```sh
curl -sS -G -H "Authorization: Bearer $FILESTOR_API_TOKEN" --data-urlencode "path=$TARGET" \
  "$FILESTOR_BASE_URL/api/files" | jq -r '.[] | [.name, .size] | @tsv'
```

## If something goes wrong

A lost response can leave a complete file in place. After a cancellation, disconnect or timeout, reconnect and list the destination. Compare the bytes of any unconfirmed file. Keep confirmed files and retry only missing files from the beginning, with `exclusive=true`. Explorer does not resume or retry the batch automatically. See [upload recovery](/docs/explorer/uploads).

| Answer | What it means | What to do |
| --- | --- | --- |
| `409` | An entry with that name exists | Check the path. Choose another name or folder and keep the protection |
| `507` | The bucket reported a capacity or quota refusal | Ask the administrator to check usage and free space or raise the quota, then recheck the destination |
| General storage or connection error | The host may be full, inaccessible or offline | Check permissions, free space and the installed agent version. Older agents can disconnect above 32 KiB |
| `413` with `"code": "PAYLOAD_TOO_LARGE"` | The request body is over the limit | Send a smaller file |
| `413` with `File exceeds the … byte upload limit` | The file or text is over the upload limit | Send a smaller file |
| `415` on save | The file isn't a text file | Upload under a free name with `exclusive=true` |
| `404` on save | The file doesn't exist | Check the exact path before creating anything |
| `404` on upload or create | On an agent root, the folder doesn't exist | Create the folder first (step 1) |
| `400` | The name isn't allowed, or it's the reserved `.filestor` folder at a root's top | Choose another name |
| `403` | Your role can't write, or the folder isn't inside one of the workspace's roots | Check your role with `GET /api/principal`, and the folder's path |
| `503` | The agent behind an agent root is offline or busy | Wait for reconnection, respect `Retry-After` if present and verify the saved bytes before retrying |
| `403 INSUFFICIENT_SCOPE` | The token lacks `files:write` | Create a token with the **Files read and write** template |

## Next

- [Organize files](/docs/cookbook/api/organize-files) to rename, move, copy and delete.
- [Share a file by link](/docs/cookbook/api/share-a-file)
