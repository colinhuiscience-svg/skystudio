import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

export type MechanicalSubject = "book" | "microscope" | "coins" | "bell";

type MechanicalObject = {
  root: THREE.Group;
  animate: (progress: number, seconds: number, actionPulse?: number) => void;
};
type Material = THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial;
const TAU = Math.PI * 2;

// No module-level GPU assets: every returned assembly owns all of its resources.
// DataTextures, rather than DOM/canvas textures, also work in SSR and Node tests.
function microTexture(kind: "linen" | "paper" | "brushed"): THREE.DataTexture {
  const size = 128;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const hash = ((x * 374761393) ^ (y * 668265263)) >>> 0;
      const noise = ((hash ^ (hash >>> 13)) % 29) - 14;
      const weave = Math.sin((x * Math.PI) / 2) * Math.cos((y * Math.PI) / 2);
      const value =
        kind === "linen"
          ? 151 + weave * 52 + noise
          : kind === "brushed"
            ? 187 + Math.sin(y * 2.7) * 19 + noise * 0.3
            : 226 + noise * 0.7;
      const i = (y * size + x) * 4;
      data[i] = data[i + 1] = data[i + 2] = Math.round(value);
      data[i + 3] = 255;
    }
  }
  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  texture.name = `${kind}-microstructure`;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(kind === "linen" ? 5 : 2, kind === "linen" ? 6 : 3);
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

function metal(
  name: string,
  color: THREE.ColorRepresentation,
  roughness = 0.24
): Material {
  const material = new THREE.MeshStandardMaterial({
    color,
    metalness: 0.94,
    roughness,
  });
  material.name = name;
  return material;
}

function physical(
  name: string,
  options: THREE.MeshPhysicalMaterialParameters
): THREE.MeshPhysicalMaterial {
  const material = new THREE.MeshPhysicalMaterial(options);
  material.name = name;
  return material;
}

function mesh(
  parent: THREE.Object3D,
  name: string,
  geometry: THREE.BufferGeometry,
  material: Material,
  position: [number, number, number] = [0, 0, 0]
): THREE.Mesh {
  const result = new THREE.Mesh(geometry, material);
  result.name = name;
  result.position.set(...position);
  result.castShadow =
    !(material instanceof THREE.MeshPhysicalMaterial) ||
    material.transmission === 0;
  result.receiveShadow = true;
  parent.add(result);
  return result;
}

function group(
  parent: THREE.Object3D,
  name: string,
  position: [number, number, number] = [0, 0, 0]
): THREE.Group {
  const result = new THREE.Group();
  result.name = name;
  result.position.set(...position);
  parent.add(result);
  return result;
}

function lathe(
  profile: Array<[number, number]>,
  segments = 96
): THREE.LatheGeometry {
  return new THREE.LatheGeometry(
    profile.map(([r, y]) => new THREE.Vector2(r, y)),
    segments
  );
}

function roundShape(
  width: number,
  height: number,
  radius: number
): THREE.Shape {
  const x = width / 2;
  const y = height / 2;
  const s = new THREE.Shape();
  s.moveTo(-x + radius, -y);
  s.lineTo(x - radius, -y);
  s.quadraticCurveTo(x, -y, x, -y + radius);
  s.lineTo(x, y - radius);
  s.quadraticCurveTo(x, y, x - radius, y);
  s.lineTo(-x + radius, y);
  s.quadraticCurveTo(-x, y, -x, y - radius);
  s.lineTo(-x, -y + radius);
  s.quadraticCurveTo(-x, -y, -x + radius, -y);
  return s;
}

// Extruded in z, bevelled on all edges, and centred, unlike a sharp BoxGeometry.
function bevelBox(
  width: number,
  height: number,
  depth: number,
  radius = 0.035
): THREE.ExtrudeGeometry {
  const edge = Math.min(radius * 0.4, depth * 0.22);
  const geometry = new THREE.ExtrudeGeometry(
    roundShape(width, height, radius),
    {
      depth: depth - edge * 2,
      bevelEnabled: true,
      bevelSize: edge,
      bevelThickness: edge,
      bevelSegments: 3,
      curveSegments: 8,
      steps: 1,
    }
  );
  geometry.translate(0, 0, -depth / 2 + edge);
  // A single material/draw call. ExtrudeGeometry's default cap/side groups are unnecessary.
  geometry.clearGroups();
  return geometry;
}

function slab(
  width: number,
  length: number,
  depth: number,
  radius = 0.04
): THREE.BufferGeometry {
  return bevelBox(width, length, depth, radius).rotateX(-Math.PI / 2);
}

function torus(
  parent: THREE.Object3D,
  name: string,
  radius: number,
  tube: number,
  material: Material,
  y: number,
  radialSegments = 8
): THREE.Mesh {
  const result = mesh(
    parent,
    name,
    new THREE.TorusGeometry(radius, tube, radialSegments, 96),
    material,
    [0, y, 0]
  );
  result.rotation.x = Math.PI / 2;
  return result;
}

function tube(
  points: Array<[number, number, number]>,
  radius: number,
  segments = 24
): THREE.TubeGeometry {
  return new THREE.TubeGeometry(
    new THREE.CatmullRomCurve3(points.map(p => new THREE.Vector3(...p))),
    segments,
    radius,
    6,
    false
  );
}

function batch(
  parent: THREE.Object3D,
  name: string,
  geometries: THREE.BufferGeometry[],
  material: Material
): THREE.Mesh {
  const merged = mergeGeometries(geometries, false);
  for (const geometry of geometries) geometry.dispose();
  if (!merged) throw new Error(`Unable to merge ${name}`);
  return mesh(parent, name, merged, material);
}

