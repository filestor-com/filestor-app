---
order: 60
path: /docs/cookbook/app/publish-a-notes-site
navTitle: Publish a Notes Site
title: Publish a notes site
description: Write Markdown notes, publish them as public pages, give them your handle and a site template, and serve them from your own domain.
---

Turn Markdown notes into public pages that anyone can read without signing in, styled alike and served from your own domain. Notes are under **Notes** in the sidebar; you publish a note from its header, and the handle, template and domain are in **Settings → Publishing**.

## Decide first

**Where the notes live.** A vault is a whole storage root: every `.md` file on it is a note. Publishing works for notes on R2 and S3 roots, not on an agent root. To publish notes kept on your computer, keep them on an R2 or S3 root instead.

**What a page is.** Each note you publish becomes one page. There's no home page or list of pages, and `[[wiki links]]` between notes don't work on published pages. To link pages to each other, use their full URLs in ordinary Markdown links.

**Which URL people use.**

| URL | Looks like | Notes |
| --- | --- | --- |
| Pretty link | `/publish/<handle>/<page>` on Filestor | Uses your handle. Filestor makes one from your name when you first publish; you can change it. |
| Custom domain | `https://www.example.com/<page>` | After you verify the domain. Pretty links then use it. |
| Secret link | `/p/<token>` on Filestor | Shown once, when you publish. Works even if your handle changes. |

`<page>` comes from the note's `title` in its front matter, else its first `#` heading, else its file name, in lowercase with hyphens, up to 60 characters.

**Changing the handle later breaks links.** Pretty links always use your current handle, so changing it changes every pretty link and the old ones stop working. Choose it before you hand out links.

**Theme.** In most themes, the **Site title** replaces each page's own heading, so every page shows the same title. For a site of several pages, **Docs** or **Hugo Book** show the site title separately and keep each page's heading.

**Yours, not the workspace's.** The handle, the site template and the custom domain belong to your account and apply in every workspace you publish from. You can have one custom domain.

## Before you start

- The **editor**, **admin** or **owner** role in the workspace. Viewers can't publish.
- An R2 or S3 storage root to keep the notes on ([Connect an R2 or S3 bucket](/docs/cookbook/app/connect-an-r2-bucket)).
- For a custom domain: a domain whose DNS you can change, such as `www.example.com`.

## Steps

### Write the notes

1. Open **Notes**. If the root isn't a vault yet, choose **Add vault…** in the sidebar, or **Open as vault** on the volume under **Files**.
2. Under **Notes**, select the vault and choose **New → New note** in the main pane. Enter the **New note name**, such as `About` (Filestor adds `.md`; `guides/Setup` creates the folder too), and choose **Create**.
3. Write the note. It saves as you type; the header says **Saved**. Give it a front-matter `title` or a `#` heading: that names its page.

### Publish them

1. In the note's header, choose **Publish**, or choose **Publish to web…** on the note in the sidebar. The dialog **Share “…”** opens on its **Publish to web** tab.
2. Choose how long it stays up in **Link expires**. **Never** is preselected; the other choices are **1 hour**, **1 day**, **7 days** and **30 days**.
3. Choose **Publish**. Filestor copies the page's pretty link to your clipboard and shows the secret link under **Secret link — shown once. It works even without your handle.** Copy the secret link now if you want it.
4. Repeat for each note. Publish a note once: publishing it again makes a second page with `-2` at the end of its address.

Find your pages under **Your live pages** on that tab or expand **Notes → published pages** in the sidebar. The **Published** badge also reflects your own pages. Other members may have published the same note. Edits can appear on every live page within about 30 seconds. Before adding private content, ask an owner or admin to review **Notes → published pages** and **Files → public links** and revoke all affected pages and share links.

### Set the handle and the template

1. Open **Settings → Publishing**.
2. Under **Handle**, enter the handle you want (2–40 lowercase letters, numbers and hyphens; names such as `admin`, `api` and `www` are reserved) and choose **Save handle**. Handles are unique across Filestor.
3. Under **Site template**, choose the **Theme**, a **Site title**, the **Accent** color, the **Font** (**Sans-serif** or **Serif**) and the **Default color scheme** (**Auto**, **Light** or **Dark**), and turn **Show “Published with Filestor” footer** on or off. Each change saves at once and applies to all your pages; **Preview** shows the result.

### Add the custom domain

1. Under **Custom domain** on **Settings → Publishing**, enter the hostname, such as `www.example.com`, and choose **Save domain**. It shows **TXT pending**.
2. At your DNS provider, add the TXT record shown under **Add this DNS TXT record, then verify.**: **Name** `_filestor.www.example.com` and **Value** `filestor-site-verification=…`, copied exactly.
3. If Filestor shows **Point this domain to Filestor with a DNS CNAME record.**, add that CNAME too, with the **Name** and **Target** shown. Leave your mail records (MX, SPF, DKIM, DMARC) as they are.
4. Once the records have propagated, choose **Verify DNS**. When the TXT record is found, the badge changes to **Routing pending** or straight to **Active**.
5. While it says **Routing pending**, wait a few minutes and choose **Refresh status**. The line `Host … / SSL …` shows progress. When both are active, the badge says **Active**.

DNS details and errors are on [Custom domains](/docs/custom-domains).

## Check that it worked

- **Notes → published pages** lists each page with its link, using your handle or, once it's **Active**, your domain.
- Open a page's link in a private browser window: the note shows in your theme, without signing in.
- With the domain **Active**, `https://www.example.com/<page>` shows the page.

## If something goes wrong

| What you see | What it means | What to do |
| --- | --- | --- |
| No **Publish** in the note's header | You're a viewer | Ask an editor to publish, or for the editor role |
| **Publishing works on R2 and S3 storage. Notes on an agent volume can't be published.** | The note is on an agent root | Move the note to a vault on an R2 or S3 root |
| **Handle must be 2–40 characters: lowercase letters, numbers, and hyphens** | The handle is too short, too long, uses other characters or is reserved | Choose another |
| **That handle is already taken** | Someone else has it | Choose another |
| A visitor sees **This page isn't available** | The page expired or was unpublished, the note was renamed or moved, or the handle changed since the link was made | Publish the note again, or copy the current link from **Notes → published pages** |
| Links between notes go nowhere | `[[wiki links]]` don't work on published pages | Link to the other page's full URL |
| **DNS verification record not found yet** | The TXT record hasn't propagated, or its name or value differs | Check it against **Settings → Publishing**, wait, and **Verify DNS** again |
| **That custom domain is already verified by another publisher** | Someone else verified the domain first | Use another hostname |
| **Too many custom-domain checks; try again later** | You verified or refreshed more than 10 times in 5 minutes | Wait a few minutes |
| **Routing pending** doesn't change | The CNAME is missing or wrong, or the certificate is still being issued | Check the CNAME's name and target, wait, then **Refresh status** |

To take a page down, choose **Unpublish** on it under **Your live pages** in the note's Publish dialog, or under **Notes → published pages**. This takes down one page. Publishing again creates a new secret link and can reuse the old public address, including on a custom domain.

## Next

- [Publish notes](/docs/publishing) and [Custom domains](/docs/custom-domains) in the User Guide.
- [Notes guide](/docs/notes) for vaults, links and the other note kinds.
