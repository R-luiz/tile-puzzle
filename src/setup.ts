/** The screen between the gallery and the game: how many tiles across (X) and down (Y). */

import type { PuzzleImage } from "./commons.ts";
import { byId, showCredit } from "./dom.ts";
import { MAX_SIDE, MIN_SIDE } from "./engine.ts";
import { loadGrid, saveGrid, type Grid } from "./store.ts";

/** Levels of the original game: square grids. Any X and Y from 2 to 20 can also be typed. */
const LEVELS = [
  ["Très facile", 2],
  ["Facile", 3],
  ["Moyen", 4],
  ["Difficile", 5],
  ["Très difficile", 6],
  ["Expert", 8],
] as const;

/**
 * Sets up the screen. `play` is called with the image and the grid the player settles on.
 * Returns the function that shows the choices for an image.
 */
export function initSetup(play: (image: PuzzleImage, grid: Grid) => void): (image: PuzzleImage) => void {
  const cols = byId<HTMLInputElement>("cols");
  const rows = byId<HTMLInputElement>("rows");
  const levels = byId("levels");
  let image: PuzzleImage | null = null;

  /** The number typed in `input`, brought back between the smallest and the largest side. */
  const side = (input: HTMLInputElement): number => {
    const value = Math.round(Number(input.value));
    return Number.isFinite(value) ? Math.min(MAX_SIDE, Math.max(MIN_SIDE, value)) : MIN_SIDE;
  };

  function show(grid: Grid): void {
    cols.value = String(grid.cols);
    rows.value = String(grid.rows);
    for (const button of levels.querySelectorAll("button")) {
      button.setAttribute("aria-pressed", String(grid.cols === grid.rows && button.value === String(grid.cols)));
    }
    byId("setup-count").textContent = `${grid.cols} × ${grid.rows} = ${grid.cols * grid.rows} tuiles`;
  }

  levels.append(
    ...LEVELS.map(([label, size]) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "chip";
      button.value = String(size);
      button.textContent = `${label} · ${size} × ${size}`;
      button.addEventListener("click", () => show({ cols: size, rows: size }));
      return button;
    }),
  );
  for (const input of [cols, rows]) input.addEventListener("change", () => show({ cols: side(cols), rows: side(rows) }));
  for (const button of byId("sizes").querySelectorAll("button")) {
    button.addEventListener("click", () => {
      const input = button.dataset.for === "cols" ? cols : rows;
      input.value = String(side(input) + Number(button.value));
      show({ cols: side(cols), rows: side(rows) });
    });
  }
  byId("play").addEventListener("click", () => {
    const grid = { cols: side(cols), rows: side(rows) };
    saveGrid(grid);
    if (image) play(image, grid);
  });

  return (chosen) => {
    image = chosen;
    byId<HTMLImageElement>("setup-image").src = chosen.thumb;
    showCredit(byId("setup-credit"), chosen);
    show(loadGrid());
  };
}
