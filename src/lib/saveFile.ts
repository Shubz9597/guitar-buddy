const KEEP_MS = 60_000;

/** Asks where to save a file, like a download in a browser. */
export function saveFile(name: string, data: Uint8Array) {
  const url = URL.createObjectURL(new Blob([data as Uint8Array<ArrayBuffer>]));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  // The save dialog may stay open for a while.
  setTimeout(() => URL.revokeObjectURL(url), KEEP_MS);
}
