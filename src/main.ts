/** Entry point: moves between the three screens and loads the picture of a game. */

import { largeRendition, type PuzzleImage } from "./commons.ts";
import { byId } from "./dom.ts";
import { shuffledBoard } from "./engine.ts";
import { playGame } from "./game.ts";
import { initMenu } from "./menu.ts";
import { initSetup } from "./setup.ts";
import { importedImage, loadGame, saveGame, type Grid, type SavedGame } from "./store.ts";
import { initTraffic } from "./traffic.ts";

const SETUP = "#decoupage";
const GAME = "#jeu";

const screens = { menu: byId("menu"), setup: byId("setup"), game: byId("game") };
const notice = byId("game-notice");

/** The image whose grid is being chosen, and the game about to open. */
let chosen: PuzzleImage | null = null;
let next: SavedGame | null = null;
let stopGame: (() => void) | null = null;
/** Counts the games opened: a picture that arrives after the player left is dropped. */
let opening = 0;

function show(name: keyof typeof screens): void {
  for (const [key, element] of Object.entries(screens)) element.hidden = key !== name;
  window.scrollTo(0, 0);
}

function leaveGame(): void {
  location.hash = "";
}

async function loadPicture(address: string): Promise<HTMLImageElement> {
  const picture = new Image();
  picture.src = address;
  await picture.decode();
  return picture;
}

async function openGame(game: SavedGame): Promise<void> {
  const mine = ++opening;
  byId("game-title").textContent = game.image.title;
  byId("game-credit").replaceChildren();
  for (const id of ["stat-pieces", "stat-moves", "stat-time"]) byId(id).textContent = "–";
  notice.textContent = "Chargement de l'image…";
  notice.hidden = false;
  show("game");

  let { image } = game;
  let picture: HTMLImageElement;
  try {
    if (image.page === "") {
      // The address of an imported picture does not outlive the page: ask the device for it again.
      const kept = await importedImage(image.id);
      picture = await loadPicture(kept?.large ?? image.large);
      image = kept ?? image;
    } else {
      const width = Math.max(screen.width, screen.height) * devicePixelRatio > 1400 ? 1920 : 1280;
      // Without an answer from Commons, the gallery's rendition is still a picture to play on.
      const large = await largeRendition(image, width).catch(() => image.large || image.thumb);
      picture = await loadPicture(large).catch(() => loadPicture(image.thumb));
      image = { ...image, large };
    }
  } catch {
    if (mine === opening) notice.textContent = "L'image n'a pas pu être chargée. Revenez au menu pour en choisir une autre.";
    return;
  }
  if (mine !== opening) return;
  notice.hidden = true;
  const ready = { ...game, image };
  saveGame(ready);
  stopGame = playGame(picture, ready, { keep: saveGame, leave: leaveGame });
}

const refreshMenu = initMenu((image) => {
  chosen = image;
  location.hash = SETUP;
});

const openSetup = initSetup((image: PuzzleImage, grid: Grid) => {
  const { cells } = shuffledBoard(grid.cols, grid.rows);
  next = { image, ...grid, cells, start: cells, moves: 0, elapsed: 0 };
  location.hash = GAME;
});

function route(): void {
  opening++;
  stopGame?.();
  stopGame = null;
  if (location.hash === GAME) {
    const game = next ?? loadGame();
    next = null;
    if (game) return void openGame(game);
  } else if (location.hash === SETUP && chosen) {
    openSetup(chosen);
    return show("setup");
  }
  // Anything else, or a page opened on a screen that has nothing to show, is the menu.
  if (location.hash.length > 1) history.replaceState(null, "", location.pathname + location.search);
  refreshMenu();
  show("menu");
}

byId("setup-back").addEventListener("click", () => {
  location.hash = "";
});
byId("game-back").addEventListener("click", leaveGame);
byId("win-menu").addEventListener("click", leaveGame);
window.addEventListener("hashchange", route);
initTraffic(byId<HTMLInputElement>("traffic-opt-out"));
route();
