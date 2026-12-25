import { toneBridge } from "../features/tone/bridge";

/** Opens a page in the player's own browser. */
export function openLink(url: string) {
  if (toneBridge) void toneBridge.openExternal(url);
  else window.open(url, "_blank", "noopener");
}
