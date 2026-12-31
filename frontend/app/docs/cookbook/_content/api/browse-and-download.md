---
order: 30
path: /docs/cookbook/api/browse-and-download
navTitle: Browse and Download Files
title: Browse and download files
description: Find a storage root, list its folders, read a file's details, download and preview files, and back up a folder with a script.
---

Read a workspace's files from a script: find the storage root that holds them, list a folder, get a file's details, download or preview it, and mirror a whole folder to disk. In the app, this is **Explorer**.

## Decide first

**All at once or page by page.** Both calls list one folder, not its subfolders' contents:

| Call | Answer | Use it for |
| --- | --- | --- |
| [List a folder](/docs/api/files#list-folder) `GET /api/files` | Every entry in one response | Small folders, quick looks |
| [List a folder page by page](/docs/api/files#list-folder-page) `GET /api/files/page` | Up to `limit` entries (1–500, default 200) and a `nextCursor` | Scripts, and folders that may be large |

Pages can hold fewer than `limit` entries even when more follow: keep going until `nextCursor` is `null`. With the default sort (`sort=name&order=asc`), a bucket root pages in the bucket's own key order, folders and files mixed, by byte order rather than by name ignoring case.

**How a download reaches you.** [Download a file](/docs/api/files#download) `GET /api/files/content` answers one of two ways:

| Answer | When | What to do |
| --- | --- | --- |
| `302` to a signed download link, valid for 5 minutes, that needs no token | Bucket roots, and agents with a download tunnel, usually | Follow it with `curl -L`. `curl` doesn't send your token to the other host |
| `200` with the bytes | Agents without a tunnel, or when you ask for `inline=1` | Save the body |

`inline=1` streams the bytes through the API with `Content-Disposition: inline`, and serves HTML, SVG, XML and JavaScript as `text/plain`. Use it only to show a file, not to save it.

**What the token sees.** The token reads what your role lets you read. Owners, admins and editors read every root. Viewers read open roots, and in a restricted root only the folders their groups were granted; listings leave out everything else. Agent roots answer `503` while their agent is offline or busy.

## Before you start

- A token with `roots:read` and `files:read`: the **Files read-only** template. Any role can use it. See [Create an API token](/docs/cookbook/api/create-a-token).
- `curl` and `jq`.

## Steps

1. **Find the root.** Every file path starts with its root's `path`, such as `r2://acme-files` or `s3://acme-team/shared`. List the roots you can read:

   ```sh
   curl -sS -H "Authorization: Bearer $FILESTOR_API_TOKEN" "$FILESTOR_BASE_URL/api/roots" \
     | jq -r '.[] | [.id, .name, .provider, .path] | @tsv'
   ```

   A successful answer is `HTTP 200` with the roots ([Root](/docs/api/storage#object-root)); access keys are never included:

   ```json
   [
     { "id": "…", "name": "Team files", "provider": "r2", "path": "r2://acme-files", "readMode": "open", … }
   ]
   ```

   Keep the path of the root you want:

   ```sh
   export ROOT_PATH='r2://acme-files'
   ```

2. **List a folder.** A root's own `path` lists its top level; append `/`-separated names for a folder inside it. Send the path URL-encoded:

   ```sh
   curl -sS -G -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
     --data-urlencode "path=$ROOT_PATH/projects" --data-urlencode 'sort=modified' --data-urlencode 'order=desc' \
     "$FILESTOR_BASE_URL/api/files"
   ```

   A successful answer is `HTTP 200` with the folder's entries ([FileEntry](/docs/api/files#object-fileentry)), folders first. `modifiedAt` is in Unix milliseconds, and `0` for folders on bucket roots:

   ```json
   [
     { "name": "drafts", "path": "r2://acme-files/projects/drafts", "type": "directory", "size": 0, "modifiedAt": 0, "mimeType": null, "permissions": "rw-------" },
     { "name": "report.pdf", "path": "r2://acme-files/projects/report.pdf", "type": "file", "size": 482113, "modifiedAt": 1764051242000, "mimeType": "application/pdf", "permissions": "rw-------" }
   ]
   ```

   `permissions` is always `rw-------`; it doesn't say what you may do.

3. **List a large folder page by page.** Send each page's `nextCursor` back as `cursor` until it's `null`:

   ```sh
   CURSOR=''
   while :; do
     PAGE=$(curl -sS -G -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
       --data-urlencode "path=$ROOT_PATH/projects" --data-urlencode 'limit=500' \
       ${CURSOR:+--data-urlencode "cursor=$CURSOR"} \
       "$FILESTOR_BASE_URL/api/files/page")
     jq -r '.entries[] | [.type, .size, .path] | @tsv' <<<"$PAGE"
     CURSOR=$(jq -r '.nextCursor // empty' <<<"$PAGE")
     [ -n "$CURSOR" ] || break
   done
   ```

   Each page answers `HTTP 200` with `{ "entries": [ … ], "nextCursor": "…" }`; on the last page `nextCursor` is `null`.

4. **Get a file's details.**

   ```sh
   curl -sS -G -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
     --data-urlencode "path=$ROOT_PATH/projects/report.pdf" "$FILESTOR_BASE_URL/api/files/info"
   ```

   A successful answer is `HTTP 200` with one FileEntry, as in step 2. Nothing at the path answers `404`.

5. **Download a file.** Follow the redirect and save the body:

   ```sh
   curl -sS -L --fail -G -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
     --data-urlencode "path=$ROOT_PATH/projects/report.pdf" \
     -o report.pdf "$FILESTOR_BASE_URL/api/files/content"
   ```

   The file is saved as `report.pdf`. Without `-L`, a bucket root answers `302` with the signed link in `Location`; it's valid for 5 minutes.

6. **Preview a file.** [Preview a file](/docs/api/files#preview) says how a file can be shown, and returns the first 10 KB of a text file:

   ```sh
   curl -sS -G -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
     --data-urlencode "path=$ROOT_PATH/projects/notes.md" "$FILESTOR_BASE_URL/api/files/preview"
   ```

   A successful answer is `HTTP 200` with `type` and `content`:

   | `type` | `content` |
   | --- | --- |
   | `text` | The start of the file |
   | `image` | `null`; download the image as in step 5 |
   | `metadata` | `null`, for anything else, including folders |

   To view a Word, Excel, PowerPoint, RTF or OpenDocument file, [Convert a document to PDF](/docs/api/files#preview-pdf) returns it as a PDF, for files up to 100 MB.

7. **Back up a folder.** This script mirrors a folder and everything under it into a local directory, page by page. It downloads files and recreates folders; it skips symlinks, which only agent roots have. Save it as `mirror.sh`:

   ```sh
   #!/usr/bin/env bash
   # Usage: mirror.sh <folder path> <local directory>
   set -euo pipefail

   mirror() {
     local folder=$1 dest=$2 cursor='' page type name path
     mkdir -p "$dest"
     while :; do
       page=$(curl -sS --fail -G -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
         --data-urlencode "path=$folder" --data-urlencode 'limit=500' \
         ${cursor:+--data-urlencode "cursor=$cursor"} \
         "$FILESTOR_BASE_URL/api/files/page")
       while IFS=$'\t' read -r type name path; do
         name=$(base64 --decode <<<"$name") path=$(base64 --decode <<<"$path")
         case $type in
           directory) mirror "$path" "$dest/$name" ;;
           file) curl -sS --fail -L -G -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
                   --data-urlencode "path=$path" -o "$dest/$name" "$FILESTOR_BASE_URL/api/files/content" ;;
         esac
       done < <(jq -r '.entries[] | [.type, (.name | @base64), (.path | @base64)] | @tsv' <<<"$page")
       cursor=$(jq -r '.nextCursor // empty' <<<"$page")
       [ -n "$cursor" ] || break
     done
   }

   mirror "$1" "$2"
   ```

   Run it with the exports from [Create an API token](/docs/cookbook/api/create-a-token) set:

   ```sh
   bash mirror.sh "$ROOT_PATH/projects" ./backup/projects
   ```

   It stops at the first failed call (`--fail` and `set -e`), so a run that finishes without an error copied everything it could see. Names and paths travel through `jq` in base64, so a file whose name holds a tab, a newline or a backslash, which an agent root can have, is saved under its real name.

## Check that it worked

The local copy has the same files as the listing. For one file, compare its size with `size` from step 4:

```sh
curl -sS -G -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
  --data-urlencode "path=$ROOT_PATH/projects/report.pdf" "$FILESTOR_BASE_URL/api/files/info" | jq '.size'
wc -c < report.pdf
```

The two numbers are equal.

## If something goes wrong

| Answer | What it means | What to do |
| --- | --- | --- |
| `403` | The path isn't inside one of the workspace's roots, or you can't read it, or it's inside a root's reserved `.filestor` folder | Start the path with a root's `path` from step 1; on a restricted root, ask an admin for a group grant |
| `404` | Nothing is at the path | Check the spelling and case; list the parent folder |
| `422` | A query value is out of range, such as `limit` above 500 | Fix the value |
| `415` on Convert a document to PDF | Another file type, a file over 100 MB, or a document that failed to convert | Download the file instead |
| `503` | The agent behind an agent root is offline or busy, or too many conversions are running | Wait the seconds in `Retry-After` when present, then try again |
| `403 INSUFFICIENT_SCOPE` | The token lacks `files:read` or `roots:read` | Create a token with the **Files read-only** template |
| `401 INVALID_API_TOKEN` | The token is wrong, expired or revoked | See [Create an API token](/docs/cookbook/api/create-a-token) |
| `402 SUBSCRIPTION_REQUIRED` | The workspace's subscription has lapsed | Fix billing in the app |

## Next

- [Upload files](/docs/cookbook/api/upload-files)
- [Search files](/docs/cookbook/api/search-files)
