---
order: 34
path: /docs/cookbook/api/connect-storage
navTitle: Connect a Bucket
title: Connect a bucket as a storage root
description: Add a Cloudflare R2 or Amazon S3 bucket as a storage root, check its CORS and versioning, choose who can read it, and remove it.
---

Connect a bucket to a workspace from a script, check that browsers and version history will work with it, restrict who can read it, and remove it when you no longer need it. Each change needs your approval in the app. In the app, this is **Settings → Storage**.

## Decide first

**Which storage.** A root's fields depend on its provider:

| Provider | Required | Optional |
| --- | --- | --- |
| Cloudflare R2 (`r2`) | `name`, `bucket`, `endpoint` (the account's `https://` S3 API endpoint), `accessKeyId`, `secretAccessKey` | `prefix` |
| Amazon S3 or S3-compatible (`s3`) | `name`, `bucket`, `region`, `accessKeyId`, `secretAccessKey` | `endpoint` (an `https://` endpoint for an S3-compatible provider; leave it out for AWS), `prefix` |
| A folder on a computer (`agent`) | `name`, `agentId`, `agentRootPath` | |

A `prefix` limits the root to one folder of the bucket: `prefix: "shared"` makes the root's path `s3://acme-team/shared`. To share a folder from a computer, install the agent first: see [Install on Linux](/docs/agents/linux). This page covers buckets.

**Version history.** File versions, restore and undelete need bucket versioning:

| Provider | Versioning |
| --- | --- |
| Amazon S3 | Supported. Filestor tries to turn it on when it adds the root. |
| Cloudflare R2 | Not supported. Deleted and replaced files are gone. |
| Other S3-compatible | Depends on the provider. |

**Who can read it.** Owners, admins and editors always read every root. The read mode decides what viewers read:

| Read mode | Viewers read |
| --- | --- |
| `open` (new roots start here) | Everything in the root |
| `restricted` | Only the folders their groups are granted; see [Grant a group access](/docs/api/workspace#grant-group-acl) |

**Approval.** Creating a root, changing its read mode or versioning, and deleting it each need you to approve the call in the app, then send it again. [Handle requests that need approval in the app](/docs/cookbook/api/handle-approval-requests) owns that flow; this page shows where it fits. Checking versioning and CORS doesn't need approval.

**Keys.** The access keys are write-only: no answer ever includes them. Filestor doesn't test them when it adds the root, so step 2 checks that it can reach the bucket.

## Before you start

- A workspace owner or admin role, and a token with `roots:read` and `roots:manage`, plus `files:read` for step 2. See [Token use cases](/docs/cookbook/api/token-use-cases).
- You at the app, signed in, to approve each change.
- The bucket's name, and an access key that can read and write it. For R2, the account's S3 API endpoint; for S3, the bucket's region. Export the key pair so it doesn't end up in your shell history or in files:

  ```sh
  export BUCKET_KEY_ID='<access key id>'
  export BUCKET_SECRET='<secret access key>'
  ```

- `curl` and `jq`.

## Steps

1. **Create the root.** Keep the body in a variable: the approved call must be sent again with the same body, keys included.

   ```sh
   ROOT_BODY=$(jq -n --arg key "$BUCKET_KEY_ID" --arg secret "$BUCKET_SECRET" '{
     name: "Team files", provider: "r2", bucket: "acme-files",
     endpoint: "https://<account id>.r2.cloudflarestorage.com",
     accessKeyId: $key, secretAccessKey: $secret
   }')
   printf '%s' "$ROOT_BODY" | curl -sS -o response.json -w 'HTTP %{http_code}\n' \
     -H "Authorization: Bearer $FILESTOR_API_TOKEN" -H 'Content-Type: application/json' \
     --data-binary @- "$FILESTOR_BASE_URL/api/roots"
   export PROOF_ID=$(jq -r '.actionProof.id' response.json)
   echo "Approve at https://www.filestor.com$(jq -r '.actionProof.approvalPath' response.json)"
   ```

   For Amazon S3, send `provider: "s3"` and `region` instead of `endpoint`. The answer is `HTTP 403 ACTION_REAUTH_REQUIRED`, and nothing is created yet. Approve the request and wait for it, as in [Handle requests that need approval in the app](/docs/cookbook/api/handle-approval-requests), steps 2 and 3. The approval page shows the root's name, provider, bucket and endpoint host, never the keys. Then send the same body again with the approval:

   ```sh
   printf '%s' "$ROOT_BODY" | curl -sS -w '\nHTTP %{http_code}\n' \
     -H "Authorization: Bearer $FILESTOR_API_TOKEN" -H 'Content-Type: application/json' \
     -H "X-Filestor-Action-Proof: $PROOF_ID" --data-binary @- "$FILESTOR_BASE_URL/api/roots"
   ```

   A successful answer is `HTTP 201` with the new root ([Root](/docs/api/storage#object-root)). The `r2` fields hold the bucket settings for S3 roots too:

   ```json
   {
     "id": "…", "organizationId": "…", "name": "Team files", "provider": "r2", "path": "r2://acme-files",
     "r2Bucket": "acme-files", "r2Endpoint": "https://….r2.cloudflarestorage.com", "r2Prefix": null, "s3Region": null,
     "agentId": null, "agentRootPath": null, "readMode": "open", "createdAt": 1764051242000
   }
   ```

   ```sh
   export ROOT_ID='<id from the answer>'
   export ROOT_PATH='r2://acme-files'
   ```

2. **Check that Filestor can reach the bucket.** List its top level:

   ```sh
   curl -sS -G -w '\nHTTP %{http_code}\n' -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
     --data-urlencode "path=$ROOT_PATH" "$FILESTOR_BASE_URL/api/files"
   ```

   `HTTP 200` with the bucket's top-level entries means the bucket, endpoint and keys work. An error means one of them is wrong: delete the root (step 6) and create it again.

3. **Check CORS.** The app loads previews and downloads straight from the bucket, which needs the bucket's CORS rules to allow the app's origin. Set CORS in the provider's dashboard; this call only checks it:

   ```sh
   curl -sS -H "Authorization: Bearer $FILESTOR_API_TOKEN" "$FILESTOR_BASE_URL/api/roots/$ROOT_ID/cors"
   ```

   A successful answer is `HTTP 200`:

   ```json
   {
     "supported": true, "configured": true, "matchesAppOrigin": true, "expectedOrigin": "https://…",
     "configuredOrigins": ["https://…"], "matchedRuleId": null, "source": "bucket"
   }
   ```

   | Field | Meaning |
   | --- | --- |
   | `matchesAppOrigin` | `true` when the rules allow `expectedOrigin`. If `false`, add `expectedOrigin` to the bucket's CORS rules |
   | `source` | `bucket` when Filestor read the bucket's rules; `object` when the keys can't read them and it sent a test request instead |
   | `reason` | Present when the check couldn't confirm the rules |

4. **Check versioning, and change it on S3.**

   ```sh
   curl -sS -H "Authorization: Bearer $FILESTOR_API_TOKEN" "$FILESTOR_BASE_URL/api/roots/$ROOT_ID/versioning"
   ```

   A successful answer is `HTTP 200` with `supported` and `status` (`Enabled`, `Suspended` or `Disabled`). When `supported` is `false`, the bucket doesn't support versioning or its keys can't read the setting, and `reason` says which. Don't try to change versioning on an R2 root: R2 answers `501` only after you've approved the call.

   ```json
   { "supported": true, "status": "Enabled" }
   ```

   To turn it on (`true`) or suspend it (`false`) on S3, send the change, approve it as in step 1, and send it again with `-H "X-Filestor-Action-Proof: $PROOF_ID"`:

   ```sh
   curl -sS -o response.json -w 'HTTP %{http_code}\n' -X PATCH \
     -H "Authorization: Bearer $FILESTOR_API_TOKEN" -H 'Content-Type: application/json' \
     -d '{"enabled": true}' "$FILESTOR_BASE_URL/api/roots/$ROOT_ID/versioning"
   ```

   After the approved call, a successful answer is `HTTP 200` with `{ "ok": true, "status": "Enabled" }`. Suspending stops new versions; the bucket keeps the versions it has.

5. **Restrict who can read it.** Set the read mode to `restricted`; then only the folders granted to a viewer's groups are readable to viewers. [Handle requests that need approval in the app](/docs/cookbook/api/handle-approval-requests) uses this exact call as its example, from sending it to the approved resend. A successful answer is `HTTP 200` with `{ "ok": true, "readMode": "restricted" }`.

6. **Delete the root** when you no longer need it. This removes the root from the workspace, with its group folder grants, its share links and its published pages. The files in the bucket aren't touched.

   ```sh
   curl -sS -o response.json -w 'HTTP %{http_code}\n' -X DELETE \
     -H "Authorization: Bearer $FILESTOR_API_TOKEN" "$FILESTOR_BASE_URL/api/roots/$ROOT_ID"
   export PROOF_ID=$(jq -r '.actionProof.id' response.json)
   ```

   The approval page shows how many group grants and share links the delete removes. After you approve, send the delete again:

   ```sh
   curl -sS -w '\nHTTP %{http_code}\n' -X DELETE -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
     -H "X-Filestor-Action-Proof: $PROOF_ID" "$FILESTOR_BASE_URL/api/roots/$ROOT_ID"
   ```

   A successful answer is `HTTP 200` with `{ "ok": true }`. If a grant or link is added or removed between your approval and this call, nothing is deleted; start over.

## Check that it worked

The root is listed, with your access to manage it:

```sh
curl -sS -H "Authorization: Bearer $FILESTOR_API_TOKEN" "$FILESTOR_BASE_URL/api/roots/bootstrap" \
  | jq '{ canManage, roots: [.roots[] | { id, name, path, readMode }] }'
```

After step 6, the root is gone from the list.

## If something goes wrong

| Answer | What it means | What to do |
| --- | --- | --- |
| `403 ACTION_REAUTH_REQUIRED` | The call needs your approval | See [Handle requests that need approval in the app](/docs/cookbook/api/handle-approval-requests) |
| `400` with `Storage root operation failed. Check the root settings and credentials.` on create | A required field is missing, the endpoint isn't `https://` or isn't allowed, the root would start inside another root's reserved `.filestor` folder, or another value is wrong. The message doesn't say which | Check every field against **Decide first** |
| `400` on versioning | The bucket couldn't be reached, or it's an agent root | Check the keys; agent roots have no versioning |
| `501` with `"code": "VERSIONING_NOT_SUPPORTED"` | The provider, such as R2, doesn't support versioning | Nothing to do; version history isn't available there |
| `409` with `"code": "ROOT_IN_USE_BY_BOARDS"` | Boards store their data in this root | Move or remove those boards first |
| `409` with `"code": "ROOT_IN_USE_BY_AGENT_CONTEXT"` | Agent Context uses this root | Detach the empty database under Agents first |
| `409` with `"code": "ROOT_IN_USE_BY_ISSUE_DATABASES"` | Issue databases still use this root | Wait for database deletion to finish before removing the root |
| `404` | No root with that ID in the workspace | Check the ID with `GET /api/roots` |
| `403 FORBIDDEN` | Your role isn't owner or admin | Ask an owner or admin |
| `403 INSUFFICIENT_SCOPE` | The token lacks `roots:manage` | Create a token with it: [Create an API token](/docs/cookbook/api/create-a-token) |

## Next

- [Browse and download files](/docs/cookbook/api/browse-and-download)
- [Upload files](/docs/cookbook/api/upload-files)
