import { DocsArticle, GuideList, GuideSteps, H2, InlineLink, P, UiPath } from "@/app/docs/_components/docs-components";

export const metadata = { title: "Upload and recover files - Filestor Docs" };

export default function UploadGuide() {
  return (
    <DocsArticle
      title="Upload and recover files"
      description="Check what reached storage and retry only the missing files after a refusal, cancellation or lost connection."
    >
      <H2 id="progress">Follow an upload</H2>
      <P>
        Owners, admins and editors can upload when the workspace allows writes and storage is writable.
        Viewers cannot upload. In <InlineLink href="/docs/explorer#manage-files">Explorer</InlineLink>,
        open the destination on R2, S3 or a connected Local Drive Agent. Choose <UiPath>Upload files</UiPath>,
        select one or more files, then choose <UiPath>Upload</UiPath>.
      </P>
      <P>
        The picker sends one file at a time. It shows the current name, position and number still queued.
        Expand <UiPath>Uploaded</UiPath> to see confirmed files while the dialog is open. Progress counts
        files, so a file can still be transferring at the last position. Dropping files from your computer
        starts parallel uploads outside this queue.
      </P>

      <H2 id="stop">Cancel or reconnect</H2>
      <GuideList>
        <li>
          <UiPath>Cancel upload</UiPath> stops the current request and the rest of this batch.
          Completed files stay in place. A request already sent can still finish on the server.
        </li>
        <li>
          If the connection fails, the picker reports the unconfirmed file. Files marked{" "}
          <UiPath>Not started</UiPath> were never sent. Reconnecting does not resume or retry the batch.
        </li>
        <li>
          When the server refuses one file while connected, the picker continues with the others.
          Keep the list of failures before closing the dialog or choosing more files.
        </li>
      </GuideList>

      <H2 id="retry">Check before retrying</H2>
      <GuideSteps>
        <li>Reconnect if needed. Refresh the destination folder and wait for it to load.</li>
        <li>
          Download any unconfirmed file you find. Compare its bytes with your original. A lost response
          can leave a complete file in place. Keep matching copies and leave confirmed uploads alone.
        </li>
        <li>
          Correct any reported problem. Manually reselect only missing files, including those that never
          started, and upload again. The picker sends each whole file from the beginning.
        </li>
        <li>
          An existing file blocks the upload. Check it again before proceeding. To save a different copy,
          rename the local file or choose another folder. Skipping an existing file preserves its contents
          and adds no new S3 version. <InlineLink href="/docs/search#versions">Version history</InlineLink>{" "}
          requires S3 versioning. R2 and agent volumes have no version history in Explorer.
        </li>
      </GuideSteps>

      <H2 id="limits">Check size and space</H2>
      <P>
        The picker shows the per-file limit in bytes when available. The server default is 25 MiB
        (26,214,400 bytes). Deployments can change this limit. Agent uploads also have a ceiling of
        32 MiB (33,554,432 bytes). The lower limit applies, including the exact limit. Older agents
        can disconnect above 32 KiB. Ask the host administrator to check the installed agent version.
      </P>
      <GuideList>
        <li>
          <UiPath>File too large</UiPath> (413) means you should select a smaller file. The server also
          limits the entire request, including multipart fields, to 105% of its configured file limit.
          A proxy may impose a lower limit.
        </li>
        <li>
          <UiPath>Storage limit reached</UiPath> (507) means the bucket reported a capacity or quota
          refusal. Even a small file can exceed the available space. Ask the storage administrator
          to check usage, free space or increase the quota, then reselect the missing file.
        </li>
        <li>
          Some providers and agent hosts report only a general failure. Check storage access and available
          space with the administrator. Explorer cannot confirm temporary space usage or cleanup on the host.
        </li>
      </GuideList>
    </DocsArticle>
  );
}
