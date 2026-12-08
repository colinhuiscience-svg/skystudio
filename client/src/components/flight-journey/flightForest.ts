import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";

const directory = `${import.meta.env.BASE_URL}flight/forest/`;
export type ForestPlacement = {
  x: number;
  z: number;
  scale: number;
  yaw: number;
  species: number;
};

/** Irregular woodland clusters, not rows or spherical canopy primitives. */
export function forestPlacements(
  lowPower: boolean,
  canPlant: (x: number, z: number, clearance?: number) => boolean = () => true
): ForestPlacement[] {
  let seed = 721117;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const clusters = [
    [-4.8, -8],
    [4.8, -5],
    [-5.5, -16],
    [5.5, -18],
    [-9, 3],
    [7, 10],
    [-12, -9],
    [14, 4],
  ];
  const count = lowPower ? 48 : 96;
  const entries: ForestPlacement[] = [];
  for (
    let index = 0;
    index < count * 12 && entries.length < count;
    index += 1
  ) {
    const center = clusters[index % clusters.length];
    const angle = random() * Math.PI * 2;
    const radius = 1.1 + Math.sqrt(random()) * 4.2;
    let x = center[0] + Math.cos(angle) * radius;
    let z = center[1] + Math.sin(angle) * radius;
    if (index % 3 !== 2) {
      x = (random() < 0.5 ? -1 : 1) * (4.05 + random() * 2.4);
      z = -19 + random() * 17;
    }
    if (Math.abs(x) < 3.4) x = Math.sign(x || 1) * 3.4;
    const entry = {
      x,
      z,
      scale: 0.5 + random() * 0.58,
      yaw: random() * Math.PI * 2,
      species: entries.length % 3,
    };
    if (canPlant(x, entry.z, 0.75)) entries.push(entry);
  }
  return entries;
}

export type FlightForest = {
  group: THREE.Group;
  geometries: Set<THREE.BufferGeometry>;
  materials: Set<THREE.Material>;
  textures: Set<THREE.Texture>;
};

/** Optional scenery loading cannot make the primary aircraft unavailable. */
export async function createFlightForest(
  lowPower: boolean,
  terrainHeight: (x: number, z: number) => number,
  signal: AbortSignal,
  canPlant: (x: number, z: number, clearance?: number) => boolean = () => true,
  onTextureReady: () => void = () => {}
): Promise<FlightForest> {
  const boundedSignal = AbortSignal.any([signal, AbortSignal.timeout(6000)]);
  const response = await fetch(
    `${directory}${lowPower ? "forest-low.glb" : "forest-standard.glb"}`,
    { signal: boundedSignal, credentials: "same-origin" }
  );
  if (!response.ok) throw new Error("Optional forest unavailable");
  const bytes = await response.arrayBuffer();
  const loaded = await new GLTFLoader().parseAsync(bytes, directory);
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();
  const group = new THREE.Group();
  group.name = "sky-textured-woodland";
  loaded.scene.traverse(object => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh) return;
    geometries.add(mesh.geometry);
    for (const material of Array.isArray(mesh.material)
      ? mesh.material
      : [mesh.material])
      materials.add(material);
  });
  if (signal.aborted) {
    geometries.forEach(resource => resource.dispose());
    materials.forEach(resource => resource.dispose());
    throw new Error("Forest disposed before adoption");
  }
  const texture = (file: string, repeat = false) => {
    const value = new THREE.TextureLoader().load(
      `${directory}${file}`,
      value => {
        if (signal.aborted) value.dispose();
        else onTextureReady();
      }
    );
    value.colorSpace = THREE.SRGBColorSpace;
    value.anisotropy = lowPower ? 1 : 4;
    if (repeat) {
      value.wrapS = value.wrapT = THREE.RepeatWrapping;
      value.repeat.set(1.4, 2.8);
    }
    textures.add(value);
    return value;
  };
  const barkMap = texture("bark-color.webp", true);
  const bark = new THREE.MeshStandardMaterial({
    map: barkMap,
    color: 0x9d9682,
    roughness: 0.96,
  });
  materials.add(bark);
  const dummy = new THREE.Object3D();
  const instances = forestPlacements(lowPower, canPlant);
  for (const [species, name] of ["ash", "oak", "pine"].entries()) {
    const leaves = new THREE.MeshStandardMaterial({
      map: texture(`${name}-leaves.webp`),
      color: species === 2 ? 0x83947a : 0x9eaf7d,
      roughness: 0.9,
      side: THREE.DoubleSide,
      // Fine atlas leaves lose coverage in small low-power mip levels.
      alphaTest: lowPower ? 0.16 : 0.28,
      alphaToCoverage: !lowPower,
      transparent: false,
    });
    materials.add(leaves);
    const selected = instances.filter(entry => entry.species === species);
    if (selected.length === 0) continue;
    for (const [kind, material] of [
      ["branches", bark],
      ["leaves", leaves],
    ] as const) {
      const prototype = loaded.scene.getObjectByName(`${name}-${kind}`) as
        | THREE.Mesh
        | undefined;
      if (!prototype?.isMesh) continue;
      const mesh = new THREE.InstancedMesh(
        prototype.geometry,
        material,
        selected.length
      );
      mesh.name = `${name}-${kind}-instances`;
      mesh.castShadow = !lowPower;
      mesh.receiveShadow = true;
      selected.forEach((entry, index) => {
        const height = terrainHeight(entry.x, entry.z);
        dummy.position.set(
          entry.x,
          Number.isFinite(height) ? height - 0.025 : 0,
          entry.z
        );
        dummy.rotation.set(0, entry.yaw, 0);
        dummy.scale.set(
          entry.scale * (0.86 + (index % 5) * 0.055),
          entry.scale,
          entry.scale
        );
        dummy.updateMatrix();
        mesh.setMatrixAt(index, dummy.matrix);
        if (kind === "leaves")
          mesh.setColorAt(
            index,
            new THREE.Color().setRGB(
              0.82 + (index % 7) * 0.024,
              0.86 + (index % 5) * 0.023,
              0.77 + (index % 6) * 0.025
            )
          );
      });
      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingSphere();
      group.add(mesh);
    }
  }
  loaded.scene.clear();
  return { group, geometries, materials, textures };
}
