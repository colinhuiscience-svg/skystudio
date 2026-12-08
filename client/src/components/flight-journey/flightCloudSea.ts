import * as THREE from "three";
import { cloudTravel } from "./flightComposition";

/** Real photographic alpha sheets in world space, not opaque picture rectangles.
 * The source pixels are SKY's existing sky photo; clouds have native-scroll depth.
 * Hardware raymarched clouds can complement this bounded software/mobile layer.
 */
export function createFlightCloudSea(
  maps: readonly THREE.Texture[],
  lowPower: boolean,
  mobile: boolean
) {
  const group = new THREE.Group();
  group.name = "sky-photographic-cloud-sea";
  const placements = [
    [-9, -3.8, -11, 17, 0, 0.72],
    [8, -4.2, -10, 18, 1, 0.72],
    [0, -5.4, -18, 31, 2, 0.8],
    [-13, 2.4, -20, 23, 0, 0.4],
    [13, 2.8, -21, 22, 2, 0.42],
    [-4, -1.2, -27, 20, 1, 0.45],
    [15, -2.2, -30, 24, 0, 0.48],
  ];
  const materials: THREE.SpriteMaterial[] = [];
  const count = lowPower ? 3 : mobile ? 5 : 7;
  const clouds = placements
    .slice(0, count)
    .map(([x, y, z, width, mapIndex, opacity], index) => {
      const material = new THREE.SpriteMaterial({
        map: maps[mapIndex],
        color: 0xf2f6f3,
        opacity,
        transparent: true,
        depthWrite: false,
        fog: true,
        toneMapped: false,
        rotation: ((index % 3) - 1) * 0.04,
      });
      materials.push(material);
      const sprite = new THREE.Sprite(material);
      sprite.name = `sky-cloud-bank-${index}`;
      sprite.position.set(x, y, z);
      sprite.scale.set(width, width * 0.5625, 1);
      sprite.visible = false;
      group.add(sprite);
      return { sprite, x, y, z };
    });
  const lensMaterial = new THREE.SpriteMaterial({
    map: maps[0],
    color: 0xf2f6f3,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    toneMapped: false,
    fog: false,
  });
  materials.push(lensMaterial);
  const lens = new THREE.Sprite(lensMaterial);
  lens.name = "sky-cloud-lens";
  lens.visible = false;
  group.add(lens);
  const direction = new THREE.Vector3();
  return {
    group,
    materials,
    update(camera: THREE.PerspectiveCamera, progress: number, cover = 0) {
      const travel = cloudTravel(progress);
      for (const [index, cloud] of clouds.entries()) {
        cloud.sprite.visible = Boolean(cloud.sprite.material.map?.image);
        cloud.sprite.position.set(
          cloud.x + travel * (index % 2 ? -0.22 : 0.28),
          cloud.y - travel * 0.07,
          cloud.z - travel * 0.32
        );
      }
      const safeCover = Number.isFinite(cover)
        ? Math.max(0, Math.min(1, cover))
        : 0;
      lens.visible = safeCover > 0.02 && Boolean(lensMaterial.map?.image);
      lensMaterial.opacity = Math.pow(safeCover, 4) * 0.65;
      if (lens.visible) {
        camera.getWorldDirection(direction);
        lens.position.copy(camera.position).addScaledVector(direction, 1.5);
        const height = Math.tan((camera.fov * Math.PI) / 360) * 3.6;
        lens.scale.set(
          height * Math.max(1.8, camera.aspect * 1.5),
          height * 1.5,
          1
        );
      }
    },
  };
}
