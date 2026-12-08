import { useEffect, useRef } from "react";
import type { MutableRefObject } from "react";
import type {
  BufferGeometry,
  Group,
  Material,
  Mesh,
  Object3D,
  PerspectiveCamera,
  Scene,
  Sprite,
  SpriteMaterial,
  Texture,
  WebGLRenderer,
  WebGLRenderTarget,
} from "three";
import { flightPose, clampFlightProgress } from "./flightTimeline";
import { smoothFlightProgress } from "./flightMotion";
import { createFlightForest } from "./flightForest";
import { sceneryProgress, flightGroundPose } from "./flightComposition";
import { applyFlightHaze } from "./flightHaze";
import {
  createFlightAtmosphere,
  type FlightAtmosphere,
} from "./flightAtmosphere";
import { createFlightLandscape } from "./flightLandscape";

export type FlightSceneProps = {
  progressRef: MutableRefObject<number>;
  lowPower: boolean;
};

const assetDirectory = `${import.meta.env.BASE_URL}flight/`;
const unit = (value: number) => Math.max(0, Math.min(1, value));

/** Collect shared resources once, including resources in an unadopted GLTF. */
function collectResources(
  roots: Object3D[],
  geometries: Set<BufferGeometry>,
  materials: Set<Material>,
  textures: Set<Texture>
) {
  for (const root of roots) {
    root.traverse(object => {
      const drawable = object as Mesh;
      if (drawable.geometry) geometries.add(drawable.geometry);
      if (!drawable.material) return;
      const entries = Array.isArray(drawable.material)
        ? drawable.material
        : [drawable.material];
      for (const material of entries) {
        materials.add(material);
        for (const value of Object.values(material)) {
          if (value && typeof value === "object" && "isTexture" in value) {
            if (value.isTexture) textures.add(value as Texture);
          }
        }
      }
    });
  }
}

function disposeResources(
  geometries: Set<BufferGeometry>,
  materials: Set<Material>,
  textures: Set<Texture>
) {
  // Cleanup must never turn an unavailable decorative scene into a page error.
  for (const resource of [...textures, ...materials, ...geometries]) {
    try {
      resource.dispose();
    } catch {
      // A lost context may already have released the underlying GPU resource.
    }
  }
  textures.clear();
  materials.clear();
  geometries.clear();
}

function disposeUnadopted(roots: Object3D[]) {
  const geometries = new Set<BufferGeometry>();
  const materials = new Set<Material>();
  const textures = new Set<Texture>();
  collectResources(roots, geometries, materials, textures);
  disposeResources(geometries, materials, textures);
}

/**
 * Decorative, native-scroll flight. All reading and account actions live in HTML
 * outside this scene. The parent decides whether to mount the motion renderer.
 */
