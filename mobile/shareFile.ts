import { Directory, File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";
import type { FileKind } from "./exportFiles";

/** Shown as it is, when the phone has no way to pass a file to another app. */
export class SharingUnavailable extends Error {
  constructor() {
    super("This phone cannot share files from the app.");
  }
}

/**
 * Writes the file to the app's cache and opens the share sheet.
 * Only the latest file is kept: the app the person chose may still read it after the share sheet has closed.
 */
export async function shareFile(name: string, content: Uint8Array | string, kind: FileKind) {
  if (!(await Sharing.isAvailableAsync())) throw new SharingUnavailable();
  const folder = new Directory(Paths.cache, "exports");
  if (folder.exists) folder.delete(); // An earlier file, from another day or of the other kind.
  folder.create({ intermediates: true });
  const file = new File(folder, name);
  file.write(content);
  await Sharing.shareAsync(file.uri, { ...kind, dialogTitle: name });
}
