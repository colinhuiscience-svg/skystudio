import * as THREE from "three";
import { GLTFExporter } from "three/examples/jsm/exporters/GLTFExporter.js";
import { mkdir, writeFile } from "node:fs/promises";

// Geometry generation needs no DOM or image decoding. Runtime uses local atlases.
const originalLoad = THREE.TextureLoader.prototype.load;
THREE.TextureLoader.prototype.load = function () {
  return new THREE.Texture();
};
const { Tree, TreePreset } = await import("@dgreenheck/ez-tree");
THREE.TextureLoader.prototype.load = originalLoad;

// GLTFExporter uses FileReader only to convert its final buffer Blob.
globalThis.FileReader = class {
  readAsArrayBuffer(blob) {
    blob.arrayBuffer().then(result => {
      this.result = result;
      this.onloadend?.();
    });
  }
  readAsDataURL(blob) {
    blob.arrayBuffer().then(result => {
      this.result = `data:${blob.type};base64,${Buffer.from(result).toString("base64")}`;
      this.onloadend?.();
    });
  }
};
const output = new URL("../client/public/flight/forest/", import.meta.url);
await mkdir(output, { recursive: true });
const report = [];
for (const lowPower of [false, true]) {
  const scene = new THREE.Group();
  for (const [species, preset, seed] of [
    ["ash", "Ash Small", 117],
    ["oak", "Oak Small", 233],
    ["pine", "Pine Small", 491],
  ]) {
    const tree = new Tree();
    tree.options.copy(TreePreset[preset]);
    tree.options.seed = seed;
    tree.options.branch.levels = 2;
    Object.assign(
      tree.options.branch.children,
      lowPower ? { 0: 5, 1: 3 } : { 0: 8, 1: 5 }
    );
    Object.assign(
      tree.options.branch.sections,
      lowPower ? { 0: 6, 1: 4, 2: 3, 3: 2 } : { 0: 10, 1: 7, 2: 5, 3: 3 }
    );
    Object.assign(
      tree.options.branch.segments,
      lowPower ? { 0: 5, 1: 4, 2: 3, 3: 3 } : { 0: 7, 1: 5, 2: 4, 3: 3 }
    );
    tree.options.leaves.count = lowPower ? 6 : 10;
    tree.options.leaves.billboard = lowPower ? "single" : "double";
    tree.options.leaves.size *= lowPower ? 1.18 : 1;
    tree.options.bark.textured = false;
    tree.options.trellis.enabled = false;
    tree.generate();
    const box = new THREE.Box3().setFromObject(tree);
    const size = box.getSize(new THREE.Vector3());
    const scale = 2.2 / size.y;
    const xzCenter = box.getCenter(new THREE.Vector3());
    for (const [kind, mesh] of [
      ["branches", tree.branchesMesh],
      ["leaves", tree.leavesMesh],
    ]) {
      mesh.geometry.translate(-xzCenter.x, -box.min.y, -xzCenter.z);
      mesh.geometry.scale(scale, scale, scale);
      mesh.geometry.deleteAttribute("windFactor");
      mesh.name = `${species}-${kind}`;
      mesh.material.dispose();
      mesh.material = new THREE.MeshStandardMaterial({
        name: mesh.name,
        color: kind === "branches" ? 0x5b5541 : 0x8d9e64,
        roughness: 0.92,
        side: kind === "leaves" ? THREE.DoubleSide : THREE.FrontSide,
      });
      mesh.material.onBeforeCompile = () => {};
      scene.add(mesh);
    }
    report.push({ lowPower, species, triangles: tree.triangleCount });
  }
  const bytes = await new GLTFExporter().parseAsync(scene, {
    binary: true,
    onlyVisible: true,
  });
  const file = lowPower ? "forest-low.glb" : "forest-standard.glb";
  await writeFile(new URL(file, output), Buffer.from(bytes));
  console.log(file, bytes.byteLength, "bytes");
  for (const mesh of scene.children) {
    mesh.geometry.dispose();
    mesh.material.dispose();
  }
}
await writeFile(
  new URL("geometry-report.json", output),
  JSON.stringify(report, null, 2) + "\n"
);
console.log(JSON.stringify(report));
