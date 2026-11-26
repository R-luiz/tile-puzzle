import assert from "node:assert/strict";
import { test } from "node:test";
import { drawOutline, fitBoard, traceOutline, type Corner, type PathSink } from "../src/outline.ts";

/** Cells of a piece drawn as text, `X` for a covered cell. */
function cellsOf(text: string): { cells: number[]; cols: number } {
  const lines = text.split("/");
  const cols = lines[0].length;
  const cells: number[] = [];
  lines.forEach((line, r) => [...line].forEach((mark, c) => mark === "X" && cells.push(r * cols + c)));
  return { cells, cols };
}

function trace(text: string): Corner[][] {
  const { cells, cols } = cellsOf(text);
  return traceOutline(cells, cols);
}

const points = (loop: readonly Corner[]): string[] => loop.map((corner) => `${corner.x},${corner.y}`).sort();
const turns = (loop: readonly Corner[]): number => loop.reduce((sum, corner) => sum + (corner.convex ? 1 : -1), 0);

/** Every edge of an outline is horizontal or vertical, and they alternate. */
function assertClosed(loop: readonly Corner[]): void {
  loop.forEach((corner, i) => {
    const next = loop[(i + 1) % loop.length];
    const after = loop[(i + 2) % loop.length];
    assert.ok((corner.x === next.x) !== (corner.y === next.y), "an edge is not straight");
    assert.notEqual(corner.x === next.x, next.x === after.x, "two edges in a row have the same direction");
  });
}

test("a single tile has four corners pointing out", () => {
  const loops = trace("..../..X.");
  assert.equal(loops.length, 1);
  assert.deepEqual(points(loops[0]), ["2,1", "2,2", "3,1", "3,2"]);
  assert.ok(loops[0].every((corner) => corner.convex));
});

test("an L has one corner pointing in, at its elbow", () => {
  const loops = trace("XX/X.");
  assert.equal(loops.length, 1);
  assert.equal(loops[0].length, 6);
  assert.deepEqual(loops[0].filter((corner) => !corner.convex), [{ x: 1, y: 1, convex: false }]);
  assertClosed(loops[0]);
});

test("a straight piece keeps only its four end corners", () => {
  assert.deepEqual(points(trace("XXXX")[0]), ["0,0", "0,1", "4,0", "4,1"]);
});

test("a ring is outlined around itself and around its hole", () => {
  const loops = trace("XXX/X.X/XXX").sort((a, b) => turns(b) - turns(a));
  assert.equal(loops.length, 2);
  assert.deepEqual(points(loops[0]), ["0,0", "0,3", "3,0", "3,3"]);
  assert.equal(turns(loops[0]), 4);
  assert.deepEqual(points(loops[1]), ["1,1", "1,2", "2,1", "2,2"]);
  assert.equal(turns(loops[1]), -4);
});

test("two cells touching by a corner are outlined apart", () => {
  // The cells at (1,1) and (2,2) meet at the lattice point (2,2); the two holes do too.
  const loops = trace(".XXX/XX.X/X.XX/XXX.").sort((a, b) => turns(b) - turns(a));
  assert.equal(loops.length, 2);
  loops.forEach(assertClosed);
  assert.equal(turns(loops[0]), 4);
  assert.equal(turns(loops[1]), -4);
  // The inner outline passes twice at the shared point, turning out of the piece each time.
  assert.deepEqual(loops[1].filter((corner) => corner.x === 2 && corner.y === 2), [
    { x: 2, y: 2, convex: true },
    { x: 2, y: 2, convex: true },
  ]);
});

function recorder(): { sink: PathSink; calls: (string | number)[][] } {
  const calls: (string | number)[][] = [];
  return {
    calls,
    sink: {
      moveTo: (x, y) => void calls.push(["moveTo", x, y]),
      arcTo: (x1, y1, x2, y2, radius) => void calls.push(["arcTo", x1, y1, x2, y2, radius]),
      closePath: () => void calls.push(["closePath"]),
    },
  };
}

test("an outline is drawn inside its cells, by the inset on every side", () => {
  const { sink, calls } = recorder();
  drawOutline(sink, trace("X"), 40, 30, 2, 5);
  const corners = calls.filter((call) => call[0] === "arcTo").map((call) => `${call[1]},${call[2]}`).sort();
  assert.deepEqual(corners, ["2,2", "2,28", "38,2", "38,28"]);
  assert.equal(calls[0][0], "moveTo");
  assert.deepEqual(calls.at(-1), ["closePath"]);
});

test("the elbow of an L is cut back into the piece and gets the wider curve", () => {
  const { sink, calls } = recorder();
  drawOutline(sink, trace("XX/X."), 40, 40, 2, 5);
  const elbow = calls.find((call) => call[0] === "arcTo" && call[1] === 38 && call[2] === 38);
  assert.ok(elbow, "no corner at (38, 38)");
  assert.equal(elbow[5], 9);
  const others = calls.filter((call) => call[0] === "arcTo" && call !== elbow);
  assert.ok(others.every((call) => call[5] === 5));
});

test("corner curves never exceed half of a short edge", () => {
  const { sink, calls } = recorder();
  drawOutline(sink, trace("X"), 8, 40, 1, 10);
  assert.ok(calls.filter((call) => call[0] === "arcTo").every((call) => call[5] === 3));
});

test("the board keeps the image's proportions and never leaves the stage", () => {
  for (const [stageW, stageH, imageW, imageH, cols, rows] of [
    [1280, 620, 1920, 1280, 4, 4],
    [390, 600, 1920, 1280, 6, 4],
    [390, 600, 1280, 1920, 3, 20],
    [1000, 300, 3000, 300, 20, 2],
    [320, 320, 100, 100, 20, 20],
  ]) {
    const margin = 10;
    const fit = fitBoard(stageW, stageH, imageW, imageH, cols, rows, margin);
    assert.ok(Number.isInteger(fit.cellW) && Number.isInteger(fit.cellH) && fit.cellW >= 1 && fit.cellH >= 1);
    assert.ok(fit.x >= margin && fit.x + fit.cellW * cols <= stageW - margin, "leaves the stage sideways");
    assert.ok(fit.y >= margin && fit.y + fit.cellH * rows <= stageH - margin, "leaves the stage upwards");
    // One of the two directions is filled to less than a cell of slack.
    const slackW = stageW - 2 * margin - fit.cellW * cols;
    const slackH = stageH - 2 * margin - fit.cellH * rows;
    assert.ok(slackW < cols || slackH < rows, "the board could be bigger");
    const drift = (fit.cellW * cols) / (fit.cellH * rows) / (imageW / imageH);
    assert.ok(drift > 0.9 && drift < 1.1, `proportions drift by ${drift}`);
  }
});
