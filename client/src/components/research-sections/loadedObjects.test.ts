import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import type { GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import {
  createLoadedObject,
  disposeObject,
  normalizeObject,
} from "./loadedObjects";
import { RESEARCH_SUBJECTS } from "./sectionMotion";
function fakeModel() {
  const scene = new THREE.Group();
  const mesh = new THREE.Mesh(
    new THREE.BoxGeometry(2, 1, 3),
    new THREE.MeshStandardMaterial({ color: 0xc0c7ca })
  );
  scene.add(mesh);
  return {
    scene,
    scenes: [scene],
    animations: [],
    cameras: [],
    asset: { version: "2.0" },
    parser: null,
    userData: {},
  } as unknown as GLTF;
}
describe("Loaded research objects", () => {
  it.each(RESEARCH_SUBJECTS.filter(item => item.asset))(
    "contains the actual self-contained detailed $subject GLB",
    spec => {
      const bytes = readFileSync(
        new URL(`../../../public/${spec.asset}`, import.meta.url)
      );
      expect(bytes.toString("ascii", 0, 4)).toBe("glTF");
      expect(bytes.readUInt32LE(4)).toBe(2);
      expect(bytes.readUInt32LE(8)).toBe(bytes.length);
      const json = JSON.parse(
        bytes.toString("utf8", 20, 20 + bytes.readUInt32LE(12))
      );
      expect(json.meshes.length).toBeGreaterThan(10);
      expect(json.materials.length).toBeGreaterThan(8);
      expect(json.images.length).toBeGreaterThan(0);
      expect(json.buffers.every((buffer: any) => !buffer.uri)).toBe(true);
    }
  );
  it("normalizes actual geometry once, not on each scroll frame", () => {
    const model = fakeModel();
    const object = createLoadedObject("rover", model);
    object.root.updateMatrixWorld(true);
    const before = object.root.children[0].scale.clone();
    const bounds = new THREE.Box3()
      .setFromObject(object.root)
      .getSize(new THREE.Vector3());
    expect(Math.max(bounds.x, bounds.y, bounds.z)).toBeCloseTo(4.8);
    object.animate(0, 0);
    object.animate(1, 100);
    expect(object.root.children[0].scale).toEqual(before);
    disposeObject(object.root);
    expect(() => normalizeObject(new THREE.Group())).toThrow(
      "Empty research object"
    );
  });
  it("moves real rover joint rest transforms reversibly and ignores constant pose-only clips", () => {
    const model = fakeModel();
    const head = new THREE.Group();
    head.name = "head";
    head.rotation.y = 0.2;
    const arm = new THREE.Group();
    arm.name = "arm003";
    arm.rotation.z = 0.15;
    model.scene.add(head, arm);
    const object = createLoadedObject("rover", model);
    object.animate(0.42, 0);
    expect(head.rotation.y).toBeCloseTo(0.2);
    expect(arm.rotation.z).toBeCloseTo(0.15);
    object.animate(1, 0);
    expect(head.rotation.y).toBeGreaterThan(0.2);
    expect(arm.rotation.z).toBeGreaterThan(0.15);
    object.animate(0.42, 0);
    expect(head.rotation.y).toBeCloseTo(0.2);
    expect(arm.rotation.z).toBeCloseTo(0.15);
    object.animate(NaN, 0);
    expect(Number.isFinite(head.rotation.y)).toBe(true);
    disposeObject(object.root);
  });
  it("deduplicates disposal of shared geometries, materials and embedded textures", () => {
    const root = new THREE.Group();
    const geometry = new THREE.BoxGeometry(),
      texture = new THREE.Texture(),
      material = new THREE.MeshStandardMaterial({ map: texture });
    root.add(
      new THREE.Mesh(geometry, material),
      new THREE.Mesh(geometry, material)
    );
    const geometryDispose = vi.spyOn(geometry, "dispose"),
      materialDispose = vi.spyOn(material, "dispose"),
      textureDispose = vi.spyOn(texture, "dispose");
    disposeObject(root);
    expect(geometryDispose).toHaveBeenCalledTimes(1);
    expect(materialDispose).toHaveBeenCalledTimes(1);
    expect(textureDispose).toHaveBeenCalledTimes(1);
  });
});