function instances(
  parent: THREE.Object3D,
  name: string,
  geometry: THREE.BufferGeometry,
  material: Material,
  transforms: THREE.Matrix4[]
): THREE.InstancedMesh {
  const result = new THREE.InstancedMesh(geometry, material, transforms.length);
  result.name = name;
  transforms.forEach((matrix, index) => result.setMatrixAt(index, matrix));
  result.instanceMatrix.needsUpdate = true;
  result.castShadow = result.receiveShadow = true;
  result.computeBoundingBox();
  result.computeBoundingSphere();
  parent.add(result);
  return result;
}

function matrix(
  x: number,
  y: number,
  z: number,
  rotationY = 0,
  scale: [number, number, number] = [1, 1, 1]
): THREE.Matrix4 {
  return new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, z),
    new THREE.Quaternion().setFromAxisAngle(
      new THREE.Vector3(0, 1, 0),
      rotationY
    ),
    new THREE.Vector3(...scale)
  );
}

function screw(
  parent: THREE.Object3D,
  name: string,
  material: Material,
  position: [number, number, number],
  radius = 0.035
): THREE.Group {
  const result = group(parent, name, position);
  mesh(
    result,
    "slotted-screw-head",
    lathe(
      [
        [0, 0],
        [radius, 0],
        [radius, 0.012],
        [radius * 0.78, 0.023],
        [0, 0.023],
      ],
      24
    ),
    material
  );
  const slotMaterial = metal("recessed-screw-slot", 0x24272a, 0.4);
  mesh(
    result,
    "machined-slot",
    new THREE.BoxGeometry(radius * 1.45, 0.0015, radius * 0.19),
    slotMaterial,
    [0, 0.024, 0]
  );
  return result;
}

