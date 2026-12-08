import * as THREE from "three";
import { describe, expect, it, vi } from "vitest";
import {
  createFlightLandscape,
  type FlightWorldResources,
} from "./flightLandscape";

type World = ReturnType<typeof createFlightLandscape>;
const dispose = (world: FlightWorldResources) => {
  world.textures.forEach(t => t.dispose());
  world.materials.forEach(m => m.dispose());
  world.geometries.forEach(g => g.dispose());
};
const inside = (x: number, z: number, world: World) =>
  Math.abs(x) <= world.layout.runway.halfWidth + 1e-5 &&
  z >= world.layout.runway.minZ - 1e-5 &&
  z <= world.layout.runway.maxZ + 1e-5;
const signature = (world: World) => {
  const result: number[] = [];
  world.group.traverse(object => {
    if (object instanceof THREE.Mesh) {
      const attribute = object.geometry.getAttribute("position");
      // Full geometry comparison, not just a copy of the layout descriptor.
      result.push(...Array.from(attribute.array as ArrayLike<number>));
    }
  });
  return result;
};

describe("coherent flight valley geometry", () => {
  it.each([false, true])(
    "has finite terrain, photographic-ready UVs and a truly level clear runway (lowPower=%s)",
    lowPower => {
      const world = createFlightLandscape(lowPower);
      try {
        const terrain = world.group.getObjectByName(
          "continuous-rolling-terrain"
        ) as THREE.Mesh;
        expect(terrain).toBeInstanceOf(THREE.Mesh);
        const positions = terrain.geometry.getAttribute("position");
        const normals = terrain.geometry.getAttribute("normal");
        const uvs = terrain.geometry.getAttribute("uv");
        const elevations: number[] = [];
        let clearingVertices = 0;
        for (let i = 0; i < positions.count; i++) {
          const x = positions.getX(i),
            y = positions.getY(i),
            z = positions.getZ(i);
          expect([x, y, z, normals.getY(i)].every(Number.isFinite)).toBe(true);
          expect(normals.getY(i)).toBeGreaterThan(0);
          elevations.push(y);
          if (inside(x, z, world)) {
            expect(y).toBe(0);
            clearingVertices++;
          }
        }
        expect(clearingVertices).toBeGreaterThan(40);
        expect(Math.max(...elevations)).toBeGreaterThan(6);
        expect(Math.min(...elevations)).toBeLessThan(0);
        expect(Math.max(...Array.from(uvs.array))).toBeGreaterThan(15);
        for (let x = -2.6; x <= 2.6; x += 0.2)
          for (let z = -12; z <= 12; z += 0.5) {
            expect(world.terrainY(x, z)).toBe(0);
            expect(world.forestContext.canPlant(x, z)).toBe(false);
          }
        // Test real geometry, not just the placement descriptor: no props in clearing.
        world.group.traverse(object => {
          if (!(object instanceof THREE.Mesh) || object === terrain) return;
          const p = object.geometry.getAttribute("position");
          for (let i = 0; i < p.count; i++)
            expect(inside(p.getX(i), p.getZ(i), world)).toBe(false);
        });
        for (let x = -38; x <= 38; x += 2)
          for (let z = -48; z <= 36; z += 2) {
            expect(Number.isFinite(world.terrainY(x, z))).toBe(true);
          }
      } finally {
        dispose(world);
      }
    }
  );

  it("has real non-grid architecture, varied roof forms, annexes and near-camera villages", () => {
    const world = createFlightLandscape(false);
    try {
      const houses = world.layout.houses;
      expect(houses.length).toBeGreaterThanOrEqual(40);
      expect(new Set(houses.map(h => h.roof))).toEqual(
        new Set(["gable", "hip", "flat"])
      );
      expect(new Set(houses.map(h => h.wallPalette)).size).toBe(5);
      expect(new Set(houses.map(h => h.roofPalette)).size).toBe(4);
      expect(new Set(houses.map(h => h.cluster)).size).toBe(4);
      expect(houses.filter(h => h.annex).length).toBeGreaterThan(12);
      expect(houses.filter(h => !h.annex).length).toBeGreaterThan(10);
      expect(
        houses.filter(h => Math.hypot(h.x, h.z) < 9).length
      ).toBeGreaterThanOrEqual(5);
      // Neither axis falls on repeating rows; orientation and footprints vary too.
      expect(new Set(houses.map(h => h.x.toFixed(2))).size).toBeGreaterThan(
        houses.length * 0.9
      );
      expect(new Set(houses.map(h => h.z.toFixed(2))).size).toBeGreaterThan(
        houses.length * 0.9
      );
      expect(
        new Set(houses.map(h => h.rotation.toFixed(2))).size
      ).toBeGreaterThan(30);
      expect(
        new Set(houses.map(h => `${h.width.toFixed(2)}:${h.depth.toFixed(2)}`))
          .size
      ).toBeGreaterThan(40);
      for (const h of houses) {
        expect(world.terrainY(h.x, h.z)).toBeCloseTo(h.y, 8);
        expect(h.width * (h.annex ? 1.22 : 1)).toBeLessThan(1.7);
        expect(h.height + h.width * 0.32 + 0.25).toBeLessThan(1.7);
        expect(inside(h.x, h.z, world)).toBe(false);
        expect(world.forestContext.canPlant(h.x, h.z)).toBe(false);
        for (const other of houses) {
          if (h === other) continue;
          expect(Math.hypot(h.x - other.x, h.z - other.z)).toBeGreaterThan(
            h.radius + other.radius + 0.34
          );
        }
      }
      const names = world.group.children.map(o => o.name);
      expect(names).toContain("merged-doors-fascia-and-timber");
      expect(names).toContain("merged-window-and-door-frames");
      expect(names).toContain("merged-recessed-window-glass");
      expect(names).toContain("merged-stone-foundations-and-chimneys");
      const roofMeshes = world.group.children.filter(o =>
        o.name.startsWith("merged-slate-clay-zinc")
      ) as THREE.Mesh[];
      expect(roofMeshes.length).toBe(4);
      // Pitched roof faces exist in the actual merged positions/normals.
      let pitchedFaces = 0;
      for (const mesh of roofMeshes) {
        const n = mesh.geometry.getAttribute("normal");
        for (let i = 0; i < n.count; i += 3)
          if (n.getY(i) > 0.3 && n.getY(i) < 0.95) pitchedFaces++;
      }
      expect(pitchedFaces).toBeGreaterThan(100);
    } finally {
      dispose(world);
    }
  });

  it("conforms winding roads to the terrain and connects a lake with its carved outlet", () => {
    const world = createFlightLandscape(false);
    try {
      for (const road of world.layout.roads) {
        expect(road.points.length).toBe(161);
        const xs = road.points.map(p => p.x),
          zs = road.points.map(p => p.z),
          ys = road.points.map(p => p.y);
        expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(3);
        expect(Math.max(...zs) - Math.min(...zs)).toBeGreaterThan(1.5);
        expect(Math.max(...ys) - Math.min(...ys)).toBeGreaterThan(0.1);
        road.points.forEach(p => {
          expect(p.y).toBeCloseTo(world.terrainY(p.x, p.z), 8);
          expect(inside(p.x, p.z, world)).toBe(false);
          expect(world.forestContext.canPlant(p.x, p.z)).toBe(false);
        });
      }
      const lake = world.layout.lake;
      expect(world.terrainY(lake.x, lake.z)).toBeLessThan(lake.level - 0.5);
      expect(world.forestContext.canPlant(lake.x, lake.z)).toBe(false);
      for (const p of world.layout.river) {
        expect(world.terrainY(p.x, p.z)).toBeLessThan(lake.level);
        expect(world.forestContext.canPlant(p.x, p.z)).toBe(false);
      }
      for (const name of [
        "merged-weathered-asphalt",
        "merged-gravel-road-shoulders",
        "merged-lake-and-outlet",
        "merged-lake-gravel-and-reeds-bank",
      ]) {
        const mesh = world.group.getObjectByName(name) as THREE.Mesh;
        expect(mesh).toBeInstanceOf(THREE.Mesh);
        const normals = mesh.geometry.getAttribute("normal");
        for (let i = 0; i < normals.count; i++)
          expect(normals.getY(i)).toBeGreaterThan(0);
      }
    } finally {
      dispose(world);
    }
  });

  it("is deterministic in actual geometry and preserves layout across hardware classes", () => {
    const a = createFlightLandscape(false, { seed: 420 });
    const b = createFlightLandscape(false, { seed: 420 });
    const mobile = createFlightLandscape(true, { seed: 420 });
    const different = createFlightLandscape(false, { seed: 421 });
    try {
      expect(a.layout).toEqual(b.layout);
      expect(signature(a)).toEqual(signature(b));
      expect(a.layout.houses).toEqual(mobile.layout.houses);
      expect(a.layout.roads).toEqual(mobile.layout.roads);
      expect(a.layout.houses).not.toEqual(different.layout.houses);
      expect(a.terrainY(-31, -37)).not.toBe(different.terrainY(-31, -37));
      expect(a.forestContext.maxTreeHeight).toBe(2.5);
      expect(a.forestContext.canPlant(NaN, 0)).toBe(false);
    } finally {
      [a, b, mobile, different].forEach(dispose);
    }
  });

  it.each([false, true])(
    "stays within the pre-forest triangle/draw/resource budget (lowPower=%s)",
    lowPower => {
      for (const seed of [0x534b59, 0, 1, 99]) {
        const world = createFlightLandscape(lowPower, { seed });
        try {
          let triangles = 0,
            draws = 0;
          world.group.traverse(object => {
            if (!(object instanceof THREE.Mesh)) return;
            const g = object.geometry;
            triangles +=
              (g.index?.count ?? g.getAttribute("position").count) / 3;
            draws++;
            expect(world.geometries.has(g)).toBe(true);
            const materials = Array.isArray(object.material)
              ? object.material
              : [object.material];
            materials.forEach(m => expect(world.materials.has(m)).toBe(true));
            const positions = g.getAttribute("position");
            expect(Array.from(positions.array).every(Number.isFinite)).toBe(
              true
            );
          });
          expect(triangles).toBe(world.stats.baseTriangles);
          expect(draws).toBe(world.stats.baseDrawCalls);
          expect(triangles).toBeLessThan(lowPower ? 20000 : 70000);
          expect(draws).toBeLessThanOrEqual(24);
          expect(world.geometries.size).toBeLessThanOrEqual(24);
          expect(world.materials.size).toBeLessThanOrEqual(24);
          expect(world.textures.size).toBe(0);
        } finally {
          dispose(world);
        }
      }
    }
  );

  it("uses passed photographic maps directly, owns them for disposal, and never loads asynchronously", () => {
    const load = vi.spyOn(THREE.TextureLoader.prototype, "load");
    const groundMaps = {
      color: new THREE.Texture(),
      normal: new THREE.Texture(),
      roughness: new THREE.Texture(),
    };
    const world = createFlightLandscape(false, { groundMaps });
    const disposed = vi.fn();
    Object.values(groundMaps).forEach(t =>
      t.addEventListener("dispose", disposed)
    );
    try {
      const terrain = world.group.getObjectByName(
        "continuous-rolling-terrain"
      ) as THREE.Mesh;
      const material = terrain.material as THREE.MeshStandardMaterial;
      expect(material.map).toBe(groundMaps.color);
      expect(material.normalMap).toBe(groundMaps.normal);
      expect(material.roughnessMap).toBe(groundMaps.roughness);
      expect(material.normalScale.x).toBeLessThan(0.35);
      expect(groundMaps.color.colorSpace).toBe(THREE.SRGBColorSpace);
      expect(groundMaps.normal.colorSpace).toBe(THREE.NoColorSpace);
      expect(groundMaps.roughness.colorSpace).toBe(THREE.NoColorSpace);
      expect(groundMaps.color.wrapS).toBe(THREE.RepeatWrapping);
      expect(world.textures.size).toBe(3);
      expect(load).not.toHaveBeenCalled();
    } finally {
      dispose(world);
      load.mockRestore();
    }
    expect(disposed).toHaveBeenCalledTimes(3);
  });

  it("adopts a synchronous proven-forest provider and tracks all provider resources", () => {
    const forestGroup = new THREE.Group();
    const g = new THREE.BoxGeometry(0.1, 0.4, 0.1);
    const t = new THREE.Texture();
    const m = new THREE.MeshStandardMaterial({ map: t });
    forestGroup.add(new THREE.Mesh(g, m));
    const provider = vi.fn((_lowPower, context) => {
      expect(context.canPlant(0, 0)).toBe(false);
      expect(context.terrainY(0, 0)).toBe(0);
      expect(context.maxTreeHeight).toBe(2.5);
      return {
        group: forestGroup,
        geometries: new Set([g]),
        materials: new Set([m]),
        textures: new Set([t]),
      };
    });
    const world = createFlightLandscape(true, { forestProvider: provider });
    try {
      expect(provider).toHaveBeenCalledTimes(1);
      expect(provider.mock.calls[0][0]).toBe(true);
      expect(forestGroup.parent).toBe(world.group);
      expect(world.geometries.has(g)).toBe(true);
      expect(world.materials.has(m)).toBe(true);
      expect(world.textures.has(t)).toBe(true);
      expect(world.stats.baseDrawCalls).toBeLessThan(
        world.group.children.length
      );
    } finally {
      dispose(world);
    }
  });
});
