import { finite, unit } from "./sectionMotion";

const smooth = (value: number) => {
  const t = unit(value);
  return t * t * (3 - 2 * t);
};

/** Native section bounds, never transformed copy bounds. Long sections stay still. */
export function sectionBlend(
  top: number,
  bottom: number,
  viewportHeight: number
) {
  const height = Math.max(1, finite(viewportHeight, 800));
  const start = finite(top);
  const end = Math.max(start, finite(bottom, start + height));
  const entering = smooth((height * 0.88 - start) / (height * 0.48));
  const leaving = smooth((height * 0.1 - end) / (height * 0.34));
  return 18 * (1 - entering - leaving);
}
