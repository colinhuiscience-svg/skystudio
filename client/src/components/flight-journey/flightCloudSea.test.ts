import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { createFlightCloudSea } from "./flightCloudSea";
const makeMaps = (loaded = true) =>
  Array.from(
    { length: 3 },
    () =>
      new THREE.Texture(
        loaded ? ({ width: 768, height: 432 } as any) : undefined
      )
  );
const makeCamera = () => {
  const camera = new THREE.PerspectiveCamera(38, 1.8, 0.1, 100);
  camera.position.set(6, 3, 8);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld(true);
  return camera;
};

describe("photographic cloud sea", () => {
  it("bounds standard, mobile and software layers with real shared alpha textures", () => {
    for (const [lowPower, mobile, count] of [
      [false, false, 8],
      [false, true, 6],
      [true, false, 4],
    ] as const) {
      const maps = makeMaps();
      const sea = createFlightCloudSea(maps, lowPower, mobile);
      expect(sea.group.children).toHaveLength(count);
      expect(sea.materials).toHaveLength(count);
      for (const material of sea.materials) {
        expect(maps).toContain(material.map);
        expect(material.transparent).toBe(true);
        expect(material.depthWrite).toBe(false);
      }
    }
  });
  it("does not show untextured rectangles before cloud maps load", () => {
    const sea = createFlightCloudSea(makeMaps(false), true, false);
    sea.update(makeCamera(), 2, 1);
    expect(sea.group.children.every(child => !child.visible)).toBe(true);
  });
  it("holds the cloud sea during long pricing and FAQ reading", () => {
    const sea = createFlightCloudSea(makeMaps(), false, false);
    const camera = makeCamera();
    sea.update(camera, 6);
    const held = sea.group.children.map(child => child.position.toArray());
    sea.update(camera, 8);
    expect(sea.group.children.map(child => child.position.toArray())).toEqual(
      held
    );
    const lens = sea.group.getObjectByName("sky-cloud-lens")!;
    expect(lens.visible).toBe(false);
  });
  it("reverses exactly and keeps cloud positions independent of idle time", () => {
    const sea = createFlightCloudSea(makeMaps(), true, false);
    const camera = makeCamera();
    sea.update(camera, 2);
    const first = sea.group.children.map(child => child.position.toArray());
    sea.update(camera, 4);
    sea.update(camera, 2);
    expect(sea.group.children.map(child => child.position.toArray())).toEqual(
      first
    );
  });
  it("makes the lens cloud finite and clears it at rest, including invalid cover", () => {
    const sea = createFlightCloudSea(makeMaps(), true, false);
    const camera = makeCamera();
    const lens = sea.group.getObjectByName("sky-cloud-lens") as THREE.Sprite;
    sea.update(camera, 2, 1);
    expect(lens.visible).toBe(true);
    expect(lens.material.opacity).toBeCloseTo(0.65);
    expect(lens.position.distanceTo(camera.position)).toBeCloseTo(1.5);
    expect(lens.scale.toArray().every(Number.isFinite)).toBe(true);
    for (const cover of [0, -1, NaN]) {
      sea.update(camera, NaN, cover);
      expect(lens.visible).toBe(false);
      expect(lens.material.opacity).toBe(0);
      expect(
        sea.group.children.every(child =>
          child.position.toArray().every(Number.isFinite)
        )
      ).toBe(true);
    }
  });
});
