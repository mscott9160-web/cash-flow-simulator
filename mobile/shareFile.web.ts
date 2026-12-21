// A browser has no share sheet for files, so the file is downloaded, as on the website.
import type { FileKind } from "./exportFiles";

/** A problem with passing the file on, not with getting it. Its message is shown as it is. */
export class ShareError extends Error {}

/** A browser keeps nothing: the download is the person's own file. */
export function clearExports() {}

export async function shareFile(name: string, content: Uint8Array | string, kind: FileKind) {
  if (typeof document === "undefined")
    throw new ShareError("This browser cannot download files from the app.");
  const blob = new Blob([content as BlobPart], { type: kind.mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  // Some browsers start reading the file only after the click returns.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
