import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { applyFlightHaze, worldHazeOpacity } from "./flightHaze";

describe("photo-matched distance atmosphere", () => {
  it("keeps nearby physical geometry opaque and dissolves distant silhouettes", () => {
    expect(worldHazeOpacity(0)).toBe(1);
    expect(worldHazeOpacity(20)).toBe(1);
    expect(worldHazeOpacity(44)).toBeCloseTo(0.5);
    expect(worldHazeOpacity(68)).toBe(0);
    expect(worldHazeOpacity(100)).toBe(0);
    let previous = 1;
    for (let depth = 0; depth <= 100; depth += 0.125) {
      const alpha = worldHazeOpacity(depth);
      expect(alpha).toBeLessThanOrEqual(previous);
      expect(alpha).toBeGreaterThanOrEqual(0);
      previous = alpha;
    }
  });
  it("preserves existing shader behavior and uses fog depth for material alpha", () => {
    const material = new THREE.MeshStandardMaterial();
    let called = false;
    material.onBeforeCompile = () => {
      called = true;
    };
    applyFlightHaze(new Set([material]));
    const shader = {
      fragmentShader: "#include <fog_fragment>",
      vertexShader: "",
      uniforms: {},
    };
    material.onBeforeCompile(
      shader as Parameters<typeof material.onBeforeCompile>[0],
      {} as THREE.WebGLRenderer
    );
    expect(called).toBe(true);
    expect(shader.fragmentShader).toContain(
      "smoothstep(20.0, 68.0, vFogDepth)"
    );
    expect(shader.fragmentShader).toContain("discard");
    expect(material.transparent).toBe(true);
    expect(material.depthWrite).toBe(true);
    expect(material.customProgramCacheKey()).toContain("sky-distance-alpha-v1");
    material.dispose();
  });
  it("preserves opaque cutout leaves after alpha testing instead of fading each leaf twice", () => {
    const material = new THREE.MeshStandardMaterial({ alphaTest: 0.16 });
    applyFlightHaze(new Set([material]));
    const shader = {
      fragmentShader: "#include <fog_fragment>",
      vertexShader: "",
      uniforms: {},
    };
    material.onBeforeCompile(
      shader as Parameters<typeof material.onBeforeCompile>[0],
      {} as THREE.WebGLRenderer
    );
    expect(shader.fragmentShader).toContain(
      "gl_FragColor.a = 1.0 - smoothstep"
    );
    expect(material.customProgramCacheKey()).toContain("cutout");
    material.dispose();
  });
});
