/** The game screen: the board drawn on a canvas, dragging, and the controls around it. */

import { byId, clockText, showCredit } from "./dom.ts";
import {
  applyMove,
  isSolved,
  labelPieces,
  listPieces,
  planMove,
  shuffledBoard,
  solvedBoard,
  type Board,
  type Move,
} from "./engine.ts";
import { drawOutline, fitBoard, traceOutline, type BoardFit } from "./outline.ts";
import type { SavedGame } from "./store.ts";
import { recordMove } from "./traffic.ts";

export interface GameHooks {
  /** What to keep for a later visit: the game in progress, or null once it is solved. */
  keep(game: SavedGame | null): void;
  leave(): void;
}

/** Colours of the original game, as `r, g, b`. */
const ACCENT = "100, 200, 255";
const HOVER = "150, 150, 255";
const SUCCESS = "50, 200, 100";
const REFUSED = "255, 110, 110";
const EDGE = "rgba(255, 255, 255, 0.22)";
const SLIDE_MS = 180;
const FLASH_MS = 520;
const CONFIRM_MS = 3000;

/** A block of tiles drawn in one go: a piece, or a part of one while it slides. */
interface Sprite {
  readonly cells: readonly number[];
  readonly path: Path2D;
  /** Bounding box on the board, and the corner of the same box in the scaled picture. */
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly sx: number;
  readonly sy: number;
  /** Every tile of the block is at its place in the image. */
  readonly home: boolean;
  /** Where the block slides from, relative to its place; (0, 0) at rest. */
  fromX: number;
  fromY: number;
}

interface Drag {
  readonly pointer: number;
  readonly sprite: Sprite;
  readonly piece: number;
  readonly startX: number;
  readonly startY: number;
  /** Canvas pixels per CSS pixel. */
  readonly scale: number;
  dx: number;
  dy: number;
  dCol: number;
  dRow: number;
  /** The move a drop would make now; null when the drop is refused or changes nothing. */
  plan: Move | null;
}

/**
 * Plays `saved` on the game screen with `picture`, already loaded. Returns the function that
 * stops the game and frees the screen.
 */
