import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

export type FlightGroundMaps = {
  color?: THREE.Texture;
  normal?: THREE.Texture;
  roughness?: THREE.Texture;
};
export type FlightWorldResources = {
  group: THREE.Group;
  geometries: Set<THREE.BufferGeometry>;
  materials: Set<THREE.Material>;
  textures: Set<THREE.Texture>;
};
export type FlightHouse = {
  x: number;
  z: number;
  y: number;
  rotation: number;
  width: number;
  depth: number;
  height: number;
  roof: "gable" | "hip" | "flat";
  annex: boolean;
  wallPalette: number;
  roofPalette: number;
  cluster: number;
  radius: number;
};
export type FlightRoad = {
  name: string;
  width: number;
  points: { x: number; y: number; z: number }[];
};
export type FlightForestContext = {
  seed: number;
  terrainY: (x: number, z: number) => number;
  /** Includes water, roads, buildings and the runway. Clearance is a radius. */
  canPlant: (x: number, z: number, clearance?: number) => boolean;
  maxTreeHeight: number;
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
};
export type FlightLandscapeOptions = {
  seed?: number;
  /** Ownership transfers to the returned texture Set; do not share these maps. */
  groundMaps?: FlightGroundMaps;
  /** Optional synchronous EZTree provider. No fallback sphere/ball trees. */
  forestProvider?: (
    lowPower: boolean,
    context: FlightForestContext
  ) => FlightWorldResources;
};

