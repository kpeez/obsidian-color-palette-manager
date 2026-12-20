/**
 * Copy text to the clipboard using the Clipboard API on the active/owner
 * window when available (important for Obsidian detached popout windows).
 */
export async function copyText(
  text: string,
  ownerDoc?: Document,
): Promise<boolean> {
  const clipboard =
    ownerDoc?.defaultView?.navigator?.clipboard ??
    (typeof navigator !== "undefined" ? navigator.clipboard : undefined);
  if (!clipboard?.writeText) return false;
  try {
    await clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
