---
order: 20
path: /docs/cookbook/app/connect-an-r2-bucket
navTitle: Connect an R2 Bucket
title: Connect an R2 or S3 bucket
description: Add a Cloudflare R2 or Amazon S3 bucket as a storage root, set its CORS policy, and check that its files open and download.
---

Make a bucket's files browsable in Filestor as a storage root, shown as a volume under **Files** in the sidebar. This is **Settings → Storage**, card **Add storage**; the **+** (**Add storage volume**) beside **Files** in the sidebar leads there too.

## Decide first

**R2 or S3.** Both work for files, sharing, publishing and search. They differ in two places:

| | Cloudflare R2 | Amazon S3 |
| --- | --- | --- |
| Version history (restore an old version, undelete) | Not available: R2 doesn't support bucket versioning | Available. Filestor turns bucket versioning on when you add the root. |
| Boards | A board stores its data in an R2 root, so you need one to create boards | Can't hold a board |
| Endpoint | Required: `https://<account-id>.r2.cloudflarestorage.com` | Optional; leave it blank for AWS. Fill it in for another S3-compatible service. |
| Region | Not asked | Required, such as `us-east-1` |

If you need to [recover overwritten or deleted files](/docs/cookbook/app/recover-a-deleted-or-overwritten-file), use S3.

**Whole bucket or one folder.** **Prefix (optional)** limits the root to one folder of the bucket, such as `team/files`. Leave it empty to show the whole bucket.

**Which key.** Filestor uses one access key for everything it does in the bucket, for every member. Create a key for Filestor alone, limited to this bucket, with read and write access to its objects. Filestor stores the secret encrypted and never shows it again; to change it, you remove the root and add it again.

## Before you start

- The **admin** or **owner** role in the workspace. Other roles don't see **Settings → Storage**.
- The bucket, and an access key ID and secret access key for it:
  - **R2:** in the Cloudflare dashboard, an R2 API token with object read and write permission for the bucket. Note your account ID for the endpoint.
  - **S3:** an IAM user or role key allowed to read, write, list and delete objects in the bucket. To let Filestor manage versioning, it also needs to read and change the bucket's versioning setting.
- Access to the bucket's CORS settings in the provider's dashboard.

## Steps

1. **Open the form.** Go to **Settings → Storage**. Under **Add storage**, choose **Cloudflare R2** or **Amazon S3**.

2. **Fill it in.**

   | Field | What to enter |
   | --- | --- |
   | **Display name** | The volume's name in Filestor, such as `Team Files` |
   | **Bucket** | The bucket's name |
   | **Region** (S3) | The bucket's region |
   | **S3-compatible endpoint** (R2) or **Endpoint (optional)** (S3) | R2: `https://<account-id>.r2.cloudflarestorage.com`. S3: blank, or your service's `https://` endpoint. |
   | **Access key ID** and **Secret access key** | The key from **Before you start** |
   | **Prefix (optional)** | A folder of the bucket, or empty |

3. **Set the bucket's CORS policy.** The form shows the policy under **CORS Policy REQUIRED.** Copy it into the bucket's CORS settings in the Cloudflare or AWS dashboard. For R2 it is:

   ```json
   [
     {
       "AllowedOrigins": ["https://www.filestor.com"],
       "AllowedMethods": ["GET"]
     }
   ]
   ```

   For S3 the form adds `HEAD`, `"AllowedHeaders": ["*"]`, `"ExposeHeaders": ["ETag"]` and `"MaxAgeSeconds": 3000`. Filestor never changes a bucket's CORS itself.

4. **Add it.** Choose **Add storage**. The root appears under **Connected storage** with its provider, and under **Files** in the sidebar.

5. **Check versioning (S3).** The root's row shows **Versioning: On**. If it shows **Versioning: Off** or **Versioning: Suspended**, choose it to turn versioning on. On R2 the row has no versioning chip.

## Check that it worked

- Under **Connected storage**, the root's row shows **CORS: OK**. Hover over it for the details. **CORS: Unknown** usually means the key can't read the bucket's CORS rules; if files open in Explorer, the bucket is fine.
- Open the volume under **Files**. Its folders and files are listed. If the bucket is new and empty, upload a file with **Upload files**.
- Select an image or PDF and choose **Toggle preview**: it shows in the preview panel. Choose **Download** in the selection bar: the file downloads.

Filestor doesn't test the key or the bucket when you add the root, so this check is where a mistake shows up.

## If something goes wrong

| What you see | What it means | What to do |
| --- | --- | --- |
| **Only admins and owners can connect storage roots.** | Your role is editor or viewer | Ask an admin or owner |
| **Bucket, endpoint, access key id, and secret are all required for R2.** (or `…region… for S3`) | A required field is empty | Fill it in |
| **Storage root operation failed. Check the root settings and credentials.** | Filestor refused the settings, such as an endpoint that isn't `https://` | Check every field; Filestor doesn't say which one is wrong |
| The volume is empty, or opening it fails | Wrong bucket, prefix, endpoint or key, or the key can't list objects | Remove the root and add it again with the right settings |
| **CORS: Missing** | The bucket has no CORS rule for Filestor's address, or Filestor couldn't read the bucket at all | Add the policy from step 3; if it's there, check the key and bucket |
| **Version history isn't available for this file's storage backend.** | The root is on R2, or on a service without versioning | Use an S3 root for files that need versions |
| **Boards store their data in this root. Move or remove them before removing the root.** | You tried to remove a root that holds boards | Delete those boards first |

**Removing a root** (**Remove** on its row, then **REMOVE**) leaves the bucket and its files untouched, but Filestor drops the root's share links, group access grants and search results. Adding the bucket again doesn't bring those back.

## Next

- [Set up a team workspace](/docs/cookbook/app/set-up-a-team-workspace) to decide who can read the new root.
- [Share files with a client](/docs/cookbook/app/share-files-with-a-client).
- [Connect storage](/docs/storage) in the User Guide.
