---
order: 36
path: /docs/cookbook/api/publish-notes
navTitle: Publish Notes
title: Publish notes as web pages
description: Publish Markdown notes as public web pages from a script, style them with your site template, set your handle and custom domain, and unpublish pages.
---

Turn Markdown notes into public web pages from a script, and manage what they look like and where they're served. In the app, this is **Settings → Publishing**; see [Publish notes](/docs/publishing) and [Custom domains](/docs/custom-domains).

## Decide first

**What belongs to you, and what to the workspace.** Your handle, site template and custom domain are yours: they apply to your pages in every workspace. Pages belong to the workspace whose note you published. That's why most of these calls need **account-wide permissions**, which are off until you turn them on in the token form:

| Call | Permissions | Approval in the app |
| --- | --- | --- |
| [Get your publishing profile](/docs/api/sharing#get-profile) | `account:publishing:read` | |
| [Publish a note](/docs/api/sharing#publish-page) | `publishing:pages:create`, `account:publishing:manage` | |
| [List your pages](/docs/api/sharing#list-pages) | `publishing:pages:read`, `account:publishing:read` | |
| [Unpublish a page](/docs/api/sharing#unpublish-page) | `links:revoke` | |
| [Set your site template](/docs/api/sharing#set-template) | `account:publishing:manage` | |
| [Set your handle](/docs/api/sharing#set-handle) | `account:publishing:manage` | Needed |
| [Set or clear your custom domain](/docs/api/sharing#set-domain) | `account:publishing:manage` | Needed |
| [Verify your custom domain](/docs/api/sharing#verify-domain), [Refresh custom domain routing](/docs/api/sharing#refresh-domain) | `account:publishing:manage` | |

Publishing a note needs an editor, admin or owner in the note's workspace. [Handle requests that need approval in the app](/docs/cookbook/api/handle-approval-requests) owns the approval flow.

**What's done in the app.** Everything on this page works with a token, except the first verification of a custom domain: you choose **Verify DNS** in **Settings → Publishing**. Once the domain is verified, a token can check it again and refresh its routing.

**Your handle.** Pretty URLs look like `/publish/<handle>/<page>`. If you don't have a handle, the first page you publish or the first template you save makes one from your name, without approval. Changing it later needs approval, and changes the URL of every page you've published.

**The template replaces, it doesn't merge.** [Set your site template](/docs/api/sharing#set-template) saves the whole template: a field you leave out goes back to its default. To change one field, read the template, change it, and send all of it back (step 4).

| Field | Values | Default |
| --- | --- | --- |
| `siteTitle` | Up to 80 characters, or `null` | `null` |
| `theme` | `minimal`, `docs`, `blog`, `book`, `hugo-book`, `magazine`, `card` | `minimal` |
| `accent` | A hex color, `#rgb` or `#rrggbb`, or `null` | `null` |
| `font` | `sans`, `serif` | `sans` |
| `colorScheme` | `auto` (follows the reader's system), `light`, `dark` | `auto` |
| `showFooter` | `true`, `false` | `true` |

**How long a page stays up.** `expiresInSeconds` takes the same values as a share link: `3600`, `86400`, `604800`, `2592000`, or `null` for never ([Share a file by link](/docs/cookbook/api/share-a-file)).

## Before you start

- A token with the permissions in the table for the calls you'll make, with account-wide permissions turned on: see [Create an API token](/docs/cookbook/api/create-a-token).
- A Markdown note (`.md` or `.markdown`) on an R2 or S3 root, and its full path:

  ```sh
  export NOTE_PATH='r2://acme-files/notes/release-notes.md'
  ```

- `curl` and `jq`.

## Steps

1. **Read your publishing profile.**

   ```sh
   curl -sS -H "Authorization: Bearer $FILESTOR_API_TOKEN" "$FILESTOR_BASE_URL/api/publish/profile"
   ```

   A successful answer is `HTTP 200` with your profile ([PublishingProfile](/docs/api/sharing#object-publishingprofile)). `slug` is your handle, `null` until you first publish or set one:

   ```json
   {
     "slug": "jane",
     "template": { "siteTitle": null, "theme": "minimal", "accent": null, "font": "sans", "colorScheme": "auto", "showFooter": true },
     "customDomain": null, "customDomainVerifiedAt": null, "customDomainRoutable": false, …
   }
   ```

2. **Publish a note.**

   ```sh
   jq -n --arg path "$NOTE_PATH" '{path: $path, expiresInSeconds: null}' \
     | curl -sS -H "Authorization: Bearer $FILESTOR_API_TOKEN" -H 'Content-Type: application/json' \
         --data-binary @- "$FILESTOR_BASE_URL/api/publish" > page.json
   jq '{ id, prettyUrl, url }' page.json
   ```

   A successful answer is `HTTP 200` with the page ([PublishedPage](/docs/api/sharing#object-publishedpage)) plus its secret URL in `token` and `url`. The secret `/p/…` URL isn't shown again; `prettyUrl` is the page's public address under your handle. The page's slug comes from the note's title, with a number added if you already have a page with it:

   ```json
   {
     "id": "…", "filePath": "r2://acme-files/notes/release-notes.md", "filename": "release-notes.md",
     "pageSlug": "release-notes", "prettyUrl": "https://…/publish/jane/release-notes",
     "createdAt": "2026-11-25T09:30:00.000Z", "expiresAt": null, "revokedAt": null, "accessCount": 0,
     "token": "…", "url": "https://…/p/…"
   }
   ```

   ```sh
   export PAGE_ID=$(jq -r '.id' page.json)
   ```

   Anyone with a working page URL can read the note and open its eligible linked files. The page follows updates to that path. The previous text and attachment references can remain cached for up to 30 seconds. Removing the last reference ends new access through the page after that interval. The stored file remains.

3. **List your pages.** The pages you published in the token's workspace, newest first, with your profile's fields. Other members may have published the same note. [Check all active links on the path](/docs/api/sharing#list-shares-for-path) before adding private content.

   ```sh
   curl -sS -H "Authorization: Bearer $FILESTOR_API_TOKEN" "$FILESTOR_BASE_URL/api/publish" \
     | jq -r '.pages[] | [.id, .prettyUrl // "offline", .revokedAt // "live", .accessCount] | @tsv'
   ```

   A successful answer is `HTTP 200` with the profile's fields and `pages`. Once your custom domain is live, `prettyUrl` uses it.

4. **Change the site template.** Read the current template, change what you need, and send all of it back:

   ```sh
   curl -sS --fail-with-body -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
       "$FILESTOR_BASE_URL/api/publish/profile" > profile.json \
     && jq -e '.template | type == "object"' profile.json > /dev/null \
     && jq '.template | .theme = "docs" | .accent = "#2563eb"' profile.json > template.json \
     && curl -sS --fail-with-body -X PUT -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
         -H 'Content-Type: application/json' --data-binary @template.json \
         "$FILESTOR_BASE_URL/api/publish/template" | jq '.template'
   ```

   Each step runs only if the one before it succeeded. That matters here: the template you send replaces the whole template, so a failed read (for example `403 INSUFFICIENT_SCOPE` without `account:publishing:read`) must not turn into a template with only your two changes and every other setting back at its default.

   A successful answer is `HTTP 200` with your profile, showing the saved template. It applies to all your pages at once.

5. **Change your handle.** A handle is 2–40 lowercase letters, digits and hyphens, starting and ending with a letter or digit; a few words such as `api`, `admin` and `www` are reserved. Send it, approve it in the app, then send it again:

   ```sh
   jq -n '{slug: "jane-doe"}' > handle.json
   curl -sS -o response.json -w 'HTTP %{http_code}\n' -X PUT \
     -H "Authorization: Bearer $FILESTOR_API_TOKEN" -H 'Content-Type: application/json' \
     --data-binary @handle.json "$FILESTOR_BASE_URL/api/publish/profile"
   export PROOF_ID=$(jq -r '.actionProof.id' response.json)
   ```

   The answer is `HTTP 403 ACTION_REAUTH_REQUIRED`. The approval page shows the handle's change from old to new. Approve and wait as in [Handle requests that need approval in the app](/docs/cookbook/api/handle-approval-requests), steps 2 and 3, then:

   ```sh
   curl -sS -w '\nHTTP %{http_code}\n' -X PUT \
     -H "Authorization: Bearer $FILESTOR_API_TOKEN" -H 'Content-Type: application/json' \
     -H "X-Filestor-Action-Proof: $PROOF_ID" \
     --data-binary @handle.json "$FILESTOR_BASE_URL/api/publish/profile"
   ```

   A successful answer is `HTTP 200` with your profile and the new `slug`. If your handle changes in the app between approving and this call, nothing changes; start over.

6. **Serve your pages on your own domain.**

   1. Save the domain, a host name such as `notes.example.com` without a scheme, path or port. Like the handle, it needs approval: send it, approve it, and send it again with `-H "X-Filestor-Action-Proof: $PROOF_ID"`:

      ```sh
      jq -n '{domain: "notes.example.com"}' > domain.json
      curl -sS -o response.json -w 'HTTP %{http_code}\n' -X PUT \
        -H "Authorization: Bearer $FILESTOR_API_TOKEN" -H 'Content-Type: application/json' \
        --data-binary @domain.json "$FILESTOR_BASE_URL/api/publish/domain"
      export PROOF_ID=$(jq -r '.actionProof.id' response.json)
      ```

      After the approved call, a successful answer is `HTTP 200` with your profile and the DNS records to publish:

      ```json
      {
        "customDomain": "notes.example.com", "customDomainVerifiedAt": null,
        "customDomainVerificationRecord": "_filestor.notes.example.com",
        "customDomainVerificationValue": "filestor-site-verification=…",
        "customDomainCnameTarget": "…", "customDomainRoutable": false, …
      }
      ```

   2. At your DNS provider, add a TXT record named `customDomainVerificationRecord` with the value `customDomainVerificationValue`. When `customDomainCnameTarget` is set, also point the domain at it with a CNAME record.
   3. In the app, open **Settings → Publishing** and choose **Verify DNS** once the TXT record resolves.
   4. Then, from the script, update the routing and certificate status until the domain is live:

      ```sh
      curl -sS -X POST -H "Authorization: Bearer $FILESTOR_API_TOKEN" "$FILESTOR_BASE_URL/api/publish/domain/refresh" \
        | jq '{ customDomainRoutable, customDomainRoutingStatus, customDomainSslStatus, customDomainRoutingError }'
      ```

      A successful answer is `HTTP 200` with your profile. `customDomainRoutable` turns `true` when pages are served on the domain. Verify and refresh share a limit of 10 checks per 5 minutes, so wait a minute or more between checks.

   To re-check the TXT record of a domain that's already verified, `POST /api/publish/domain/verify` the same way. To remove the domain, save `{"domain": null}` with approval.

7. **Unpublish a page.**

   ```sh
   curl -sS -w '\nHTTP %{http_code}\n' -X DELETE -H "Authorization: Bearer $FILESTOR_API_TOKEN" \
     "$FILESTOR_BASE_URL/api/publish/$PAGE_ID"
   ```

   A successful answer is `HTTP 200` with `{ "ok": true }`. Both URLs stop serving this page. Its publisher or a workspace owner or admin can unpublish it. Other pages remain live. A temporary storage URL can still work until it expires. [Publishing again](/docs/publishing) creates a new secret but can reuse the old public address.

## Check that it worked

Step 3's list shows each page: a live page has a `prettyUrl`, and an unpublished one has `revokedAt` set and `prettyUrl` `null`. Open a `prettyUrl` in a browser to see the page with your template.

## If something goes wrong

| Answer | What it means | What to do |
| --- | --- | --- |
| `400` with `Only Markdown notes can be published` | The file isn't `.md` or `.markdown` | Publish a Markdown note |
| `400` with `"code": "PROVIDER_UNSUPPORTED"` | The note is on an agent root | Put the note on an R2 or S3 root: download it and upload it there |
| `400` with `Invalid expiry option` | `expiresInSeconds` isn't one of the allowed values | See **Decide first** |
| `404` with `Note not found` | Nothing is at the path | Check the path |
| `400` on the template | A value isn't allowed; the message names the field | Use a value from the table |
| `400` on the handle or domain | The handle or domain isn't valid | Check the rules in steps 5 and 6 |
| `409` on the handle or domain | Another publisher has that handle, or has verified that domain | Choose another |
| `403 ACTION_REAUTH_REQUIRED` on the handle or domain | The change needs your approval | See [Handle requests that need approval in the app](/docs/cookbook/api/handle-approval-requests) |
| `409` with `"code": "CUSTOM_DOMAIN_SETUP_INCOMPLETE"` on verify | The domain hasn't been verified yet | Choose **Verify DNS** in **Settings → Publishing** |
| `400` on verify or refresh | No domain is saved, the TXT record wasn't found, or (on refresh) the domain isn't verified | Check the DNS records, then try again |
| `429` with `"code": "CUSTOM_DOMAIN_CHECK_RATE_LIMITED"` | More than 10 checks in 5 minutes | Wait the seconds in `Retry-After` |
| `503` with `"code": "CUSTOM_DOMAIN_BUSY"` | The domain change couldn't be saved now; nothing was saved | Wait the seconds in `Retry-After`, then try again |
| `502` on the domain | Routing for the domain couldn't be updated | Try again later |
| `404` on unpublish | No such page, it's already unpublished, or it isn't yours and you're not an owner or admin | List your pages (step 3) |
| `403` on publish | Your role in the note's workspace is viewer | Ask an editor to publish it |
| `403 INSUFFICIENT_SCOPE` | The token lacks one of the call's permissions | See the table in **Decide first** |

## Next

- [Share a file by link](/docs/cookbook/api/share-a-file)
- [Handle requests that need approval in the app](/docs/cookbook/api/handle-approval-requests)