export function playGame(picture: HTMLImageElement, saved: SavedGame, hooks: GameHooks): () => void {
  const { image, cols, rows } = saved;
  const stage = byId("stage");
  const canvas = byId<HTMLCanvasElement>("board");
  const context = canvas.getContext("2d")!;
  const win = byId("win");
  const shuffleButton = byId<HTMLButtonElement>("shuffle");
  const restartButton = byId<HTMLButtonElement>("restart");
  const solutionButton = byId<HTMLButtonElement>("solution");
  const modelButton = byId<HTMLButtonElement>("model");
  const listening = new AbortController();
  const { signal } = listening;

  let board: Board = { cols, rows, cells: saved.cells };
  let labels = labelPieces(board);
  let start = saved.start;
  let moves = saved.moves;
  let elapsed = saved.elapsed;
  let runningSince: number | null = null;
  let solved = isSolved(board);

  let ratio = 1;
  let fit: BoardFit = { x: 0, y: 0, cellW: 1, cellH: 1 };
  let gap = 2;
  let radius = 0;
  /** The picture at the size of the board: tiles are copied from it pixel for pixel. */
  const scaled = document.createElement("canvas");
  let bed = new Path2D();
  let sprites: Sprite[] = [];
  let whole: Sprite | null = null;
  let flashes: { path: Path2D; start: number }[] = [];
  let slide: { start: number; merge: boolean } | null = null;
  let drag: Drag | null = null;
  let hover: Sprite | null = null;
  let solution = false;
  let model = false;
  let frame = 0;
  let winTimer = 0;
  let armed: { button: HTMLButtonElement; label: string; timer: number } | null = null;

  const playedMs = (): number => elapsed + (runningSince === null ? 0 : performance.now() - runningSince);

  function pauseClock(): void {
    elapsed = playedMs();
    runningSince = null;
  }

  function keep(): void {
    hooks.keep(solved ? null : { image, cols, rows, cells: board.cells, start, moves, elapsed: playedMs() });
  }

  function showStats(): void {
    byId("stat-pieces").textContent = String(listPieces(labels).length);
    byId("stat-moves").textContent = String(moves);
    byId("stat-time").textContent = clockText(playedMs());
  }

  function request(): void {
    if (frame === 0) frame = requestAnimationFrame(draw);
  }

  /** The block made of `cells`, whose tiles all sit at the same distance from home in `source`. */
  function sprite(source: Board, cells: readonly number[], fromX = 0, fromY = 0): Sprite {
    const cellCols = cells.map((pos) => pos % cols);
    const cellRows = cells.map((pos) => Math.floor(pos / cols));
    const left = Math.min(...cellCols);
    const top = Math.min(...cellRows);
    const tile = source.cells[cells[0]];
    const homeCols = (tile % cols) - cellCols[0];
    const homeRows = Math.floor(tile / cols) - cellRows[0];
    const path = new Path2D();
    drawOutline(path, traceOutline(cells, cols), fit.cellW, fit.cellH, gap / 2, radius);
    return {
      cells,
      path,
      x: left * fit.cellW,
      y: top * fit.cellH,
      w: (Math.max(...cellCols) - left + 1) * fit.cellW,
      h: (Math.max(...cellRows) - top + 1) * fit.cellH,
      sx: (left + homeCols) * fit.cellW,
      sy: (top + homeRows) * fit.cellH,
      home: homeCols === 0 && homeRows === 0,
      fromX,
      fromY,
    };
  }

  const restSprites = (): Sprite[] => listPieces(labels).map((piece) => sprite(board, piece.cells));

  /**
   * Blocks to draw while `move`, already applied to the board, slides into place: the tiles that
   * were one piece and travel the same way stay one block. `before` labels the pieces as they
   * were, `held` is where the dragged piece was released.
   */
  function slidingSprites(move: Move, before: ArrayLike<number>, held: Drag): Sprite[] {
    const count = board.cells.length;
    const origin = Int32Array.from({ length: count }, (_, pos) => pos);
    move.to.forEach((to, i) => {
      origin[to] = move.from[i];
    });
    const dragged = new Set(move.to.slice(0, move.lead));
    const travelCols = (pos: number): number => (origin[pos] % cols) - (pos % cols);
    const travelRows = (pos: number): number => Math.floor(origin[pos] / cols) - Math.floor(pos / cols);

    const seen = new Uint8Array(count);
    const still: Sprite[] = [];
    const pushed: Sprite[] = [];
    const lifted: Sprite[] = [];
    for (let first = 0; first < count; first++) {
      if (seen[first]) continue;
      seen[first] = 1;
      const block = [first];
      for (let i = 0; i < block.length; i++) {
        const pos = block[i];
        const around = [pos - cols, pos + cols, pos % cols > 0 ? pos - 1 : -1, pos % cols < cols - 1 ? pos + 1 : -1];
        for (const next of around) {
          if (next < 0 || next >= count || seen[next]) continue;
          if (before[origin[next]] !== before[origin[first]]) continue;
          if (travelCols(next) !== travelCols(first) || travelRows(next) !== travelRows(first)) continue;
          seen[next] = 1;
          block.push(next);
        }
      }
      block.sort((a, b) => a - b);
      const fromX = travelCols(first) * fit.cellW;
      const fromY = travelRows(first) * fit.cellH;
      if (dragged.has(first)) lifted.push(sprite(board, block, fromX + held.dx, fromY + held.dy));
      else if (fromX !== 0 || fromY !== 0) pushed.push(sprite(board, block, fromX, fromY));
      else still.push(sprite(board, block));
    }
    // Drawn in this order: what moves passes over what stays, the dragged piece over everything.
    return [...still, ...pushed, ...lifted];
  }

  /** Ends the slide in progress at once: every block takes its place, joined tiles become pieces. */
  function endSlide(): void {
    if (!slide) return;
    const { merge } = slide;
    slide = null;
    for (const block of sprites) {
      block.fromX = 0;
      block.fromY = 0;
    }
    if (!merge) return;
    // A piece is a union of the blocks that slid: it is new when no block has its size.
    const known = new Set(sprites.map((block) => `${block.cells[0]}:${block.cells.length}`));
    sprites = restSprites();
    const now = performance.now();
    for (const piece of sprites) {
      if (!known.has(`${piece.cells[0]}:${piece.cells.length}`)) flashes.push({ path: piece.path, start: now });
    }
    if (solved) {
      byId("win-stats").textContent = `${moves} coup${moves > 1 ? "s" : ""} · ${clockText(elapsed)}`;
      winTimer = window.setTimeout(() => {
        win.hidden = false;
      }, FLASH_MS);
    }
  }

  function layout(): void {
    const width = stage.clientWidth;
    const height = stage.clientHeight;
    if (width === 0 || height === 0) return;
    drag = null;
    slide = null;
    flashes = [];
    ratio = Math.min(window.devicePixelRatio || 1, 3);
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    fit = fitBoard(canvas.width, canvas.height, picture.naturalWidth, picture.naturalHeight, cols, rows, Math.round(12 * ratio));
    const side = Math.min(fit.cellW, fit.cellH);
    // A few pixels between pieces, an even number so that each piece gives up half of it.
    gap = 2 * Math.max(1, Math.round(Math.min(side * 0.018, 2 * ratio)));
    radius = Math.min(side * 0.09, 9 * ratio);

    scaled.width = fit.cellW * cols;
    scaled.height = fit.cellH * rows;
    const scaledContext = scaled.getContext("2d")!;
    scaledContext.imageSmoothingQuality = "high";
    scaledContext.drawImage(picture, 0, 0, scaled.width, scaled.height);

    bed = new Path2D();
    drawOutline(bed, traceOutline([0], 1), scaled.width + 2 * gap, scaled.height + 2 * gap, 0, radius + gap);
    sprites = restSprites();
    whole = sprite(solvedBoard(cols, rows), Array.from({ length: cols * rows }, (_, pos) => pos));
    request();
  }

  function paint(block: Sprite, dx: number, dy: number, edge: string, edgeWidth: number, wash = ""): void {
    context.save();
    context.translate(dx, dy);
    context.clip(block.path);
    context.drawImage(scaled, block.sx, block.sy, block.w, block.h, block.x, block.y, block.w, block.h);
    if (wash !== "") {
      context.fillStyle = wash;
      context.fillRect(block.x, block.y, block.w, block.h);
    }
    // The clip keeps the inner half of the stroke.
    context.lineWidth = 2 * edgeWidth;
    context.strokeStyle = edge;
    context.stroke(block.path);
    context.restore();
  }

  function draw(now: number): void {
    frame = 0;
    let glide = 0;
    if (slide) {
      const progress = Math.min(1, (now - slide.start) / SLIDE_MS);
      glide = (1 - progress) ** 3;
      if (progress === 1) endSlide();
    }

    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.translate(fit.x, fit.y);
    context.save();
    context.translate(-gap, -gap);
    context.fillStyle = "rgba(0, 0, 0, 0.28)";
    context.fill(bed);
    context.restore();

    for (const block of sprites) {
      if (block === drag?.sprite) continue;
      const dx = block.fromX * glide;
      const dy = block.fromY * glide;
      if (solution && block.home) paint(block, dx, dy, `rgb(${SUCCESS})`, 3 * ratio, `rgba(${SUCCESS}, 0.16)`);
      else if (block === hover) paint(block, dx, dy, `rgb(${HOVER})`, 2 * ratio);
      else paint(block, dx, dy, EDGE, ratio);
    }

    if (drag) {
      const { sprite: held, dx, dy, dCol, dRow, plan } = drag;
      if (dCol !== 0 || dRow !== 0) {
        // Where the piece would land: blue when the drop is accepted, red when it is refused.
        const tone = plan ? ACCENT : REFUSED;
        context.save();
        context.translate(dCol * fit.cellW, dRow * fit.cellH);
        context.fillStyle = `rgba(${tone}, 0.22)`;
        context.fill(held.path);
        context.lineWidth = 2 * ratio;
        context.strokeStyle = `rgba(${tone}, 0.95)`;
        context.stroke(held.path);
        context.restore();
      }
      // Only the shadow: the shape itself is filled far outside the canvas.
      const away = canvas.width + canvas.height;
      context.save();
      context.translate(dx - away, dy);
      context.shadowColor = "rgba(0, 0, 0, 0.6)";
      context.shadowBlur = 18 * ratio;
      context.shadowOffsetX = away;
      context.shadowOffsetY = 6 * ratio;
      context.fillStyle = "#000";
      context.fill(held.path);
      context.restore();
      context.globalAlpha = 0.9;
      paint(held, dx, dy, `rgb(${ACCENT})`, 2.5 * ratio);
      context.globalAlpha = 1;
    }

    flashes = flashes.filter((flash) => now - flash.start < FLASH_MS);
    for (const flash of flashes) {
      const fade = 1 - (now - flash.start) / FLASH_MS;
      context.fillStyle = `rgba(255, 255, 255, ${0.4 * fade * fade})`;
      context.fill(flash.path);
      context.lineWidth = 3 * ratio;
      context.strokeStyle = `rgba(${SUCCESS}, ${fade})`;
      context.stroke(flash.path);
    }

    if (model && whole) paint(whole, 0, 0, `rgb(${ACCENT})`, 2 * ratio);
    if (slide || flashes.length > 0) request();
  }

  /** Position of the cell under the pointer, or -1 outside the board. */
  function cellAt(event: PointerEvent): number {
    const box = canvas.getBoundingClientRect();
    const scale = canvas.width / box.width;
    const c = Math.floor(((event.clientX - box.left) * scale - fit.x) / fit.cellW);
    const r = Math.floor(((event.clientY - box.top) * scale - fit.y) / fit.cellH);
    return c >= 0 && c < cols && r >= 0 && r < rows ? r * cols + c : -1;
  }

  function setModel(shown: boolean): void {
    model = shown;
    modelButton.setAttribute("aria-pressed", String(model));
    request();
  }

  function release(drop: boolean): void {
    const held = drag!;
    drag = null;
    if (drop && held.plan) {
      const before = labels;
      board = applyMove(board, held.plan);
      labels = labelPieces(board);
      moves++;
      recordMove();
      solved = isSolved(board);
      if (solved) pauseClock();
      sprites = slidingSprites(held.plan, before, held);
      slide = { start: performance.now(), merge: true };
      showStats();
      keep();
    } else {
      // Refused or cancelled: the piece glides back, drawn over the others.
      held.sprite.fromX = held.dx;
      held.sprite.fromY = held.dy;
      sprites = [...sprites.filter((block) => block !== held.sprite), held.sprite];
      slide = { start: performance.now(), merge: false };
    }
    request();
  }

  canvas.addEventListener(
    "pointerdown",
    (event) => {
      if (model) return setModel(false);
      if (drag || solved || event.button !== 0) return;
      const pos = cellAt(event);
      if (pos < 0) return;
      endSlide();
      canvas.setPointerCapture(event.pointerId);
      drag = {
        pointer: event.pointerId,
        sprite: sprites.find((block) => block.cells.includes(pos))!,
        piece: labels[pos],
        startX: event.clientX,
        startY: event.clientY,
        scale: canvas.width / canvas.getBoundingClientRect().width,
        dx: 0,
        dy: 0,
        dCol: 0,
        dRow: 0,
        plan: null,
      };
      hover = null;
      runningSince ??= performance.now();
      request();
    },
    { signal },
  );

  canvas.addEventListener(
    "pointermove",
    (event) => {
      if (drag) {
        if (event.pointerId !== drag.pointer) return;
        drag.dx = (event.clientX - drag.startX) * drag.scale;
        drag.dy = (event.clientY - drag.startY) * drag.scale;
        const dCol = Math.round(drag.dx / fit.cellW);
        const dRow = Math.round(drag.dy / fit.cellH);
        if (dCol !== drag.dCol || dRow !== drag.dRow) {
          drag.dCol = dCol;
          drag.dRow = dRow;
          drag.plan = planMove(board, labels, drag.piece, dCol, dRow);
        }
        request();
      } else if (event.pointerType === "mouse") {
        const pos = cellAt(event);
        const over = pos < 0 || solved ? null : (sprites.find((block) => block.cells.includes(pos)) ?? null);
        if (over !== hover) {
          hover = over;
          request();
        }
      }
    },
    { signal },
  );
  canvas.addEventListener("pointerup", (event) => drag?.pointer === event.pointerId && release(true), { signal });
  canvas.addEventListener("pointercancel", (event) => drag?.pointer === event.pointerId && release(false), { signal });
  canvas.addEventListener(
    "pointerleave",
    () => {
      if (hover) {
        hover = null;
        request();
      }
    },
    { signal },
  );
  // A long press must drag the piece, not open the browser's menu.
  canvas.addEventListener("contextmenu", (event) => event.preventDefault(), { signal });

  function disarm(): void {
    if (!armed) return;
    clearTimeout(armed.timer);
    armed.button.textContent = armed.label;
    armed.button.classList.remove("armed");
    armed = null;
  }

  /** Throwing away a game in progress takes a second press on the same button. */
  function confirmed(button: HTMLButtonElement): boolean {
    const again = armed?.button === button;
    disarm();
    if (again || moves === 0 || solved) return true;
    armed = { button, label: button.textContent ?? "", timer: window.setTimeout(disarm, CONFIRM_MS) };
    button.textContent = "Confirmer ?";
    button.classList.add("armed");
    return false;
  }

  function restartFrom(cells: readonly number[]): void {
    clearTimeout(winTimer);
    win.hidden = true;
    board = { cols, rows, cells };
    labels = labelPieces(board);
    start = cells;
    moves = 0;
    elapsed = 0;
    runningSince = null;
    solved = false;
    drag = null;
    slide = null;
    flashes = [];
    hover = null;
    sprites = restSprites();
    setModel(false);
    showStats();
    keep();
  }

  const shuffle = (): void => restartFrom(shuffledBoard(cols, rows).cells);

  function toggleSolution(): void {
    solution = !solution;
    solutionButton.setAttribute("aria-pressed", String(solution));
    request();
  }

  shuffleButton.addEventListener("click", () => confirmed(shuffleButton) && shuffle(), { signal });
  restartButton.addEventListener("click", () => confirmed(restartButton) && restartFrom(start), { signal });
  solutionButton.addEventListener("click", toggleSolution, { signal });
  modelButton.addEventListener("click", () => setModel(!model), { signal });
  byId("win-again").addEventListener("click", shuffle, { signal });

  document.addEventListener(
    "keydown",
    (event) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      // A focused button already answers the space bar.
      if (event.key === " " && event.target instanceof HTMLButtonElement) return;
      const key = event.key.toLowerCase();
      if (key === "s") shuffleButton.click();
      else if (key === "r") restartButton.click();
      else if (key === "m") modelButton.click();
      else if (key === "escape") hooks.leave();
      else if (key === " ") {
        event.preventDefault();
        toggleSolution();
      }
    },
    { signal },
  );

  document.addEventListener(
    "visibilitychange",
    () => {
      if (document.hidden) {
        pauseClock();
        keep();
      } else if (moves > 0 && !solved) {
        runningSince = performance.now();
      }
    },
    { signal },
  );

  byId("game-title").textContent = image.title;
  showCredit(byId("game-credit"), image);
  win.hidden = true;
  solutionButton.setAttribute("aria-pressed", "false");
  modelButton.setAttribute("aria-pressed", "false");
  showStats();
  const resizing = new ResizeObserver(layout);
  resizing.observe(stage);
  const ticking = window.setInterval(showStats, 1000);

  return () => {
    listening.abort();
    resizing.disconnect();
    clearInterval(ticking);
    clearTimeout(winTimer);
    cancelAnimationFrame(frame);
    disarm();
    pauseClock();
    keep();
    win.hidden = true;
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, canvas.width, canvas.height);
  };
}
