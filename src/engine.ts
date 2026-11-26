/**
 * Rules of the puzzle, without any drawing.
 *
 * The image is cut into `cols` x `rows` tiles. A tile is named by its home position
 * (`row * cols + col`) and `cells[position]` is the tile lying at that position.
 *
 * Two tiles lying side by side are joined when they are also side by side, in the same order, in
 * the image: where they sit on the board does not matter. Joined tiles form a piece, of any
 * shape, that moves as one block. The puzzle is solved when every tile is home, which is also
 * the only arrangement made of a single piece.
 *
 * A dragged piece trades places with what it lands on (`planMove`). The pieces it touches stay
 * whole whenever they fit in the cells left empty. When they do not, the bigger piece wins: the
 * dragged piece breaks off the tiles it covers from pieces no bigger than itself, and is refused
 * by a bigger one. The biggest misplaced piece can therefore always be dragged home, so no
 * arrangement is a dead end.
 */

export const MIN_SIDE = 2;
export const MAX_SIDE = 20;

export interface Board {
  readonly cols: number;
  readonly rows: number;
  readonly cells: readonly number[];
}

export interface Piece {
  /** Smallest position of the piece: its label in `labelPieces`. */
  readonly id: number;
  /** Positions covered, ascending. */
  readonly cells: readonly number[];
}

export interface Move {
  /** The tile lying at `from[i]` goes to `to[i]`. The dragged piece comes first. */
  readonly from: readonly number[];
  readonly to: readonly number[];
  /** Number of leading entries that belong to the dragged piece. */
  readonly lead: number;
}

/** Placements tried before a move whose displaced pieces are hard to fit is refused. */
const FIT_BUDGET = 20_000;

export function solvedBoard(cols: number, rows: number): Board {
  return { cols, rows, cells: Array.from({ length: cols * rows }, (_, i) => i) };
}

export function isSolved(board: Board): boolean {
  return board.cells.every((tile, pos) => tile === pos);
}

/** Whether `cells` holds each tile of a `cols` x `rows` board exactly once. */
export function isArrangement(cells: readonly unknown[], cols: number, rows: number): cells is number[] {
  const n = cols * rows;
  if (cells.length !== n) return false;
  const seen = new Uint8Array(n);
  for (const tile of cells) {
    if (typeof tile !== "number" || !Number.isInteger(tile) || tile < 0 || tile >= n || seen[tile]) return false;
    seen[tile] = 1;
  }
  return true;
}

function joinedRight(board: Board, pos: number): boolean {
  const { cols, cells } = board;
  const tile = cells[pos];
  return pos % cols < cols - 1 && tile % cols < cols - 1 && cells[pos + 1] === tile + 1;
}

function joinedDown(board: Board, pos: number): boolean {
  const { cols, cells } = board;
  return pos + cols < cells.length && cells[pos + cols] === cells[pos] + cols;
}

/** `labels[pos]` is the smallest position of the piece covering `pos`. */
export function labelPieces(board: Board): Int32Array {
  const { cols, cells } = board;
  const labels = new Int32Array(cells.length).fill(-1);
  const stack: number[] = [];
  for (let start = 0; start < cells.length; start++) {
    if (labels[start] !== -1) continue;
    labels[start] = start;
    stack.push(start);
    while (stack.length > 0) {
      const pos = stack.pop()!;
      const reach = (next: number): void => {
        if (labels[next] === -1) {
          labels[next] = start;
          stack.push(next);
        }
      };
      if (joinedRight(board, pos)) reach(pos + 1);
      if (pos % cols > 0 && joinedRight(board, pos - 1)) reach(pos - 1);
      if (joinedDown(board, pos)) reach(pos + cols);
      if (pos >= cols && joinedDown(board, pos - cols)) reach(pos - cols);
    }
  }
  return labels;
}

/** Pieces in the order of their smallest position. */
export function listPieces(labels: ArrayLike<number>): Piece[] {
  const byId = new Map<number, number[]>();
  for (let pos = 0; pos < labels.length; pos++) {
    const cells = byId.get(labels[pos]);
    if (cells) cells.push(pos);
    else byId.set(labels[pos], [pos]);
  }
  return Array.from(byId, ([id, cells]) => ({ id, cells }));
}

/**
 * Where the `moving` tiles land in `free`. A piece, or the part of it that moves, stays in one
 * block when it can; when it cannot, the result is null if `whole`, and separate tiles otherwise.
 * `moving` and `free` are ascending and of equal length.
 */
