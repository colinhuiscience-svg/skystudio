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
} from "three";
import { flightPose } from "./flightTimeline";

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
          if (!oldRenderer.getContext().isContextLost()) {
            oldRenderer.forceContextLoss();
          }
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

    const render = () => {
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
          lowPower ? 1 : mobile ? 1.25 : 1.75
        );
        const resized =
          width !== lastWidth || height !== lastHeight || dpr !== lastDpr;
        if (resized) {
          renderer.setPixelRatio(dpr);
          renderer.setSize(width, height, false);
          camera.aspect = width / height;
          // Fit the aircraft in its own rail, not in the full desktop viewport.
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

        const rawProgress = progressRef.current;
        const progress = Number.isFinite(rawProgress)
          ? Math.max(0, Math.min(9, rawProgress))
          : 0;
        const pose = flightPose(progress, mobile);
        const partnership = unit(pose.wingmate);
        const runwayOpacity = unit(pose.runway);
        // No time-based spin or cloud sway; pricing/FAQ keep these layers still.
        const scenicProgress = Math.min(progress, 6);
        const signature = [
          ...pose.position,
          ...pose.rotation,
          ...pose.camera,
          ...pose.target,
          partnership,
          runwayOpacity,
          scenicProgress,
        ].join(":");
        if (!resized && signature === lastSignature) return;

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
        const rotorAngle = scenicProgress * Math.PI * 24;
        if (rotor) rotor.rotation.z = rotorAngle;
        if (wingmateRotor) wingmateRotor.rotation.z = rotorAngle;

        if (airfield) {
          airfield.visible = runwayOpacity > 0;
          // The airfield is level, not attached to the aircraft's bank or climb.
          const groundPose = flightPose(progress < 4 ? 0 : 9, mobile);
          airfield.position.set(
            groundPose.position[0],
            groundPose.position[1] + groundOffset,
            groundPose.position[2]
          );
          for (const entry of airfieldMaterials) {
            entry.material.opacity = entry.opacity * runwayOpacity;
          }
        }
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
        // This is the only path to ready: an actual successful model draw.
        if (root.dataset.sceneReady !== "true") {
          root.dataset.sceneReady = "true";
          root.dataset.sceneStatus = "ready";
          canvas.style.visibility = "visible";
          canvas.style.opacity = "1";
          fallback.style.visibility = "hidden";
          fallback.style.opacity = "0";
        }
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
        const [THREE, { GLTFLoader }] = await Promise.all([
          import("three"),
          import("three/examples/jsm/loaders/GLTFLoader.js"),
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
        renderer.setClearColor(0x000000, 0);
        renderer.outputColorSpace = THREE.SRGBColorSpace;
        renderer.toneMapping = THREE.ACESFilmicToneMapping;
        renderer.toneMappingExposure = 1.15;
        renderer.shadowMap.enabled = false;
        scene = new THREE.Scene();
        camera = new THREE.PerspectiveCamera(38, 1, 0.1, 100);
        scene.add(new THREE.HemisphereLight(0xeaf1ef, 0x75898e, 2.5));
        const sunlight = new THREE.DirectionalLight(0xfff3df, 3.2);
        sunlight.position.set(-4, 8, -5);
        scene.add(sunlight);
        const fill = new THREE.DirectionalLight(0xb9d9e6, 1.1);
        fill.position.set(5, 2, 4);
        scene.add(fill);

        controller = new AbortController();
        loadTimeout = setTimeout(() => {
          controller?.abort();
          failToStatic();
        }, 12_000);
        const response = await fetch(`${assetDirectory}small-airplane.glb`, {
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
          mesh.castShadow = false;
          mesh.receiveShadow = false;
          mesh.onAfterRender = () => {
            modelDrawn = true;
          };
          const entries = Array.isArray(mesh.material)
            ? mesh.material
            : [mesh.material];
          for (const material of entries) {
            if (!(material instanceof THREE.MeshStandardMaterial)) continue;
            const name = material.name.toLowerCase();
            if (name.includes("red")) {
              material.color.set("#5f9fba");
              material.roughness = 0.48;
              material.metalness = 0.08;
            } else if (name.includes("white")) {
              material.color.set("#eaf1ef");
              material.roughness = 0.58;
              material.metalness = 0.04;
            } else {
              material.color.set(name.includes("gray") ? "#344c59" : "#1e303b");
              material.roughness = name.includes("gray") ? 0.46 : 0.7;
              material.metalness = name.includes("gray") ? 0.18 : 0.04;
            }
          }
        });

        const propeller = model.getObjectByName("Propeller_Cone");
        if (propeller?.parent) {
          // The asset bakes both nodes in mesh coordinates; rotate about the hub,
          // not the origin of the entire aircraft. No geometry copy is needed.
          const parent = propeller.parent;
          const pivotPosition = new THREE.Box3()
            .setFromObject(propeller)
            .getCenter(new THREE.Vector3());
          parent.worldToLocal(pivotPosition);
          const pivot = new THREE.Group();
          pivot.name = "sky-propeller-pivot";
          pivot.position.copy(pivotPosition);
          propeller.position.sub(pivotPosition);
          parent.remove(propeller);
          pivot.add(propeller);
          parent.add(pivot);
          rotor = pivot;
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
        const groundGeometry = new THREE.PlaneGeometry(2.4, 13);
        geometries.add(groundGeometry);
        const groundMaterial = new THREE.MeshBasicMaterial({
          color: 0x8aa5a4,
          transparent: true,
          opacity: 0.12,
          depthWrite: false,
          side: THREE.DoubleSide,
        });
        materials.add(groundMaterial);
        airfieldMaterials.push({ material: groundMaterial, opacity: 0.12 });
        const ground = new THREE.Mesh(groundGeometry, groundMaterial);
        ground.rotation.x = -Math.PI / 2;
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
        const shadowGeometry = new THREE.CircleGeometry(1, 32);
        geometries.add(shadowGeometry);
        const shadowMaterial = new THREE.MeshBasicMaterial({
          color: 0x243d4a,
          transparent: true,
          opacity: 0.07,
          depthWrite: false,
        });
        materials.add(shadowMaterial);
        airfieldMaterials.push({ material: shadowMaterial, opacity: 0.07 });
        const shadow = new THREE.Mesh(shadowGeometry, shadowMaterial);
        shadow.rotation.x = -Math.PI / 2;
        shadow.scale.set(1.65, 0.72, 1);
        shadow.position.y = 0.02;
        airfield.add(shadow);
        scene.add(airfield);

        // One small, shared radial opacity texture, never a text/image design.
        // If 2D canvas is unavailable, the existing sky photo supplies the clouds.
        const opacityCanvas = document.createElement("canvas");
        opacityCanvas.width = 256;
        opacityCanvas.height = 128;
        const paint = opacityCanvas.getContext("2d");
        if (paint) {
          const puffs = [
            [65, 71, 54, 0.52],
            [111, 53, 53, 0.65],
            [159, 60, 58, 0.6],
            [202, 77, 45, 0.42],
            [122, 83, 73, 0.44],
          ];
          for (const [x, y, radius, alpha] of puffs) {
            paint.save();
            paint.translate(x, y);
            paint.scale(1, 0.7);
            const gradient = paint.createRadialGradient(0, 0, 0, 0, 0, radius);
            gradient.addColorStop(0, `rgba(255,255,255,${alpha})`);
            gradient.addColorStop(0.48, `rgba(255,255,255,${alpha * 0.55})`);
            gradient.addColorStop(1, "rgba(255,255,255,0)");
            paint.fillStyle = gradient;
            paint.fillRect(-radius, -radius, radius * 2, radius * 2);
            paint.restore();
          }
          const cloudTexture = new THREE.CanvasTexture(opacityCanvas);
          cloudTexture.colorSpace = THREE.SRGBColorSpace;
          cloudTexture.generateMipmaps = false;
          cloudTexture.minFilter = THREE.LinearFilter;
          cloudTexture.magFilter = THREE.LinearFilter;
          textures.add(cloudTexture);
          cloudGroup = new THREE.Group();
          cloudGroup.name = "sky-atmosphere";
          const cloudCount = lowPower ? 4 : window.innerWidth <= 800 ? 6 : 8;
          const layers = [
            [-4.6, 1.9, -4.8, 7.2, 0.28],
            [4.9, -1.4, -3.4, 7.8, 0.24],
            [-3.8, -2.1, 2.5, 6.4, 0.19],
            [4.8, 2.9, 1.6, 6.1, 0.17],
            [0.8, 3.9, -6.8, 8.4, 0.21],
            [-5.7, 0.1, 4.2, 5.5, 0.13],
            [6.1, 0.6, 4.8, 5.2, 0.13],
            [1.7, -3.8, -4.2, 8.8, 0.24],
          ];
          for (let index = 0; index < cloudCount; index += 1) {
            const [x, y, z, width, opacity] = layers[index];
            const material = new THREE.SpriteMaterial({
              map: cloudTexture,
              color: index % 2 === 0 ? 0xeaf1ef : 0xd1e2e5,
              transparent: true,
              opacity,
              depthWrite: false,
              depthTest: true,
              toneMapped: false,
            });
            materials.add(material);
            const sprite = new THREE.Sprite(material);
            sprite.scale.set(width, width * 0.5, 1);
            cloudGroup.add(sprite);
            // Three sprites use shared internal geometry; track it for teardown.
            geometries.add(sprite.geometry);
            clouds.push({ sprite, material, x, y, z, opacity });
          }
          scene.add(cloudGroup);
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