function progressValue(value: number): number {
  if (Number.isNaN(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

// Click envelopes are normalized amplitudes, not elapsed time; invalid input is rest.
function actionValue(value: number): number {
  return Number.isFinite(value) ? progressValue(value) : 0;
}

function ease(value: number): number {
  return value * value * (3 - 2 * value);
}

// A thin, closed paper leaf with a rounded gutter and gently cambered surface.
function pageLeaf(
  side: number,
  width: number,
  length: number
): THREE.BufferGeometry {
  const nx = 24;
  const nz = 8;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const stride = (nx + 1) * (nz + 1);
  for (let layer = 0; layer < 2; layer++) {
    for (let z = 0; z <= nz; z++) {
      for (let x = 0; x <= nx; x++) {
        const u = x / nx;
        const v = z / nz;
        const y =
          0.105 * Math.exp(-u * 5) +
          0.037 * Math.sin(u * Math.PI) +
          0.007 * Math.sin(v * Math.PI) * u -
          layer * 0.006;
        positions.push(side * width * u, y, (v - 0.5) * length);
        uvs.push(side < 0 ? 1 - u : u, v);
      }
    }
  }
  for (let z = 0; z < nz; z++) {
    for (let x = 0; x < nx; x++) {
      const a = z * (nx + 1) + x;
      const b = a + 1;
      const c = a + nx + 1;
      const d = c + 1;
      indices.push(
        a,
        c,
        b,
        b,
        c,
        d,
        a + stride,
        b + stride,
        c + stride,
        b + stride,
        d + stride,
        c + stride
      );
    }
  }
  const edge: number[] = [];
  for (let x = 0; x <= nx; x++) edge.push(x);
  for (let z = 1; z <= nz; z++) edge.push(z * (nx + 1) + nx);
  for (let x = nx - 1; x >= 0; x--) edge.push(nz * (nx + 1) + x);
  for (let z = nz - 1; z > 0; z--) edge.push(z * (nx + 1));
  edge.forEach((a, i) => {
    const b = edge[(i + 1) % edge.length];
    indices.push(a, b, a + stride, b, b + stride, a + stride);
  });
  if (side < 0) {
    for (let i = 0; i < indices.length; i += 3)
      [indices[i + 1], indices[i + 2]] = [indices[i + 2], indices[i + 1]];
  }
  const result = new THREE.BufferGeometry();
  result.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(positions, 3)
  );
  result.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  result.setIndex(indices);
  result.computeVertexNormals();
  result.name = "closed-curved-paper-leaf";
  return result;
}

// Actual ink geometry, not a translucent plane: tidy columns and a plotted study diagram.
function pagePrinting(
  parent: THREE.Object3D,
  side: number,
  material: Material
): void {
  const parts: THREE.BufferGeometry[] = [];
  const surface = (x: number, z: number) =>
    0.105 * Math.exp((-x / 1.57) * 5) +
    0.037 * Math.sin((x / 1.57) * Math.PI) +
    (0.007 * Math.sin((z / 2.21 + 0.5) * Math.PI) * x) / 1.57 +
    0.0015;
  for (let column = 0; column < 2; column++) {
    for (let row = 0; row < 21; row++) {
      const x = 0.32 + column * 0.61;
      const z = -0.12 + row * 0.047;
      const width = 0.47 - ((row * 7 + column * 3) % 9) * 0.015;
      parts.push(
        new THREE.BoxGeometry(width, 0.002, 0.006).translate(
          side * (x + width / 2),
          surface(x + width / 2, z),
          z
        )
      );
    }
  }
  parts.push(
    new THREE.BoxGeometry(1.03, 0.002, 0.026).translate(
      side * 0.91,
      surface(0.91, -0.85),
      -0.85
    )
  );
  for (let i = 0; i < 6; i++) {
    const z = -0.7 + i * 0.077;
    parts.push(
      new THREE.BoxGeometry(0.86, 0.0015, 0.002).translate(
        side * 0.9,
        surface(0.9, z),
        z
      )
    );
  }
  const plot: Array<[number, number, number]> = [];
  for (let i = 0; i <= 32; i++) {
    const x = 0.49 + (i / 32) * 0.8;
    const z = -0.5 - Math.sin((i / 32) * Math.PI * 1.35) * 0.12;
    plot.push([side * x, surface(x, z) + 0.003, z]);
  }
  parts.push(tube(plot, 0.004, 32));
  // TubeGeometry is indexed like BoxGeometry and carries the same position/normal/uv attributes.
  batch(parent, "research-ink-columns-and-plot", parts, material);
}

function createBook(): MechanicalObject {
  const root = new THREE.Group();
  root.name = "research-book";
  const linen = physical("navy-woven-linen", {
    color: 0x173249,
    metalness: 0,
    roughness: 0.88,
    bumpMap: microTexture("linen"),
    bumpScale: 0.017,
    sheen: 0.23,
    sheenRoughness: 0.85,
    sheenColor: 0x577186,
  });
  const paper = new THREE.MeshStandardMaterial({
    color: 0xf4edda,
    roughness: 0.96,
    bumpMap: microTexture("paper"),
    bumpScale: 0.004,
  });
  paper.name = "warm-cotton-paper";
  const endpaper = new THREE.MeshStandardMaterial({
    color: 0xc9bc9e,
    roughness: 0.93,
  });
  endpaper.name = "linen-endpaper";
  const gilt = metal("antique-gold-foil", 0xcdb27c, 0.33);
  const thread = new THREE.MeshStandardMaterial({
    color: 0xbda680,
    roughness: 0.98,
  });
  thread.name = "waxed-binding-thread";
  const ink = new THREE.MeshStandardMaterial({ color: 0x53626b, roughness: 1 });
  ink.name = "printed-research-ink";
  const covers: THREE.Group[] = [];
  const leaves: Array<{ pivot: THREE.Group; side: number; index: number }> = [];
  const leafGeometry = [pageLeaf(-1, 1.57, 2.21), pageLeaf(1, 1.57, 2.21)];
  for (const [sideIndex, side] of [-1, 1].entries()) {
    const cover = group(
      root,
      side < 0 ? "left-cover-hinge" : "right-cover-hinge",
      [side * 0.105, -0.21, 0]
    );
    covers.push(cover);
    mesh(cover, "cloth-covered-board", slab(1.73, 2.45, 0.105, 0.055), linen, [
      side * 0.845,
      0,
      0,
    ]);
    mesh(cover, "pasted-endpaper", slab(1.6, 2.3, 0.012), endpaper, [
      side * 0.83,
      0.063,
      0,
    ]);
    const border: THREE.BufferGeometry[] = [];
    for (const z of [-1.075, 1.075])
      border.push(
        new THREE.BoxGeometry(1.42, 0.003, 0.012).translate(
          side * 0.86,
          -0.055,
          z
        )
      );
    for (const x of [0.15, 1.57])
      border.push(
        new THREE.BoxGeometry(0.012, 0.003, 2.15).translate(side * x, -0.055, 0)
      );
    batch(cover, "cover-blind-stamped-foil-border", border, gilt);
    for (let i = 0; i < 18; i++) {
      const leaf = group(
        root,
        `${side < 0 ? "left" : "right"}-page-hinge-${i}`,
        [side * 0.108, -0.123 + i * 0.009, 0]
      );
      mesh(leaf, "individual-paper-leaf", leafGeometry[sideIndex], paper);
      leaves.push({ pivot: leaf, side, index: i });
      if (i === 17) pagePrinting(leaf, side, ink);
    }
  }
  const spine = mesh(
    root,
    "rounded-cloth-spine",
    new THREE.CylinderGeometry(
      0.2,
      0.2,
      2.43,
      48,
      1,
      false,
      -Math.PI / 2,
      Math.PI
    ),
    linen,
    [0, -0.18, 0]
  );
  spine.rotation.x = Math.PI / 2;
  const binding: THREE.BufferGeometry[] = [];
  for (let signature = 0; signature < 6; signature++) {
    for (const z of [-0.83, -0.28, 0.28, 0.83]) {
      const x = -0.08 + signature * 0.032;
      binding.push(
        tube(
          [
            [x, -0.075, z - 0.022],
            [x - 0.014, 0.034, z],
            [x, -0.075, z + 0.022],
          ],
          0.006,
          10
        )
      );
    }
  }
  batch(root, "twenty-four-stitched-signature-loops", binding, thread);
  const headbands: THREE.Matrix4[] = [];
  for (const z of [-1.125, 1.125]) {
    for (let i = 0; i < 26; i++)
      headbands.push(matrix(-0.13 + i * 0.0104, -0.02, z));
  }
  instances(
    root,
    "woven-headband-thread-ribs",
    new THREE.CylinderGeometry(0.006, 0.006, 0.072, 6),
    thread,
    headbands
  );
  const bookmarkMaterial = physical("burgundy-silk-ribbon", {
    color: 0x763340,
    roughness: 0.76,
    sheen: 0.5,
    sheenColor: 0xc08286,
    side: THREE.DoubleSide,
  });
  const bookmark = mesh(
    root,
    "silk-bookmark",
    tube(
      [
        [0.12, 0.047, 0.25],
        [0.34, 0.008, 0.8],
        [0.46, -0.015, 1.13],
        [0.44, -0.22, 1.37],
      ],
      0.018,
      36
    ),
    bookmarkMaterial
  );
  // A ribbon section is flattened physically, never an animated model-wide scale.
  bookmark.scale.x = 2.1;
  const secondBookmark = mesh(
    root,
    "gold-bookmark",
    slab(0.062, 0.49, 0.009, 0.009),
    gilt,
    [-0.55, -0.03, 1.14]
  );
  secondBookmark.rotation.x = -0.17;
  const animate = (progress: number, _seconds: number, actionPulse = 0) => {
    const p = ease(progressValue(progress));
    const action = actionValue(actionPulse);
    covers[0].rotation.z = -(0.45 - p * 0.41 + action * 0.16);
    covers[1].rotation.z = 0.45 - p * 0.41 + action * 0.16;
    for (const { pivot, side, index } of leaves) {
      pivot.rotation.z =
        side *
        (0.015 +
          0.505 * (1 - p) +
          (17 - index) * 0.0018 +
          Math.sin(p * Math.PI) * (index / 17) * 0.16 +
          action * (0.12 + (index / 17) * 0.1));
    }
  };
  animate(0, 0);
  return { root, animate };
}

function createMicroscope(): MechanicalObject {
  const root = new THREE.Group();
  root.name = "laboratory-microscope";
  const cast = physical("cast-graphite-enamel", {
    color: 0x333e46,
    metalness: 0.65,
    roughness: 0.36,
    clearcoat: 0.3,
    clearcoatRoughness: 0.33,
    bumpMap: microTexture("brushed"),
    bumpScale: 0.003,
  });
  const chrome = metal("satin-chromium", 0xc1c9cd, 0.22);
  const brass = metal("optical-brass", 0xb8995b, 0.23);
  const dark = metal("black-anodized-optics", 0x212830, 0.3);
  const rubber = new THREE.MeshStandardMaterial({
    color: 0x17191c,
    metalness: 0,
    roughness: 0.91,
  });
  rubber.name = "black-eyepiece-and-foot-rubber";
  const glass = physical("optical-glass", {
    color: 0xe8f6ff,
    metalness: 0,
    roughness: 0.025,
    transmission: 1,
    thickness: 0.065,
    ior: 1.52,
    transparent: true,
    opacity: 1,
  });
  const lens = physical("coated-objective-glass", {
    color: 0x7ca6b1,
    metalness: 0,
    roughness: 0.03,
    transmission: 0.9,
    thickness: 0.08,
    ior: 1.52,
    transparent: true,
  });
  const s = new THREE.Shape();
  s.moveTo(-0.92, -0.78);
  s.quadraticCurveTo(-1.03, -0.82, -1.03, -0.63);
  s.lineTo(-0.94, 0.48);
  s.bezierCurveTo(-0.9, 0.91, 0.9, 0.91, 0.94, 0.48);
  s.lineTo(1.03, -0.63);
  s.quadraticCurveTo(1.03, -0.82, 0.92, -0.78);
  s.lineTo(0.51, -0.78);
  s.lineTo(0.43, 0.24);
  s.bezierCurveTo(0.4, 0.49, -0.4, 0.49, -0.43, 0.24);
  s.lineTo(-0.51, -0.78);
  s.closePath();
  const baseGeometry = new THREE.ExtrudeGeometry(s, {
    depth: 0.17,
    bevelEnabled: true,
    bevelSize: 0.047,
    bevelThickness: 0.028,
    bevelSegments: 4,
    curveSegments: 24,
  });
  baseGeometry.clearGroups();
  baseGeometry.rotateX(-Math.PI / 2);
  mesh(root, "cast-metal-horseshoe-base", baseGeometry, cast, [0, -1.51, 0]);
  for (const [x, z] of [
    [-0.73, 0.6],
    [0.73, 0.6],
    [0, -0.54],
  ])
    mesh(
      root,
      "non-slip-rubber-foot",
      lathe(
        [
          [0, 0],
          [0.16, 0],
          [0.17, 0.04],
          [0.15, 0.075],
          [0, 0.075],
        ],
        32
      ),
      rubber,
      [x, -1.59, z]
    );
  const armShape = new THREE.Shape();
  armShape.moveTo(-0.69, -1.36);
  armShape.bezierCurveTo(-0.82, -0.3, -0.78, 0.75, -0.65, 1.24);
  armShape.bezierCurveTo(-0.55, 1.64, 0.15, 1.69, 0.38, 1.27);
  armShape.lineTo(0.16, 1.08);
  armShape.bezierCurveTo(-0.18, 1.35, -0.39, 1.23, -0.39, 0.87);
  armShape.lineTo(-0.34, -0.59);
  armShape.quadraticCurveTo(-0.14, -1.05, 0.05, -1.31);
  armShape.closePath();
  const armGeometry = new THREE.ExtrudeGeometry(armShape, {
    depth: 0.3,
    bevelEnabled: true,
    bevelSize: 0.045,
    bevelThickness: 0.035,
    bevelSegments: 4,
    curveSegments: 24,
  });
  armGeometry.clearGroups();
  armGeometry.rotateY(-Math.PI / 2).translate(0.15, 0, 0);
  mesh(root, "curved-cast-support-arm", armGeometry, cast);
  mesh(
    root,
    "focus-rack-guide",
    bevelBox(0.34, 0.98, 0.08),
    chrome,
    [0, 0.5, -0.24]
  );
  const teeth = Array.from({ length: 28 }, (_, i) =>
    matrix(0, 0.03 + i * 0.031, -0.184)
  );
  instances(
    root,
    "machined-focus-rack-teeth",
    new THREE.BoxGeometry(0.24, 0.008, 0.035),
    brass,
    teeth
  );
  const focus = group(root, "focus-carriage", [0, 0.77, -0.04]);
  mesh(
    focus,
    "optical-head-mount",
    bevelBox(0.45, 0.25, 0.48),
    cast,
    [0, 0.08, -0.18]
  );
  const head = group(focus, "inclined-optical-tube", [0, 0.06, 0]);
  head.rotation.x = -0.16;
  mesh(
    head,
    "cylindrical-body-tube",
    lathe(
      [
        [0, 0.05],
        [0.23, 0.05],
        [0.255, 0.11],
        [0.255, 0.24],
        [0.21, 0.28],
        [0.195, 0.82],
        [0.16, 0.88],
        [0, 0.88],
      ],
      96
    ),
    dark
  );
  torus(head, "body-tube-chrome-collar", 0.2, 0.016, chrome, 0.79);
  mesh(
    head,
    "eyepiece-chromed-sleeve",
    lathe(
      [
        [0, 0.82],
        [0.14, 0.82],
        [0.14, 1.03],
        [0.16, 1.05],
        [0, 1.05],
      ],
      64
    ),
    chrome
  );
  mesh(
    head,
    "rubber-eyecup",
    lathe(
      [
        [0.105, 0.99],
        [0.175, 0.99],
        [0.19, 1.04],
        [0.185, 1.14],
        [0.15, 1.17],
        [0.108, 1.14],
        [0.105, 0.99],
      ],
      96
    ),
    rubber
  );
  mesh(
    head,
    "eyepiece-glass",
    new THREE.CylinderGeometry(0.105, 0.105, 0.025, 64),
    lens,
    [0, 1.13, 0]
  );
  const turret = group(head, "objective-turret", [0, 0.025, 0]);
  mesh(
    turret,
    "rotating-three-port-nosepiece",
    lathe(
      [
        [0, -0.1],
        [0.34, -0.1],
        [0.39, -0.055],
        [0.39, 0.018],
        [0.34, 0.06],
        [0, 0.06],
      ],
      96
    ),
    chrome
  );
  torus(turret, "nosepiece-knurled-edge", 0.378, 0.013, dark, -0.027);
  const turretRibs = Array.from({ length: 64 }, (_, i) => {
    const a = (i / 64) * TAU;
    return matrix(Math.cos(a) * 0.386, -0.028, Math.sin(a) * 0.386, -a);
  });
  instances(
    turret,
    "nosepiece-grip-ribs",
    new THREE.BoxGeometry(0.012, 0.048, 0.015),
    dark,
    turretRibs
  );
  for (let i = 0; i < 3; i++) {
    const angle = (i * TAU) / 3;
    const objective = group(turret, `objective-barrel-${i}`, [
      Math.sin(angle) * 0.255,
      -0.08,
      Math.cos(angle) * 0.255,
    ]);
    const length = [0.27, 0.37, 0.48][i];
    const barrelProfile: Array<[number, number]> = [
      [0, 0],
      [0.115, 0],
      [0.126, -0.035],
      [0.126, -0.09],
      [0.101, -0.115],
      [0.09, -length + 0.05],
      [0.063, -length],
      [0, -length],
    ];
    mesh(
      objective,
      "objective-machined-barrel",
      lathe(barrelProfile.reverse(), 64),
      i === 0 ? brass : chrome
    );
    const band = metal(
      `objective-identification-band-${i}`,
      [0xaf4244, 0xb5a05a, 0x3d6d9d][i],
      0.3
    );
    torus(objective, "objective-color-code-ring", 0.1, 0.009, band, -0.12);
    mesh(
      objective,
      "recessed-objective-aperture",
      new THREE.CylinderGeometry(0.057, 0.057, 0.012, 48),
      dark,
      [0, -length - 0.003, 0]
    );
    mesh(
      objective,
      "objective-front-lens",
      new THREE.CylinderGeometry(0.042, 0.042, 0.014, 48),
      lens,
      [0, -length - 0.011, 0]
    );
  }
  const stageShape = roundShape(1.44, 1.06, 0.07);
  const hole = new THREE.Path();
  hole.absarc(0, 0, 0.16, 0, TAU, true);
  stageShape.holes.push(hole);
  const stageGeometry = new THREE.ExtrudeGeometry(stageShape, {
    depth: 0.085,
    bevelEnabled: true,
    bevelSize: 0.013,
    bevelThickness: 0.01,
    bevelSegments: 3,
    curveSegments: 32,
  });
  stageGeometry.clearGroups();
  stageGeometry.rotateX(-Math.PI / 2);
  mesh(root, "apertured-specimen-stage", stageGeometry, dark, [0, -0.22, 0.27]);
  mesh(
    root,
    "stage-support-bracket",
    bevelBox(0.47, 0.3, 0.65),
    cast,
    [0, -0.4, -0.17]
  );
  mesh(
    root,
    "glass-specimen-slide",
    slab(0.86, 0.32, 0.025, 0.012),
    glass,
    [0.04, -0.101, 0.27]
  );
  mesh(
    root,
    "glass-cover-slip",
    slab(0.27, 0.27, 0.009, 0.005),
    glass,
    [0, -0.081, 0.27]
  );
  const specimen = new THREE.MeshStandardMaterial({
    color: 0x8c6876,
    roughness: 0.66,
  });
  specimen.name = "stained-specimen";
  mesh(
    root,
    "specimen-under-cover-slip",
    new THREE.SphereGeometry(0.049, 24, 12).scale(1, 0.055, 0.74),
    specimen,
    [0, -0.087, 0.27]
  );
  for (const side of [-1, 1]) {
    mesh(
      root,
      "spring-steel-stage-clip",
      tube(
        [
          [side * 0.53, -0.115, -0.03],
          [side * 0.45, -0.057, 0.1],
          [side * 0.4, -0.055, 0.25],
          [side * 0.38, -0.085, 0.34],
        ],
        0.015,
        24
      ),
      chrome
    );
    screw(root, "stage-clip-fastener", chrome, [side * 0.53, -0.116, -0.03]);
  }
  mesh(
    root,
    "substage-condenser",
    lathe(
      [
        [0, -0.68],
        [0.2, -0.68],
        [0.23, -0.62],
        [0.23, -0.46],
        [0.19, -0.4],
        [0, -0.4],
      ],
      64
    ),
    dark,
    [0, 0, 0.27]
  );
  torus(
    root,
    "condenser-iris-control-ring",
    0.228,
    0.014,
    brass,
    -0.58
  ).position.z = 0.27;
  mesh(
    root,
    "condenser-glass",
    new THREE.CylinderGeometry(0.18, 0.18, 0.025, 48),
    glass,
    [0, -0.42, 0.27]
  );
  mesh(
    root,
    "illuminator-housing",
    lathe(
      [
        [0, -1.43],
        [0.29, -1.43],
        [0.33, -1.38],
        [0.33, -1.2],
        [0.28, -1.14],
        [0, -1.14],
      ],
      96
    ),
    cast,
    [0, 0, 0.27]
  );
  torus(
    root,
    "illuminator-machined-rim",
    0.278,
    0.022,
    chrome,
    -1.135
  ).position.z = 0.27;
  mesh(
    root,
    "illuminator-frosted-lens",
    new THREE.CylinderGeometry(0.251, 0.251, 0.025, 64),
    glass,
    [0, -1.135, 0.27]
  );
  const diffuser = physical("illuminator-ceramic-diffuser", {
    color: 0xe4eadd,
    roughness: 0.38,
    emissive: 0xcde0e9,
    emissiveIntensity: 0.25,
  });
  mesh(
    root,
    "light-diffuser",
    new THREE.CylinderGeometry(0.235, 0.235, 0.01, 48),
    diffuser,
    [0, -1.158, 0.27]
  );
  const knobs: THREE.Group[] = [];
  for (const side of [-1, 1]) {
    const knob = group(
      root,
      side < 0 ? "left-focus-knob" : "right-focus-knob",
      [side * 0.39, 0.13, -0.42]
    );
    knob.rotation.z = (-side * Math.PI) / 2;
    knobs.push(knob);
    mesh(
      knob,
      "coarse-focus-dial",
      lathe(
        [
          [0, 0],
          [0.255, 0],
          [0.283, 0.035],
          [0.283, 0.15],
          [0.25, 0.185],
          [0, 0.185],
        ],
        64
      ),
      dark
    );
    torus(knob, "focus-dial-silver-edge", 0.26, 0.013, chrome, 0.175);
    const ribs = Array.from({ length: 48 }, (_, i) => {
      const a = (i / 48) * TAU;
      return matrix(Math.cos(a) * 0.283, 0.095, Math.sin(a) * 0.283, -a);
    });
    instances(
      knob,
      "forty-eight-focus-knurl-ribs",
      new THREE.BoxGeometry(0.018, 0.108, 0.022),
      dark,
      ribs
    );
    mesh(
      knob,
      "fine-focus-dial",
      lathe(
        [
          [0, 0.185],
          [0.12, 0.185],
          [0.128, 0.21],
          [0.128, 0.29],
          [0.1, 0.315],
          [0, 0.315],
        ],
        64
      ),
      chrome
    );
    const fineRibs = Array.from({ length: 32 }, (_, i) => {
      const a = (i / 32) * TAU;
      return matrix(Math.cos(a) * 0.127, 0.254, Math.sin(a) * 0.127, -a);
    });
    instances(
      knob,
      "fine-focus-knurl-ribs",
      new THREE.BoxGeometry(0.008, 0.058, 0.012),
      chrome,
      fineRibs
    );
    screw(knob, "focus-axle-screw", chrome, [0, 0.313, 0], 0.034);
  }
  for (const side of [-1, 1]) {
    const fastener = screw(
      root,
      "support-pivot-fastener",
      chrome,
      [side * 0.195, 0.93, -0.53],
      0.07
    );
    fastener.rotation.z = (-side * Math.PI) / 2;
  }
  const animate = (progress: number, _seconds: number, actionPulse = 0) => {
    const p = ease(progressValue(progress));
    const action = actionValue(actionPulse);
    // Exactly one 120-degree indexed change; never accumulate frame-to-frame rotations.
    // The click briefly nudges the turret and raises the carriage clear of the specimen.
    turret.rotation.y = (p * TAU) / 3 + action * 0.55;
    focus.position.y = 0.77 - p * 0.085 + action * 0.055;
    knobs.forEach((knob, index) => {
      knob.rotation.y =
        (index === 0 ? -1 : 1) * (p * Math.PI * 0.8 + action * 0.45);
    });
  };
  animate(0, 0);
  return { root, animate };
}

function letterShape(letter: "S" | "K" | "Y"): THREE.Shape {
  const s = new THREE.Shape();
  if (letter === "S") {
    s.moveTo(0.22, 0.2);
    s.bezierCurveTo(0.02, 0.36, -0.25, 0.28, -0.25, 0.1);
    s.bezierCurveTo(-0.25, -0.04, -0.04, -0.06, 0.09, -0.1);
    s.bezierCurveTo(0.27, -0.16, 0.12, -0.31, -0.17, -0.17);
    s.lineTo(-0.23, -0.25);
    s.bezierCurveTo(0.04, -0.43, 0.31, -0.28, 0.28, -0.1);
    s.bezierCurveTo(0.26, 0.04, 0.03, 0.04, -0.1, 0.09);
    s.bezierCurveTo(-0.23, 0.17, -0.01, 0.27, 0.16, 0.13);
    s.closePath();
  } else {
    const points =
      letter === "K"
        ? [
            [-0.24, -0.29],
            [-0.14, -0.29],
            [-0.14, -0.04],
            [0.12, -0.29],
            [0.25, -0.29],
            [-0.04, 0.01],
            [0.24, 0.29],
            [0.1, 0.29],
            [-0.14, 0.06],
            [-0.14, 0.29],
            [-0.24, 0.29],
          ]
        : [
            [-0.055, -0.29],
            [0.055, -0.29],
            [0.055, -0.02],
            [0.27, 0.29],
            [0.14, 0.29],
            [0, 0.08],
            [-0.14, 0.29],
            [-0.27, 0.29],
            [-0.055, -0.02],
          ];
    s.moveTo(points[0][0], points[0][1]);
    points.slice(1).forEach(([x, y]) => s.lineTo(x, y));
    s.closePath();
  }
  return s;
}

function createCoins(): MechanicalObject {
  const root = new THREE.Group();
  root.name = "milled-research-coins";
  const brushed = microTexture("brushed");
  const gold = physical("fine-milled-gold", {
    color: 0xd8b15b,
    metalness: 1,
    roughness: 0.23,
    bumpMap: brushed,
    bumpScale: 0.0012,
  });
  const silver = physical("fine-milled-silver", {
    color: 0xd1d9df,
    metalness: 1,
    roughness: 0.2,
    bumpMap: brushed,
    bumpScale: 0.0012,
  });
  const enamel = physical("opaque-blue-vitreous-enamel", {
    color: 0x214d78,
    metalness: 0.28,
    roughness: 0.17,
    clearcoat: 1,
    clearcoatRoughness: 0.1,
  });
  const faceGold = metal("satin-gold-field", 0xbc9347, 0.39);
  const faceSilver = metal("satin-silver-field", 0xa4b4be, 0.35);
  const coins: Array<{
    pivot: THREE.Group;
    home: THREE.Vector3;
    index: number;
  }> = [];
  const bodyGeometry = lathe(
    [
      [0, -0.068],
      [0.59, -0.068],
      [0.63, -0.061],
      [0.646, -0.045],
      [0.646, 0.045],
      [0.63, 0.061],
      [0.59, 0.068],
      [0, 0.068],
    ],
    128
  );
  const faceGeometry = new THREE.CylinderGeometry(0.553, 0.553, 0.008, 96);
  const ridgeGeometry = new THREE.BoxGeometry(0.016, 0.085, 0.011);
  const beadGeometry = new THREE.SphereGeometry(0.009, 8, 6);
  const homes: Array<[number, number, number]> = [
    [-0.66, -0.32, -0.13],
    [-0.66, -0.177, -0.13],
    [0.67, -0.32, -0.22],
    [0.67, -0.177, -0.22],
    [0.01, 0.015, 0.61],
  ];
  homes.forEach((home, index) => {
    const pivot = group(root, `coin-${index}`, home);
    coins.push({ pivot, home: new THREE.Vector3(...home), index });
    const rimMaterial = index < 2 || index === 4 ? gold : silver;
    const fieldMaterial =
      index === 4 ? enamel : index < 2 ? faceGold : faceSilver;
    mesh(pivot, "rolled-coin-edge", bodyGeometry, rimMaterial);
    mesh(
      pivot,
      "struck-obverse-field",
      faceGeometry,
      fieldMaterial,
      [0, 0.068, 0]
    );
    mesh(
      pivot,
      "struck-reverse-field",
      faceGeometry,
      fieldMaterial,
      [0, -0.068, 0]
    );
    for (const y of [-0.066, 0.066]) {
      torus(pivot, "raised-protective-rim", 0.6, 0.011, rimMaterial, y);
      torus(
        pivot,
        "engraved-inner-ring",
        0.501,
        0.005,
        rimMaterial,
        y + Math.sign(y) * 0.009
      );
    }
    const ridges = Array.from({ length: 144 }, (_, i) => {
      const angle = (i / 144) * TAU;
      return matrix(
        Math.cos(angle) * 0.647,
        0,
        Math.sin(angle) * 0.647,
        -angle
      );
    });
    instances(
      pivot,
      "144-fine-milled-edge-reeds",
      ridgeGeometry,
      rimMaterial,
      ridges
    );
    const beads: THREE.Matrix4[] = [];
    for (const y of [-0.076, 0.076]) {
      for (let i = 0; i < 80; i++) {
        const angle = (i / 80) * TAU;
        beads.push(matrix(Math.sin(angle) * 0.57, y, Math.cos(angle) * 0.57));
      }
    }
    instances(
      pivot,
      "160-struck-border-denticles",
      beadGeometry,
      rimMaterial,
      beads
    );
    // From the +z/+y homepage camera, the exposed row is coin 1, coin 4, coin 3.
    // Assign actual contours S, K, Y to that row; the lower stack coins remain S/K.
    const letter = (["S", "S", "K", "Y", "K"] as const)[index];
    const reliefGeometry = new THREE.ExtrudeGeometry(letterShape(letter), {
      depth: 0.011,
      bevelEnabled: true,
      bevelSize: 0.004,
      bevelThickness: 0.003,
      bevelSegments: 3,
      curveSegments: 20,
    });
    reliefGeometry.clearGroups();
    // Glyph +x stays screen-right; glyph +y maps to coin -z (screen-up).
    // This also puts the extruded cap on the visible +y obverse, without mirroring.
    reliefGeometry.rotateX(-Math.PI / 2);
    mesh(
      pivot,
      `embossed-${letter}-monogram`,
      reliefGeometry,
      rimMaterial,
      [0, 0.075, 0]
    );
    const reverseRelief: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 8; i++) {
      const angle = (i / 8) * TAU;
      reverseRelief.push(
        new THREE.BoxGeometry(0.019, 0.009, i % 2 ? 0.13 : 0.23)
          .translate(0, -0.079, 0.24)
          .rotateY(angle)
      );
    }
    batch(pivot, "reverse-embossed-compass-rays", reverseRelief, rimMaterial);
  });
  const animate = (progress: number, _seconds: number, actionPulse = 0) => {
    const p = ease(progressValue(progress));
    const action = actionValue(actionPulse);
    coins.forEach(({ pivot, home, index }) => {
      pivot.position.copy(home);
      if (index === 1 || index === 3) {
        pivot.position.y += p * 0.39;
        pivot.position.x += (index === 1 ? -1 : 1) * p * 0.2;
      } else if (index === 4) {
        pivot.position.y += p * 0.69;
        pivot.position.z += p * 0.09;
      }
      const side = index < 2 ? -1 : 1;
      if (index === 4) {
        pivot.position.y += action * 0.14;
        pivot.position.z += action * 0.08;
      } else {
        pivot.position.x += side * action * (index % 2 ? 0.16 : 0.055);
        pivot.position.y += action * (index % 2 ? 0.1 : 0.02);
      }
      pivot.rotation.x =
        (index === 4 ? p * 0.26 : index % 2 ? p * 0.09 : 0) +
        action * (index === 4 ? 0.1 : index % 2 ? 0.05 : 0.02);
      pivot.rotation.y = action * (index === 4 ? -0.24 : side * 0.16);
      pivot.rotation.z =
        (index === 1 ? -p * 0.08 : index === 3 ? p * 0.08 : 0) +
        action * (index === 4 ? 0.02 : side * 0.05);
    });
  };
  animate(0, 0);
  return { root, animate };
}

function createBell(): MechanicalObject {
  const root = new THREE.Group();
  root.name = "polished-reception-bell";
  const brushed = microTexture("brushed");
  const polished = physical("polished-spun-nickel", {
    color: 0xe0e3e4,
    metalness: 1,
    roughness: 0.14,
    clearcoat: 0.25,
    clearcoatRoughness: 0.11,
    bumpMap: brushed,
    bumpScale: 0.0008,
  });
  const base = physical("machined-dark-steel", {
    color: 0x333d46,
    metalness: 0.95,
    roughness: 0.24,
    bumpMap: brushed,
    bumpScale: 0.0015,
  });
  const brass = metal("warm-machined-trim", 0xbca574, 0.2);
  const rubber = new THREE.MeshStandardMaterial({
    color: 0x171c21,
    roughness: 0.89,
  });
  rubber.name = "bell-isolation-rubber";
  mesh(
    root,
    "machined-stepped-base",
    lathe(
      [
        [0, -0.47],
        [1.1, -0.47],
        [1.2, -0.44],
        [1.23, -0.4],
        [1.23, -0.35],
        [1.2, -0.31],
        [1.13, -0.285],
        [1.1, -0.23],
        [0, -0.23],
      ],
      128
    ),
    base
  );
  mesh(
    root,
    "continuous-rubber-foot",
    lathe(
      [
        [0, -0.515],
        [1.07, -0.515],
        [1.09, -0.49],
        [1.07, -0.466],
        [0, -0.466],
      ],
      96
    ),
    rubber
  );
  torus(root, "base-polished-outer-bead", 1.215, 0.02, polished, -0.366);
  torus(root, "base-machined-brass-inlay", 1.172, 0.012, brass, -0.309);
  // Two walls connected at the rim and neck: a real hollow spun shell, not a sphere cutoff.
  const profile: Array<[number, number]> = [
    [1.035, -0.21],
    [1.067, -0.224],
    [1.086, -0.205],
  ];
  const finish = Math.acos(0.14 / 1.08);
  for (let i = 0; i <= 40; i++) {
    const a = (finish * i) / 40;
    profile.push([1.08 * Math.cos(a), -0.18 + 0.91 * Math.sin(a)]);
  }
  profile.push([0.115, 0.728], [0.1, 0.705]);
  for (let i = 40; i >= 0; i--) {
    const a = (finish * i) / 40;
    profile.push([1.046 * Math.cos(a), -0.18 + 0.877 * Math.sin(a)]);
  }
  profile.push([1.035, -0.21]);
  mesh(root, "hollow-spun-metal-dome", lathe(profile, 144), polished);
  torus(root, "rolled-bell-skirt-lip", 1.071, 0.017, polished, -0.21);
  const grooves: THREE.BufferGeometry[] = [];
  // Near-subpixel, real concentric tool traces rather than a stylized striped shell.
  for (let i = 0; i < 10; i++) {
    const angle = 0.06 + i * 0.019;
    grooves.push(
      new THREE.TorusGeometry(1.081 * Math.cos(angle), 0.0016, 4, 128)
        .rotateX(Math.PI / 2)
        .translate(0, -0.18 + 0.912 * Math.sin(angle), 0)
    );
  }
  batch(root, "ten-concentric-spinning-tool-traces", grooves, polished);
  mesh(
    root,
    "plunger-bearing-collar",
    lathe(
      [
        [0.061, 0.7],
        [0.16, 0.7],
        [0.178, 0.729],
        [0.16, 0.773],
        [0.084, 0.8],
        [0.061, 0.8],
        [0.061, 0.7],
      ],
      96
    ),
    brass
  );
  const plunger = group(root, "bell-plunger", [0, 0.949, 0]);
  mesh(
    plunger,
    "polished-plunger-shaft",
    new THREE.CylinderGeometry(0.052, 0.052, 0.27, 64),
    polished,
    [0, -0.11, 0]
  );
  mesh(
    plunger,
    "rounded-machined-button",
    lathe(
      [
        [0, -0.034],
        [0.15, -0.034],
        [0.208, -0.022],
        [0.226, 0.005],
        [0.226, 0.035],
        [0.21, 0.063],
        [0.16, 0.079],
        [0.08, 0.084],
        [0, 0.084],
      ],
      96
    ),
    polished
  );
  torus(plunger, "button-edge-machining-bead", 0.219, 0.005, brass, 0.012);
  for (let i = 0; i < 4; i++) {
    const angle = (i * TAU) / 4 + Math.PI / 4;
    const fastener = screw(
      root,
      "underside-base-fastener",
      polished,
      [Math.sin(angle) * 0.86, -0.474, Math.cos(angle) * 0.86],
      0.042
    );
    fastener.rotation.x = Math.PI;
  }
  const animate = (progress: number, _seconds: number, actionPulse = 0) => {
    const p = ease(progressValue(progress));
    const action = actionValue(actionPulse);
    // Bearing stops bound the travel to 0.115; dome and base never wobble or breathe.
    // Release before pressing when already depressed; either action stays inside the bearing stops.
    const clickTarget = p > 0.5 ? 0 : 1;
    plunger.position.y = 0.949 - 0.115 * (p + (clickTarget - p) * action);
  };
  animate(0, 0);
  return { root, animate };
}

/**
 * Native, locally centred manufacturing-style objects. The caller owns lighting,
 * environment reflections, placement, reduced-motion policy and disposal.
 * Traverse root to collect geometry, material and material texture properties;
 * repeated parts share resources only inside this one factory invocation.
 * animate is absolute/reversible, clamps progress and finite actionPulse to [0, 1],
 * treats non-finite pulses as rest, and intentionally has no idle spin. A zero or
 * omitted pulse restores the original scroll pose; the caller owns pulse timing.
 */
export function createMechanicalObject(
  subject: MechanicalSubject
): MechanicalObject {
  const object =
    subject === "book"
      ? createBook()
      : subject === "microscope"
        ? createMicroscope()
        : subject === "coins"
          ? createCoins()
          : createBell();
  object.root.userData.subject = subject;
  object.root.userData.procedural = true;
  return object;
}
