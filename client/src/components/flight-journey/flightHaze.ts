import type { Material, MeshStandardMaterial } from "three";

export function worldHazeOpacity(depth: number): number {
  if (!Number.isFinite(depth)) return 1;
  const t = Math.max(0, Math.min(1, (depth - 20) / 48));
  return 1 - t * t * (3 - 2 * t);
}

/** Physical shading is retained; only distant alpha dissolves into the photo. */
export function applyFlightHaze(materials: Set<Material>) {
  for (const material of materials) {
    const lit = material as MeshStandardMaterial;
    if (!lit.isMeshStandardMaterial) continue;
    const previous = material.onBeforeCompile;
    const previousKey = material.customProgramCacheKey();
    const cutout = lit.alphaTest > 0;
    material.transparent = true;
    material.depthWrite = true;
    material.onBeforeCompile = function (shader, renderer) {
      previous.call(this, shader, renderer);
      shader.fragmentShader = shader.fragmentShader.replace(
        "#include <fog_fragment>",
        `#include <fog_fragment>
#ifdef USE_FOG
  gl_FragColor.a ${cutout ? "=" : "*="} 1.0 - smoothstep(20.0, 68.0, vFogDepth);
  if (gl_FragColor.a < 0.002) discard;
#endif`
      );
    };
    material.customProgramCacheKey = () =>
      `${previousKey}:sky-distance-alpha-v1:${cutout ? "cutout" : "surface"}`;
    material.needsUpdate = true;
  }
}