const BOUNDS = { minX: -38, maxX: 38, minZ: -48, maxZ: 36 };
const RUNWAY = { halfWidth: 2.6, minZ: -12, maxZ: 12 };
const LAKE = { x: 16, z: -9, radiusX: 6.2, radiusZ: 8.1, level: 0.16 };
const clamp = (v: number, min = 0, max = 1) => Math.max(min, Math.min(max, v));
const smooth = (a: number, b: number, v: number) => {
  const t = clamp((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const randomGenerator = (seed: number) => {
  let state = seed >>> 0;
  return () => {
    state += 0x6d2b79f5;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};
const segmentDistance = (
  x: number,
  z: number,
  a: { x: number; z: number },
  b: { x: number; z: number }
) => {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const t = clamp(((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz || 1));
  return Math.hypot(x - a.x - t * dx, z - a.z - t * dz);
};
const pathDistance = (
  x: number,
  z: number,
  points: { x: number; z: number }[]
) => {
  let distance = Infinity;
  for (let i = 1; i < points.length; i++) {
    distance = Math.min(
      distance,
      segmentDistance(x, z, points[i - 1], points[i])
    );
  }
  return distance;
};
const curve = (points: number[][]) =>
  new THREE.CatmullRomCurve3(
    points.map(([x, z]) => new THREE.Vector3(x, 0, z)),
    false,
    "centripetal"
  );

/**
 * A fictional, continuous rural valley; inspired by flight scenery, not engine parity.
 * Compatible with createFlightLandscape(lowPower). For photographic ground use:
 * createFlightLandscape(lowPower, { seed, groundMaps: { color, normal, roughness },
 *   forestProvider: (lowPower, context) => createFlightForest(lowPower, context) });
 * Load `${import.meta.env.BASE_URL}flight/terrain/ground-{color,normal,roughness}.webp`
 * in the parent with its disposed/abort guard BEFORE passing textures here. This
 * helper has no DOM, TextureLoader, asynchronous callback or chapter-based LOD.
 * All resources, including supplied maps/provider resources, are returned for
 * parent's existing Set-based disposal. Temporary merge inputs are disposed here.
 */
export function createFlightLandscape(
  lowPower: boolean,
  options: FlightLandscapeOptions = {}
) {
  const seed = options.seed ?? 0x534b59;
  const rng = randomGenerator(seed);
  const group = new THREE.Group();
  group.name = "sky-miniature-flyover";
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();
  const ownGeometry = <T extends THREE.BufferGeometry>(g: T) => {
    geometries.add(g);
    return g;
  };
  const surface = (name: string, color: string, roughness = 0.88) => {
    const material = new THREE.MeshStandardMaterial({
      color,
      roughness,
      metalness: 0,
    });
    material.name = name;
    materials.add(material);
    return material;
  };
  const meadow = surface("photographic-meadow-and-rock", "#ffffff");
  meadow.vertexColors = true;
  meadow.normalScale.set(lowPower ? 0.2 : 0.28, lowPower ? 0.2 : 0.28);
  const maps = options.groundMaps;
  if (maps) {
    for (const [kind, texture] of Object.entries(maps)) {
      if (!texture) continue;
      texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
      texture.repeat.set(1, 1); // Geometry UVs are in four-world-unit tiles.
      texture.colorSpace =
        kind === "color" ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      texture.anisotropy = lowPower ? 2 : 4;
      if (texture.image) texture.needsUpdate = true;
      textures.add(texture);
    }
    meadow.map = maps.color ?? null;
    meadow.normalMap = maps.normal ?? null;
    meadow.roughnessMap = maps.roughness ?? null;
  }
  const asphalt = surface("weathered-asphalt", "#646b66", 0.97);
  const gravel = surface("gravel-road-shoulders", "#929384", 1);
  const marking = surface("muted-road-markings", "#cdc9aa", 1);
  const walls = ["#a9a697", "#b7b0a0", "#92998f", "#8e8374", "#bcb8ac"].map(
    (c, i) => surface(`stone-plaster-timber-${i}`, c)
  );
  const roofs = ["#666b68", "#72605a", "#5d666b", "#82796b"].map((c, i) =>
    surface(`slate-clay-zinc-${i}`, c, 0.8)
  );
  walls.forEach(material => material.color.multiplyScalar(0.66));
  roofs.forEach(material => material.color.multiplyScalar(0.64));
  const stone = surface("stone-foundations-and-chimneys", "#85877a");
  const timber = surface("doors-fascia-and-timber", "#655b4d");
  const frame = surface("window-and-door-frames", "#b3b6a9", 0.8);
  const glass = surface("recessed-window-glass", "#52676a", 0.35);
  glass.metalness = 0.12;
  const roofSeam = surface("roof-seams", "#575b56", 0.9);
  const water = surface("lake-and-outlet", "#608584", 0.32);
  water.metalness = 0.13;
  const shore = surface("lake-gravel-and-reeds-bank", "#9d9c82", 1);

  // Smooth seeded noise, not a repeating row/column pattern. Sampling is pure.
  const hash = (x: number, z: number) => {
    let h = Math.imul(x, 374761393) ^ Math.imul(z, 668265263) ^ seed;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
  };
  const noise = (x: number, z: number) => {
    const ix = Math.floor(x),
      iz = Math.floor(z);
    const sx = smooth(0, 1, x - ix),
      sz = smooth(0, 1, z - iz);
    return THREE.MathUtils.lerp(
      THREE.MathUtils.lerp(hash(ix, iz), hash(ix + 1, iz), sx),
      THREE.MathUtils.lerp(hash(ix, iz + 1), hash(ix + 1, iz + 1), sx),
      sz
    );
  };
  const fbm = (x: number, z: number) =>
    noise(x * 0.075, z * 0.075) * 0.58 +
    noise(x * 0.17 + 13, z * 0.17) * 0.28 +
    noise(x * 0.43, z * 0.43 + 17) * 0.14;
  const riverCurve = curve([
    [18, -3],
    [20, 2],
    [21, 8],
    [24, 15],
    [23, 22],
    [29, 29],
    [30, 38],
  ]);
  const riverPath = riverCurve.getPoints(96);
  const lakeRadius = (x: number, z: number) => {
    const dx = x - LAKE.x,
      dz = z - LAKE.z;
    const angle = Math.atan2(dz / LAKE.radiusZ, dx / LAKE.radiusX);
    return (
      Math.hypot(dx / LAKE.radiusX, dz / LAKE.radiusZ) /
      (1 + 0.055 * Math.sin(angle * 3 + 0.4) + 0.028 * Math.sin(angle * 7))
    );
  };
  const inRunway = (x: number, z: number, clearance = 0) =>
    Math.abs(x) <= RUNWAY.halfWidth + clearance &&
    z >= RUNWAY.minZ - clearance &&
    z <= RUNWAY.maxZ + clearance;
  const riverLevel = (z: number) => LAKE.level - smooth(1, 36, z) * 0.14;
  const rawTerrainY = (x: number, z: number) => {
    const runwayDistance = Math.hypot(
      Math.max(0, Math.abs(x) - RUNWAY.halfWidth),
      Math.max(0, RUNWAY.minZ - z, z - RUNWAY.maxZ)
    );
    const hills =
      0.1 +
      fbm(x, z) * 1.55 +
      Math.sin(x * 0.16 + z * 0.11) * Math.cos(z * 0.14) * 0.38;
    const rear = smooth(20, 43, -z);
    const side = smooth(23, 36, Math.abs(x));
    const ridge = 1 - Math.abs(2 * noise(x * 0.09 + 8, z * 0.07) - 1);
    const mountain =
      Math.max(rear, side * 0.7) *
      (2.5 + ridge * ridge * 5.5 + noise(x * 0.23, z * 0.19) * 1.4);
    let y = (hills + mountain) * smooth(0, 3.8, runwayDistance);
    const lr = lakeRadius(x, z);
    if (lr < 1.2) {
      const lakeBed = LAKE.level - 0.75 * (1 - smooth(0.65, 1.2, lr));
      y = THREE.MathUtils.lerp(lakeBed, y, smooth(0.94, 1.2, lr));
    }
    const rd = pathDistance(x, z, riverPath);
    if (z > -4 && rd < 1.6) {
      y = THREE.MathUtils.lerp(riverLevel(z) - 0.35, y, smooth(0.5, 1.6, rd));
    }
    return y;
  };

  // One continuous road network: settlement paths follow the valley contours.
  const roadCurves = [
    {
      name: "west-valley-lane",
      width: 0.48,
      curve: curve([
        [-6, -36],
        [-7.7, -22],
        [-6.1, -12],
        [-8.3, -2],
        [-9, 7],
        [-12, 18],
        [-17, 34],
      ]),
    },
    {
      name: "lakeside-lane",
      width: 0.45,
      curve: curve([
        [6.3, -35],
        [7.5, -24],
        [6.1, -14],
        [7.7, -5],
        [6.7, 4],
        [9.8, 15],
        [13.3, 26],
        [15, 36],
      ]),
    },
    {
      name: "north-pass",
      width: 0.43,
      curve: curve([
        [-7.2, -27],
        [-2, -26],
        [3.4, -28],
        [7.1, -27],
      ]),
    },
    {
      name: "south-meadow-link",
      width: 0.36,
      curve: curve([
        [-12.6, 21],
        [-6.5, 19],
        [0, 20],
        [7, 22],
        [12, 23],
      ]),
    },
    {
      name: "farm-track",
      width: 0.3,
      curve: curve([
        [-11.2, 16],
        [-15, 12.7],
        [-18, 15],
        [-19.5, 22],
      ]),
    },
  ];
  const roads: FlightRoad[] = roadCurves.map(r => ({
    name: r.name,
    width: r.width,
    points: r.curve
      .getPoints(160)
      .map(p => ({ x: p.x, y: rawTerrainY(p.x, p.z), z: p.z })),
  }));
  const roadDistance = (x: number, z: number) =>
    Math.min(...roads.map(r => pathDistance(x, z, r.points) - r.width / 2));

  // Place buildings in irregular roadside hamlets with rejection for collisions.
  // Identical layout across hardware classes; only mesh tessellation/detail varies.
  const houseCount = 48;
  const houses: FlightHouse[] = [];
  const clusters = [
    { road: 0, from: 0.29, to: 0.6, count: 18 },
    { road: 1, from: 0.21, to: 0.45, count: 13 },
    { road: 1, from: 0.6, to: 0.82, count: 10 },
    { road: 4, from: 0.14, to: 0.82, count: 7 },
  ];
  for (let cluster = 0; cluster < clusters.length; cluster++) {
    const c = clusters[cluster];
    let placed = 0;
    for (let attempt = 0; placed < c.count && attempt < 600; attempt++) {
      const t = THREE.MathUtils.lerp(c.from, c.to, rng());
      const p = roadCurves[c.road].curve.getPoint(t);
      const tangent = roadCurves[c.road].curve.getTangent(t);
      const side = rng() < 0.5 ? -1 : 1;
      const setback = 1.25 + rng() * 2.4;
      const x = p.x + tangent.z * side * setback;
      const z = p.z - tangent.x * side * setback;
      const width = 0.72 + rng() * 0.53;
      const depth = 0.7 + rng() * 0.48;
      const annex = rng() < 0.52;
      const radius = Math.hypot(width, depth) / 2 + (annex ? 0.28 : 0.13);
      if (
        inRunway(x, z, radius + 0.5) ||
        lakeRadius(x, z) < 1.28 ||
        pathDistance(x, z, riverPath) < radius + 1.5 ||
        roadDistance(x, z) < radius + 0.24 ||
        houses.some(
          h => Math.hypot(h.x - x, h.z - z) < h.radius + radius + 0.35
        )
      )
        continue;
      const y = rawTerrainY(x, z);
      const slope = Math.max(
        Math.abs(rawTerrainY(x + 0.5, z) - y),
        Math.abs(rawTerrainY(x, z + 0.5) - y)
      );
      if (slope > 0.38 || y > 2.4) continue;
      const height = 0.42 + rng() * 0.48;
      const roofRoll = rng();
      houses.push({
        x,
        z,
        y,
        width,
        depth,
        height,
        annex,
        radius,
        cluster,
        roof: roofRoll < 0.56 ? "gable" : roofRoll < 0.88 ? "hip" : "flat",
        rotation: Math.atan2(p.x - x, p.z - z) + (rng() - 0.5) * 0.2,
        wallPalette: Math.floor(rng() * walls.length),
        roofPalette: Math.floor(rng() * roofs.length),
      });
      placed++;
    }
  }

  // Level compact building pads blend out rather than allowing floating boxes.
  const terrainY = (x: number, z: number) => {
    if (inRunway(x, z)) return 0;
    let y = rawTerrainY(x, z);
    for (const h of houses) {
      const distance = Math.hypot(x - h.x, z - h.z);
      if (distance < h.radius + 0.7) {
        y = THREE.MathUtils.lerp(
          h.y,
          y,
          smooth(h.radius * 0.65, h.radius + 0.7, distance)
        );
      }
    }
    return y;
  };
  roads.forEach(r =>
    r.points.forEach(p => {
      p.y = terrainY(p.x, p.z);
    })
  );

  // Include exact clearing edges in the grid, so no triangle bridges its border.
  const axis = (min: number, max: number, segments: number, extra: number[]) =>
    Array.from(
      new Set([
        ...Array.from(
          { length: segments + 1 },
          (_, i) => min + ((max - min) * i) / segments
        ),
        ...extra,
      ])
    ).sort((a, b) => a - b);
  const xs = axis(BOUNDS.minX, BOUNDS.maxX, lowPower ? 60 : 124, [
    -RUNWAY.halfWidth,
    0,
    RUNWAY.halfWidth,
  ]);
  const zs = axis(BOUNDS.minZ, BOUNDS.maxZ, lowPower ? 64 : 128, [
    RUNWAY.minZ,
    RUNWAY.maxZ,
  ]);
  const positions: number[] = [],
    uvs: number[] = [],
    indices: number[] = [];
  for (const z of zs)
    for (const x of xs) {
      positions.push(x, terrainY(x, z), z);
      uvs.push((x - BOUNDS.minX) / 4, (z - BOUNDS.minZ) / 4);
    }
  for (let iz = 0; iz < zs.length - 1; iz++)
    for (let ix = 0; ix < xs.length - 1; ix++) {
      const a = iz * xs.length + ix,
        b = a + 1,
        c = a + xs.length,
        d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  const terrainGeometry = ownGeometry(new THREE.BufferGeometry());
  terrainGeometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(positions, 3)
  );
  terrainGeometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  terrainGeometry.setIndex(indices);
  terrainGeometry.computeVertexNormals();
  const colors: number[] = [];
  const grass = new THREE.Color(maps?.color ? "#c1cbb0" : "#879b76");
  const dry = new THREE.Color(maps?.color ? "#d4cfb4" : "#a6a383");
  const rock = new THREE.Color(maps?.color ? "#b6b9b3" : "#898f86");
  const summit = new THREE.Color("#c8d0cc");
  const normal = terrainGeometry.getAttribute("normal");
  const tint = new THREE.Color();
  for (let i = 0; i < positions.length / 3; i++) {
    const x = positions[i * 3],
      y = positions[i * 3 + 1],
      z = positions[i * 3 + 2];
    const slope = 1 - Math.abs(normal.getY(i));
    tint.copy(grass).lerp(dry, smooth(0.42, 0.78, fbm(x + 30, z - 20)) * 0.72);
    tint.lerp(rock, Math.max(smooth(0.13, 0.46, slope), smooth(3, 6, y)));
    tint.lerp(summit, smooth(7.2, 9.8, y) * 0.52);
    colors.push(tint.r, tint.g, tint.b);
  }
  terrainGeometry.setAttribute(
    "color",
    new THREE.Float32BufferAttribute(colors, 3)
  );
  const terrain = new THREE.Mesh(terrainGeometry, meadow);
  terrain.name = "continuous-rolling-terrain";
  terrain.receiveShadow = true;
  group.add(terrain);

  // Merge by surface, not by building: a fixed small draw budget, no per-window mesh.
  const batches = new Map<THREE.Material, THREE.BufferGeometry[]>();
  const enqueue = (
    g: THREE.BufferGeometry,
    material: THREE.Material,
    transform?: THREE.Matrix4
  ) => {
    let flat = g;
    if (g.index) {
      flat = g.toNonIndexed();
      g.dispose();
    }
    // All batch inputs have the same position/normal/uv schema.
    flat.deleteAttribute("color");
    if (!flat.getAttribute("normal")) flat.computeVertexNormals();
    if (!flat.getAttribute("uv"))
      flat.setAttribute(
        "uv",
        new THREE.Float32BufferAttribute(
          new Float32Array(flat.getAttribute("position").count * 2),
          2
        )
      );
    if (transform) flat.applyMatrix4(transform);
    if (!batches.has(material)) batches.set(material, []);
    batches.get(material)!.push(flat);
  };
  const triangleGeometry = (vertices: number[], faces: number[]) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(vertices, 3));
    g.setIndex(faces);
    return g;
  };
  const matrix = new THREE.Matrix4();
  const local = new THREE.Matrix4();
  const rotation = new THREE.Quaternion();
  const yAxis = new THREE.Vector3(0, 1, 0);
  const box = (
    h: FlightHouse,
    material: THREE.Material,
    x: number,
    y: number,
    z: number,
    w: number,
    height: number,
    d: number
  ) => {
    matrix.compose(
      new THREE.Vector3(h.x, h.y, h.z),
      rotation.setFromAxisAngle(yAxis, h.rotation),
      new THREE.Vector3(1, 1, 1)
    );
    local.makeTranslation(x, y, z);
    enqueue(
      new THREE.BoxGeometry(w, height, d),
      material,
      matrix.clone().multiply(local)
    );
  };
  const facade = (
    h: FlightHouse,
    material: THREE.Material,
    x: number,
    y: number,
    z: number,
    w: number,
    height: number,
    angle = 0
  ) => {
    matrix.compose(
      new THREE.Vector3(h.x, h.y, h.z),
      rotation.setFromAxisAngle(yAxis, h.rotation),
      new THREE.Vector3(1, 1, 1)
    );
    local
      .makeTranslation(x, y, z)
      .multiply(new THREE.Matrix4().makeRotationY(angle));
    enqueue(
      new THREE.PlaneGeometry(w, height),
      material,
      matrix.clone().multiply(local)
    );
  };
  const pitchedRoof = (
    h: FlightHouse,
    x: number,
    z: number,
    w: number,
    d: number,
    eave: number,
    rise: number,
    hip: boolean
  ) => {
    const a = w / 2,
      b = d / 2,
      ridge = hip ? b * 0.48 : b;
    const vertices = [
      -a,
      eave,
      -b,
      a,
      eave,
      -b,
      a,
      eave,
      b,
      -a,
      eave,
      b,
      0,
      eave + rise,
      -ridge,
      0,
      eave + rise,
      ridge,
    ];
    const faces = hip
      ? [0, 4, 1, 1, 4, 5, 1, 5, 2, 2, 5, 3, 3, 5, 4, 3, 4, 0]
      : [0, 5, 4, 0, 3, 5, 1, 5, 2, 1, 4, 5];
    matrix.compose(
      new THREE.Vector3(h.x, h.y, h.z),
      rotation.setFromAxisAngle(yAxis, h.rotation),
      new THREE.Vector3(1, 1, 1)
    );
    local.makeTranslation(x, 0, z);
    const transform = matrix.clone().multiply(local);
    enqueue(triangleGeometry(vertices, faces), roofs[h.roofPalette], transform);
    if (!hip)
      enqueue(
        triangleGeometry(vertices, [0, 4, 1, 3, 2, 5]),
        walls[h.wallPalette],
        transform
      );
  };
  for (const h of houses) {
    const base = 0.07,
      top = base + h.height;
    const w = h.width,
      d = h.depth;
    box(h, stone, 0, 0.045, 0, w + 0.07, 0.12, d + 0.07);
    box(h, walls[h.wallPalette], 0, base + h.height / 2, 0, w, h.height, d);
    if (h.roof === "flat") {
      box(h, roofs[h.roofPalette], 0, top + 0.05, 0, w + 0.09, 0.1, d + 0.09);
      box(h, stone, w * 0.31, top + 0.11, -d * 0.28, w * 0.22, 0.08, d * 0.2);
    } else {
      pitchedRoof(
        h,
        0,
        0,
        w + 0.12,
        d + 0.12,
        top,
        w * (h.roof === "hip" ? 0.24 : 0.32),
        h.roof === "hip"
      );
      box(h, timber, -w / 2 - 0.035, top, 0, 0.035, 0.045, d + 0.12);
      box(h, timber, w / 2 + 0.035, top, 0, 0.035, 0.045, d + 0.12);
      if (!lowPower) {
        // Thin roof battens follow the pitch rather than a generic flat roof cap.
        for (const side of [-1, 1])
          for (let j = 1; j <= 3; j++) {
            const rx = (side * (w / 2) * j) / 4;
            const ry =
              top + w * (h.roof === "hip" ? 0.24 : 0.32) * (1 - j / 4) + 0.007;
            box(
              h,
              roofSeam,
              rx,
              ry,
              0,
              0.012,
              0.015,
              d * (h.roof === "hip" ? 0.62 : 1)
            );
          }
      }
    }
    if (h.annex) {
      const aw = w * 0.38,
        ad = d * 0.56,
        ax = w * 0.53,
        az = -d * 0.13;
      box(h, stone, ax, 0.045, az, aw + 0.06, 0.1, ad + 0.06);
      box(
        h,
        walls[(h.wallPalette + 1) % walls.length],
        ax,
        base + h.height * 0.32,
        az,
        aw,
        h.height * 0.64,
        ad
      );
      pitchedRoof(
        h,
        ax,
        az,
        aw + 0.08,
        ad + 0.08,
        base + h.height * 0.64,
        aw * 0.24,
        false
      );
    }
    // Chimneys are modest and offset from the ridge, never industrial-scale stacks.
    if (h.roof !== "flat") {
      const cy = top + w * 0.2;
      box(h, stone, -w * 0.25, cy, -d * 0.22, 0.105, 0.31, 0.11);
      box(h, roofSeam, -w * 0.25, cy + 0.16, -d * 0.22, 0.14, 0.025, 0.145);
    }
    // Door reveal, wood panel, threshold and small entry step.
    facade(h, frame, 0, base + 0.17, d / 2 + 0.018, 0.17, 0.34);
    facade(h, timber, 0, base + 0.165, d / 2 + 0.027, 0.13, 0.3);
    box(h, stone, 0, base, d / 2 + 0.1, 0.22, 0.055, 0.2);
    const windowY = base + h.height * 0.62;
    for (const back of [false, true])
      for (const side of [-1, 1]) {
        const wx = side * w * 0.29,
          wz = (back ? -1 : 1) * (d / 2 + 0.016);
        const ww = Math.min(0.17, w * 0.19),
          wh = Math.min(0.23, h.height * 0.34);
        facade(
          h,
          frame,
          wx,
          windowY,
          wz,
          ww + 0.03,
          wh + 0.03,
          back ? Math.PI : 0
        );
        facade(
          h,
          glass,
          wx,
          windowY,
          wz + (back ? -0.008 : 0.008),
          ww,
          wh,
          back ? Math.PI : 0
        );
        if (!lowPower) {
          facade(
            h,
            frame,
            wx,
            windowY,
            wz + (back ? -0.012 : 0.012),
            0.014,
            wh,
            back ? Math.PI : 0
          );
          box(
            h,
            stone,
            wx,
            windowY - wh / 2 - 0.022,
            wz,
            ww + 0.06,
            0.027,
            0.055
          );
        }
      }
    for (const side of [-1, 1]) {
      facade(
        h,
        frame,
        side * (w / 2 + 0.016),
        windowY,
        -d * 0.15,
        0.2,
        0.21,
        (side * Math.PI) / 2
      );
      facade(
        h,
        glass,
        side * (w / 2 + 0.024),
        windowY,
        -d * 0.15,
        0.17,
        0.18,
        (side * Math.PI) / 2
      );
    }
    if (!lowPower && h.wallPalette === 3) {
      for (const x of [-w * 0.45, w * 0.45])
        box(
          h,
          timber,
          x,
          base + h.height / 2,
          d / 2 + 0.021,
          0.025,
          h.height,
          0.024
        );
      box(h, timber, 0, top - 0.06, d / 2 + 0.021, w, 0.025, 0.024);
    }
  }

  // Conforming ribbons are evaluated at every edge: no flat grid-road slabs.
  const ribbon = (
    points: { x: number; z: number }[],
    width: number,
    material: THREE.Material,
    heightAt: (x: number, z: number) => number,
    offset = 0
  ) => {
    const vertices: number[] = [],
      faces: number[] = [],
      uv: number[] = [];
    let length = 0;
    for (let i = 0; i < points.length; i++) {
      const p = points[i],
        prev = points[Math.max(0, i - 1)],
        next = points[Math.min(points.length - 1, i + 1)];
      const dx = next.x - prev.x,
        dz = next.z - prev.z,
        norm = Math.hypot(dx, dz) || 1;
      if (i > 0) length += Math.hypot(p.x - prev.x, p.z - prev.z);
      for (const side of [-1, 1]) {
        const x = p.x + (((dz / norm) * width) / 2) * side;
        const z = p.z - (((dx / norm) * width) / 2) * side;
        vertices.push(x, heightAt(x, z) + offset, z);
        uv.push(side < 0 ? 0 : 1, length);
      }
      if (i > 0) {
        const a = (i - 1) * 2;
        faces.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
      }
    }
    const g = triangleGeometry(vertices, faces);
    g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
    enqueue(g, material);
  };
  roads.forEach((r, index) => {
    const renderPoints = lowPower
      ? r.points.filter((_p, i) => i % 2 === 0)
      : r.points;
    ribbon(renderPoints, r.width + 0.17, gravel, terrainY, 0.018);
    ribbon(
      renderPoints,
      r.width,
      index === 4 ? gravel : asphalt,
      terrainY,
      0.03
    );
    if (!lowPower && index < 2) {
      for (let i = 4; i < r.points.length - 2; i += 7)
        ribbon(r.points.slice(i, i + 2), 0.018, marking, terrainY, 0.038);
    }
  });

  // Uneven natural shoreline and a connected, gently descending outlet.
  const lakeSegments = lowPower ? 64 : 128;
  const waterVertices: number[] = [LAKE.x, LAKE.level, LAKE.z];
  const waterFaces: number[] = [];
  const bankVertices: number[] = [],
    bankFaces: number[] = [];
  for (let i = 0; i <= lakeSegments; i++) {
    const angle = (-i / lakeSegments) * Math.PI * 2;
    const shape =
      1 + 0.055 * Math.sin(angle * 3 + 0.4) + 0.028 * Math.sin(angle * 7);
    const dx = Math.cos(angle) * LAKE.radiusX * shape,
      dz = Math.sin(angle) * LAKE.radiusZ * shape;
    const x = LAKE.x + dx,
      z = LAKE.z + dz;
    waterVertices.push(x, LAKE.level, z);
    if (i < lakeSegments) waterFaces.push(0, i + 1, i + 2);
    for (const expansion of [1.012, 1.085]) {
      const bx = LAKE.x + dx * expansion,
        bz = LAKE.z + dz * expansion;
      bankVertices.push(
        bx,
        Math.max(LAKE.level - 0.025, terrainY(bx, bz)) + 0.013,
        bz
      );
    }
    if (i > 0) {
      const a = (i - 1) * 2;
      bankFaces.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }
  enqueue(triangleGeometry(waterVertices, waterFaces), water);
  enqueue(triangleGeometry(bankVertices, bankFaces), shore);
  ribbon(riverPath, 1.2, water, (_x, z) => riverLevel(z), 0);
  // A few subtle long ripples, not neon contours around the whole lake.
  if (!lowPower) {
    const ripple = surface("quiet-water-ripples", "#8ba4a1", 0.5);
    for (let i = 0; i < 6; i++) {
      const z = LAKE.z - 3.5 + i * 1.15;
      ribbon(
        [
          { x: LAKE.x - 2 + i * 0.12, z },
          { x: LAKE.x + 0.3 + i * 0.08, z: z + 0.07 },
        ],
        0.012,
        ripple,
        () => LAKE.level + 0.004
      );
    }
  }

  for (const [material, inputs] of batches) {
    const merged = mergeGeometries(inputs, false);
    inputs.forEach(g => g.dispose());
    if (!merged)
      throw new Error(`Cannot merge flight surface ${material.name}`);
    ownGeometry(merged);
    merged.computeBoundingSphere();
    const mesh = new THREE.Mesh(merged, material);
    mesh.name = `merged-${material.name}`;
    mesh.castShadow = mesh.receiveShadow = true;
    if (material === water || material === shore) mesh.castShadow = false;
    group.add(mesh);
  }

  const canPlant = (x: number, z: number, clearance = 0.45) =>
    Number.isFinite(x) &&
    Number.isFinite(z) &&
    x > BOUNDS.minX + clearance &&
    x < BOUNDS.maxX - clearance &&
    z > BOUNDS.minZ + clearance &&
    z < BOUNDS.maxZ - clearance &&
    !inRunway(x, z, clearance + 0.7) &&
    lakeRadius(x, z) > 1.15 + clearance / LAKE.radiusX &&
    pathDistance(x, z, riverPath) > 1.4 + clearance &&
    roadDistance(x, z) > clearance + 0.25 &&
    houses.every(
      h => Math.hypot(x - h.x, z - h.z) > h.radius + clearance + 0.25
    ) &&
    terrainY(x, z) < 5.3;
  const forestContext: FlightForestContext = {
    seed: seed ^ 0x46525354,
    terrainY,
    canPlant,
    maxTreeHeight: 2.5,
    bounds: { ...BOUNDS },
  };
  let baseTriangles = 0,
    baseDrawCalls = 0;
  group.traverse(object => {
    if (object instanceof THREE.Mesh) {
      baseTriangles +=
        (object.geometry.index?.count ??
          object.geometry.getAttribute("position").count) / 3;
      baseDrawCalls++;
    }
  });
  if (options.forestProvider) {
    const forest = options.forestProvider(lowPower, forestContext);
    group.add(forest.group);
    forest.geometries.forEach(g => geometries.add(g));
    forest.materials.forEach(m => materials.add(m));
    forest.textures.forEach(t => textures.add(t));
  }
  return {
    group,
    geometries,
    materials,
    textures,
    terrainY,
    terrainHeight: terrainY,
    forestContext,
    layout: {
      seed,
      bounds: { ...BOUNDS },
      runway: { ...RUNWAY },
      lake: { ...LAKE },
      river: riverPath.map(p => ({ x: p.x, z: p.z })),
      roads,
      houses,
    },
    stats: {
      baseTriangles,
      baseDrawCalls,
      houses: houses.length,
      requestedHouses: houseCount,
      terrainVertices: positions.length / 3,
      lowPower,
    },
  };
}
