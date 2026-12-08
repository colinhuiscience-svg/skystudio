import { describe, expect, it } from "vitest";
import * as THREE from "three";
import {
  createMechanicalObject,
  type MechanicalSubject,
} from "./mechanicalObjects";

const subjects: MechanicalSubject[] = ["book", "microscope", "coins", "bell"];

function inspect(root: THREE.Group) {
  const meshes: THREE.Mesh[] = [];
  const materials = new Set<THREE.Material>();
  const geometries = new Set<THREE.BufferGeometry>();
  const textures = new Set<THREE.Texture>();
  let instances = 0;
  let triangles = 0;
  let drawCalls = 0;
  root.traverse(node => {
    if (!(node instanceof THREE.Mesh)) return;
    meshes.push(node);
    geometries.add(node.geometry);
    const instanceCount = node instanceof THREE.InstancedMesh ? node.count : 1;
    instances += instanceCount;
    triangles +=
      ((node.geometry.index?.count ??
        node.geometry.getAttribute("position").count) /
        3) *
      instanceCount;
    drawCalls += Array.isArray(node.material) ? node.geometry.groups.length : 1;
    const nodeMaterials = Array.isArray(node.material)
      ? node.material
      : [node.material];
    nodeMaterials.forEach(material => {
      materials.add(material);
      Object.values(material).forEach(value => {
        if (value instanceof THREE.Texture) textures.add(value);
      });
    });
  });
  return {
    meshes,
    materials,
    geometries,
    textures,
    instances,
    triangles,
    drawCalls,
  };
}

function snapshot(root: THREE.Group): number[] {
  const result: number[] = [];
  root.updateMatrixWorld(true);
  root.traverse(node =>
    result.push(
      ...node.position.toArray(),
      ...node.quaternion.toArray(),
      ...node.scale.toArray(),
      ...node.matrixWorld.elements
    )
  );
  return result;
}

function dispose(root: THREE.Group) {
  const resources = inspect(root);
  resources.textures.forEach(texture => texture.dispose());
  resources.materials.forEach(material => material.dispose());
  resources.geometries.forEach(geometry => geometry.dispose());
}

function named(root: THREE.Group, name: string): THREE.Object3D {
  const node = root.getObjectByName(name);
  expect(node, `Expected manufactured component ${name}`).toBeDefined();
  return node!;
}

