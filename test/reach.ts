import { applyMove, labelPieces, listPieces, planMove, type Board } from "../src/engine.ts";

/** Position of an arrangement in the lexicographic list of all arrangements. */
function rank(cells: readonly number[]): number {
  let value = 0;
  for (let i = 0; i < cells.length; i++) {
    let smaller = 0;
    for (let j = i + 1; j < cells.length; j++) if (cells[j] < cells[i]) smaller++;
    value = value * (cells.length - i) + smaller;
  }
  return value;
}

function nextArrangement(cells: number[]): void {
  let i = cells.length - 2;
  while (i >= 0 && cells[i] >= cells[i + 1]) i--;
  if (i < 0) return;
  let j = cells.length - 1;
  while (cells[j] <= cells[i]) j--;
  [cells[i], cells[j]] = [cells[j], cells[i]];
  for (let a = i + 1, b = cells.length - 1; a < b; a++, b--) [cells[a], cells[b]] = [cells[b], cells[a]];
}

/** Every arrangement one legal drag away from `board`. */
export function successors(board: Board): Board[] {
  const { cols, rows } = board;
  const labels = labelPieces(board);
  const next: Board[] = [];
  for (const piece of listPieces(labels)) {
    // Only the drags that keep the piece's bounding box on the board can be legal.
    const pieceCols = piece.cells.map((pos) => pos % cols);
    const pieceRows = piece.cells.map((pos) => Math.floor(pos / cols));
    for (let dRow = -Math.min(...pieceRows); dRow < rows - Math.max(...pieceRows); dRow++) {
      for (let dCol = -Math.min(...pieceCols); dCol < cols - Math.max(...pieceCols); dCol++) {
        const move = planMove(board, labels, piece.id, dCol, dRow);
        if (move) next.push(applyMove(board, move));
      }
    }
  }
  return next;
}

/**
 * Number of arrangements of a `cols` x `rows` board from which no sequence of legal drags
 * reaches the solved image. Walks all (cols * rows)! arrangements: small boards only.
 */
export function countDeadEnds(cols: number, rows: number): number {
  const n = cols * rows;
  let total = 1;
  for (let i = 2; i <= n; i++) total *= i;

  // Arrangements in lexicographic order: the index of each one is its rank.
  const starts = new Int32Array(total + 1);
  let edges = new Int32Array(1 << 16);
  let used = 0;
  const cells = Array.from({ length: n }, (_, i) => i);
  for (let index = 0; index < total; index++) {
    starts[index] = used;
    for (const next of successors({ cols, rows, cells })) {
      if (used === edges.length) {
        const grown = new Int32Array(edges.length * 2);
        grown.set(edges);
        edges = grown;
      }
      edges[used++] = rank(next.cells);
    }
    nextArrangement(cells);
  }
  starts[total] = used;

  const solvable = new Uint8Array(total);
  solvable[0] = 1;
  for (let changed = true; changed; ) {
    changed = false;
    for (let index = 0; index < total; index++) {
      if (solvable[index]) continue;
      for (let e = starts[index]; e < starts[index + 1]; e++) {
        if (solvable[edges[e]]) {
          solvable[index] = 1;
          changed = true;
          break;
        }
      }
    }
  }
  let deadEnds = 0;
  for (let index = 0; index < total; index++) if (!solvable[index]) deadEnds++;
  return deadEnds;
}
