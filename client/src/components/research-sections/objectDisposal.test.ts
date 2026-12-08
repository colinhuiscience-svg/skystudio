import { describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import { disposeObject } from "./loadedObjects";
import { createMechanicalObject } from "./mechanicalObjects";
describe("Owned 3D cache resource cleanup", () => {
  it("disposes every actual instanced mesh in the detailed coins assembly", () => {
    const object = createMechanicalObject("coins");
    const instances: THREE.InstancedMesh[] = [];
    object.root.traverse(node => {
      if ((node as THREE.InstancedMesh).isInstancedMesh)
        instances.push(node as THREE.InstancedMesh);
    });
    expect(instances.length).toBeGreaterThanOrEqual(10);
    const cleanup = instances.map(mesh => vi.spyOn(mesh, "dispose"));
    disposeObject(object.root);
    cleanup.forEach(spy => expect(spy).toHaveBeenCalledTimes(1));
  });
  it("closes a shared owned bitmap exactly once without closing ordinary texture data", () => {
    const bitmap = { width: 16, height: 16, close: vi.fn() };
    const textureA = new THREE.Texture(),
      textureB = new THREE.Texture();
    textureA.image = bitmap;
    textureB.image = bitmap;
    const data = new THREE.DataTexture(new Uint8Array(4), 1, 1);
    const root = new THREE.Group();
    root.add(
      new THREE.Mesh(
        new THREE.BoxGeometry(),
        new THREE.MeshStandardMaterial({ map: textureA, normalMap: data })
      ),
      new THREE.Mesh(
        new THREE.BoxGeometry(),
        new THREE.MeshStandardMaterial({ map: textureB })
      )
    );
    const textureCleanup = vi.spyOn(textureA, "dispose"),
      dataCleanup = vi.spyOn(data, "dispose");
    disposeObject(root);
    expect(bitmap.close).toHaveBeenCalledTimes(1);
    expect(textureCleanup).toHaveBeenCalledTimes(1);
    expect(dataCleanup).toHaveBeenCalledTimes(1);
  });
});
