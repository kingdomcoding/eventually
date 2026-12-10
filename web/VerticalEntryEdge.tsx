import { BaseEdge, Position, type EdgeProps } from "@xyflow/react";

/** Outward along the handle normal (away from the node). */
function outward(
  pos: Position,
  x: number,
  y: number,
  depth: number,
): [number, number] {
  switch (pos) {
    case Position.Left:
      return [x - depth, y];
    case Position.Right:
      return [x + depth, y];
    case Position.Top:
      return [x, y - depth];
    case Position.Bottom:
      return [x, y + depth];
  }
}

/**
 * Redirect path: leave source right, snap upward early, cruise above stickies,
 * then drop into the target top. Horizontal run stays clear of sticky tops.
 */
export function getRedirectClearPath(
  sourceX: number,
  sourceY: number,
  targetX: number,
  targetY: number,
  dropOffset = 0,
  lift = 0,
): [path: string, labelX: number, labelY: number] {
  // Several redirects may land on one page: each drops at its own spot along the page's top edge.
  targetX += dropOffset;
  const span = Math.abs(targetX - sourceX) || 1;
  // sourceY is mid-height on the right handle; lift clear of both sticky tops.
  const sourceTopApprox = sourceY - 40;
  const clearance = 48 + Math.min(40, span * 0.04);
  // Redirects that go back ride above the forward ones, each at its own height: the one from farthest away rides highest. They stay under the outside-entity row.
  const apexY = Math.min(sourceTopApprox, targetY) - clearance - lift;
  // Going back (target left of source): a short swoop that leaves right, climbs close to the source and
  // arrives at the top heading left, so it stays inside the forward redirects leaving the same page.
  if (targetX < sourceX) {
    const rise = Math.max(1, sourceY - apexY);
    const lean = Math.min(16, rise * 0.1);
    const topX = sourceX + 2;
    const reach = Math.min(50, rise * 0.25);
    const peak = topX + (targetX - topX) * 0.45;
    const backPath =
      `M${sourceX},${sourceY}` +
      ` C${sourceX + lean},${sourceY - rise * 0.35} ${topX + reach},${apexY} ${topX},${apexY}` +
      ` C${peak},${apexY} ${targetX},${apexY} ${targetX},${targetY}`;
    return [backPath, peak, apexY];
  }

  // Going forward: leave right level, swing up in one smooth S to the cruising height, run on, then drop into the target top.
  const reachX = Math.max(60, Math.min(110, span * 0.25));
  const handle = reachX * 0.65;
  const apexX = sourceX + reachX;
  const peakX = apexX + (targetX - apexX) * 0.45;
  const path =
    `M${sourceX},${sourceY}` +
    ` C${sourceX + handle},${sourceY} ${apexX - handle},${apexY} ${apexX},${apexY}` +
    ` C${peakX},${apexY} ${targetX},${apexY} ${targetX},${targetY}`;

  // "redirect" label at the highest point of the curve (apex peak).
  return [path, peakX, apexY];
}

/**
 * Same Bezier handle routing as the board default, with a deeper stub on the
 * target side so the shaft meets the arrowhead along the handle normal
 * (from below into bottom handles, from above into top handles, etc.).
 */
export function getVerticalEntryPath(
  sourceX: number,
  sourceY: number,
  targetX: number,
  targetY: number,
  sourcePosition: Position = Position.Bottom,
  targetPosition: Position = Position.Top,
  dropOffset = 0,
  lift = 0,
): [path: string, labelX: number, labelY: number] {
  // Redirects: right → top, routed clear of the sticky row.
  if (sourcePosition === Position.Right && targetPosition === Position.Top) {
    return getRedirectClearPath(sourceX, sourceY, targetX, targetY, dropOffset, lift);
  }

  const span = Math.hypot(targetX - sourceX, targetY - sourceY) || 1;
  const exitDepth = Math.min(70, span * 0.35 + 36);
  // Deep enough that the final approach reads as a connected stub into the arrow.
  const entryDepth = Math.max(56, Math.min(120, span * 0.35 + 40));
  const [c1x, c1y] = outward(sourcePosition, sourceX, sourceY, exitDepth);
  const [c2x, c2y] = outward(targetPosition, targetX, targetY, entryDepth);
  return [
    `M${sourceX},${sourceY} C${c1x},${c1y} ${c2x},${c2y} ${targetX},${targetY}`,
    (sourceX + targetX) / 2,
    (sourceY + targetY) / 2,
  ];
}

/** Leaves the event straight down, bends onto a level bus (soft corner) and runs along it into the side of the pill. */
export function BusFeedEdge({ id, sourceX, sourceY, targetX, targetY, style, interactionWidth }: EdgeProps) {
  const dx = targetX - sourceX;
  const run = targetY - sourceY;
  const s = run >= 0 ? 1 : -1;
  const r = Math.max(0, Math.min(44, Math.abs(dx) / 2, Math.abs(run)));
  const dir = dx > 0 ? 1 : -1;
  const path =
    r < 6
      ? `M${sourceX},${sourceY} L${targetX},${targetY}`
      : `M${sourceX},${sourceY} L${sourceX},${targetY - s * r}` +
        ` C${sourceX},${targetY - s * r * 0.35} ${sourceX + dir * r * 0.35},${targetY} ${sourceX + dir * r},${targetY}` +
        ` L${targetX},${targetY}`;
  return <BaseEdge id={id} path={path} style={style} interactionWidth={interactionWidth} />;
}

export function VerticalEntryEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition = Position.Bottom,
  targetPosition = Position.Top,
  markerEnd,
  markerStart,
  style,
  interactionWidth,
  label,
  labelStyle,
  labelShowBg,
  labelBgStyle,
  labelBgPadding,
  labelBgBorderRadius,
  data,
}: EdgeProps) {
  const dropOffset = typeof data?.dropOffset === "number" ? data.dropOffset : 0;
  const lift = typeof data?.lift === "number" ? data.lift : 0;
  const [path, labelX, labelY] = getVerticalEntryPath(
    sourceX,
    sourceY,
    targetX,
    targetY,
    sourcePosition,
    targetPosition,
    dropOffset,
    lift,
  );
  return (
    <BaseEdge
      id={id}
      path={path}
      labelX={labelX}
      labelY={labelY}
      label={label}
      labelStyle={labelStyle}
      labelShowBg={labelShowBg}
      labelBgStyle={labelBgStyle}
      labelBgPadding={labelBgPadding}
      labelBgBorderRadius={labelBgBorderRadius}
      markerEnd={markerEnd}
      markerStart={markerStart}
      style={style}
      interactionWidth={interactionWidth}
    />
  );
}
