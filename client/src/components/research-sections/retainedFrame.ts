type Bounds = Pick<
  DOMRectReadOnly,
  "left" | "right" | "top" | "bottom" | "width" | "height"
>;
type Viewport = { width: number; height: number; pixelRatio: number };
type PositionedHost<T> = { host: T; rect: Bounds };
export type RetainedFrame<T> = PositionedHost<T> & { viewport: Viewport };

/** A viewport-sized snapshot can only track one fully captured, unchanged host. */
export function retainedFrameShift<T>(
  snapshot: RetainedFrame<T> | null,
  visible: PositionedHost<T>[],
  viewport: Viewport
): { x: number; y: number } | null {
  if (
    !snapshot ||
    visible.length !== 1 ||
    snapshot.host !== visible[0].host ||
    snapshot.viewport.width !== viewport.width ||
    snapshot.viewport.height !== viewport.height ||
    snapshot.viewport.pixelRatio !== viewport.pixelRatio
  )
    return null;

  const previous = snapshot.rect;
  const current = visible[0].rect;
  const inside = (rect: Bounds) =>
    rect.width > 0 &&
    rect.height > 0 &&
    rect.left >= 0 &&
    rect.top >= 0 &&
    rect.right <= viewport.width &&
    rect.bottom <= viewport.height;
  if (
    !inside(previous) ||
    !inside(current) ||
    Math.abs(previous.width - current.width) > 0.5 ||
    Math.abs(previous.height - current.height) > 0.5
  )
    return null;
  return { x: current.left - previous.left, y: current.top - previous.top };
}
