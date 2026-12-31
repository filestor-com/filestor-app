---
order: 14
path: /docs/cookbook/api/attach-images
navTitle: Attach Screenshots
title: Attach screenshots to issues
description: Upload a screenshot to a board issue, check the upload, show it in the issue's description or a comment, download it, and delete it.
---

Add a screenshot, such as a failing test's or an error dialog's, to an issue so people see it in the issue's description or a comment. In the app, you paste or attach images in the description and comment boxes, and they show inline on the issue's page.

## Decide first

**What can be uploaded.**

| | |
| --- | --- |
| Formats | PNG, JPEG, and single-frame WebP |
| Size | Up to 10 MiB and 16 megapixels |
| What's stored | A re-encoded copy without metadata such as location (`metadataStripped: true`), never your original file |
| Storage | Images use the board's R2 bucket. Filestor sets no total image quota per board or workspace. |

Uploads must be on for the board: its `capabilities.uploads` is `true` (see [Create a board](/docs/cookbook/api/create-a-board), **Check that it worked**).

**An image belongs to one issue.** It's uploaded to an issue, and its address includes that issue. To show it, put a reference in that issue's description or in one of its comments:

```text
![Error dialog](board-image:<image id>)
```

The app shows each such reference as the image, read with the viewer's own access; other Markdown is shown as plain text. A reference to another issue's image shows as **[Image unavailable: …]**. An image no reference points at stays stored until you delete it.

**Who can see it.** Anyone who can read the board, through the API or the app. There is no public link: the content is served only to callers who can read the board, on every request.

**Deleting.** Deleting an image removes it from the issue at once and its stored bytes later. References to it stay in the text and show as **[Image unavailable: …]** in the app; edit the text to remove them.

## Before you start

- A token with `boards:write` to upload and delete, and `boards:read` to check and download: the **Board agent** template, with the **editor** role or higher. See [Create an API token](/docs/cookbook/api/create-a-token).
- The board's and the issue's IDs: [Create a board](/docs/cookbook/api/create-a-board), step 3, and [Update issues](/docs/cookbook/api/update-issues), step 1.
- `curl`, `jq`, `uuidgen` and `sha256sum` (on macOS, `shasum -a 256`).

## Steps

