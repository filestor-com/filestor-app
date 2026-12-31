---
order: 32
path: /docs/cookbook/api/organize-files
navTitle: Organize Files
title: Rename, move, copy and delete files
description: Rename, move, copy and delete files and folders, delete many at once, and bring back old or deleted versions on buckets that keep them.
---

Use these examples on disposable files. Replace the sample paths with your own and verify each response before continuing. Run only the steps you need.

## Decide first

**Keep both files.** On current R2 and S3 roots, Explorer refuses to rename or move an entry onto an occupied name. Direct API calls allow replacement by default. Use `exclusive: true` as shown below. Verify server support first. Older servers can ignore the field, and the current SDK snapshot lacks this Rename and Move option. Listing a folder cannot reserve a free name.

| Operation | When the name is taken |
| --- | --- |
| [Rename](/docs/api/files#rename) or [Move](/docs/api/files#move) within one bucket root | With `exclusive: true` a conflict returns `409`. Omitting it or sending `false` can replace a file or merge folders and replace matching children. |
| Rename on an agent | Changing the name with `exclusive: true` returns `400`. Without it, Linux can replace a file. Back up both files and cancel if the destination is uncertain. Explorer asks before allowing replacement. |
| [Copy](/docs/api/files#copy) within one bucket root | The source stays in place. Copy tries the original name and then numbered names in order. A competing write can interrupt a folder copy. |

**Pause edits and take a backup.** R2 and S3 transfers cannot lock an entire tree. Move and Rename copy before removing originals. Even after the server verifies a batch of children, a writer can change a file before cleanup. S3 history stays at the old path.

**Review [active links](/docs/sharing).** A change of path or deletion revokes share links and published pages at the old path and below it. Reusing the old name does not revive them. Replacing a destination through the API keeps its existing share links active. Revoke unwanted links before exposing different contents there.

**Check recovery options.** S3 with versioning enabled can retain earlier revisions. When suspended, older numbered versions can survive but data written during suspension can be lost. A never-versioned bucket, R2 or an agent needs a separate backup for deleted files. See [Recover a file](/docs/cookbook/app/recover-a-deleted-or-overwritten-file).

## Before you start

- Use a token with `files:read` and `files:write` from the **Files read and write** template. Your role must be editor, admin or owner. See [Create an API token](/docs/cookbook/api/create-a-token).
- The full paths of what you'll change, from [Browse and download files](/docs/cookbook/api/browse-and-download), steps 1–2.
- `curl` and `jq`.

## Steps

1. **Rename a file or folder.** Use a source path without a trailing slash. Send one literal name up to 255 UTF-8 bytes. Check [name limits](/docs/cookbook/api/upload-files) for the full path and any nested children.

   ```sh
   jq -n '{path: "r2://acme-files/projects/plan.md", newName: "plan-2027.md", exclusive: true}' \
     | curl -sS -w '\nHTTP %{http_code}\n' -X PUT -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
         -H 'Content-Type: application/json' --data-binary @- "$FILESTOR_BASE_URL/api/files/rename"
   ```

   A successful answer is `HTTP 200` with the entry at its new path ([FileEntry](/docs/api/files#object-fileentry)).

   ```json
   { "name": "plan-2027.md", "path": "r2://acme-files/projects/plan-2027.md", "type": "file", … }
   ```

2. **Move it into another folder.**

   ```sh
   jq -n '{sourcePath: "r2://acme-files/projects/plan-2027.md", targetDir: "r2://acme-files/archive", exclusive: true}' \
     | curl -sS -w '\nHTTP %{http_code}\n' -X PUT -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
         -H 'Content-Type: application/json' --data-binary @- "$FILESTOR_BASE_URL/api/files/move"
   ```

   A successful answer is `HTTP 200` with the entry at its new path, here `r2://acme-files/archive/plan-2027.md`.

3. **Copy a template.**

   ```sh
   jq -n '{sourcePath: "r2://acme-files/templates/report.docx", targetDir: "r2://acme-files/projects"}' \
     | curl -sS -w '\nHTTP %{http_code}\n' -X PUT -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
         -H 'Content-Type: application/json' --data-binary @- "$FILESTOR_BASE_URL/api/files/copy"
   ```

   On `HTTP 200`, use the returned `path`. Copy picks the first free suffix. If `report.docx`, `report (1).docx` and `report (3).docx` exist, expect `report (2).docx`. A conflicting folder can become a sibling such as `Project (1)`. Check its contents, including empty folders.

4. **Delete a file or folder.** Check the path and back up any contents before deleting a folder and everything in it. A root's top folder can't be deleted.

   ```sh
   jq -n '{path: "r2://acme-files/archive/old-plan.md"}' \
     | curl -sS -w '\nHTTP %{http_code}\n' -X DELETE -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
         -H 'Content-Type: application/json' --data-binary @- "$FILESTOR_BASE_URL/api/files/delete"
   ```

   A successful answer is `HTTP 200` with `{ "ok": true }`. Nothing at the path answers `404`. The share links and published pages on the path, or under a deleted folder, are revoked for good, even if a file later takes that path. Bulk delete (step 5) does the same for each path it deletes.

5. **Delete many at once.** Verify up to 500 paths before submitting. The server processes them one at a time.

   ```sh
   jq -n '{paths: ["r2://acme-files/tmp/a.log", "r2://acme-files/tmp/b.log"]}' \
     | curl -sS -H "Authorization: Bearer $FILESTOR_API_TOKEN" -H 'Content-Type: application/json' \
         --data-binary @- "$FILESTOR_BASE_URL/api/files/bulk-delete" \
     | jq -r '.results[] | select(.ok | not) | .path'
   ```

   The server returns `HTTP 200` with one result per path in order.

   ```json
   { "results": [ { "path": "r2://acme-files/tmp/a.log", "ok": true }, { "path": "r2://acme-files/tmp/b.log", "ok": false, "error": "Delete failed" } ] }
   ```

   The command prints failed paths. A folder with `ok: false` may already have lost children. List it again and check what remains before selecting individual items to delete. Check which links still work on surviving paths.

6. **List a file's versions.** Use the exact S3 path, including for a deleted file. Substitute your own path for this example.

   ```sh
   curl -sS -G -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
     --data-urlencode 'path=s3://acme-team/projects/plan.md' "$FILESTOR_BASE_URL/api/files/versions"
   ```

   A successful answer is `HTTP 200` with the versions and delete markers, newest first ([FileVersion](/docs/api/files#object-fileversion)).

   ```json
   {
     "supported": true,
     "versions": [
       { "versionId": "…", "lastModified": 1764051242000, "size": 1840, "isCurrent": true, "isDeleteMarker": false, "etag": "…" },
       { "versionId": "…", "lastModified": 1763964803000, "size": 1622, "isCurrent": false, "isDeleteMarker": false, "etag": "…" }
     ]
   }
   ```

   `{ "supported": false, "versions": [] }` means version history is unavailable. A supported lookup can still return no earlier revisions. A current delete marker (`isCurrent` and `isDeleteMarker` both true) means the file is deleted.

7. **Restore an old version.** Back up the current file and check its links. Select the ID of a retained file version. Restore creates a new current version when versioning is enabled. During suspension it can replace the contents written since suspension.

   ```sh
   export VERSION_ID='<versionId from step 6>'
   jq -n --arg v "$VERSION_ID" '{path: "s3://acme-team/projects/plan.md", versionId: $v}' \
     | curl -sS -w '\nHTTP %{http_code}\n' -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
         -H 'Content-Type: application/json' --data-binary @- "$FILESTOR_BASE_URL/api/files/restore"
   ```

   A successful answer is `HTTP 200` with `{ "ok": true }`.

8. **Bring back a deleted file.** Repeat step 6 with the exact deleted path. Verify a current delete marker and an earlier file version before removing the marker. Undelete works one file at a time. Revoked links stay revoked.

   ```sh
   jq -n '{path: "s3://acme-team/archive/old-plan.md"}' \
     | curl -sS -w '\nHTTP %{http_code}\n' -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
         -H 'Content-Type: application/json' --data-binary @- "$FILESTOR_BASE_URL/api/files/undelete"
   ```

   A successful answer is `HTTP 200` with `{ "ok": true }`.

## Check that it worked

List the affected folders and verify the exact paths and contents. [Search](/docs/cookbook/api/search-files) updates in the background and can show stale paths.

```sh
curl -sS -G -H "Authorization: Bearer $FILESTOR_API_TOKEN" --data-urlencode 'path=r2://acme-files/archive' \
  "$FILESTOR_BASE_URL/api/files" | jq -r '.[].name'
```

After a restore or undelete, repeat step 6 and check the current entry. Removing a marker may reveal an older revision or another marker. Reopen the file and verify the contents before sharing.

## If something goes wrong

After a disconnect, timeout or interrupted folder transfer, compare both trees before retrying. A failed Copy can leave a partial destination. A failed Move or Rename can also leave some originals missing. Keep both copies until you have checked every file. Retry missing items into a free location.

| Answer | What it means | What to do |
| --- | --- | --- |
| `409` on Rename, Move or folder Copy | A destination was occupied, possibly after some children were copied | Check both folders and choose a free name |
| `412` | The source changed or could not be verified | Pause edits and compare both locations |
| `502` | Source cleanup or folder deletion may be incomplete | Refresh the affected folders and check what remains before retrying |
| `400` on a conditional operation | Agent Rename or the provider cannot honor the condition | Keep the protection. Check support before choosing another destination |
| `400` on move or copy | Different roots, an agent root or a destination inside the source folder | Choose a destination outside the source. For separate roots, recreate folders and transfer verified copies ([Browse and download files](/docs/cookbook/api/browse-and-download), [Upload files](/docs/cookbook/api/upload-files)) |
| `400` on delete, rename or move | The path is a root's top folder, or contains a root's reserved `.filestor` folder, or the new name isn't allowed | Choose a folder inside the root, or another name |
| `400` on bulk delete | More than 500 paths | Send them in batches of 500 |
| `400` on restore or undelete | An agent root, an unknown `versionId`, or a file that isn't deleted | List the versions (step 6) and check |
| `404` | Nothing is at the path | List the parent folder |
| `409` on rename | On an agent root, a folder with the new name exists and isn't empty | Choose another name |
| `403` | Your role can't write, or the path isn't inside one of the workspace's roots | Check your role with `GET /api/principal`, and the path |
| `503` | The agent behind an agent root is offline or busy | Wait for the agent to reconnect, respect `Retry-After` if present and check the affected paths before retrying |
| `403 INSUFFICIENT_SCOPE` | The token lacks `files:write` or `files:read` | Create a token with the **Files read and write** template |

## Next

- [Share a file by link](/docs/cookbook/api/share-a-file)
- [Search files](/docs/cookbook/api/search-files)
