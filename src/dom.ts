import type { PuzzleImage } from "./commons.ts";

export function byId<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new Error(`#${id} is missing from the page`);
  return element as T;
}

/** Playing time as `m:ss`, or `h:mm:ss` past an hour. */
export function clockText(milliseconds: number): string {
  const seconds = Math.floor(milliseconds / 1000);
  const tail = `${String(Math.floor(seconds / 60) % 60).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
  return seconds >= 3600 ? `${Math.floor(seconds / 3600)}:${tail}` : tail.replace(/^0/, "");
}

/** Writes who made the image and under which licence, with links to their pages on the web. */
export function showCredit(target: HTMLElement, image: PuzzleImage): void {
  const link = (text: string, address: string): HTMLAnchorElement | string => {
    // Addresses kept in the browser's storage are only trusted as plain https links.
    if (!address.startsWith("https://")) return text;
    const anchor = document.createElement("a");
    anchor.textContent = text;
    anchor.href = address;
    anchor.target = "_blank";
    anchor.rel = "noopener";
    return anchor;
  };
  if (image.page === "") {
    target.replaceChildren("Image importée depuis cet appareil");
    return;
  }
  target.replaceChildren(link(image.title, image.page));
  if (image.author !== "") target.append(` · ${image.author}`);
  if (image.license !== "") target.append(" · ", link(image.license, image.licenseUrl));
  target.append(" · Wikimedia Commons");
}
