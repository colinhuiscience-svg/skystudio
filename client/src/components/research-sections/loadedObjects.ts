import * as THREE from "three";
import type { GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import type { ResearchSubject } from "./sectionMotion";
export function disposeObject(root: THREE.Object3D) {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();
  const instances = new Set<THREE.InstancedMesh>();
  const bitmaps = new Set<{ close(): void }>();
  root.traverse(object => {
    const mesh = object as THREE.Mesh;
    if ((mesh as THREE.InstancedMesh).isInstancedMesh)
      instances.add(mesh as THREE.InstancedMesh);
    if (mesh.geometry) geometries.add(mesh.geometry);
    if (!mesh.material) return;
    for (const material of Array.isArray(mesh.material)
      ? mesh.material
      : [mesh.material]) {
      materials.add(material);
      for (const value of Object.values(material))
        if (value && typeof value === "object" && value.isTexture)
          textures.add(value);
    }
  });
  for (const texture of textures) {
    const images = Array.isArray(texture.image)
      ? texture.image
      : [texture.image];
    for (const image of images)
      if (image && typeof image.close === "function") bitmaps.add(image);
  }
  for (const instance of instances) instance.dispose();
  for (const resource of [...textures, ...materials, ...geometries])
    resource.dispose();
  for (const bitmap of bitmaps) bitmap.close();
  root.removeFromParent();
}
export function normalizeObject(model: THREE.Object3D, longest = 4.6) {
  model.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(model);
  const size = box.getSize(new THREE.Vector3());
  const dimension = Math.max(size.x, size.y, size.z);
  if (!Number.isFinite(dimension) || dimension <= 0)
    throw new Error("Empty research object");
  model.position.sub(box.getCenter(new THREE.Vector3()));
  const normalized = new THREE.Group();
  normalized.scale.setScalar(longest / dimension);
  normalized.add(model);
  const root = new THREE.Group();
  root.add(normalized);
  return root;
}
export function createLoadedObject(subject: ResearchSubject, gltf: GLTF) {
  const model = gltf.scene;
  let propeller: THREE.Object3D | null = null;
  if (subject === "plane") {
    const remove: THREE.Object3D[] = [];
    model.traverse(object => {
      if (
        /Propeller[._]?Fast|PropellerCowlPlugs|TieDown|HotSpot|Chock|sun_and_view_blocker|panel_blocker/i.test(
          object.name
        )
      )
        remove.push(object);
    });
    remove.forEach(object => object.removeFromParent());
    const blades = model.getObjectByName("Propeller");
    if (blades?.parent) {
      const parent = blades.parent;
      model.updateMatrixWorld(true);
      const pivotPosition = new THREE.Box3()
        .setFromObject(blades)
        .getCenter(new THREE.Vector3());
      parent.worldToLocal(pivotPosition);
      const pivot = new THREE.Group();
      pivot.name = "research-propeller-pivot";
      pivot.position.copy(pivotPosition);
      for (const part of [blades, model.getObjectByName("Spinner")]) {
        if (!part || part.parent !== parent) continue;
        part.position.sub(pivotPosition);
        parent.remove(part);
        pivot.add(part);
      }
      parent.add(pivot);
      propeller = pivot;
    }
    model.rotation.y = Math.PI / 2;
  }
  const originalMaterials = new Set<THREE.Material>();
  const materialCopies = new Map<THREE.Material, THREE.Material>();
  model.traverse(object => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    if (!mesh.geometry.attributes.normal) mesh.geometry.computeVertexNormals();
    const adapt = (source: THREE.Material): THREE.Material => {
      const cached = materialCopies.get(source);
      if (cached) return cached;
      if (
        !(source instanceof THREE.MeshStandardMaterial) &&
        !(source instanceof THREE.MeshBasicMaterial)
      )
        return source;
      const physical = new THREE.MeshPhysicalMaterial({
        name: source.name,
        map: source.map,
        color: source.color,
        side: source.side,
        transparent: source.transparent,
        opacity: source.opacity,
        alphaTest: source.alphaTest,
        metalness:
          source instanceof THREE.MeshStandardMaterial
            ? source.metalness
            : 0.18,
        roughness:
          source instanceof THREE.MeshStandardMaterial
            ? Math.max(0.22, source.roughness)
            : 0.4,
        clearcoat: subject === "plane" ? 0.45 : 0.1,
        clearcoatRoughness: 0.24,
      });
      if (source instanceof THREE.MeshStandardMaterial) {
        physical.normalMap = source.normalMap;
        physical.normalScale.copy(source.normalScale);
        physical.roughnessMap = source.roughnessMap;
        physical.metalnessMap = source.metalnessMap;
        physical.aoMap = source.aoMap;
        physical.emissiveMap = source.emissiveMap;
        physical.emissive.copy(source.emissive);
        physical.emissiveIntensity = Math.min(0.2, source.emissiveIntensity);
      }
      if (subject === "plane") {
        physical.metalness = 0.12;
        physical.roughness = 0.34;
        if (/glass/i.test(source.name)) {
          physical.color.set("#b9d5df");
          physical.transparent = true;
          physical.opacity = 0.32;
          physical.depthWrite = false;
          physical.roughness = 0.08;
          physical.clearcoat = 1;
        } else if (/black|wheel|prop_mat/i.test(source.name)) {
          physical.roughness = 0.74;
          physical.clearcoat = 0;
        }
      }
      originalMaterials.add(source);
      materialCopies.set(source, physical);
      return physical;
    };
    mesh.material = Array.isArray(mesh.material)
      ? mesh.material.map(adapt)
      : adapt(mesh.material);
  });
  // Maps remain owned by their adopted materials, not disposed with the old shells.
  originalMaterials.forEach(material => material.dispose());
  const root = normalizeObject(model, subject === "rocket" ? 4.9 : 4.8);
  const clips = gltf.animations.filter(clip => clip.duration > 0.01);
  const mixer = clips.length ? new THREE.AnimationMixer(model) : null;
  clips.forEach(clip => mixer?.clipAction(clip).play());
  const joints =
    subject === "rover"
      ? ["head", "arm003", "arm002"].flatMap(name => {
          const joint = model.getObjectByName(name);
          return joint ? [{ joint, rest: joint.rotation.clone() }] : [];
        })
      : [];
  return {
    root,
    animate(progress: number, seconds: number, actionPulse = 0) {
      const pulse = Math.max(
        0,
        Math.min(1, Number.isFinite(actionPulse) ? actionPulse : 0)
      );
      if (propeller) propeller.rotation.x = seconds * 19 + pulse * 0.8;
      const p = Math.max(
        0,
        Math.min(1, Number.isFinite(progress) ? progress : 0.42)
      );
      for (const { joint, rest } of joints) {
        joint.rotation.copy(rest);
        if (joint.name === "head")
          joint.rotation.y += (p - 0.42) * 0.5 + pulse * 0.65;
        else if (joint.name === "arm003")
          joint.rotation.z += (p - 0.42) * 0.2 + pulse * 0.16;
        else joint.rotation.x += (p - 0.42) * 0.15 - pulse * 0.12;
      }
      if (mixer)
        mixer.setTime(p * Math.max(...clips.map(clip => clip.duration), 1));
    },
  };
}