function settle(
  board: Board,
  labels: ArrayLike<number>,
  moving: readonly number[],
  free: readonly number[],
  inTarget: Uint8Array,
  shift: number,
  whole: boolean,
): readonly number[] | null {
  const { cols, rows } = board;
  const col = (pos: number): number => pos % cols;
  const row = (pos: number): number => Math.floor(pos / cols);

  // Same outline: the moving area slides over as a whole and keeps its own arrangement.
  const dc = col(free[0]) - col(moving[0]);
  const dr = row(free[0]) - row(moving[0]);
  if (moving.every((pos, i) => col(free[i]) - col(pos) === dc && row(free[i]) - row(pos) === dr)) {
    return free;
  }

  const open = new Uint8Array(board.cells.length);
  for (const pos of free) open[pos] = 1;
  // Otherwise a covered tile steps back along the drag until it leaves the dragged piece's new footprint.
  const stepBack = (pos: number): number => {
    do pos -= shift;
    while (inTarget[pos]);
    return pos;
  };

  const byPiece = new Map<number, number[]>();
  for (const pos of moving) {
    const cells = byPiece.get(labels[pos]);
    if (cells) cells.push(pos);
    else byPiece.set(labels[pos], [pos]);
  }
  const blocks = [...byPiece.values()].filter((cells) => cells.length > 1).sort((a, b) => b.length - a.length);

  /** Landing cells of `block` moved by (tc, tr), if they are all open. */
  const place = (block: readonly number[], tc: number, tr: number): number[] | null => {
    const landing: number[] = [];
    for (const pos of block) {
      const c = col(pos) + tc;
      const r = row(pos) + tr;
      if (c < 0 || c >= cols || r < 0 || r >= rows || !open[r * cols + c]) return null;
      landing.push(r * cols + c);
    }
    return landing;
  };

  const landingOf = new Map<number, number>();
  let budget = FIT_BUDGET;
  const fit = (index: number): boolean => {
    if (index === blocks.length) return true;
    const block = blocks[index];
    // Try the step back of a covered tile first, then the shortest trips.
    const covered = block.find((pos) => inTarget[pos])!;
    const back = stepBack(covered);
    const backC = col(back) - col(covered);
    const backR = row(back) - row(covered);
    const options = free
      .map((pos) => ({ tc: col(pos) - col(block[0]), tr: row(pos) - row(block[0]) }))
      .map((trip) => ({ ...trip, cost: trip.tc === backC && trip.tr === backR ? -1 : trip.tc * trip.tc + trip.tr * trip.tr }))
      .sort((a, b) => a.cost - b.cost);
    for (const { tc, tr } of options) {
      if (budget-- <= 0) return false;
      const landing = place(block, tc, tr);
      if (!landing) continue;
      for (const pos of landing) open[pos] = 0;
      if (fit(index + 1)) {
        block.forEach((pos, i) => landingOf.set(pos, landing[i]));
        return true;
      }
      for (const pos of landing) open[pos] = 1;
    }
    return false;
  };
  if (!fit(0) && whole) return null;

  // Single tiles fit anywhere: step back when that cell is still open, else take what is left.
  for (const pos of moving) {
    if (landingOf.has(pos)) continue;
    const back = stepBack(pos);
    if (open[back]) {
      landingOf.set(pos, back);
      open[back] = 0;
    }
  }
  const left = free.filter((pos) => open[pos]);
  let next = 0;
  return moving.map((pos) => landingOf.get(pos) ?? left[next++]);
}

/**
 * Drags the piece labelled `piece` by (dCol, dRow) cells and tells where every tile goes.
 * Returns null when the piece would leave the board, or when it would break a bigger piece.
 */
export function planMove(
  board: Board,
  labels: ArrayLike<number>,
  piece: number,
  dCol: number,
  dRow: number,
): Move | null {
  if (dCol === 0 && dRow === 0) return null;
  const { cols, rows } = board;
  const n = board.cells.length;
  const source: number[] = [];
  const sizes = new Map<number, number>();
  for (let pos = 0; pos < n; pos++) {
    sizes.set(labels[pos], (sizes.get(labels[pos]) ?? 0) + 1);
    if (labels[pos] === piece) source.push(pos);
  }
  if (source.length === 0) return null;

  const shift = dRow * cols + dCol;
  const inTarget = new Uint8Array(n);
  for (const pos of source) {
    const c = (pos % cols) + dCol;
    const r = Math.floor(pos / cols) + dRow;
    if (c < 0 || c >= cols || r < 0 || r >= rows) return null;
    inTarget[pos + shift] = 1;
  }
  const target = source.map((pos) => pos + shift);
  const covered = new Map<number, number>();
  for (const pos of target) {
    if (labels[pos] !== piece) covered.set(labels[pos], (covered.get(labels[pos]) ?? 0) + 1);
  }

  // Enough room: every touched piece is pushed out whole, even one covered only in part.
  const pushed: number[] = [];
  const free: number[] = [];
  for (let pos = 0; pos < n; pos++) {
    const isPushed = covered.has(labels[pos]);
    if (isPushed) pushed.push(pos);
    if ((isPushed || labels[pos] === piece) && !inTarget[pos]) free.push(pos);
  }
  const pushedTo = settle(board, labels, pushed, free, inTarget, shift, true);
  if (pushedTo) return { from: [...source, ...pushed], to: [...target, ...pushedTo], lead: source.length };

  // Not enough room: only the covered tiles leave, into the cells the dragged piece vacates.
  // That breaks the pieces covered in part, which a piece bigger than the dragged one refuses.
  for (const [label, count] of covered) {
    if (count < sizes.get(label)! && sizes.get(label)! > source.length) return null;
  }
  const displaced = target.filter((pos) => labels[pos] !== piece);
  const vacated = source.filter((pos) => !inTarget[pos]);
  const displacedTo = settle(board, labels, displaced, vacated, inTarget, shift, false)!;
  return { from: [...source, ...displaced], to: [...target, ...displacedTo], lead: source.length };
}

export function applyMove(board: Board, move: Move): Board {
  const cells = board.cells.slice();
  move.from.forEach((pos, i) => {
    cells[move.to[i]] = board.cells[pos];
  });
  return { cols: board.cols, rows: board.rows, cells };
}

/** A random arrangement in which no two tiles start joined. */
export function shuffledBoard(cols: number, rows: number, random: () => number = Math.random): Board {
  const n = cols * rows;
  const cells = Array.from({ length: n }, (_, i) => i);
  for (let attempt = 0; attempt < 500; attempt++) {
    for (let i = n - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [cells[i], cells[j]] = [cells[j], cells[i]];
    }
    const board: Board = { cols, rows, cells: cells.slice() };
    if (listPieces(labelPieces(board)).length === n) return board;
  }
  // The reversed image never joins two tiles.
  return { cols, rows, cells: Array.from({ length: n }, (_, i) => n - 1 - i) };
}
