/** What the browser keeps between visits: the game in progress, the last grid, the imported images. */

import type { PuzzleImage } from "./commons.ts";
import { isArrangement, MAX_SIDE, MIN_SIDE } from "./engine.ts";

export interface Grid {
  readonly cols: number;
  readonly rows: number;
}

export interface SavedGame extends Grid {
  readonly image: PuzzleImage;
  readonly cells: readonly number[];
  /** Arrangement the game started from, for "Recommencer". */
  readonly start: readonly number[];
  readonly moves: number;
  /** Playing time, in milliseconds. */
  readonly elapsed: number;
}

const GAME_KEY = "tile-puzzle-game-v1";
const GRID_KEY = "tile-puzzle-grid-v1";
const DATABASE = "tile-puzzle";
const IMAGES = "images";
/** Longest side kept for an imported image, in pixels. */
const IMPORT_SIDE = 2048;

function read(key: string): unknown {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "null");
  } catch {
    return null;
  }
}

function write(key: string, value: unknown): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage refused (private browsing, quota): the game goes on without being kept.
  }
}

function isSide(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= MIN_SIDE && value <= MAX_SIDE;
}

export function loadGrid(): Grid {
  const grid = read(GRID_KEY) as Partial<Grid> | null;
  return isSide(grid?.cols) && isSide(grid?.rows) ? { cols: grid.cols, rows: grid.rows } : { cols: 4, rows: 4 };
}

export function saveGrid(grid: Grid): void {
  write(GRID_KEY, { cols: grid.cols, rows: grid.rows });
}

function isImage(value: unknown): value is PuzzleImage {
  const image = value as Record<string, unknown> | null;
  if (typeof image !== "object" || image === null) return false;
  const texts = ["title", "thumb", "large", "author", "license", "licenseUrl", "page"];
  return (
    typeof image.id === "string" &&
    /^[cm]\d+$/.test(image.id) &&
    texts.every((name) => typeof image[name] === "string") &&
    typeof image.width === "number" &&
    typeof image.height === "number" &&
    image.width > 0 &&
    image.height > 0
  );
}

/** The game in progress, or null when there is none or when what was kept is not a game. */
export function loadGame(): SavedGame | null {
  const game = read(GAME_KEY) as Partial<SavedGame> | null;
  if (typeof game !== "object" || game === null) return null;
  const { image, cols, rows, cells, start, moves, elapsed } = game;
  if (!isImage(image) || !isSide(cols) || !isSide(rows)) return null;
  if (!Array.isArray(cells) || !isArrangement(cells, cols, rows)) return null;
  if (!Array.isArray(start) || !isArrangement(start, cols, rows)) return null;
  if (typeof moves !== "number" || !Number.isInteger(moves) || moves < 0) return null;
  if (typeof elapsed !== "number" || !Number.isFinite(elapsed) || elapsed < 0) return null;
  return { image, cols, rows, cells, start, moves, elapsed };
}

export function saveGame(game: SavedGame | null): void {
  write(GAME_KEY, game);
}

interface ImportedRow {
  key: number;
  name: string;
  width: number;
  height: number;
  blob: Blob;
}

function settled<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function imageStore(mode: IDBTransactionMode): Promise<IDBObjectStore> {
  const opening = indexedDB.open(DATABASE, 1);
  opening.onupgradeneeded = () => opening.result.createObjectStore(IMAGES, { keyPath: "key", autoIncrement: true });
  return (await settled(opening)).transaction(IMAGES, mode).objectStore(IMAGES);
}

/** Addresses handed out for the imported pictures; one per image for the life of the page. */
const addresses = new Map<number, string>();

function toImage(row: ImportedRow): PuzzleImage {
  let address = addresses.get(row.key);
  if (!address) {
    address = URL.createObjectURL(row.blob);
    addresses.set(row.key, address);
  }
  return {
    id: `m${row.key}`,
    title: row.name,
    width: row.width,
    height: row.height,
    thumb: address,
    large: address,
    author: "",
    license: "",
    licenseUrl: "",
    page: "",
  };
}

/** Images imported on this device, newest first. Empty when the browser offers no storage. */
export async function importedImages(): Promise<PuzzleImage[]> {
  try {
    const rows = (await settled((await imageStore("readonly")).getAll())) as ImportedRow[];
    return rows.reverse().map(toImage);
  } catch {
    return [];
  }
}

export async function importedImage(id: string): Promise<PuzzleImage | null> {
  try {
    const row = (await settled((await imageStore("readonly")).get(Number(id.slice(1))))) as ImportedRow | undefined;
    return row ? toImage(row) : null;
  } catch {
    return null;
  }
}

/**
 * Reads a picture chosen by the player, scaled down to a playable size, and keeps it on the
 * device. `kept` is false when the browser refused to store it: the image then lasts until the
 * page is closed. Throws when the file is not a picture the browser can read.
 */
export async function importImage(file: File): Promise<{ image: PuzzleImage; kept: boolean }> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, IMPORT_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.9));
  if (!blob) throw new Error("image illisible");

  const row = { name: file.name.replace(/\.[a-z0-9]{2,5}$/i, "") || "Image", width: canvas.width, height: canvas.height, blob };
  try {
    const key = (await settled((await imageStore("readwrite")).add(row))) as number;
    return { image: toImage({ ...row, key }), kept: true };
  } catch {
    // Keys of unkept images count down from -1, so they never meet a stored one.
    return { image: toImage({ ...row, key: -1 - addresses.size }), kept: false };
  }
}

export async function removeImported(id: string): Promise<void> {
  const key = Number(id.slice(1));
  const address = addresses.get(key);
  if (address) URL.revokeObjectURL(address);
  addresses.delete(key);
  try {
    await settled((await imageStore("readwrite")).delete(key));
  } catch {
    // Nothing was stored for an image the browser refused to keep.
  }
}
