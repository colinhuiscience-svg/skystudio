import * as THREE from "three";
import { ImprovedNoise } from "three/examples/jsm/math/ImprovedNoise.js";
import { cloudTravel } from "./flightComposition";

/** Ray-box traversal adapted from Three.js webgl_volume_cloud, MIT.
 * The bounded density field, daylight model and choreography are SKY-specific.
 * No clock, screen-space postprocessing, external texture or second canvas.
 */
const vertexShader = /* glsl */ `
  in vec3 position;
  uniform mat4 modelMatrix;
  uniform mat4 modelViewMatrix;
  uniform mat4 projectionMatrix;
  uniform vec3 cameraPos;
  out vec3 vOrigin;
  out vec3 vDirection;
  void main() {
    vOrigin = (inverse(modelMatrix) * vec4(cameraPos, 1.0)).xyz;
    vDirection = position - vOrigin;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;
const fragmentShader = /* glsl */ `
  precision highp float;
  precision highp sampler3D;
  uniform sampler3D densityMap;
  uniform float steps;
  uniform float strength;
  in vec3 vOrigin;
  in vec3 vDirection;
  out vec4 color;

  vec2 hitBox(vec3 origin, vec3 direction) {
    vec3 inverseDirection = 1.0 / direction;
    vec3 a = (-0.5 - origin) * inverseDirection;
    vec3 b = (0.5 - origin) * inverseDirection;
    vec3 nearPlane = min(a, b);
    vec3 farPlane = max(a, b);
    return vec2(max(nearPlane.x, max(nearPlane.y, nearPlane.z)),
                min(farPlane.x, min(farPlane.y, farPlane.z)));
  }
  float density(vec3 p) {
    if (any(lessThan(p, vec3(0.0))) || any(greaterThan(p, vec3(1.0)))) return 0.0;
    return texture(densityMap, p).r;
  }
  vec3 toDisplay(vec3 value) {
    return mix(value * 12.92, 1.055 * pow(max(value, vec3(0.0)), vec3(1.0/2.4)) - 0.055,
      step(vec3(0.0031308), value));
  }
  void main() {
    vec3 ray = normalize(vDirection);
    vec2 bounds = hitBox(vOrigin, ray);
    bounds.x = max(bounds.x, 0.0);
    if (bounds.x >= bounds.y) discard;
    float delta = (bounds.y - bounds.x) / steps;
    // Stable screen-space dithering, not animated grain or a temporal loop.
    float jitter = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898,78.233))) * 43758.5453);
    vec3 p = vOrigin + ray * (bounds.x + delta * jitter);
    vec4 sum = vec4(0.0);
    vec3 sun = normalize(vec3(-0.48, 0.8, 0.35));
    for (int i = 0; i < 40; i++) {
      if (float(i) >= steps || sum.a > 0.965) break;
      vec3 coord = p + 0.5;
      float d = smoothstep(0.075, 0.55, density(coord));
      float alpha = 1.0 - exp(-d * delta * 13.0 * strength);
      if (alpha > 0.001) {
        float occlusion = density(coord + sun * 0.06) * 0.7 + density(coord + sun * 0.15) * 0.3;
        float daylight = clamp(1.0 - occlusion * 0.8, 0.22, 1.0);
        vec3 shade = mix(vec3(0.36,0.47,0.57), vec3(0.94,0.95,0.91), daylight);
        shade += vec3(0.08,0.055,0.025) * pow(daylight, 5.0);
        sum.rgb += (1.0 - sum.a) * alpha * shade;
        sum.a += (1.0 - sum.a) * alpha;
      }
      p += ray * delta;
    }
    if (sum.a < 0.005) discard;
    color = vec4(toDisplay(sum.rgb / max(sum.a, 0.001)), sum.a);
  }
`;

export type FlightAtmosphere = {
  group: THREE.Group;
  geometry: THREE.BoxGeometry;
  texture: THREE.Data3DTexture;
  materials: THREE.RawShaderMaterial[];
  update: (
    camera: THREE.PerspectiveCamera,
    progress: number,
    target: readonly number[]
  ) => void;
};

export function createFlightAtmosphere(
  lowPower: boolean,
  mobile: boolean
): FlightAtmosphere {
  const size = lowPower ? 32 : mobile ? 48 : 64;
  const noise = new ImprovedNoise();
  const field = new Uint8Array(size * size * size);
  let index = 0;
  for (let z = 0; z < size; z++) {
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const nx = (x / (size - 1) - 0.5) * 2;
        const ny = (y / (size - 1) - 0.5) * 2;
        const nz = (z / (size - 1) - 0.5) * 2;
        const envelope = Math.max(
          0,
          1 - Math.pow(Math.abs(nx), 4) - ny * ny - Math.pow(Math.abs(nz), 4)
        );
        const billow =
          0.62 + noise.noise(nx * 2.3 + 11, ny * 2.7 + 7, nz * 2.1 + 5) * 0.36;
        const detail = noise.noise(nx * 7.4 + 20, ny * 7.4, nz * 7.4) * 0.11;
        field[index++] = Math.round(
          Math.max(0, Math.min(1, envelope * (billow + detail))) * 255
        );
      }
    }
  }
  const texture = new THREE.Data3DTexture(field, size, size, size);
  texture.format = THREE.RedFormat;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.unpackAlignment = 1;
  texture.needsUpdate = true;
  const geometry = new THREE.BoxGeometry(1, 1, 1);
  const group = new THREE.Group();
  group.name = "sky-volumetric-atmosphere";
  const materials: THREE.RawShaderMaterial[] = [];
  const placements = [
    [-8.5, 0.5, -9, 13, 3.8, 7],
    [7.8, -2.7, -6.5, 14, 4.6, 8],
    [-7.5, -2.8, 2, 10, 3.8, 6],
    [8.5, 3.6, -3, 11, 4.4, 6],
    [0, -4.7, -9, 20, 4.5, 9],
  ];
  const count = lowPower ? 2 : mobile ? 3 : 5;
  for (let i = 0; i < count; i++) {
    const [x, y, z, sx, sy, sz] = placements[i];
    const material = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      uniforms: {
        densityMap: { value: texture },
        cameraPos: { value: new THREE.Vector3() },
        steps: { value: lowPower ? 12 : mobile ? 20 : 32 },
        strength: { value: 0.85 },
      },
      vertexShader,
      fragmentShader,
      side: THREE.BackSide,
      transparent: true,
      depthWrite: false,
    });
    material.toneMapped = false;
    materials.push(material);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    mesh.scale.set(sx, sy, sz);
    mesh.renderOrder = 2;
    mesh.userData.basePosition = [x, y, z];
    group.add(mesh);
  }
  return {
    group,
    geometry,
    texture,
    materials,
    update(camera, progress, target) {
      const held = cloudTravel(progress);
      group.position.set(target[0], target[1], target[2]);
      materials.forEach(material =>
        material.uniforms.cameraPos.value.copy(camera.position)
      );
      group.children.forEach((mesh, i) => {
        const [x, y, z] = mesh.userData.basePosition as number[];
        mesh.position.set(
          x + Math.sin(held * 0.8 + i) * 0.8,
          y,
          z - held * 0.25
        );
      });
    },
  };
}
