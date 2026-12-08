import * as THREE from "three";

/** A presentation diorama, not a real campus, map, school or user dataset. */
export function createFlightLandscape(lowPower: boolean) {
  const group = new THREE.Group();
  group.name = "sky-miniature-flyover";
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();
  const geometry = <T extends THREE.BufferGeometry>(value: T): T => {
    geometries.add(value);
    return value;
  };
  const surface = (color: string, roughness = 0.85) => {
    const result = new THREE.MeshStandardMaterial({
      color,
      roughness,
      metalness: 0.02,
    });
    materials.add(result);
    return result;
  };
  const earth = surface("#829687");
  const road = surface("#646d6d", 0.94);
  const wall = surface("#ddd6c7", 0.78);
  const secondWall = surface("#b5bec0", 0.68);
  const roof = surface("#798e97", 0.72);
  const glass = new THREE.MeshPhysicalMaterial({
    color: "#6c94a6",
    metalness: 0.25,
    roughness: 0.2,
    clearcoat: 1,
  });
  materials.add(glass);
  const bark = surface("#6a6556");
  const leaf = surface("#506f57", 0.96);
  const lighterLeaf = surface("#738c69", 0.94);

  const grassCanvas = document.createElement("canvas");
  grassCanvas.width = grassCanvas.height = 128;
  const paint = grassCanvas.getContext("2d");
  if (paint) {
    const pixels = paint.createImageData(128, 128);
    for (let i = 0; i < pixels.data.length; i += 4) {
      const grain = (Math.sin(i * 12.9898) * 43758.5453) % 1;
      pixels.data[i] = 126 + grain * 14;
      pixels.data[i + 1] = 144 + grain * 14;
      pixels.data[i + 2] = 126 + grain * 12;
      pixels.data[i + 3] = 255;
    }
    paint.putImageData(pixels, 0, 0);
    const map = new THREE.CanvasTexture(grassCanvas);
    map.colorSpace = THREE.SRGBColorSpace;
    map.wrapS = map.wrapT = THREE.RepeatWrapping;
    map.repeat.set(12, 12);
    textures.add(map);
    earth.map = map;
  }
  const terrainGeometry = geometry(
    new THREE.PlaneGeometry(32, 30, lowPower ? 20 : 40, lowPower ? 20 : 40)
  );
  terrainGeometry.rotateX(-Math.PI / 2);
  const positions = terrainGeometry.attributes.position;
  for (let i = 0; i < positions.count; i++) {
    const x = positions.getX(i),
      z = positions.getZ(i);
    const edge = Math.min(1, Math.max(0, (Math.abs(x) - 3) / 10));
    const hills =
      (Math.sin(x * 0.39) * Math.cos(z * 0.28) * 0.48 + 0.45) * edge;
    positions.setY(i, hills - Math.max(0, Math.abs(x) - 13) * 0.45);
  }
  terrainGeometry.computeVertexNormals();
  const terrain = new THREE.Mesh(terrainGeometry, earth);
  terrain.receiveShadow = true;
  group.add(terrain);

  const roadGeometry = geometry(new THREE.PlaneGeometry(1.1, 26));
  roadGeometry.rotateX(-Math.PI / 2);
  for (const x of [-5.2, 5.2]) {
    const avenue = new THREE.Mesh(roadGeometry, road);
    avenue.position.set(x, 0.045, 0);
    avenue.receiveShadow = true;
    group.add(avenue);
  }
  const crossGeometry = geometry(new THREE.PlaneGeometry(18, 0.85));
  crossGeometry.rotateX(-Math.PI / 2);
  for (const z of [-6.4, 6.4]) {
    const street = new THREE.Mesh(crossGeometry, road);
    street.position.set(0, 0.05, z);
    street.receiveShadow = true;
    group.add(street);
  }

  const block = geometry(new THREE.BoxGeometry(1, 1, 1));
  const houseCount = lowPower ? 14 : 28;
  const houses = new THREE.InstancedMesh(block, wall, houseCount);
  const accents = new THREE.InstancedMesh(block, secondWall, houseCount);
  const roofs = new THREE.InstancedMesh(block, roof, houseCount);
  const windows = new THREE.InstancedMesh(block, glass, houseCount * 6);
  const matrix = new THREE.Matrix4();
  const quaternion = new THREE.Quaternion();
  const put = (
    mesh: THREE.InstancedMesh,
    i: number,
    x: number,
    y: number,
    z: number,
    sx: number,
    sy: number,
    sz: number
  ) => {
    matrix.compose(
      new THREE.Vector3(x, y, z),
      quaternion,
      new THREE.Vector3(sx, sy, sz)
    );
    mesh.setMatrixAt(i, matrix);
  };
  for (let i = 0; i < houseCount; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const row = Math.floor(i / 2);
    const x = side * (row % 2 === 0 ? 3.15 : 7.6);
    const z = -10.3 + (row % 7) * 3.15;
    const height = 0.7 + (i % 4) * 0.23;
    const width = 1.15 + (i % 3) * 0.2;
    const depth = 1.15;
    put(houses, i, x, height / 2 + 0.07, z, width, height, depth);
    put(
      accents,
      i,
      x + width * 0.27,
      height * 0.4 + 0.07,
      z + 0.08,
      width * 0.3,
      height * 0.8,
      depth * 1.08
    );
    put(roofs, i, x, height + 0.15, z, width * 1.12, 0.14, depth * 1.12);
    for (let j = 0; j < 6; j++) {
      const back = j >= 3;
      put(
        windows,
        i * 6 + j,
        x + ((j % 3) - 1) * width * 0.25,
        height * 0.57 + 0.1,
        z + (back ? -1 : 1) * (depth / 2 + 0.015),
        width * 0.14,
        height * 0.25,
        0.025
      );
    }
  }
  for (const mesh of [houses, accents, roofs, windows]) {
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.instanceMatrix.needsUpdate = true;
    group.add(mesh);
  }

  const treeCount = lowPower ? 24 : 64;
  const trunkGeometry = geometry(
    new THREE.CylinderGeometry(0.075, 0.13, 0.7, 8)
  );
  const canopyGeometry = geometry(new THREE.IcosahedronGeometry(1, 2));
  // Deterministic surface variation produces irregular silhouettes, not identical spheres.
  const vertices = canopyGeometry.attributes.position;
  for (let i = 0; i < vertices.count; i++) {
    const x = vertices.getX(i),
      y = vertices.getY(i),
      z = vertices.getZ(i);
    const r = 1 + Math.sin(x * 18 + y * 11 + z * 7) * 0.06;
    vertices.setXYZ(i, x * r, y * r, z * r);
  }
  canopyGeometry.computeVertexNormals();
  const trunks = new THREE.InstancedMesh(trunkGeometry, bark, treeCount);
  const crowns = new THREE.InstancedMesh(canopyGeometry, leaf, treeCount);
  const highlights = new THREE.InstancedMesh(
    canopyGeometry,
    lighterLeaf,
    treeCount
  );
  for (let i = 0; i < treeCount; i++) {
    const angle = i * 2.399963;
    const radius = 9.5 + (i % 5) * 0.9;
    const x = Math.cos(angle) * radius;
    const z = Math.sin(angle) * radius * 0.9;
    const h = 0.8 + (i % 4) * 0.16;
    const hillside =
      (Math.sin(x * 0.39) * Math.cos(z * 0.28) * 0.48 + 0.45) *
      Math.min(1, Math.max(0, (Math.abs(x) - 3) / 10));
    put(trunks, i, x, 0.35 + hillside, z, 1, h, 1);
    put(crowns, i, x, h * 0.7 + hillside, z, 0.5, h * 0.65, 0.45);
    put(highlights, i, x - 0.15, h + hillside, z - 0.1, 0.38, h * 0.46, 0.36);
  }
  for (const mesh of [trunks, crowns, highlights]) {
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.instanceMatrix.needsUpdate = true;
    group.add(mesh);
  }
  return { group, geometries, materials, textures };
}