1. **Upload the image.** The upload is `multipart/form-data` with the image in the field `file`, and the header `Board-Image-Sha256` holds the hex SHA-256 of the image's bytes:

   ```sh
   export UPLOAD_KEY=$(uuidgen)
   export IMAGE_SHA=$(sha256sum screenshot.png | cut -d' ' -f1)
   curl -sS -w '\nHTTP %{http_code}\n' -X POST \
     -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
     -H "Idempotency-Key: $UPLOAD_KEY" \
     -H "Board-Image-Sha256: $IMAGE_SHA" \
     -F 'file=@screenshot.png;type=image/png' \
     "$FILESTOR_BASE_URL/api/boards/$BOARD_ID/issues/$ISSUE_ID/assets"
   ```

   A successful answer is `HTTP 201` with the stored image:

   ```json
   {
     "id": "…",
     "mediaType": "image/png",
     "byteSize": 48211,
     "contentPath": "/api/boards/…/issues/…/assets/…/content",
     "metadataStripped": true
   }
   ```

   Keep its `id`:

   ```sh
   export IMAGE_ID='<id>'
   ```

   The server checks the digest against the bytes it receives, so a damaged upload is refused rather than stored. The whole file must arrive within 30 seconds.

   **If the answer is lost,** run the `curl` command again with the same key and file. Resending the same file with the same key doesn't upload it again:

   | The first upload is | The resend answers |
   | --- | --- |
   | Stored | `201` with the image and `idempotency-replayed: true` |
   | Still being processed | `409 BOARD_ASSET_PENDING` with `Retry-After: 5`; wait and send it again |
   | Refused after it was read (`413`, `415`, `422`) | `409 BOARD_ASSET_FAILED`, with the image's ID in `conflict.assetId` |

   When the server is busy decoding another image, it answers `429 BOARD_IMAGE_BUSY` with `Retry-After: 2` before reading anything: wait and send it again with the same key. The general rules are in [When to resend with the same key](/docs/cookbook/api/create-issues-from-ci#when-to-resend-with-the-same-key).

2. **Check an upload's status** when you have its ID but no answer, such as after `503 BOARD_ASSET_STORE_UNAVAILABLE`, which gives the ID in `conflict.assetId`:

   ```sh
   curl -sS -H "Authorization: Bearer $FILESTOR_API_TOKEN" "$FILESTOR_BASE_URL/api/boards/$BOARD_ID/issues/$ISSUE_ID/assets/$IMAGE_ID"
   ```

   A successful answer is `HTTP 200` with its `state`:

   | `state` | Answer | Meaning |
   | --- | --- | --- |
   | `ready` | `{ "id": "…", "state": "ready", "contentPath": "…" }` | Stored; use it |
   | `pending` | `{ "id": "…", "state": "pending" }` | Still being processed; check again shortly |
   | `failed` | `{ "id": "…", "state": "failed", "errorCode": "BOARD_IMAGE_UNSUPPORTED" }` | Not stored; `errorCode` says why. Upload the file again with a new key, and delete this one (step 5) |

   Filestor removes an upload that never became ready 24 hours after it started.

3. **Show it in a comment or the description.** In a comment, post the reference as the body or part of it:

   ```sh
   export COMMENT_KEY=$(uuidgen)
   jq -n --arg id "$IMAGE_ID" '{ body: ("The error dialog:\n\n![Error dialog](board-image:" + $id + ")") }' \
     | curl -sS -w '\nHTTP %{http_code}\n' -X POST \
       -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
       -H "Idempotency-Key: $COMMENT_KEY" \
       -H 'Content-Type: application/json' \
       --data-binary @- \
       "$FILESTOR_BASE_URL/api/boards/$BOARD_ID/issues/$ISSUE_ID/comments"
   ```

   A successful answer is `HTTP 201` with the comment. To add it to the description instead, append the reference to the current description and send it with the description's revision, as in [Update issues](/docs/cookbook/api/update-issues):

   ```sh
   export UPDATE_KEY=$(uuidgen)
   curl -sS -H "Authorization: Bearer $FILESTOR_API_TOKEN" "$FILESTOR_BASE_URL/api/boards/$BOARD_ID/issues/$ISSUE_ID" \
     | jq --arg id "$IMAGE_ID" '{
         set: { description: (.description + "\n\n![Error dialog](board-image:" + $id + ")") },
         expected: { description: .revisions.description } }' \
     | curl -sS -w '\nHTTP %{http_code}\n' -X PATCH \
       -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
       -H "Idempotency-Key: $UPDATE_KEY" \
       -H 'Content-Type: application/json' \
       --data-binary @- \
       "$FILESTOR_BASE_URL/api/boards/$BOARD_ID/issues/$ISSUE_ID"
   ```

   A successful answer is `HTTP 200` with the issue. A `409 BOARD_FIELD_CONFLICT` means someone edited the description in between: run both commands again with a new key, so the append starts from their text.

4. **Download an image**, for example one a person attached:

   ```sh
   curl -sS -o screenshot-copy.png -w 'HTTP %{http_code} %{content_type}\n' \
     -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
     "$FILESTOR_BASE_URL/api/boards/$BOARD_ID/issues/$ISSUE_ID/assets/$IMAGE_ID/content"
   ```

   A successful answer is `HTTP 200` with the image's bytes and its media type, `image/png`, `image/jpeg` or `image/webp`. To find the images people attached, look for `board-image:` references in the issue's description and comments.

5. **Delete an image.** Deleting needs no `Idempotency-Key`:

   ```sh
   curl -sS -w '\nHTTP %{http_code}\n' -X DELETE \
     -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
     "$FILESTOR_BASE_URL/api/boards/$BOARD_ID/issues/$ISSUE_ID/assets/$IMAGE_ID"
   ```

   A successful answer is `HTTP 202` with `{ "jobId": "…" }`, the background job that removes the stored bytes. From then on the image's status and content answer `404 BOARD_ASSET_NOT_FOUND`, and so does deleting it again.

## Check that it worked

Read the image's status (step 2): `ready` after an upload, `404 BOARD_ASSET_NOT_FOUND` after a delete. In the app, open the issue: the image shows where you put the reference.

## If something goes wrong

| Answer | What it means | What to do |
| --- | --- | --- |
| `400 BOARD_INVALID_INPUT` | `error` says what: `Board-Image-Sha256 must be the image's hex SHA-256` (missing or malformed), `Board-Image-Sha256 does not match the uploaded image`, `Uploads are multipart/form-data`, or `An image file is required` (no `file` field) | Fix the header or the form, then upload with a new key |
| `413 BOARD_IMAGE_TOO_LARGE` | Over 10 MiB or 16 megapixels | Resize or crop the image |
| `415 BOARD_IMAGE_UNSUPPORTED` | Not a PNG, JPEG or WebP image; `conflict.assetId` names the failed upload | Convert it, upload with a new key, and delete the failed one |
| `422 BOARD_IMAGE_INVALID` | The image couldn't be read, or it's an animated WebP | Save it again as a still PNG or JPEG |
| `408 BOARD_UPLOAD_TIMEOUT` | The file didn't arrive within 30 seconds | Upload it again from a faster connection |
| `429 BOARD_IMAGE_BUSY` | The server is decoding another image | Wait `Retry-After` seconds; send it again with the same key |
| `409 BOARD_ASSET_PENDING`, `409 BOARD_ASSET_FAILED` | A resend found the first upload still processing, or failed | Step 1, **If the answer is lost** |
| `503 BOARD_ASSET_STORE_UNAVAILABLE` | Storing the image didn't finish; `conflict.assetId` names it | Check its status (step 2) |
| `503 BOARD_UPLOADS_DISABLED` | Image uploads aren't enabled for this board or workspace | Ask an admin; attach a link instead |
| `404 BOARD_ASSET_NOT_FOUND` | No such image on this issue, or it was deleted | Check the issue and image IDs |
| `409 BOARD_ISSUE_ARCHIVED`, `409 BOARD_ARCHIVED` | The issue or board is archived | Restore it first: [Archive issues](/docs/cookbook/api/archive-issues) |
| `403 BOARD_FORBIDDEN` | Your role is viewer | Ask an admin for the editor role |
| `403 INSUFFICIENT_SCOPE` | The token lacks `boards:write` | Create a token with the **Board agent** template |

## Next

- [Comment on issues](/docs/cookbook/api/comment-on-issues)
- [Update issues](/docs/cookbook/api/update-issues)