export default function FlightScene({
  progressRef,
  lowPower,
}: FlightSceneProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fallbackRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const root = rootRef.current;
    const canvas = canvasRef.current;
    const fallback = fallbackRef.current;
    if (!root || !canvas || !fallback) return;

    let disposed = false;
    let failed = false;
    let initializing = false;
    let listenersRemoved = false;
    let visible = false;
    let frame: number | null = null;
    let loadTimeout: ReturnType<typeof setTimeout> | null = null;
    let controller: AbortController | null = null;
    let intersectionObserver: IntersectionObserver | null = null;
    let resizeObserver: ResizeObserver | null = null;
    let renderer: WebGLRenderer | null = null;
    let scene: Scene | null = null;
    let camera: PerspectiveCamera | null = null;
    let aircraft: Group | null = null;
    let wingmate: Group | null = null;
    let rotor: Object3D | null = null;
    let wingmateRotor: Object3D | null = null;
    let airfield: Group | null = null;
    let cloudGroup: Group | null = null;
    let lastWidth = 0;
    let lastHeight = 0;
    let lastDpr = 0;
    let lastSignature = "";
    let lastRenderAt = 0;
    let lastRotorAt = 0;
    let rotorPhase = 0;
    let renderedProgress: number | null = null;
    let lastProgressAt: number | null = null;
    let atmosphere: FlightAtmosphere | null = null;
    let landscape: ReturnType<typeof createFlightLandscape> | null = null;
    let environmentTarget: WebGLRenderTarget | null = null;
    let softwareRenderer = false;
    let modelDrawn = false;
    let shaderFailed = false;
    let groundOffset = -0.9;
    const geometries = new Set<BufferGeometry>();
    const materials = new Set<Material>();
    const textures = new Set<Texture>();
    const wingmateMaterials: Material[] = [];
    const airfieldMaterials: Array<{ material: Material; opacity: number }> =
      [];
    const clouds: Array<{
      sprite: Sprite;
      material: SpriteMaterial;
      x: number;
      y: number;
      z: number;
      opacity: number;
    }> = [];

    const showFallback = (status: "loading" | "fallback") => {
      delete root.dataset.sceneReady;
      root.dataset.sceneStatus = status;
      canvas.style.opacity = "0";
      canvas.style.visibility = "hidden";
      fallback.style.opacity = "1";
      fallback.style.visibility = "visible";
    };
    showFallback("loading");

    const cancelFrame = () => {
      if (frame !== null) window.cancelAnimationFrame(frame);
      frame = null;
      lastRotorAt = 0;
      renderedProgress = null;
      lastProgressAt = null;
    };

    const stopLoading = () => {
      controller?.abort();
      controller = null;
      if (loadTimeout !== null) clearTimeout(loadTimeout);
      loadTimeout = null;
    };

    const releaseScene = () => {
      // The clone shares geometry but owns its fading materials. Sets dedupe both.
      if (scene) collectResources([scene], geometries, materials, textures);
      environmentTarget?.dispose();
      environmentTarget = null;
      atmosphere = null;
      landscape = null;
      scene?.traverse(object => {
        const instanced = object as Object3D & {
          isInstancedMesh?: boolean;
          dispose?: () => void;
        };
        if (instanced.isInstancedMesh) instanced.dispose?.();
        const light = object as Object3D & { shadow?: { dispose: () => void } };
        light.shadow?.dispose();
      });
      disposeResources(geometries, materials, textures);
      const oldRenderer = renderer;
      renderer = null;
      scene?.clear();
      scene = null;
      camera = null;
      aircraft = null;
      wingmate = null;
      rotor = null;
      wingmateRotor = null;
      airfield = null;
      cloudGroup = null;
      clouds.length = 0;
      wingmateMaterials.length = 0;
      airfieldMaterials.length = 0;
      if (oldRenderer) {
        try {
          oldRenderer.renderLists.dispose();
          oldRenderer.dispose();
          // React/Preview can rerun this effect while retaining the same canvas.
          // Losing its context here prevents the next renderer from initializing.
          // Model, texture, shadow, PMREM and renderer caches are disposed above.
        } catch {
          // WebGL/context disposal is best-effort; the fallback is independent.
        }
      }
    };

    const withinViewport = () => {
      const rect = root.getBoundingClientRect();
      return (
        rect.width > 0 &&
        rect.height > 0 &&
        rect.bottom > 0 &&
        rect.top < window.innerHeight &&
        rect.right > 0 &&
        rect.left < window.innerWidth
      );
    };

    const removeListeners = () => {
      if (listenersRemoved) return;
      listenersRemoved = true;
      intersectionObserver?.disconnect();
      resizeObserver?.disconnect();
      intersectionObserver = null;
      resizeObserver = null;
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("pageshow", onPageShow);
      document.removeEventListener("visibilitychange", onVisibility);
      canvas.removeEventListener("webglcontextlost", onContextLost);
      window.visualViewport?.removeEventListener("resize", onResize);
    };

    const failToStatic = () => {
      if (disposed || failed) return;
      failed = true;
      cancelFrame();
      stopLoading();
      removeListeners();
      showFallback("fallback");
      releaseScene();
    };

    const render = (now = performance.now()) => {
      frame = null;
      if (disposed || failed || !visible || document.hidden) return;
      if (!renderer || !scene || !camera || !aircraft || !wingmate) {
        void initialize();
        return;
      }
      try {
        if (renderer.getContext().isContextLost()) {
          failToStatic();
          return;
        }
        const bounds = root.getBoundingClientRect();
        if (bounds.width <= 0 || bounds.height <= 0) return;
        const width = Math.max(1, Math.round(bounds.width));
        const height = Math.max(1, Math.round(bounds.height));
        const mobile = window.innerWidth <= 800;
        const dpr = Math.min(
          window.devicePixelRatio || 1,
          lowPower || softwareRenderer ? 1 : mobile ? 1.25 : 1.5
        );
        const resized =
          width !== lastWidth || height !== lastHeight || dpr !== lastDpr;
        if (resized) {
          renderer.setPixelRatio(dpr);
          renderer.setSize(width, height, false);
          camera.aspect = width / height;
          // Fit the miniature world into its scenic rail on desktop and mobile.
          // A wider portrait FOV preserves wing tips without shifting the camera.
          const halfFov = (38 * Math.PI) / 360;
          camera.fov = Math.min(
            72,
            (Math.atan(Math.tan(halfFov) / Math.min(1, camera.aspect)) * 360) /
              Math.PI
          );
          camera.updateProjectionMatrix();
          lastWidth = width;
          lastHeight = height;
          lastDpr = dpr;
        }

        const targetProgress = clampFlightProgress(progressRef.current);
        const elapsed =
          lastProgressAt === null ? 0 : (now - lastProgressAt) / 1000;
        const progress = smoothFlightProgress(
          renderedProgress,
          targetProgress,
          elapsed
        );
        renderedProgress = progress;
        lastProgressAt = now;
        const smoothing = progress !== targetProgress;
        const pose = flightPose(progress, mobile);
        const partnership = unit(pose.wingmate);
        const runwayOpacity = unit(pose.runway);
        // The world stays scroll-driven; only the propeller runs during reading.
        const scenicProgress = sceneryProgress(progress);
        const signature = [
          ...pose.position,
          ...pose.rotation,
          ...pose.camera,
          ...pose.target,
          partnership,
          runwayOpacity,
          scenicProgress,
        ].join(":");
        const changed = resized || signature !== lastSignature;
        const idleRate = lowPower || softwareRenderer ? 15 : mobile ? 24 : 30;
        // A single bounded loop exists only while a visible propeller is turning.
        // Geometry/camera/clouds remain scroll-driven; no time-based camera sway.
        if (!changed && (!rotor || now - lastRenderAt < 1000 / idleRate)) {
          if (rotor || smoothing) invalidate();
          return;
        }
        if (lastRotorAt > 0) {
          rotorPhase =
            (rotorPhase +
              Math.min(0.1, (now - lastRotorAt) / 1000) * Math.PI * 16) %
            (Math.PI * 2);
        }
        lastRotorAt = now;
        renderer.shadowMap.needsUpdate = changed;

        aircraft.position.set(...pose.position);
        aircraft.rotation.set(...pose.rotation);
        camera.position.set(...pose.camera);
        camera.lookAt(...pose.target);
        // One anchor and one peer, with a fixed formation offset and no scale pop.
        wingmate.visible = partnership > 0;
        if (wingmate.visible) {
          wingmate.position.set(
            pose.position[0] + 2.75,
            pose.position[1] + 0.45,
            pose.position[2] + 1.7
          );
          wingmate.rotation.copy(aircraft.rotation);
          for (const material of wingmateMaterials) {
            material.opacity = partnership;
            material.depthWrite = partnership > 0.98;
          }
        }
        const rotorAngle = rotorPhase;
        if (rotor) rotor.rotation.x = rotorAngle;
        if (wingmateRotor) wingmateRotor.rotation.x = rotorAngle;

        if (airfield) {
          airfield.visible = runwayOpacity > 0;
          // The airfield is level, not attached to the aircraft's bank or climb.
          const groundPose = flightGroundPose(mobile);
          airfield.position.set(
            groundPose.position[0],
            groundPose.position[1] + groundOffset,
            groundPose.position[2]
          );
          for (const entry of airfieldMaterials) {
            entry.material.opacity = entry.opacity * runwayOpacity;
          }
        }
        if (landscape) {
          const groundPose = flightGroundPose(mobile);
          landscape.group.position.set(
            groundPose.position[0],
            groundPose.position[1] +
              groundOffset -
              0.035 -
              (1 - runwayOpacity) * 1.2,
            groundPose.position[2] - scenicProgress * 1.25
          );
          landscape.group.rotation.y = -scenicProgress * 0.035;
        }
        atmosphere?.update(camera, progress, pose.target);
        if (cloudGroup) {
          cloudGroup.position.set(...pose.target);
          for (let index = 0; index < clouds.length; index += 1) {
            const cloud = clouds[index];
            const parallax = index % 2 === 0 ? 0.12 : -0.08;
            cloud.sprite.position.set(
              cloud.x + scenicProgress * parallax,
              cloud.y - scenicProgress * 0.06,
              cloud.z
            );
          }
        }

        modelDrawn = false;
        renderer.render(scene, camera);
        // A render can synchronously lose its context without throwing.
        if (disposed || failed || renderer.getContext().isContextLost()) {
          failToStatic();
          return;
        }
        if (shaderFailed || !modelDrawn || renderer.info.render.calls === 0) {
          failToStatic();
          return;
        }
        lastSignature = signature;
        lastRenderAt = now;
        // This is the only path to ready: an actual successful model draw.
        if (root.dataset.sceneReady !== "true") {
          root.dataset.sceneReady = "true";
          root.dataset.sceneStatus = "ready";
          canvas.style.visibility = "visible";
          canvas.style.opacity = "1";
          fallback.style.visibility = "hidden";
          fallback.style.opacity = "0";
        }
        if (rotor || smoothing) invalidate();
      } catch {
        failToStatic();
      }
    };

    const invalidate = () => {
      if (disposed || failed || !visible || document.hidden) return;
      if (frame === null) frame = window.requestAnimationFrame(render);
    };

    const initialize = async () => {
      if (
        initializing ||
        renderer ||
        disposed ||
        failed ||
        !visible ||
        document.hidden
      ) {
        return;
      }
      initializing = true;
      try {
        const [THREE, { GLTFLoader }, { Sky }] = await Promise.all([
          import("three"),
          import("three/examples/jsm/loaders/GLTFLoader.js"),
          import("three/examples/jsm/objects/Sky.js"),
        ]);
        if (disposed || failed || !visible || document.hidden) return;
        const context = canvas.getContext("webgl2", {
          alpha: true,
          antialias: !lowPower,
          powerPreference: lowPower ? "low-power" : "default",
          preserveDrawingBuffer: false,
        });
        if (!context) {
          failToStatic();
          return;
        }
        renderer = new THREE.WebGLRenderer({
          canvas,
          context,
          alpha: true,
          antialias: !lowPower,
          powerPreference: lowPower ? "low-power" : "default",
        });
        if (disposed || failed) {
          releaseScene();
          return;
        }
        // Flag compiler failure without disposing objects in the middle of a draw.
        renderer.debug.onShaderError = () => {
          shaderFailed = true;
        };
        const debugRenderer = context.getExtension("WEBGL_debug_renderer_info");
        softwareRenderer = Boolean(
          debugRenderer &&
            /SwiftShader|llvmpipe|software/i.test(
              String(
                context.getParameter(debugRenderer.UNMASKED_RENDERER_WEBGL)
              )
            )
        );
        root.dataset.renderQuality = softwareRenderer
          ? "simplified"
          : lowPower
            ? "low-power"
            : "standard";
        renderer.setClearColor(0x000000, 0);
        renderer.outputColorSpace = THREE.SRGBColorSpace;
        renderer.toneMapping = THREE.ACESFilmicToneMapping;
        renderer.toneMappingExposure = 0.82;
        renderer.shadowMap.enabled = true;
        renderer.shadowMap.type = THREE.PCFShadowMap;
        renderer.shadowMap.autoUpdate = false;
        scene = new THREE.Scene();
        camera = new THREE.PerspectiveCamera(38, 1, 0.1, 100);
        scene.fog = new THREE.FogExp2(0xaac6d4, 0.016);
        scene.add(new THREE.HemisphereLight(0xdcecf3, 0x596655, 0.52));
        const sunlight = new THREE.DirectionalLight(0xffefd8, 2.0);
        sunlight.position.set(-7, 12, 7);
        sunlight.castShadow = true;
        sunlight.shadow.mapSize.set(
          lowPower || window.innerWidth <= 800 ? 512 : 1024,
          lowPower || window.innerWidth <= 800 ? 512 : 1024
        );
        sunlight.shadow.camera.left = sunlight.shadow.camera.bottom = -16;
        sunlight.shadow.camera.right = sunlight.shadow.camera.top = 16;
        sunlight.shadow.camera.near = 0.1;
        sunlight.shadow.camera.far = 45;
        sunlight.shadow.normalBias = 0.035;
        sunlight.shadow.bias = -0.00015;
        scene.add(sunlight);
        const fill = new THREE.DirectionalLight(0xb9d9e6, 0.4);
        fill.position.set(5, 2, 4);
        scene.add(fill);
        // Generate a daylight reflection environment locally once; no hosted HDR.
        const sky = new Sky();
        sky.scale.setScalar(40);
        sky.material.uniforms.turbidity.value = 3.5;
        sky.material.uniforms.rayleigh.value = 1.5;
        sky.material.uniforms.mieCoefficient.value = 0.005;
        sky.material.uniforms.mieDirectionalG.value = 0.7;
        sky.material.uniforms.sunPosition.value.copy(sunlight.position);
        const environmentScene = new THREE.Scene();
        environmentScene.add(sky);
        const pmrem = new THREE.PMREMGenerator(renderer);
        try {
          environmentTarget = pmrem.fromScene(environmentScene, 0.05, 0.1, 100);
          scene.environment = environmentTarget.texture;
          scene.environmentIntensity = 0.055;
        } finally {
          pmrem.dispose();
          sky.geometry.dispose();
          sky.material.dispose();
          environmentScene.clear();
        }

        controller = new AbortController();
        loadTimeout = setTimeout(() => {
          controller?.abort();
          failToStatic();
        }, 12_000);
        const response = await fetch(`${assetDirectory}c172p-sky.glb`, {
          signal: controller.signal,
          credentials: "same-origin",
        });
        if (!response.ok) throw new Error("Aircraft asset unavailable");
        const bytes = await response.arrayBuffer();
        if (loadTimeout !== null) clearTimeout(loadTimeout);
        loadTimeout = null;
        controller = null;
        if (disposed || failed) return;
        const loaded = await new GLTFLoader().parseAsync(bytes, assetDirectory);
        // parseAsync is not abortable. Its late result still belongs to us.
        if (disposed || failed || !scene || !renderer) {
          disposeUnadopted(loaded.scenes);
          return;
        }
        collectResources(loaded.scenes, geometries, materials, textures);
        const model = loaded.scene;
        const groundEquipment: Object3D[] = [];
        model.traverse(object => {
          if (
            /Propeller[._]?Fast|PropellerCowlPlugs|TieDown|Tiedown|HotSpot|Chock|sun_and_view_blocker|panel_blocker/i.test(
              object.name
            )
          )
            groundEquipment.push(object);
        });
        groundEquipment.forEach(object => object.removeFromParent());
        // AC3D is Y-up with the nose along -X; align it to the previous +Z path.
        model.rotation.y = Math.PI / 2;
        model.updateMatrixWorld(true);
        const box = new THREE.Box3().setFromObject(model);
        const size = box.getSize(new THREE.Vector3());
        const longest = Math.max(size.x, size.y, size.z);
        if (!Number.isFinite(longest) || longest <= 0) {
          throw new Error("Aircraft geometry unavailable");
        }
        const scale = 4.2 / longest;
        groundOffset = -(size.y * scale) / 2 - 0.015;

        model.traverse(object => {
          const mesh = object as Mesh;
          if (!mesh.isMesh) return;
          mesh.castShadow = true;
          mesh.receiveShadow = true;
          if (!mesh.geometry.attributes.normal)
            mesh.geometry.computeVertexNormals();
          mesh.onAfterRender = () => {
            modelDrawn = true;
          };
          const entries = Array.isArray(mesh.material)
            ? mesh.material
            : [mesh.material];
          const adapted = entries.map(material => {
            if (!(material instanceof THREE.MeshStandardMaterial))
              return material;
            const name = material.name.toLowerCase();
            const physical = new THREE.MeshPhysicalMaterial({
              name: material.name,
              map: material.map,
              normalMap: material.normalMap,
              normalScale: material.normalScale,
              transparent: material.transparent,
              opacity: material.opacity,
              side: material.side,
              metalness: 0.12,
              roughness: 0.34,
              clearcoat: 0.5,
              clearcoatRoughness: 0.2,
            });
            physical.color.copy(material.color);
            if (name.includes("glass")) {
              physical.color.set("#b8d5e3");
              physical.transparent = true;
              physical.opacity = 0.3;
              physical.depthWrite = false;
              physical.roughness = 0.13;
              physical.clearcoat = 1;
            } else if (
              name.includes("black") ||
              name.includes("wheel") ||
              name.includes("prop_mat")
            ) {
              physical.color.set("#34444c");
              physical.roughness = 0.72;
              physical.clearcoat = 0;
            } else if (material.map) {
              physical.color.set("#eef1ed");
            } else {
              physical.color.set("#9aacb4");
              physical.metalness = 0.32;
            }
            materials.add(physical);
            return physical;
          });
          mesh.material = Array.isArray(mesh.material) ? adapted : adapted[0];
        });

        const propeller = model.getObjectByName("Propeller");
        if (propeller?.parent) {
          const parent = propeller.parent;
          const pivotPosition = new THREE.Box3()
            .setFromObject(propeller)
            .getCenter(new THREE.Vector3());
          parent.worldToLocal(pivotPosition);
          const pivot = new THREE.Group();
          pivot.name = "sky-propeller-pivot";
          pivot.position.copy(pivotPosition);
          const spinner = model.getObjectByName("Spinner");
          for (const part of [propeller, spinner]) {
            if (!part || part.parent !== parent) continue;
            part.position.sub(pivotPosition);
            parent.remove(part);
            pivot.add(part);
          }
          parent.add(pivot);
          rotor = pivot;
          pivot.traverse(object => {
            const blade = object as Mesh;
            if (blade.isMesh) blade.castShadow = false;
          });
        }
        const center = box.getCenter(new THREE.Vector3());
        model.position.sub(center);
        const normalized = new THREE.Group();
        normalized.scale.setScalar(scale);
        normalized.add(model);
        aircraft = new THREE.Group();
        aircraft.name = "sky-anchor-aircraft";
        aircraft.add(normalized);
        scene.add(aircraft);

        wingmate = aircraft.clone(true);
        wingmate.name = "sky-wingmate-aircraft";
        wingmate.visible = false;
        const cloneMaterials = new Map<Material, Material>();
        wingmate.traverse(object => {
          const mesh = object as Mesh;
          if (!mesh.isMesh) return;
          const cloneMaterial = (source: Material) => {
            let copy = cloneMaterials.get(source);
            if (!copy) {
              copy = source.clone();
              copy.transparent = true;
              copy.opacity = 0;
              copy.depthWrite = false;
              cloneMaterials.set(source, copy);
              materials.add(copy);
              wingmateMaterials.push(copy);
            }
            return copy;
          };
          mesh.material = Array.isArray(mesh.material)
            ? mesh.material.map(cloneMaterial)
            : cloneMaterial(mesh.material);
        });
        wingmateRotor = wingmate.getObjectByName("sky-propeller-pivot") ?? null;
        scene.add(wingmate);

        airfield = new THREE.Group();
        airfield.name = "sky-airfield";
        const groundGeometry = new THREE.PlaneGeometry(2.4, 24);
        geometries.add(groundGeometry);
        const groundMaterial = new THREE.MeshStandardMaterial({
          color: 0x68777b,
          roughness: 0.95,
          transparent: true,
          opacity: 0.94,
          depthWrite: false,
          side: THREE.DoubleSide,
        });
        materials.add(groundMaterial);
        airfieldMaterials.push({ material: groundMaterial, opacity: 0.94 });
        const ground = new THREE.Mesh(groundGeometry, groundMaterial);
        ground.rotation.x = -Math.PI / 2;
        ground.receiveShadow = true;
        airfield.add(ground);
        const edgeGeometry = new THREE.BufferGeometry().setFromPoints([
          new THREE.Vector3(-1.2, 0.012, -6.5),
          new THREE.Vector3(-1.2, 0.012, 6.5),
          new THREE.Vector3(1.2, 0.012, -6.5),
          new THREE.Vector3(1.2, 0.012, 6.5),
        ]);
        geometries.add(edgeGeometry);
        const edgeMaterial = new THREE.LineBasicMaterial({
          color: 0x5f9fba,
          transparent: true,
          opacity: 0.42,
          depthWrite: false,
        });
        materials.add(edgeMaterial);
        airfieldMaterials.push({ material: edgeMaterial, opacity: 0.42 });
        airfield.add(new THREE.LineSegments(edgeGeometry, edgeMaterial));
        const centerlineGeometry = new THREE.BufferGeometry().setFromPoints([
          new THREE.Vector3(0, 0.014, -6.5),
          new THREE.Vector3(0, 0.014, 6.5),
        ]);
        geometries.add(centerlineGeometry);
        const centerlineMaterial = new THREE.LineDashedMaterial({
          color: 0xeaf1ef,
          transparent: true,
          opacity: 0.55,
          dashSize: 0.55,
          gapSize: 0.5,
          depthWrite: false,
        });
        materials.add(centerlineMaterial);
        airfieldMaterials.push({ material: centerlineMaterial, opacity: 0.55 });
        const centerline = new THREE.Line(
          centerlineGeometry,
          centerlineMaterial
        );
        centerline.computeLineDistances();
        airfield.add(centerline);
        scene.add(airfield);
        const landscapeLowPower = lowPower || softwareRenderer;
        const loadGroundMap = (name: string) => {
          const map = new THREE.TextureLoader().load(
            `${assetDirectory}terrain/ground-${name}.webp`,
            value => {
              if (disposed || failed) value.dispose();
              else {
                lastSignature = "";
                invalidate();
              }
            },
            undefined,
            () => {
              if (disposed || failed || !landscape) return;
              for (const material of landscape.materials) {
                if (!(material instanceof THREE.MeshStandardMaterial)) continue;
                for (const channel of [
                  "map",
                  "normalMap",
                  "roughnessMap",
                ] as const) {
                  if (material[channel] === map) material[channel] = null;
                }
                material.needsUpdate = true;
              }
              lastSignature = "";
              invalidate();
            }
          );
          map.anisotropy = landscapeLowPower ? 1 : 4;
          textures.add(map);
          return map;
        };
        landscape = createFlightLandscape(landscapeLowPower, {
          groundMaps: {
            color: loadGroundMap("color"),
            normal: loadGroundMap("normal"),
            roughness: loadGroundMap("roughness"),
          },
        });
        applyFlightHaze(landscape.materials);
        landscape.geometries.forEach(value => geometries.add(value));
        landscape.materials.forEach(value => materials.add(value));
        landscape.textures.forEach(value => textures.add(value));
        scene.add(landscape.group);
        const world = landscape;
        controller = new AbortController();
        const forestSignal = controller.signal;
        root.dataset.forestStatus = "loading";
        void createFlightForest(
          landscapeLowPower,
          world.terrainHeight,
          forestSignal,
          world.forestContext.canPlant,
          () => {
            if (disposed || failed) return;
            lastSignature = "";
            invalidate();
          }
        )
          .then(forest => {
            if (disposed || failed || !scene || landscape !== world) {
              disposeResources(
                forest.geometries,
                forest.materials,
                forest.textures
              );
              return;
            }
            applyFlightHaze(forest.materials);
            forest.geometries.forEach(value => geometries.add(value));
            forest.materials.forEach(value => materials.add(value));
            forest.textures.forEach(value => textures.add(value));
            world.group.add(forest.group);
            root.dataset.forestStatus = "ready";
            root.dataset.forestMeshes = String(forest.group.children.length);
            lastSignature = "";
            invalidate();
          })
          .catch(() => {
            // An unavailable optional woodland never removes the primary aircraft.
            if (!disposed && !failed) root.dataset.forestStatus = "unavailable";
          });
        // Software WebGL retains the real cloud photo instead of raymarching.
        // Physical aircraft, buildings, terrain and idle propeller still run.
        if (!softwareRenderer) {
          atmosphere = createFlightAtmosphere(
            lowPower,
            window.innerWidth <= 800
          );
          geometries.add(atmosphere.geometry);
          textures.add(atmosphere.texture);
          atmosphere.materials.forEach(value => materials.add(value));
          scene.add(atmosphere.group);
        }
        invalidate();
      } catch {
        if (!disposed) failToStatic();
      } finally {
        initializing = false;
      }
    };

    function onScroll() {
      if (!intersectionObserver) visible = withinViewport();
      if (visible) invalidate();
      else cancelFrame();
    }
    function onResize() {
      visible = withinViewport();
      if (visible) invalidate();
      else cancelFrame();
    }
    function onVisibility() {
      if (document.hidden) cancelFrame();
      else {
        visible = withinViewport();
        invalidate();
      }
    }
    function onPageShow() {
      lastSignature = "";
      renderedProgress = null;
      lastProgressAt = null;
      onResize();
    }
    function onContextLost(event: Event) {
      event.preventDefault();
      failToStatic();
    }

    if (typeof window.requestAnimationFrame !== "function") {
      failToStatic();
      return;
    }
    canvas.addEventListener("webglcontextlost", onContextLost);
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onResize, { passive: true });
    window.addEventListener("pageshow", onPageShow);
    document.addEventListener("visibilitychange", onVisibility);
    window.visualViewport?.addEventListener("resize", onResize, {
      passive: true,
    });
    try {
      if (typeof window.ResizeObserver === "function") {
        resizeObserver = new ResizeObserver(onResize);
        resizeObserver.observe(root);
      }
      if (typeof window.IntersectionObserver === "function") {
        intersectionObserver = new IntersectionObserver(entries => {
          visible = entries.some(entry => entry.isIntersecting);
          if (visible) invalidate();
          else cancelFrame();
        });
        intersectionObserver.observe(root);
      }
      visible = withinViewport();
      invalidate();
    } catch {
      failToStatic();
    }

    return () => {
      disposed = true;
      cancelFrame();
      stopLoading();
      removeListeners();
      releaseScene();
      delete root.dataset.sceneReady;
    };
  }, [progressRef, lowPower]);

  return (
    <div
      ref={rootRef}
      className="sky-flight-scene"
      aria-hidden="true"
      style={{ pointerEvents: "none" }}
    >
      <div
        ref={fallbackRef}
        className="sky-flight-fallback sky-flight-scene__fallback sky-flight-static"
        style={{ position: "absolute", inset: 0, pointerEvents: "none" }}
      >
        <img
          className="sky-flight-poster"
          src={`${assetDirectory}small-airplane.jpg`}
          alt=""
          decoding="async"
          draggable={false}
          style={{
            width: "100%",
            height: "100%",
            objectFit: "contain",
            pointerEvents: "none",
          }}
          onError={event => {
            // Retain the parent's recognizable sky photograph if both assets fail.
            event.currentTarget.style.visibility = "hidden";
          }}
        />
      </div>
      <canvas
        ref={canvasRef}
        className="sky-flight-canvas"
        style={{
          position: "absolute",
          inset: 0,
          width: "100%",
          height: "100%",
          opacity: 0,
          pointerEvents: "none",
        }}
      />
    </div>
  );
}
