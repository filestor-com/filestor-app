---
order: 35
path: /docs/cookbook/api/share-a-file
navTitle: Share a File by Link
title: Share a file by link
description: Create an expiring public download link for a file, list your links and a file's links, and revoke them.
---

Give someone a link that downloads one file, without a Filestor account, and end it when it's no longer needed. In the app, this is **Share link** on a file in **Explorer**; see [Share files](/docs/sharing).

## Decide first

**How long the link works.** `expiresInSeconds` takes one of these values; any other answers `400`:

| `expiresInSeconds` | The link stops working after |
| --- | --- |
| `3600` | 1 hour |
| `86400` | 1 day |
| `604800` | 7 days |
| `2592000` | 30 days |
| `null` | Never; revoke it when you're done |

**What can be shared.** One file, on an R2 or S3 root. Folders can't be shared, and neither can files on agent roots.

**Keeping the link.** Anyone with the URL can download the file. Filestor stores only a hash of the link's secret, so the full URL is in the create answer and nowhere else. If you lose it, revoke the link and create a new one.

**What breaks a link.** A link keeps the path it was made for. Renaming, moving or deleting the file, or a folder above it, revokes the link for good, even if another file later takes that path or the deleted file is brought back. Revoking it and reaching its expiry also end it.

**Before replacing a file.** Active links on the destination can serve the new bytes. This includes restoring an older S3 version. Check the destination in step 3 and [revoke its links](/docs/sharing) before writing private material. Use a separate private file when you cannot verify that access has ended.

**Who can do what.**

| Call | Permission | Role |
| --- | --- | --- |
| [Create a share link](/docs/api/sharing#create-share) | `shares:create` | Editor, admin or owner |
| [List your links](/docs/api/sharing#list-shares) | `shares:read` | Any |
| [List a file's active links](/docs/api/sharing#list-shares-for-path), whoever made them | `shares:read` | Editor, admin or owner |
| [Revoke a link](/docs/api/sharing#revoke-share) | `links:revoke` | Its creator, or an owner or admin for anyone's |

## Before you start

- A token with `shares:create`, `shares:read` and `links:revoke`, and `files:read` to find files: see [Token use cases](/docs/cookbook/api/token-use-cases).
- The file's full path, from [Browse and download files](/docs/cookbook/api/browse-and-download):

  ```sh
  export FILE_PATH='r2://acme-files/reports/q3.pdf'
  ```

- `curl` and `jq`.

## Steps

1. **Create the link.**

   ```sh
   jq -n --arg path "$FILE_PATH" '{path: $path, expiresInSeconds: 604800}' \
     | curl -sS -H "Authorization: Bearer $FILESTOR_API_TOKEN" -H 'Content-Type: application/json' \
         --data-binary @- "$FILESTOR_BASE_URL/api/shares" > share.json
   jq -r '.url' share.json
   ```

   A successful answer is `HTTP 200` with the link ([Share](/docs/api/sharing#object-share)). `url` and `token` appear only here; send the `url` to whoever needs the file, and keep the `id` to revoke it:

   ```json
   {
     "id": "…", "kind": "download", "filePath": "r2://acme-files/reports/q3.pdf", "filename": "q3.pdf",
     "token": "…", "url": "https://…/share/…", "tokenPrefix": "a1b2c3",
     "createdAt": "2026-11-25T09:30:00.000Z", "expiresAt": "2026-12-02T09:30:00.000Z", "revokedAt": null,
     "accessCount": 0, "lastAccessedAt": null, …
   }
   ```

   ```sh
   export SHARE_ID=$(jq -r '.id' share.json)
   ```

2. **List your links.** This lists the links and published pages you made in the workspace, newest first, including revoked and expired ones:

   ```sh
   curl -sS -H "Authorization: Bearer $FILESTOR_API_TOKEN" "$FILESTOR_BASE_URL/api/shares" \
     | jq -r '.shares[] | select(.kind == "download") | [.id, .tokenPrefix, .filePath, .expiresAt // "never", .revokedAt // "not revoked", .accessCount] | @tsv'
   ```

   A successful answer is `HTTP 200` with `{ "shares": [ … ] }`. The filter prints only downloads. An expired link can still say `not revoked`. Use step 3 to check active links. Both `token` and `url` are always `null` here. Use `tokenPrefix` to tell links apart.

3. **List a file's active links.** Every link on one file that isn't revoked or expired, whoever made it, published pages included:

   ```sh
   curl -sS -G -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
     --data-urlencode "path=$FILE_PATH" "$FILESTOR_BASE_URL/api/shares/for-path"
   ```

   A successful answer is `HTTP 200` with `{ "shares": [ … ] }`, newest first.

4. **Revoke the link.**

   ```sh
   curl -sS -w '\nHTTP %{http_code}\n' -X DELETE -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
     "$FILESTOR_BASE_URL/api/shares/$SHARE_ID"
   ```

   A successful answer is `HTTP 200` with `{ "ok": true }`. Filestor stops accepting the link. An issued storage URL can still work until it expires. Revoking a published page's `id` this way unpublishes that page.

   To revoke every active link you can manage on a file, including published pages, combine steps 3 and 4. Check the list again afterward.

   ```sh
   curl -sS -G -H "Authorization: Bearer $FILESTOR_API_TOKEN" --data-urlencode "path=$FILE_PATH" \
     "$FILESTOR_BASE_URL/api/shares/for-path" | jq -r '.shares[].id' \
     | while read -r id; do
         curl -sS -X DELETE -H "Authorization: Bearer $FILESTOR_API_TOKEN" "$FILESTOR_BASE_URL/api/shares/$id"
         echo
       done
   ```

   Links someone else made answer `404` unless you're an owner or admin.

## Check that it worked

After step 1, opening the `url` in a browser shows the file's download page. After step 4, the link's `revokedAt` is set in step 2's list, and the `url` no longer works.

## If something goes wrong

| Answer | What it means | What to do |
| --- | --- | --- |
| `400` with `Invalid expiry option` | `expiresInSeconds` isn't one of the five values | Use a value from **Decide first** |
| `400` with `Only files can be shared` | The path is a folder | Share the files inside it one by one |
| `400` with `"code": "PROVIDER_UNSUPPORTED"` | The file is on an agent root | Download it and upload it to an R2 or S3 root first |
| `404` with `File not found` on create | Nothing is at the path | Check the path |
| `404` on revoke | No such link, it's already revoked, or someone else made it and you're not an owner or admin | List your links (step 2) |
| `403` on create or for-path | Your role is viewer | Ask an editor, or ask an admin to change your role |
| `403` on `GET /api/shares?scope=organization` | Listing every link in the workspace is only available in the app | Use your own list, or a file's list |
| `403 INSUFFICIENT_SCOPE` | The token lacks the call's permission | See the table in **Decide first** |

## Next

- [Publish notes](/docs/cookbook/api/publish-notes): publish a Markdown note as a web page.
- [Organize files](/docs/cookbook/api/organize-files)
