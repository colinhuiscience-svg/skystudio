import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { subjectPose } from "./sectionMotion";
import { composeObjectPose, objectActionPose } from "./objectActions";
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

// Recognize the manufactured contours, not their mesh names or factory labels.
function glyphContour(glyph: THREE.Mesh) {
  const positions = glyph.geometry.getAttribute("position");
  const points = Array.from({ length: positions.count }, (_, i) =>
    new THREE.Vector3().fromBufferAttribute(positions, i)
  );
  const top = points.filter(point => point.z < -0.23);
  const bottom = points.filter(point => point.z > 0.23);
  const width = (band: THREE.Vector3[]) =>
    Math.max(...band.map(point => point.x)) -
    Math.min(...band.map(point => point.x));
  const center = (band: THREE.Vector3[]) =>
    band
      .reduce((sum, point) => sum.add(point), new THREE.Vector3())
      .divideScalar(band.length);
  const topWidth = width(top);
  const bottomWidth = width(bottom);
  // Y has a narrow lower stem; S has a narrower curved top; K has two wide arms.
  const letter = bottomWidth < 0.2 ? "Y" : topWidth < 0.4 ? "S" : "K";
  if (letter === "Y") {
    expect(topWidth).toBeGreaterThan(0.5);
    expect(bottomWidth).toBeLessThan(0.13);
  } else if (letter === "S") {
    expect(topWidth).toBeGreaterThan(0.3);
    expect(bottomWidth).toBeGreaterThan(0.45);
    // The curved top sits left of the curved bottom: a mirrored S fails this.
    expect(center(top).x).toBeLessThan(center(bottom).x);
  } else {
    expect(topWidth).toBeGreaterThan(0.45);
    expect(bottomWidth).toBeGreaterThan(0.45);
    const middle = points.filter(point => Math.abs(point.z) < 0.15);
    // K's vertical stem is on its left, not a mirrored right-hand stem.
    expect(-Math.min(...middle.map(point => point.x))).toBeGreaterThan(
      Math.max(...middle.map(point => point.x))
    );
  }
  return {
    letter,
    center: new THREE.Box3()
      .setFromPoints(points)
      .getCenter(new THREE.Vector3()),
    top: center(top),
    bottom: center(bottom),
    left: center(points.filter(point => point.x < -0.17)),
    right: center(points.filter(point => point.x > 0.17)),
  };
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

  it.each(subjects)(
    "layers a finite normalized %s click pulse without changing default poses or resources",
    subject => {
      const { root, animate } = createMechanicalObject(subject);
      const initialResources = inspect(root);
      const rootPose = [
        ...root.position.toArray(),
        ...root.quaternion.toArray(),
        ...root.scale.toArray(),
      ];
      for (const progress of [0, 0.37, 1, -2, 4, NaN, Infinity, -Infinity]) {
        animate(progress, 0);
        const baseline = snapshot(root);
        animate(progress, 0, 1);
        const peak = snapshot(root);
        expect(peak).not.toEqual(baseline);
        for (const pulse of [
          0,
          0.25,
          0.5,
          1,
          -2,
          4,
          NaN,
          Infinity,
          -Infinity,
        ]) {
          animate(progress, NaN, pulse);
          const target = snapshot(root);
          expect(target.every(Number.isFinite)).toBe(true);
          expect([
            ...root.position.toArray(),
            ...root.quaternion.toArray(),
            ...root.scale.toArray(),
          ]).toEqual(rootPose);
          const bounds = new THREE.Box3().setFromObject(root, true);
          const size = bounds.getSize(new THREE.Vector3());
          expect(Math.max(size.x, size.y, size.z)).toBeLessThan(4.8);
          expect(bounds.getCenter(new THREE.Vector3()).length()).toBeLessThan(
            0.9
          );
          const normalizedPulse = Number.isFinite(pulse)
            ? Math.min(1, Math.max(0, pulse))
            : 0;
          animate(0.8, Infinity, 0.6);
          animate(progress, -Infinity, normalizedPulse);
          expect(snapshot(root)).toEqual(target);
          if (normalizedPulse === 0) expect(target).toEqual(baseline);
          if (normalizedPulse === 1) expect(target).toEqual(peak);
        }
        animate(progress, 900, 0);
        expect(snapshot(root)).toEqual(baseline);
        animate(progress, 20_000);
        expect(snapshot(root)).toEqual(baseline);
      }
      const finalResources = inspect(root);
      expect(finalResources.meshes).toEqual(initialResources.meshes);
      expect(finalResources.geometries).toEqual(initialResources.geometries);
      expect(finalResources.materials).toEqual(initialResources.materials);
      expect(finalResources.textures).toEqual(initialResources.textures);
      expect(finalResources.instances).toBe(initialResources.instances);
      expect(finalResources.triangles).toBe(initialResources.triangles);
      expect(finalResources.drawCalls).toBe(initialResources.drawCalls);
      dispose(root);
    }
  );

  it.each(subjects)(
    "briefly actuates the manufactured %s mechanism",
    subject => {
      const { root, animate } = createMechanicalObject(subject);
      const names = {
        book: [
          "left-cover-hinge",
          "right-cover-hinge",
          ...Array.from({ length: 18 }, (_, i) => [
            `left-page-hinge-${i}`,
            `right-page-hinge-${i}`,
          ]).flat(),
        ],
        microscope: [
          "objective-turret",
          "focus-carriage",
          "left-focus-knob",
          "right-focus-knob",
        ],
        coins: Array.from({ length: 5 }, (_, i) => `coin-${i}`),
        bell: ["bell-plunger"],
      }[subject];
      const parts = names.map(name => named(root, name));
      const pose = (node: THREE.Object3D) => [
        ...node.position.toArray(),
        ...node.quaternion.toArray(),
      ];
      const fixedNames = {
        book: ["rounded-cloth-spine"],
        microscope: ["apertured-specimen-stage", "cast-metal-horseshoe-base"],
        coins: ["struck-obverse-field", "rolled-coin-edge"],
        bell: [
          "hollow-spun-metal-dome",
          "machined-stepped-base",
          "plunger-bearing-collar",
        ],
      }[subject];
      const fixedParts = fixedNames.map(name => named(root, name));
      animate(0.37, 0);
      const baseline = snapshot(root);
      const resting = parts.map(pose);
      const fixed = fixedParts.map(pose);
      const turretAngle =
        subject === "microscope"
          ? named(root, "objective-turret").rotation.y
          : 0;
      animate(0.37, 0, 1);
      parts.forEach((part, i) => expect(pose(part)).not.toEqual(resting[i]));
      fixedParts.forEach((part, i) => expect(pose(part)).toEqual(fixed[i]));
      if (subject === "microscope") {
        expect(named(root, "objective-turret").rotation.y).toBeGreaterThan(
          turretAngle
        );
        expect(named(root, "focus-carriage").position.y).toBeGreaterThan(
          resting[1][1]
        );
      } else if (subject === "coins") {
        expect(named(root, "coin-1").position.x).toBeLessThan(resting[1][0]);
        expect(named(root, "coin-3").position.x).toBeGreaterThan(resting[3][0]);
        parts.forEach(part =>
          expect(Math.abs(part.rotation.y)).toBeGreaterThan(0.1)
        );
      } else if (subject === "bell") {
        expect(parts[0].position.y).toBeLessThan(resting[0][1]);
        expect(parts[0].position.y).toBeCloseTo(0.949 - 0.115, 8);
      }
      animate(0.37, 0, 0);
      expect(snapshot(root)).toEqual(baseline);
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

  it("reads actual exposed coin glyphs as upright, non-mirrored SKY in homepage projection", () => {
    const { root, animate } = createMechanicalObject("coins");
    const camera = new THREE.OrthographicCamera(-2.5, 2.5, 2.5, -2.5, 0.1, 100);
    camera.position.set(0, 2.8, 8.2).normalize().multiplyScalar(8.2);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld(true);
    // The upper coins of each stack and the front enamel coin are exposed.
    const glyphs = [1, 4, 3].map(index => {
      const coin = named(root, `coin-${index}`);
      const relief = coin.children.filter(
        node =>
          node instanceof THREE.Mesh &&
          node.geometry instanceof THREE.ExtrudeGeometry
      );
      expect(relief).toHaveLength(1);
      const mesh = relief[0] as THREE.Mesh;
      return { mesh, contour: glyphContour(mesh) };
    });
    for (const offset of [-1, 0, 1]) {
      root.rotation.set(
        0.15 + offset * 0.03,
        -0.5 + offset * 0.06,
        0.08 + offset * 0.03
      );
      root.scale.setScalar(offset === -1 ? 0.75 : offset === 1 ? 1.5 : 1);
      for (const progress of [0, 0.25, 0.5, 0.75, 1]) {
        for (const pulse of [0, 1]) {
          animate(progress, 0, pulse);
          root.updateMatrixWorld(true);
          const projected = glyphs
            .map(({ mesh, contour }) => {
              const project = (point: THREE.Vector3) =>
                point.clone().applyMatrix4(mesh.matrixWorld).project(camera);
              const right = project(contour.right).sub(project(contour.left));
              const up = project(contour.top).sub(project(contour.bottom));
              expect(right.x).toBeGreaterThan(0);
              expect(up.y).toBeGreaterThan(0);
              // Positive screen-space handedness also catches backside/mirrored reading.
              expect(right.x * up.y - right.y * up.x).toBeGreaterThan(0);
              return { letter: contour.letter, x: project(contour.center).x };
            })
            .sort((a, b) => a.x - b.x);
          expect(projected.map(glyph => glyph.letter).join("")).toBe("SKY");
          expect(projected[1].x - projected[0].x).toBeGreaterThan(0.02);
          expect(projected[2].x - projected[1].x).toBeGreaterThan(0.02);
        }
      }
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

describe("Composed homepage coin lettering", () => {
  it("keeps real SKY glyph geometry in reading order across scroll, cursor and click phases", () => {
    const { root, animate } = createMechanicalObject("coins");
    const camera = new THREE.OrthographicCamera(-2.5, 2.5, 2.5, -2.5, 0.1, 100);
    camera.position.set(0, 2.8, 8.2).normalize().multiplyScalar(8.2);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld(true);
    const glyphs = [1, 4, 3].map(index => {
      const mesh = named(root, `coin-${index}`).children.find(
        node =>
          node instanceof THREE.Mesh &&
          node.geometry instanceof THREE.ExtrudeGeometry
      ) as THREE.Mesh;
      return { mesh, contour: glyphContour(mesh) };
    });
    const reading = () =>
      glyphs
        .map(({ mesh, contour }) => ({
          letter: contour.letter,
          x: contour.center
            .clone()
            .applyMatrix4(mesh.matrixWorld)
            .project(camera).x,
        }))
        .sort((a, b) => a.x - b.x)
        .map(item => item.letter)
        .join("");
    const base = subjectPose("coins", 0.42, 0, 0),
      action = objectActionPose("coins", 0.75);
    root.rotation.set(
      ...(base.rotation.map(
        (value, index) => value + action.rotation[index]
      ) as [number, number, number])
    );
    animate(0.42, 0, action.pulse);
    root.updateMatrixWorld(true);
    expect(reading()).toBe("KSY");
    for (const progress of [0, 0.2, 0.42, 0.55, 0.8, 1])
      for (const x of [-1, 0, 1])
        for (const y of [-1, 0, 1])
          for (const click of [0, 0.125, 0.25, 0.5, 0.75, 0.9, 1]) {
            const pose = composeObjectPose(
              "coins",
              subjectPose("coins", progress, x, y),
              objectActionPose("coins", click)
            );
            root.rotation.set(...pose.rotation);
            root.position.set(...pose.position);
            animate(progress, 0, objectActionPose("coins", click).pulse);
            root.updateMatrixWorld(true);
            expect(
              reading(),
              JSON.stringify({ progress, x, y, click, yaw: pose.rotation[1] })
            ).toBe("SKY");
            expect(pose.cameraDistance).toBe(8.2);
            expect(pose.scale).toBe(1);
          }
    dispose(root);
  });
});
