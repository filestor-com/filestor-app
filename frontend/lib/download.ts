/** Trigger a browser download of `blob` as `filename`. Creates a temporary
 *  anchor + object URL, clicks it, then schedules revocation after the
 *  browser has had a chance to start the download. The 1s delay matches
 *  what every major library settles on; immediate revocation can cancel
 *  the download mid-flight in some browsers. */
export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
