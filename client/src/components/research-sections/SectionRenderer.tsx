import { useEffect, useRef, type RefObject } from "react";
import type * as Three from "three";
import { ObjectActionTimeline, composeObjectPose } from "./objectActions";
import { retainedFrameShift, type RetainedFrame } from "./retainedFrame";
import { SoftwareScrollGate } from "./softwareScrollGate";
import {
  RESEARCH_SUBJECTS,
  damp,
  sectionProgress,
  signed,
  subjectPose,
  type ResearchSubject,
} from "./sectionMotion";

type SubjectObject = {
  root: Three.Group;
  animate: (progress: number, seconds: number, actionPulse?: number) => void;
};
type Cached = SubjectObject & {
  lastUsed: number;
  progress: number;
  x: number;
  y: number;
  drawn: boolean;
};
/** One WebGL context. Real DOM rectangles position eight independent object views. */
export default function SectionRenderer({
  rootRef,
  paused,
}: {
  rootRef: RefObject<HTMLDivElement | null>;
  paused: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const pausedRef = useRef(paused);
  const invalidateRef = useRef<() => void>(() => {});
  useEffect(() => {
    pausedRef.current = paused;
    invalidateRef.current();
  }, [paused]);
  useEffect(() => {
    const rootTarget = rootRef.current;
    const canvasTarget = canvasRef.current;
    if (!rootTarget || !canvasTarget) return;
    const root = rootTarget;
    const canvas = canvasTarget;
    const hosts = Array.from(
      root.querySelectorAll<HTMLElement>("[data-research-object]")
    );
    hosts.forEach(host => {
      host.dataset.renderStatus = "idle";
      delete host.dataset.objectProgress;
      delete host.dataset.objectYaw;
    });
    let disposed = false,
      failed = false,
      starting = false,
      inView = true;
    let renderer: Three.WebGLRenderer | null = null;
    let scene: Three.Scene | null = null;
    let camera: Three.OrthographicCamera | null = null;
    let environment: Three.WebGLRenderTarget | null = null;
    let frame: number | null = null;
    let lastDraw = 0,
      lastTime = 0,
      seconds = 0;
    let width = 0,
      height = 0,
      software = false;
    let anchor: RetainedFrame<HTMLElement> | null = null;
    const snapshotHosts = new Set<HTMLElement>();
    let THREE: typeof import("three") | null = null;
    let GLTFLoader:
      | typeof import("three/examples/jsm/loaders/GLTFLoader.js").GLTFLoader
      | null = null;
    let createMechanical:
      | typeof import("./mechanicalObjects").createMechanicalObject
      | null = null;
    let createLoaded:
      | typeof import("./loadedObjects").createLoadedObject
      | null = null;
    let dispose: typeof import("./loadedObjects").disposeObject | null = null;
    const cache = new Map<ResearchSubject, Cached>();
    const pending = new Map<ResearchSubject, AbortController>();
    const assetFailures = new Set<ResearchSubject>();
    const pointer = new Map<ResearchSubject, { x: number; y: number }>();
    const actions = new ObjectActionTimeline();
    const setActionState = (host: HTMLElement, status: "playing" | "idle") => {
      host.dataset.actionStatus = status;
      host
        .querySelector("button")
        ?.setAttribute("aria-busy", String(status === "playing"));
      if (status === "idle") host.dataset.actionProgress = "0";
    };
    const cancelActions = () => {
      actions.cancel();
      hosts.forEach(host => {
        if (host.dataset.actionStatus === "playing")
          setActionState(host, "idle");
      });
    };
    const finePointer = window.matchMedia("(hover: hover) and (pointer: fine)");
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    let observer: IntersectionObserver | null = null;
    let resizeObserver: ResizeObserver | null = null;
    let keyboardReading = false;
    const cancel = () => {
      if (frame !== null) cancelAnimationFrame(frame);
      frame = null;
      lastTime = 0;
    };
    const clearCanvasShift = () => canvas.style.removeProperty("transform");
    const scrollGate = new SoftwareScrollGate(cancel, () => {
      clearCanvasShift();
      invalidate();
    });
    const releaseScrollGate = () => {
      if (scrollGate.holding) lastDraw = 0;
      scrollGate.cancel();
      clearCanvasShift();
    };
    const clearSnapshot = () => {
      anchor = null;
      snapshotHosts.clear();
    };
    const cleanupScene = () => {
      releaseScrollGate();
      clearSnapshot();
      cancelActions();
      for (const controller of pending.values()) controller.abort();
      pending.clear();
      for (const object of cache.values()) dispose?.(object.root);
      cache.clear();
      if (scene) {
        scene.traverse(object => {
          const light = object as Three.Light & {
            shadow?: { dispose(): void };
          };
          light.shadow?.dispose();
        });
        dispose?.(scene);
        scene.clear();
      }
      environment?.dispose();
      environment = null;
      renderer?.renderLists.dispose();
      renderer?.dispose();
      renderer = null;
      scene = null;
      camera = null;
    };
    const fail = () => {
      failed = true;
      cancel();
      cleanupScene();
      canvas.style.visibility = "hidden";
      hosts.forEach(host => {
        host.dataset.renderStatus = "fallback";
        const text = host.querySelector("span");
        if (text)
          text.textContent = "3D preview unavailable — content remains usable";
      });
    };
    function invalidate() {
      if (
        disposed ||
        failed ||
        !inView ||
        document.hidden ||
        frame !== null ||
        scrollGate.holding
      )
        return;
      frame = requestAnimationFrame(now => {
        try {
          draw(now);
        } catch {
          fail();
        }
      });
    }
    invalidateRef.current = () => {
      releaseScrollGate();
      invalidate();
    };
    const visible = (host: HTMLElement, margin = 0) => {
      const rect = host.getBoundingClientRect();
      return (
        rect.width > 0 &&
        rect.height > 0 &&
        rect.bottom > -margin &&
        rect.top < innerHeight + margin
      );
    };
    const prunePending = () => {
      for (const [subject, controller] of pending) {
        const host = hosts.find(
          entry => entry.dataset.researchObject === subject
        );
        if (host && !visible(host, innerHeight)) controller.abort();
      }
    };
    const evict = () => {
      while (cache.size > 3) {
        const safe = [...cache.entries()]
          .filter(
            ([subject]) =>
              !hosts.some(
                host => host.dataset.researchObject === subject && visible(host)
              )
          )
          .sort((a, b) => a[1].lastUsed - b[1].lastUsed);
        if (!safe.length) break;
        const [subject, object] = safe[0];
        dispose?.(object.root);
        cache.delete(subject);
        const host = hosts.find(
          entry => entry.dataset.researchObject === subject
        );
        actions.cancel(subject);
        if (host) {
          host.dataset.renderStatus = "idle";
          setActionState(host, "idle");
        }
      }
    };
    const adopt = (subject: ResearchSubject, object: SubjectObject) => {
      if (disposed || failed || !scene) {
        dispose?.(object.root);
        return;
      }
      const host = hosts.find(
        entry => entry.dataset.researchObject === subject
      );
      const top = host?.closest("section")?.getBoundingClientRect().top || 0;
      const entry: Cached = {
        ...object,
        lastUsed: performance.now(),
        progress: sectionProgress(top, innerHeight),
        x: 0,
        y: 0,
        drawn: false,
      };
      object.root.name = `research-object-${subject}`;
      object.root.traverse(node => {
        const mesh = node as Three.Mesh;
        if (mesh.isMesh) {
          mesh.castShadow = true;
          mesh.receiveShadow = true;
          mesh.onAfterRender = () => {
            entry.drawn = true;
          };
        }
      });
      object.root.visible = false;
      scene.add(object.root);
      cache.set(subject, entry);
      evict();
      invalidate();
    };
    async function load(subject: ResearchSubject) {
      if (
        !THREE ||
        !createLoaded ||
        !createMechanical ||
        !GLTFLoader ||
        cache.has(subject) ||
        pending.has(subject) ||
        assetFailures.has(subject)
      )
        return;
      const spec = RESEARCH_SUBJECTS.find(item => item.subject === subject)!;
      const host = hosts.find(
        entry => entry.dataset.researchObject === subject
      );
      if (!spec.asset) {
        try {
          const model = createMechanical(
            subject as "book" | "microscope" | "coins" | "bell"
          );
          const normalized = new THREE.Group();
          model.root.updateMatrixWorld(true);
          const box = new THREE.Box3().setFromObject(model.root),
            size = box.getSize(new THREE.Vector3());
          model.root.position.sub(box.getCenter(new THREE.Vector3()));
          normalized.scale.setScalar(4.55 / Math.max(size.x, size.y, size.z));
          normalized.add(model.root);
          const objectRoot = new THREE.Group();
          objectRoot.add(normalized);
          adopt(subject, { root: objectRoot, animate: model.animate });
        } catch {
          assetFailures.add(subject);
          if (host) host.dataset.renderStatus = "fallback";
        }
        return;
      }
      if (pending.size >= 2) return;
      const controller = new AbortController();
      pending.set(subject, controller);
      if (host) host.dataset.renderStatus = "loading";
      let timedOut = false;
      const timeout = setTimeout(() => {
        if (pending.get(subject) !== controller) return;
        pending.delete(subject);
        if (disposed || failed || controller.signal.aborted) {
          invalidate();
          return;
        }
        timedOut = true;
        assetFailures.add(subject);
        if (host) {
          host.dataset.renderStatus = "fallback";
          const text = host.querySelector("span");
          if (text)
            text.textContent =
              "3D preview unavailable — content remains usable";
        }
        controller.abort();
        invalidate();
      }, 18_000);
      try {
        const url = `${import.meta.env.BASE_URL}${spec.asset}`;
        const response = await fetch(url, {
          signal: controller.signal,
          credentials: "same-origin",
        });
        if (!response.ok) throw new Error("Research model unavailable");
        const bytes = await response.arrayBuffer();
        if (controller.signal.aborted || disposed || failed) return;
        const gltf = await new GLTFLoader().parseAsync(
          bytes,
          url.slice(0, url.lastIndexOf("/") + 1)
        );
        if (controller.signal.aborted || disposed || failed) {
          gltf.scenes.forEach(object => dispose?.(object));
          return;
        }
        adopt(subject, createLoaded(subject, gltf));
      } catch {
        if (!disposed && !failed && (!controller.signal.aborted || timedOut)) {
          assetFailures.add(subject);
          if (host) {
            host.dataset.renderStatus = "fallback";
            const text = host.querySelector("span");
            if (text)
              text.textContent =
                "3D preview unavailable — content remains usable";
          }
        }
      } finally {
        clearTimeout(timeout);
        if (pending.get(subject) === controller) pending.delete(subject);
        invalidate();
      }
    }
    async function initialize() {
      if (starting || renderer || disposed || failed) return;
      starting = true;
      try {
        const [three, loader, room, mechanical, loaded] = await Promise.all([
          import("three"),
          import("three/examples/jsm/loaders/GLTFLoader.js"),
          import("three/examples/jsm/environments/RoomEnvironment.js"),
          import("./mechanicalObjects"),
          import("./loadedObjects"),
        ]);
        if (disposed || failed || document.hidden) return;
        THREE = three;
        GLTFLoader = loader.GLTFLoader;
        createMechanical = mechanical.createMechanicalObject;
        createLoaded = loaded.createLoadedObject;
        dispose = loaded.disposeObject;
        const context = canvas.getContext("webgl2", {
          alpha: true,
          antialias: true,
          powerPreference: "default",
        });
        if (!context) {
          fail();
          return;
        }
        renderer = new THREE.WebGLRenderer({
          canvas,
          context,
          alpha: true,
          antialias: true,
        });
        const debug = context.getExtension("WEBGL_debug_renderer_info");
        software = Boolean(
          debug &&
            /SwiftShader|llvmpipe|software/i.test(
              String(context.getParameter(debug.UNMASKED_RENDERER_WEBGL))
            )
        );
        canvas.dataset.renderQuality = software ? "software" : "standard";
        renderer.setClearColor(0x000000, 0);
        renderer.outputColorSpace = THREE.SRGBColorSpace;
        renderer.toneMapping = THREE.ACESFilmicToneMapping;
        renderer.toneMappingExposure = 0.92;
        renderer.shadowMap.enabled = true;
        renderer.shadowMap.type = THREE.PCFShadowMap;
        scene = new THREE.Scene();
        camera = new THREE.OrthographicCamera(-3, 3, 3, -3, 0.1, 40);
        camera.position.set(0, 2.8, 8.2).normalize().multiplyScalar(8.2);
        camera.lookAt(0, 0, 0);
        scene.add(new THREE.HemisphereLight(0xe0edf4, 0x708690, 0.6));
        const key = new THREE.DirectionalLight(0xffefd9, 3.2);
        key.position.set(-3.5, 6, 5.5);
        key.castShadow = true;
        key.shadow.mapSize.set(
          software || innerWidth <= 700 ? 512 : 1024,
          software || innerWidth <= 700 ? 512 : 1024
        );
        key.shadow.camera.left = key.shadow.camera.bottom = -4;
        key.shadow.camera.right = key.shadow.camera.top = 4;
        key.shadow.camera.near = 0.1;
        key.shadow.camera.far = 24;
        key.shadow.normalBias = 0.025;
        key.shadow.bias = -0.0001;
        scene.add(key);
        const fill = new THREE.DirectionalLight(0xc4e3f4, 1.0);
        fill.position.set(4, 1, 3);
        scene.add(fill);
        const rim = new THREE.DirectionalLight(0xffffff, 2.4);
        rim.position.set(2, 4, -4);
        scene.add(rim);
        const roomScene = new room.RoomEnvironment();
        const generator = new THREE.PMREMGenerator(renderer);
        try {
          environment = generator.fromScene(roomScene, 0.08, 0.1, 30);
          scene.environment = environment.texture;
          scene.environmentIntensity = 0.45;
        } finally {
          generator.dispose();
          roomScene.dispose();
        }
        const floor = new THREE.Mesh(
          new THREE.PlaneGeometry(12, 12),
          new THREE.ShadowMaterial({ opacity: 0.17 })
        );
        floor.rotation.x = -Math.PI / 2;
        floor.position.y = -2.55;
        floor.receiveShadow = true;
        scene.add(floor);
        renderer.autoClear = false;
        invalidate();
      } catch {
        if (!disposed) fail();
      } finally {
        starting = false;
      }
    }
    function draw(now: number) {
      frame = null;
      if (disposed || failed || document.hidden || !inView) return;
      if (!renderer || !scene || !camera) {
        void initialize();
        return;
      }
      const active = hosts.filter(host => visible(host));
      const moving = !pausedRef.current && !reduced.matches && !keyboardReading;
      if (!moving) cancelActions();
      hosts.forEach(host => {
        if (host.dataset.actionStatus === "playing" && !visible(host)) {
          actions.cancel(host.dataset.researchObject as ResearchSubject);
          setActionState(host, "idle");
        }
      });
      const cap = software ? 15 : innerWidth <= 700 ? 24 : 30;
      if (moving && now - lastDraw < 1000 / cap) {
        invalidate();
        return;
      }
      const dt = lastTime ? Math.min(0.05, (now - lastTime) / 1000) : 0;
      lastTime = now;
      lastDraw = now;
      if (moving) seconds += dt;
      if (width !== innerWidth || height !== innerHeight) {
        width = innerWidth;
        height = innerHeight;
        renderer.setPixelRatio(
          Math.min(devicePixelRatio || 1, software || width <= 700 ? 1 : 1.5)
        );
        renderer.setSize(width, height, false);
      }
      renderer.setScissorTest(false);
      renderer.setViewport(0, 0, width, height);
      renderer.clear();
      renderer.setScissorTest(true);
      prunePending();
      anchor = null;
      snapshotHosts.clear();
      for (const host of active) {
        const subject = host.dataset.researchObject as ResearchSubject;
        const object = cache.get(subject);
        if (!object) {
          void load(subject);
          continue;
        }
        object.lastUsed = now;
        const rect = host.getBoundingClientRect();
        const sectionTop =
          host.closest("section")?.getBoundingClientRect().top || 0;
        const target = sectionProgress(sectionTop, height);
        object.progress = moving ? damp(object.progress, target, dt) : target;
        const point = pointer.get(subject) || { x: 0, y: 0 };
        object.x = moving ? damp(object.x, point.x, dt) : 0;
        object.y = moving ? damp(object.y, point.y, dt) : 0;
        const basePose = subjectPose(
          subject,
          object.progress,
          object.x,
          object.y,
          moving
        );
        const action = actions.sample(subject, now);
        const pose = composeObjectPose(subject, basePose, action);
        object.root.rotation.set(...pose.rotation);
        object.root.position.set(...pose.position);
        object.animate(moving ? object.progress : 0.42, seconds, action.pulse);
        if (host.dataset.actionStatus === "playing") {
          if (action.active)
            host.dataset.actionProgress = action.progress.toFixed(4);
          else setActionState(host, "idle");
        }
        for (const cached of cache.values())
          cached.root.visible = cached === object;
        const worldHeight = Math.max(5.7, (5.7 * rect.height) / rect.width);
        const aspect = rect.width / rect.height;
        camera.left = (-worldHeight * aspect) / 2;
        camera.right = (worldHeight * aspect) / 2;
        camera.top = worldHeight / 2;
        camera.bottom = -worldHeight / 2;
        camera.updateProjectionMatrix();
        renderer.setViewport(
          rect.left,
          height - rect.bottom,
          rect.width,
          rect.height
        );
        const left = Math.max(0, rect.left),
          bottom = Math.max(0, height - rect.bottom),
          right = Math.min(width, rect.right),
          top = Math.min(height, height - rect.top);
        if (right <= left || top <= bottom) continue;
        renderer.setScissor(left, bottom, right - left, top - bottom);
        renderer.clearDepth();
        object.drawn = false;
        renderer.render(scene, camera);
        if (object.drawn) {
          host.dataset.renderStatus = "ready";
          snapshotHosts.add(host);
          if (active.length === 1)
            anchor = {
              host,
              rect,
              viewport: { width, height, pixelRatio: devicePixelRatio || 1 },
            };
        }
        host.dataset.objectProgress = object.progress.toFixed(4);
        host.dataset.objectYaw = pose.rotation[1].toFixed(4);
        host.dataset.pointerX = object.x.toFixed(4);
        host.dataset.objectScale = "1";
        host.dataset.cameraDistance = "8.2";
      }
      canvas.dataset.visibleSubjects = active
        .map(host => host.dataset.researchObject)
        .join(",");
      canvas.dataset.cachedSubjects = String(cache.size);
      canvas.style.visibility = active.length ? "visible" : "hidden";
      if (
        moving &&
        active.some(host =>
          cache.has(host.dataset.researchObject as ResearchSubject)
        )
      )
        invalidate();
    }
    const onScroll = () => {
      const rect = root.getBoundingClientRect();
      inView = rect.bottom > 0 && rect.top < innerHeight;
      if (inView) invalidate();
      else {
        releaseScrollGate();
        clearSnapshot();
        cancelActions();
        cancel();
        canvas.style.visibility = "hidden";
      }
    };
    const holdSoftwareScroll = () => {
      if (!software || !inView || document.hidden) {
        if (scrollGate.holding) {
          releaseScrollGate();
          invalidate();
        }
        return;
      }
      const active = hosts.filter(host => visible(host));
      // Lifetime cache readiness does not mean the current frame contains a host.
      for (const host of active) {
        if (!snapshotHosts.has(host) && host.dataset.renderStatus === "ready")
          host.dataset.renderStatus = "loading";
      }
      if (
        pausedRef.current ||
        reduced.matches ||
        keyboardReading ||
        hosts.some(host => host.dataset.actionStatus === "playing")
      ) {
        if (scrollGate.holding) {
          releaseScrollGate();
          invalidate();
        }
        return;
      }
      const shift = retainedFrameShift(
        anchor,
        active.map(host => ({ host, rect: host.getBoundingClientRect() })),
        {
          width: innerWidth,
          height: innerHeight,
          pixelRatio: devicePixelRatio || 1,
        }
      );
      if (!shift) {
        if (scrollGate.holding) releaseScrollGate();
        invalidate();
        return;
      }
      scrollGate.hold();
      canvas.style.transform = `translate3d(${shift.x}px, ${shift.y}px, 0)`;
    };
    const onNativeScroll = () => {
      onScroll();
      prunePending();
      holdSoftwareScroll();
    };
    const onResize = () => {
      releaseScrollGate();
      onScroll();
    };
    const onPointer = (event: PointerEvent) => {
      if (
        !finePointer.matches ||
        pausedRef.current ||
        reduced.matches ||
        event.pointerType === "touch"
      )
        return;
      keyboardReading = false;
      for (const host of hosts) {
        const section = host.closest("section");
        if (!section) continue;
        const sectionRect = section.getBoundingClientRect(),
          rect = host.getBoundingClientRect();
        const inside =
          event.clientY >= sectionRect.top &&
          event.clientY <= sectionRect.bottom;
        pointer.set(
          host.dataset.researchObject as ResearchSubject,
          inside
            ? {
                x: signed(
                  ((event.clientX - sectionRect.left) / sectionRect.width) * 2 -
                    1
                ),
                y: signed(((event.clientY - rect.top) / rect.height) * 2 - 1),
              }
            : { x: 0, y: 0 }
        );
      }
      invalidate();
    };
    const onLeave = () => {
      pointer.clear();
      invalidate();
    };
    const onActivate = (event: Event) => {
      if (
        disposed ||
        failed ||
        document.hidden ||
        pausedRef.current ||
        reduced.matches ||
        !inView
      )
        return;
      const subject = (event as CustomEvent<{ subject?: ResearchSubject }>)
        .detail?.subject;
      if (!subject || !RESEARCH_SUBJECTS.some(item => item.subject === subject))
        return;
      const host = hosts.find(
        entry => entry.dataset.researchObject === subject
      );
      if (
        !host ||
        !visible(host) ||
        host.dataset.renderStatus !== "ready" ||
        !snapshotHosts.has(host) ||
        !cache.get(subject)?.drawn
      )
        return;
      releaseScrollGate();
      if (!actions.begin(subject, performance.now())) return;
      keyboardReading = false;
      setActionState(host, "playing");
      host.dataset.actionCount = String(
        (Number(host.dataset.actionCount) || 0) + 1
      );
      invalidate();
    };
    const onKey = (event: KeyboardEvent) => {
      if (
        event.key === " " &&
        (event.target as Element | null)?.closest?.("[data-research-action]")
      )
        return;
      if (
        [
          "Tab",
          "ArrowDown",
          "ArrowUp",
          "PageDown",
          "PageUp",
          "Home",
          "End",
          " ",
        ].includes(event.key)
      ) {
        keyboardReading = true;
        releaseScrollGate();
        cancelActions();
        pointer.clear();
        invalidate();
      }
    };
    const onWheel = () => {
      keyboardReading = false;
      holdSoftwareScroll();
      invalidate();
    };
    const onVisibility = () => {
      if (document.hidden) {
        releaseScrollGate();
        clearSnapshot();
        cancelActions();
        cancel();
        pending.forEach(controller => controller.abort());
      } else onScroll();
    };
    const onContextLost = (event: Event) => {
      event.preventDefault();
      fail();
    };
    window.addEventListener("scroll", onNativeScroll, { passive: true });
    window.addEventListener("resize", onResize, { passive: true });
    window.addEventListener("pointermove", onPointer, { passive: true });
    root.addEventListener("pointerleave", onLeave, { passive: true });
    root.addEventListener("research-object-activate", onActivate);
    window.addEventListener("keydown", onKey);
    window.addEventListener("wheel", onWheel, { passive: true });
    window.addEventListener("touchstart", onWheel, { passive: true });
    document.addEventListener("visibilitychange", onVisibility);
    canvas.addEventListener("webglcontextlost", onContextLost);
    reduced.addEventListener("change", onResize);
    if (typeof ResizeObserver === "function") {
      resizeObserver = new ResizeObserver(onResize);
      resizeObserver.observe(root);
      hosts.forEach(host => resizeObserver!.observe(host));
    }
    if (typeof IntersectionObserver === "function") {
      observer = new IntersectionObserver(entries => {
        inView = entries.some(entry => entry.isIntersecting);
        if (inView) invalidate();
        else {
          releaseScrollGate();
          clearSnapshot();
          cancelActions();
          cancel();
          canvas.style.visibility = "hidden";
        }
      });
      observer.observe(root);
    }
    onScroll();
    return () => {
      disposed = true;
      cancel();
      releaseScrollGate();
      observer?.disconnect();
      resizeObserver?.disconnect();
      invalidateRef.current = () => {};
      window.removeEventListener("scroll", onNativeScroll);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("pointermove", onPointer);
      root.removeEventListener("pointerleave", onLeave);
      root.removeEventListener("research-object-activate", onActivate);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("wheel", onWheel);
      window.removeEventListener("touchstart", onWheel);
      document.removeEventListener("visibilitychange", onVisibility);
      canvas.removeEventListener("webglcontextlost", onContextLost);
      reduced.removeEventListener("change", onResize);
      cleanupScene();
    };
  }, [rootRef]);
  return (
    <div className="sky-research-canvas-frame" aria-hidden="true">
      <canvas
        ref={canvasRef}
        className="sky-research-canvas"
        data-research-canvas
      />
    </div>
  );
}
