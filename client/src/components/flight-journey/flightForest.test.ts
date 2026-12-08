import { readFileSync } from "node:fs";
import * as THREE from "three";
import { describe, expect, it, vi } from "vitest";
import { createFlightForest, forestPlacements } from "./flightForest";
import { createFlightLandscape } from "./flightLandscape";

for (const lowPower of [false, true]) {
  describe(`textured woodland (${lowPower ? "bounded" : "standard"})`, () => {
    it("uses irregular, varied, deterministic placements outside the runway", () => {
      const entries = forestPlacements(lowPower);
      expect(entries).toEqual(forestPlacements(lowPower));
      expect(entries).toHaveLength(lowPower ? 48 : 96);
      expect(
        entries.every(
          entry =>
            Math.abs(entry.x) >= 2.5 &&
            Object.values(entry).every(Number.isFinite)
        )
      ).toBe(true);
      expect(new Set(entries.map(entry => entry.scale)).size).toBe(
        entries.length
      );
      expect(new Set(entries.map(entry => entry.yaw)).size).toBe(
        entries.length
      );
      expect(new Set(entries.map(entry => entry.species)).size).toBe(3);
    });
    it("keeps woodland in view without planting on houses, roads or water", () => {
      const world = createFlightLandscape(lowPower);
      const entries = forestPlacements(lowPower, world.forestContext.canPlant);
      expect(entries).toHaveLength(lowPower ? 48 : 96);
      expect(
        entries.every(entry =>
          world.forestContext.canPlant(entry.x, entry.z, 0.75)
        )
      ).toBe(true);
      expect(
        entries.filter(
          entry => Math.abs(entry.x) < 8 && entry.z < -2 && entry.z > -20
        ).length
      ).toBeGreaterThan(8);
      world.geometries.forEach(value => value.dispose());
      world.materials.forEach(value => value.dispose());
    });
    it("ships real branch and alpha-leaf mesh prototypes under a bounded byte budget", () => {
      const bytes = readFileSync(
        new URL(
          `../../../public/flight/forest/forest-${lowPower ? "low" : "standard"}.glb`,
          import.meta.url
        )
      );
      expect(bytes.subarray(0, 4).toString()).toBe("glTF");
      expect(bytes.length).toBeLessThan(lowPower ? 180000 : 800000);
      const gltf = JSON.parse(
        bytes.subarray(20, 20 + bytes.readUInt32LE(12)).toString()
      );
      const names = gltf.nodes.map((node: { name: string }) => node.name);
      for (const species of ["ash", "oak", "pine"])
        for (const kind of ["branches", "leaves"])
          expect(names).toContain(`${species}-${kind}`);
      expect(gltf.meshes).toHaveLength(6);
      expect(
        gltf.accessors.every((entry: { count: number }) => entry.count < 65536)
      ).toBe(true);
    });
  });
}
it("retains low-power foliage coverage in the actual GLB-loader/material path", async () => {
  const bytes = readFileSync(
    new URL("../../../public/flight/forest/forest-low.glb", import.meta.url)
  );
  const request = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValue(new Response(new Uint8Array(bytes)));
  const atlas = vi
    .spyOn(THREE.TextureLoader.prototype, "load")
    .mockImplementation(() => new THREE.Texture());
  try {
    const forest = await createFlightForest(
      true,
      () => 0,
      new AbortController().signal
    );
    const leaves = forest.group.children.filter(mesh =>
      mesh.name.includes("leaves")
    ) as THREE.InstancedMesh[];
    expect(leaves).toHaveLength(3);
    for (const mesh of leaves)
      expect(
        (mesh.material as THREE.MeshStandardMaterial).alphaTest
      ).toBeLessThanOrEqual(0.16);
    forest.group.children.forEach(mesh =>
      (mesh as THREE.InstancedMesh).dispose()
    );
    forest.geometries.forEach(value => value.dispose());
    forest.materials.forEach(value => value.dispose());
    forest.textures.forEach(value => value.dispose());
  } finally {
    request.mockRestore();
    atlas.mockRestore();
  }
});
it("keeps foliage/material license and photographic terrain assets local", () => {
  const license = readFileSync(
    new URL("../../../public/flight/EZ-TREE-LICENSE.txt", import.meta.url),
    "utf8"
  );
  expect(license).toContain("MIT License");
  for (const file of [
    "ground-color.webp",
    "ground-normal.webp",
    "ground-roughness.webp",
  ]) {
    const bytes = readFileSync(
      new URL(`../../../public/flight/terrain/${file}`, import.meta.url)
    );
    expect(bytes.subarray(8, 12).toString()).toBe("WEBP");
    expect(bytes.length).toBeLessThan(500000);
  }
});
