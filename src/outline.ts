/** Geometry of the board and of the pieces' outlines. Pure: it draws through an interface. */

export interface Corner {
  /** Position on the lattice of cell corners: (0, 0) is the top-left corner of the board. */
  readonly x: number;
  readonly y: number;
  /** A corner that points out of the piece. */
  readonly convex: boolean;
}

export interface BoardFit {
  /** Top-left corner of the board on the stage. */
  readonly x: number;
  readonly y: number;
  readonly cellW: number;
  readonly cellH: number;
}

export type PathSink = Pick<CanvasPath, "moveTo" | "arcTo" | "closePath">;

/** East, south, west, north: y grows downwards, each direction is the previous one turned right. */
const DIRECTIONS = [
  [1, 0],
  [0, 1],
  [-1, 0],
  [0, -1],
] as const;

/**
 * Closed outlines of a piece, walked with the piece on the right-hand side: once around it, and
 * once around each hole. Where two cells touch only by a corner the outline passes twice, so
 * that the two cells stay apart once the outline is shrunk.
 */
export function traceOutline(cells: readonly number[], cols: number): Corner[][] {
  const inside = new Set(cells);
  const stride = cols + 1;
  // Edges of the outline, as the directions leaving each lattice point.
  const leaving = new Map<number, number[]>();
  const edge = (x: number, y: number, direction: number): void => {
    const directions = leaving.get(y * stride + x);
    if (directions) directions.push(direction);
    else leaving.set(y * stride + x, [direction]);
  };
  for (const pos of cells) {
    const c = pos % cols;
    const r = Math.floor(pos / cols);
    if (!inside.has(pos - cols)) edge(c, r, 0);
    if (c === cols - 1 || !inside.has(pos + 1)) edge(c + 1, r, 1);
    if (!inside.has(pos + cols)) edge(c + 1, r + 1, 2);
    if (c === 0 || !inside.has(pos - 1)) edge(c, r + 1, 3);
  }
  const take = (point: number, direction: number): void => {
    const directions = leaving.get(point)!;
    directions.splice(directions.indexOf(direction), 1);
  };

  const loops: Corner[][] = [];
  for (const [startPoint, startDirections] of leaving) {
    while (startDirections.length > 0) {
      const startDirection = startDirections[0];
      const loop: Corner[] = [];
      let point = startPoint;
      let direction = startDirection;
      do {
        const x = (point % stride) + DIRECTIONS[direction][0];
        const y = Math.floor(point / stride) + DIRECTIONS[direction][1];
        point = y * stride + x;
        // Turning right first keeps the outline around a single cell at a shared corner.
        const options = leaving.get(point)!;
        const right = (direction + 1) % 4;
        const next = [right, direction, (direction + 3) % 4].find((candidate) => options.includes(candidate))!;
        if (next !== direction) loop.push({ x, y, convex: next === right });
        direction = next;
        if (point !== startPoint || direction !== startDirection) take(point, direction);
      } while (point !== startPoint || direction !== startDirection);
      take(startPoint, startDirection);
      loops.push(loop);
    }
  }
  return loops;
}

/**
 * Adds the outlines to `sink`, in pixels from the board's corner, shrunk by `inset` pixels and
 * with rounded corners. Corners pointing into the piece get a wider curve, so that the gap to
 * the neighbouring piece keeps the same width around the bend.
 */
export function drawOutline(
  sink: PathSink,
  loops: readonly (readonly Corner[])[],
  cellW: number,
  cellH: number,
  inset: number,
  radius: number,
): void {
  for (const loop of loops) {
    const count = loop.length;
    const points = loop.map((corner, i) => {
      const before = loop[(i + count - 1) % count];
      const after = loop[(i + 1) % count];
      const inX = Math.sign(corner.x - before.x);
      const inY = Math.sign(corner.y - before.y);
      const outX = Math.sign(after.x - corner.x);
      const outY = Math.sign(after.y - corner.y);
      // The piece lies to the right of each edge: a direction (x, y) turned right is (-y, x).
      return {
        x: corner.x * cellW - inset * (inY + outY),
        y: corner.y * cellH + inset * (inX + outX),
        radius: corner.convex ? radius : radius + 2 * inset,
      };
    });
    const last = points[count - 1];
    sink.moveTo((last.x + points[0].x) / 2, (last.y + points[0].y) / 2);
    points.forEach((point, i) => {
      const before = points[(i + count - 1) % count];
      const after = points[(i + 1) % count];
      const reach = Math.min(Math.hypot(point.x - before.x, point.y - before.y), Math.hypot(after.x - point.x, after.y - point.y)) / 2;
      sink.arcTo(point.x, point.y, after.x, after.y, Math.min(point.radius, reach));
    });
    sink.closePath();
  }
}

/**
 * The largest board made of whole-pixel cells that keeps the image's proportions and fits the
 * stage with `margin` pixels around it.
 */
export function fitBoard(
  stageW: number,
  stageH: number,
  imageW: number,
  imageH: number,
  cols: number,
  rows: number,
  margin: number,
): BoardFit {
  const scale = Math.min((stageW - 2 * margin) / imageW, (stageH - 2 * margin) / imageH);
  const cellW = Math.max(1, Math.floor((imageW * scale) / cols));
  const cellH = Math.max(1, Math.floor((imageH * scale) / rows));
  return {
    x: Math.floor((stageW - cellW * cols) / 2),
    y: Math.floor((stageH - cellH * rows) / 2),
    cellW,
    cellH,
  };
}
