import assert from "node:assert/strict";
import { test } from "node:test";
import {
  applyMove,
  isArrangement,
  isSolved,
  labelPieces,
  listPieces,
  planMove,
  shuffledBoard,
  type Board,
} from "../src/engine.ts";
import { countDeadEnds, successors } from "./reach.ts";

/** Boards written as text: tile `a` is the top-left tile of the image, then row by row. */
function board(text: string): Board {
  const lines = text.split("/");
  return {
    cols: lines[0].length,
    rows: lines.length,
    cells: [...lines.join("")].map((letter) => letter.charCodeAt(0) - 97),
  };
}

function text(b: Board): string {
  const letters = b.cells.map((tile) => String.fromCharCode(97 + tile)).join("");
  return Array.from({ length: b.rows }, (_, r) => letters.slice(r * b.cols, (r + 1) * b.cols)).join("/");
}

/** Pieces as sorted words of their tiles, e.g. ["a", "bcf"]. */
function pieces(b: Board): string[] {
  return listPieces(labelPieces(b))
    .map((piece) => piece.cells.map((pos) => String.fromCharCode(97 + b.cells[pos])).sort().join(""))
    .sort();
}

/** Drags the piece holding `tile` by (dCol, dRow); null when the drag is refused. */
function drag(b: Board, tile: string, dCol: number, dRow: number): string | null {
  const labels = labelPieces(b);
  const move = planMove(b, labels, labels[b.cells.indexOf(tile.charCodeAt(0) - 97)], dCol, dRow);
  return move ? text(applyMove(b, move)) : null;
}

