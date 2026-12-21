// A browser has no share sheet for files, so the file is downloaded, as on the website.
import type { FileKind } from "./exportFiles";

/** Shown as it is, when the browser cannot download a file. */
export class SharingUnavailable extends Error {
  constructor() {
    super("This browser cannot download files from the app.");
  }
}

export async function shareFile(name: string, content: Uint8Array | string, kind: FileKind) {
  if (typeof document === "undefined") throw new SharingUnavailable();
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
