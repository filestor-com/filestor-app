---
order: 50
path: /docs/cookbook/app/recover-a-deleted-or-overwritten-file
navTitle: Recover a File
title: Recover a deleted or overwritten file
description: Bring back an earlier version of a file on an S3 storage root from its version history, and undelete a file that was deleted.
---

Filestor uses Amazon S3 version history for recovery. There is no separate trash. Check which versions still exist before you change a file.

## Decide first

Check **Settings → Storage** with an owner or admin. Filestor tries to enable versioning when adding S3 storage. The **Version history** menu alone does not prove the bucket saved an earlier copy.

| Storage | What you can recover |
| --- | --- |
| S3 with versioning enabled | Restore a retained version after a replacement. After deletion, check for a delete marker and an earlier file version. Retention rules can remove earlier versions. |
| S3 with versioning suspended | Older numbered versions can survive. Saving or deleting can permanently remove data written during suspension. Undelete may expose a much older revision. Check its date and contents. |
| S3 never versioned | A deleted or overwritten file needs an independent backup. Enabling versioning later cannot recover it. |
| Cloudflare R2 | Filestor has no version recovery. Copy a verified backup to the original folder or upload it under a free name. |
| Local Drive Agent | Deletion removes files from disk. Check the computer's backups or snapshots and recreate any missing folders before restoring. |

If the file still exists, use **Restore**. For a missing file, use **Restore a deleted file…** in the original folder. A failed folder deletion can remove some children and leave others in place. Refresh the folder and check each file before restoring anything.

## Before you start

- Anyone who can read the file can inspect its versions. Restoring requires an editor, admin or owner.
- Keep a separate copy of any current contents. Save or discard edits and close the file in Notes before restoring.
- Check [active share links](/docs/sharing). Restoring an older version at an existing path keeps its links active and can expose the restored contents. Revoke unwanted links first. Links and published pages revoked by deletion stay revoked after recovery.
- For a deleted file, find its exact name, including capitalization and Unicode spelling. If the folder was deleted too, recreate it at the same path for the Explorer lookup.
- For the API, use `curl`, `jq` and a token with `files:read` and `files:write`. Set `FILESTOR_BASE_URL` and `FILESTOR_API_TOKEN` as shown in [Create an API token](/docs/cookbook/api/create-a-token).

## Steps

### Restore an overwritten file

1. In Explorer, right-click the file and choose **Version history**.
2. Check **When**, **Size** and **State**. The **current** row identifies the contents available now.
3. Choose **Restore** beside the earlier file version you need. There is no confirmation.

With versioning enabled, Restore creates a new current version. The previous contents stay available while S3 retains them. With versioning suspended, restoring can replace the contents written during suspension.

### Undelete a file in the app

1. In Explorer, right-click empty space in the original folder and choose **Restore a deleted file…**.
2. Enter the exact filename and choose **Find**. Look for **deleted (current)** and an earlier file version.
3. Choose **Undelete** to remove the current delete marker. Verify what becomes current. Another marker or missing history can leave the file unavailable.

For a deleted folder, look up each file separately. To recover different contents, select **Restore** beside a retained file version.

### Undelete a file with the API

Right-click the folder and select **Details**. Append `/` and the filename to the folder path. Substitute that exact path below.

```sh
export FILE_PATH='s3://acme-files/projects/plan.docx'
curl -sS -G -H "Authorization: Bearer $FILESTOR_API_TOKEN" --data-urlencode "path=$FILE_PATH" \
  "$FILESTOR_BASE_URL/api/files/versions" | jq '.versions'
```

In the [versions list](/docs/api/files#list-versions), verify that the current row has `isCurrent` and `isDeleteMarker` both set to `true`. Check that an earlier file version remains. Only then remove the marker.

```sh
jq -n --arg path "$FILE_PATH" '{ path: $path }' \
  | curl -sS -X POST -H "Authorization: Bearer $FILESTOR_API_TOKEN" -H 'Content-Type: application/json' \
      --data-binary @- -w '\nHTTP %{http_code}\n' "$FILESTOR_BASE_URL/api/files/undelete"
```

`HTTP 200` with `{ "ok": true }` means the current delete marker was removed for one file.

## Check that it worked

Refresh the folder and reopen the file. Check the new **current** row or repeat the versions lookup. Verify the contents before creating new links. After a lost response, do these checks before retrying.

## If something goes wrong

| What you see | What to do |
| --- | --- |
| History unavailable or empty | Check storage settings and the exact path. Use a backup if no earlier version remains. |
| No file with this name has versions | Choose **Try another name** and verify the spelling and folder. |
| The file is in the folder | Back up its current contents and use **Restore** for a retained earlier version. |
| The current entry is still a delete marker | Check for a retained file version. Never assume an earlier copy exists. |
| No **Restore a deleted file…** in the menu | Check that this is S3 and that you can edit files. |
| An open note blocks Restore | Save a separate copy of any edits and close the editor. |
| `400` on Undelete | Check the path, provider and current delete marker again. |
| `403` | Check the workspace role and path. For `INSUFFICIENT_SCOPE`, check the token scopes. |

## Next

- [File names, transfers and recovery](/docs/explorer/storage-behavior)
- [Version history](/docs/api/files#versions)