describe("procedural manufactured research objects", () => {
  it.each(subjects)(
    "constructs a real %s group without a document or renderer",
    subject => {
      expect(typeof document).toBe("undefined");
      const { root } = createMechanicalObject(subject);
      expect(root).toBeInstanceOf(THREE.Group);
      expect(root.userData.subject).toBe(subject);
      const {
        meshes,
        materials,
        geometries,
        instances,
        drawCalls,
        triangles,
        textures,
      } = inspect(root);
      const minimumMeshes = { book: 45, microscope: 60, coins: 55, bell: 18 };
      expect(meshes.length).toBeGreaterThanOrEqual(minimumMeshes[subject]);
      expect(materials.size).toBeGreaterThanOrEqual(
        subject === "bell" || subject === "coins" ? 5 : 6
      );
      expect(geometries.size).toBeGreaterThanOrEqual(
        subject === "book" ? 12 : 16
      );
      expect(drawCalls).toBeLessThan(160);
      expect(triangles).toBeLessThan(220_000);
      expect(instances).toBeGreaterThan(subject === "bell" ? 15 : 65);
      expect(textures.size).toBeGreaterThanOrEqual(1);
      expect(
        meshes.some(
          node =>
            node.geometry instanceof THREE.LatheGeometry ||
            node.name === "rounded-cloth-spine"
        )
      ).toBe(true);
      materials.forEach(material => {
        expect(material).toBeInstanceOf(THREE.MeshStandardMaterial);
        const pbr = material as THREE.MeshPhysicalMaterial;
        expect(Number.isFinite(pbr.roughness)).toBe(true);
        expect(pbr.roughness).toBeGreaterThan(0);
        // Only real optical glass uses transmission/transparent rendering.
        if (pbr.transparent || pbr.transmission > 0) {
          expect(pbr).toBeInstanceOf(THREE.MeshPhysicalMaterial);
          expect(pbr.name).toMatch(/glass/);
          expect(pbr.transmission).toBeGreaterThan(0.85);
          expect(pbr.ior).toBeGreaterThan(1.4);
        } else {
          expect(pbr.opacity).toBe(1);
          expect(pbr.transparent).toBe(false);
        }
      });
      geometries.forEach(geometry => {
        const position = geometry.getAttribute("position");
        const normal = geometry.getAttribute("normal");
        expect(position.count).toBeGreaterThan(0);
        expect(normal.count).toBe(position.count);
        expect(Array.from(position.array).every(Number.isFinite)).toBe(true);
        expect(Array.from(normal.array).every(Number.isFinite)).toBe(true);
      });
      dispose(root);
    }
  );

  it.each(subjects)(
    "keeps %s finite, bounded, reversible and free from root zoom/spin",
    subject => {
      const { root, animate } = createMechanicalObject(subject);
      const rootTransform = [
        ...root.position.toArray(),
        ...root.quaternion.toArray(),
        ...root.scale.toArray(),
      ];
      const progressSamples = [
        0,
        0.2,
        0.5,
        0.75,
        1,
        0.75,
        0.2,
        0,
        -2,
        5,
        NaN,
        Infinity,
        -Infinity,
      ];
      for (const progress of progressSamples) {
        for (const seconds of [0, 17.5, -20, NaN, Infinity, -Infinity]) {
          animate(progress, seconds);
          expect(snapshot(root).every(Number.isFinite)).toBe(true);
          expect([
            ...root.position.toArray(),
            ...root.quaternion.toArray(),
            ...root.scale.toArray(),
          ]).toEqual(rootTransform);
          const bounds = new THREE.Box3().setFromObject(root, true);
          const size = bounds.getSize(new THREE.Vector3());
          const center = bounds.getCenter(new THREE.Vector3());
          expect(Math.max(size.x, size.y, size.z)).toBeLessThan(4.8);
          expect(center.length()).toBeLessThan(0.9);
        }
      }
      animate(0.37, 1);
      const target = snapshot(root);
      animate(1, 900);
      animate(0.37, 3);
      expect(snapshot(root)).toEqual(target);
      animate(0.37, 20_000);
      expect(snapshot(root)).toEqual(target); // No idle whole-object spin or breathing.
      animate(0, 0);
      const start = snapshot(root);
      animate(-99, NaN);
      expect(snapshot(root)).toEqual(start);
      animate(NaN, NaN);
      expect(snapshot(root)).toEqual(start);
      animate(1, 0);
      const end = snapshot(root);
      animate(Infinity, Infinity);
      expect(snapshot(root)).toEqual(end);
      animate(0, 0);
      expect(snapshot(root)).toEqual(start);
      dispose(root);
    }
  );

  it("has separate curved page leaves, sewn signatures, bookmarks and hinged covers", () => {
    const { root, animate } = createMechanicalObject("book");
    const resources = inspect(root);
    expect(
      resources.meshes.filter(node => node.name === "individual-paper-leaf")
    ).toHaveLength(36);
    expect(
      resources.meshes.filter(
        node => node.name === "research-ink-columns-and-plot"
      )
    ).toHaveLength(2);
    named(root, "twenty-four-stitched-signature-loops");
    named(root, "woven-headband-thread-ribs");
    named(root, "silk-bookmark");
    named(root, "gold-bookmark");
    const cover = named(root, "left-cover-hinge");
    const page = named(root, "left-page-hinge-17");
    animate(0, 0);
    const coverAngle = cover.rotation.z;
    const leafAngle = page.rotation.z;
    animate(1, 0);
    expect(Math.abs(cover.rotation.z)).toBeLessThan(Math.abs(coverAngle));
    expect(Math.abs(page.rotation.z)).toBeLessThan(Math.abs(leafAngle));
    expect(cover.rotation.z).toBeCloseTo(-0.04, 8);
    const leaf = resources.meshes.find(
      node => node.name === "individual-paper-leaf"
    )!;
    leaf.geometry.computeBoundingBox();
    expect(
      leaf.geometry.boundingBox!.getSize(new THREE.Vector3()).y
    ).toBeGreaterThan(0.09);
    expect(
      resources.textures.has(
        (
          named(root, "cloth-covered-board") as THREE.Mesh<
            THREE.BufferGeometry,
            THREE.MeshPhysicalMaterial
          >
        ).material.bumpMap!
      )
    ).toBe(true);
    dispose(root);
  });

  it("indexes three cylindrical microscope objectives and adjusts focus without moving the stage", () => {
    const { root, animate } = createMechanicalObject("microscope");
    for (let i = 0; i < 3; i++) named(root, `objective-barrel-${i}`);
    [
      "cast-metal-horseshoe-base",
      "curved-cast-support-arm",
      "rubber-eyecup",
      "glass-specimen-slide",
      "glass-cover-slip",
      "substage-condenser",
      "illuminator-frosted-lens",
      "machined-focus-rack-teeth",
    ].forEach(name => named(root, name));
    const turret = named(root, "objective-turret");
    const carriage = named(root, "focus-carriage");
    const knob = named(root, "left-focus-knob");
    const stage = named(root, "apertured-specimen-stage");
    const stageHome = stage.position.clone();
    animate(0, 0);
    const carriageHome = carriage.position.y;
    const knobHome = knob.quaternion.clone();
    animate(1, 0);
    expect(turret.rotation.y).toBeCloseTo((Math.PI * 2) / 3, 8);
    expect(carriageHome - carriage.position.y).toBeCloseTo(0.085, 8);
    expect(knob.quaternion.equals(knobHome)).toBe(false);
    expect(stage.position.equals(stageHome)).toBe(true);
    const knurls = inspect(root).meshes.filter(node =>
      /knurl-ribs/.test(node.name)
    );
    expect(knurls).toHaveLength(4);
    expect(
      knurls.every(
        node => node instanceof THREE.InstancedMesh && node.count >= 32
      )
    ).toBe(true);
    const stageGeometry = (stage as THREE.Mesh).geometry;
    expect(stageGeometry).toBeInstanceOf(THREE.ExtrudeGeometry);
    expect(
      (stageGeometry as THREE.ExtrudeGeometry).parameters.shapes
    ).toBeInstanceOf(THREE.Shape);
    expect(
      (
        (stageGeometry as THREE.ExtrudeGeometry).parameters
          .shapes as THREE.Shape
      ).holes
    ).toHaveLength(1);
    for (const [progress, selected] of [
      [0, 0],
      [1, 2],
    ]) {
      animate(progress, 0);
      root.updateMatrixWorld(true);
      const objective = named(root, `objective-barrel-${selected}`);
      const frontLens = named(objective as THREE.Group, "objective-front-lens");
      const lensCenter = frontLens.getWorldPosition(new THREE.Vector3());
      const aperture = stage.getWorldPosition(new THREE.Vector3());
      expect(
        Math.hypot(lensCenter.x - aperture.x, lensCenter.z - aperture.z)
      ).toBeLessThan(0.05);
      const barrel = named(
        objective as THREE.Group,
        "objective-machined-barrel"
      ) as THREE.Mesh;
      const positions = barrel.geometry.getAttribute("position");
      const normals = barrel.geometry.getAttribute("normal");
      let outward = 0;
      for (let i = 0; i < positions.count; i++) {
        if (Math.hypot(positions.getX(i), positions.getZ(i)) > 0.12) {
          outward +=
            positions.getX(i) * normals.getX(i) +
            positions.getZ(i) * normals.getZ(i);
        }
      }
      expect(outward).toBeGreaterThan(1);
    }
    dispose(root);
  });

  it("separates five milled coins with geometric embossed monograms and opaque enamel", () => {
    const { root, animate } = createMechanicalObject("coins");
    const resources = inspect(root);
    expect(root.children.filter(node => /^coin-/.test(node.name))).toHaveLength(
      5
    );
    const reeds = resources.meshes.filter(
      node => node.name === "144-fine-milled-edge-reeds"
    );
    expect(reeds).toHaveLength(5);
    expect(
      reeds.every(
        node => node instanceof THREE.InstancedMesh && node.count === 144
      )
    ).toBe(true);
    expect(
      resources.meshes.filter(node =>
        /^embossed-[SKY]-monogram/.test(node.name)
      )
    ).toHaveLength(5);
    const enamel = [...resources.materials].find(
      material => material.name === "opaque-blue-vitreous-enamel"
    ) as THREE.MeshPhysicalMaterial;
    expect(enamel.clearcoat).toBe(1);
    expect(enamel.transmission).toBe(0);
    expect(enamel.transparent).toBe(false);
    const upper = named(root, "coin-1");
    const lower = named(root, "coin-0");
    animate(0, 0);
    const stackedGap = upper.position.y - lower.position.y;
    const lowerHome = lower.position.clone();
    animate(1, 0);
    expect(upper.position.y - lower.position.y).toBeGreaterThan(
      stackedGap + 0.38
    );
    expect(lower.position.equals(lowerHome)).toBe(true);
    expect(named(root, "coin-4").rotation.x).toBeCloseTo(0.26, 8);
    dispose(root);
  });

  it("uses a hollow lathed bell with bounded bearing-guided plunger travel", () => {
    const { root, animate } = createMechanicalObject("bell");
    const dome = named(root, "hollow-spun-metal-dome") as THREE.Mesh;
    expect(dome.geometry).toBeInstanceOf(THREE.LatheGeometry);
    expect(
      (dome.geometry as THREE.LatheGeometry).parameters.segments
    ).toBeGreaterThanOrEqual(128);
    expect(
      (dome.geometry as THREE.LatheGeometry).parameters.points.length
    ).toBeGreaterThan(80);
    [
      "ten-concentric-spinning-tool-traces",
      "continuous-rubber-foot",
      "plunger-bearing-collar",
      "base-machined-brass-inlay",
    ].forEach(name => named(root, name));
    const plunger = named(root, "bell-plunger");
    animate(0, 0);
    const home = plunger.position.y;
    const domeTransform = dome.matrix.clone();
    animate(1, 0);
    expect(home - plunger.position.y).toBeCloseTo(0.115, 8);
    expect(dome.matrix.equals(domeTransform)).toBe(true);
    animate(0.5, 0);
    expect(plunger.position.y).toBeCloseTo(home - 0.115 / 2, 8);
    dispose(root);
  });

  it.each(subjects)(
    "creates independently disposable %s resources, all discoverable by traversal",
    subject => {
      const a = createMechanicalObject(subject);
      const b = createMechanicalObject(subject);
      const first = inspect(a.root);
      const second = inspect(b.root);
      first.geometries.forEach(resource =>
        expect(second.geometries.has(resource)).toBe(false)
      );
      first.materials.forEach(resource =>
        expect(second.materials.has(resource)).toBe(false)
      );
      first.textures.forEach(resource =>
        expect(second.textures.has(resource)).toBe(false)
      );
      let disposalEvents = 0;
      [...first.geometries, ...first.materials, ...first.textures].forEach(
        resource =>
          resource.addEventListener("dispose", () => {
            disposalEvents++;
          })
      );
      dispose(a.root);
      expect(disposalEvents).toBe(
        first.geometries.size + first.materials.size + first.textures.size
      );
      b.animate(0.5, 0);
      expect(snapshot(b.root).every(Number.isFinite)).toBe(true);
      dispose(b.root);
    }
  );
});
