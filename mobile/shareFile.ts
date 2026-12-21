import { Directory, File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";
import { COULD_NOT_SHARE, type FileKind } from "./exportFiles";

/** A problem with passing the file on, not with getting it. Its message is shown as it is. */
export class ShareError extends Error {}

const exportsFolder = () => new Directory(Paths.cache, "exports");

/** Removes the last exported file, which holds the login email and the whole plan. Never fails. */
export function clearExports() {
  try {
    const folder = exportsFolder();
    if (folder.exists) folder.delete();
  } catch {
    // The phone clears its cache itself in time. Signing out must still finish.
  }
}

/**
 * Writes the file to the app's cache and opens the share sheet.
 * Only the latest file is kept: the app the person chose may still read it after the share sheet has closed.
 */
export async function shareFile(name: string, content: Uint8Array | string, kind: FileKind) {
  if (!(await Sharing.isAvailableAsync()))
    throw new ShareError("This phone cannot share files from the app.");
  const folder = exportsFolder();
  if (folder.exists) folder.delete(); // An earlier file, from another day or of the other kind.
  folder.create({ intermediates: true });
  const file = new File(folder, name);
  file.write(content);
  try {
    await Sharing.shareAsync(file.uri, { ...kind, dialogTitle: name });
  } catch {
    throw new ShareError(COULD_NOT_SHARE);
  }
}