function seeded(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test("tiles join only when side by side in the image's order", () => {
  assert.deepEqual(pieces(board("abc")), ["abc"]);
  assert.deepEqual(pieces(board("bac")), ["a", "b", "c"]);
  assert.deepEqual(pieces(board("cab")), ["ab", "c"]);
  assert.deepEqual(pieces(board("a/b/c")), ["abc"]);
  assert.deepEqual(pieces(board("b/a/c")), ["a", "b", "c"]);
});

test("the end of an image row does not join the start of the next one", () => {
  // b ends the first row of the image and c starts the second.
  assert.deepEqual(pieces(board("bc/ad")), ["a", "b", "c", "d"]);
});

test("tiles join away from home, into pieces of any shape", () => {
  // a, b and d sit one column right of home and form an L.
  assert.deepEqual(pieces(board("cab/gdi/feh")), ["abd", "c", "e", "f", "g", "h", "i"]);
});

test("the solved image is the only arrangement made of one piece", () => {
  const cells = [0, 1, 2, 3, 4, 5];
  const permute = (k: number): void => {
    if (k === cells.length) {
      const b: Board = { cols: 3, rows: 2, cells };
      assert.equal(listPieces(labelPieces(b)).length === 1, isSolved(b), text(b));
      return;
    }
    for (let i = k; i < cells.length; i++) {
      [cells[k], cells[i]] = [cells[i], cells[k]];
      permute(k + 1);
      [cells[k], cells[i]] = [cells[i], cells[k]];
    }
  };
  permute(0);
});

test("two single tiles trade places", () => {
  assert.equal(drag(board("cba/def"), "c", 2, 0), "abc/def");
  assert.equal(drag(board("dbc/aef"), "a", 0, -1), "abc/def");
});

test("a piece dropped on single tiles trades places with them, in their arrangement", () => {
  // The domino ab goes to the bottom right; e and c come back in the same order.
  assert.equal(drag(board("abd/fce"), "a", 1, 1), "ced/fab");
});

test("a piece cannot leave the board", () => {
  assert.equal(drag(board("abd/fce"), "a", 2, 0), null);
  assert.equal(drag(board("abd/fce"), "a", 0, -1), null);
  assert.equal(drag(board("abd/fce"), "a", 0, 0), null);
});

test("two pieces of different lengths trade places", () => {
  assert.equal(drag(board("cdeab"), "c", 2, 0), "abcde");
  assert.equal(drag(board("cdeab"), "a", -3, 0), "abcde");
});

test("the pieces under a drop slide together into the cells left empty", () => {
  // cd lands on the end of ab and on e: ab and e move over as they are.
  assert.equal(drag(board("cdabe"), "c", 3, 0), "abecd");
});

test("a piece covered in part moves out whole when it has room", () => {
  // The L made of d, g and h covers c, e and f; bc and ef each stay in one block.
  assert.equal(drag(board("adbc/ghef"), "d", 2, 0), "abcd/efgh");
});

test("a single tile dropped on the end of a row piece shifts the piece", () => {
  assert.equal(drag(board("dabc"), "d", 3, 0), "abcd");
});

test("without room, the dragged piece breaks pieces no bigger than itself", () => {
  // The T made of b, c, d and g covers a and e: ef cannot stay whole, e alone moves.
  assert.equal(drag(board("bcda/hgef"), "b", 1, 0), "abcd/hegf");
  // Equal sizes: cd covers the first tile of ab.
  assert.equal(drag(board("cdabfe"), "c", 1, 0), "acdbfe");
});

test("a piece is refused when it would break a bigger one", () => {
  assert.equal(drag(board("bcda/hgef"), "e", -2, 0), null);
  assert.equal(drag(board("bcda/hgef"), "h", 1, 0), null);
  assert.equal(drag(board("bcda/hgef"), "a", -1, 0), null);
});

test("every legal drag keeps the tiles and moves the dragged piece in one block", () => {
  const random = seeded(7);
  let b = shuffledBoard(5, 4, random);
  for (let step = 0; step < 60; step++) {
    const labels = labelPieces(b);
    const all = listPieces(labels);
    const piece = all[Math.floor(random() * all.length)];
    const dCol = Math.floor(random() * 9) - 4;
    const dRow = Math.floor(random() * 7) - 3;
    const move = planMove(b, labels, piece.id, dCol, dRow);
    if (!move) continue;
    const next = applyMove(b, move);
    assert.ok(isArrangement(next.cells, 5, 4));
    for (const pos of piece.cells) assert.equal(next.cells[pos + dRow * 5 + dCol], b.cells[pos]);
    b = next;
  }
});

test("a shuffled board holds every tile once and starts without joined tiles", () => {
  for (const [cols, rows] of [[2, 2], [3, 5], [20, 20]]) {
    const b = shuffledBoard(cols, rows, seeded(cols * 31 + rows));
    assert.ok(isArrangement(b.cells, cols, rows));
    assert.equal(listPieces(labelPieces(b)).length, cols * rows);
  }
  assert.deepEqual(shuffledBoard(6, 4, seeded(3)), shuffledBoard(6, 4, seeded(3)));
});

test("saved cells are accepted only when they hold each tile once", () => {
  assert.ok(isArrangement([3, 0, 2, 1], 2, 2));
  assert.ok(!isArrangement([3, 0, 2], 2, 2));
  assert.ok(!isArrangement([3, 0, 2, 2], 2, 2));
  assert.ok(!isArrangement([4, 0, 2, 1], 2, 2));
  assert.ok(!isArrangement([3, 0, 2, "1"], 2, 2));
});

test("no arrangement of a small board is a dead end", () => {
  for (const [cols, rows] of [[2, 2], [3, 2], [2, 3], [4, 2], [2, 4]]) {
    assert.equal(countDeadEnds(cols, rows), 0, `${cols}x${rows}`);
  }
});

test("the biggest misplaced piece can always be dragged home", () => {
  const random = seeded(11);
  for (const [cols, rows] of [[4, 3], [7, 5], [12, 9]]) {
    let b = shuffledBoard(cols, rows, random);
    // On the small boards, a few random drags first: play then starts from pieces of mixed shapes.
    for (let step = 0; step < 12 && cols * rows <= 35; step++) {
      const options = successors(b).filter((next) => listPieces(labelPieces(next)).length < cols * rows);
      if (options.length > 0) b = options[Math.floor(random() * options.length)];
    }
    for (let moves = 0; !isSolved(b); moves++) {
      assert.ok(moves < cols * rows, `${cols}x${rows} is not solved after ${moves} drags`);
      const labels = labelPieces(b);
      const misplaced = listPieces(labels).filter((piece) => b.cells[piece.id] !== piece.id);
      const biggest = misplaced.reduce((best, piece) => (piece.cells.length > best.cells.length ? piece : best));
      const home = b.cells[biggest.id];
      const move = planMove(b, labels, biggest.id, (home % cols) - (biggest.id % cols), Math.floor(home / cols) - Math.floor(biggest.id / cols));
      assert.ok(move, `${text(b)}: piece at ${biggest.id} refused`);
      b = applyMove(b, move);
    }
  }
});
