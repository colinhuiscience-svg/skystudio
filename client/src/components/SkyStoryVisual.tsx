import { useEffect, useRef, useState } from "react";
import type {
  BufferGeometry,
  Group,
  Material,
  OrthographicCamera,
  Scene,
  WebGLRenderer,
} from "three";
import "../styles/story-scene.css";

type Box = [x: number, y: number, width: number, height: number];
type AudioWindow = Window & { webkitAudioContext?: typeof AudioContext };

const clamp = (value: number) => Math.max(0, Math.min(1, value));
const easeBetween = (start: number, end: number, value: number) => {
  const t = clamp((value - start) / (end - start));
  return t * t * (3 - 2 * t);
};
const mix = (from: number, to: number, amount: number) =>
  from + (to - from) * amount;

/**
 * A decorative illustration only. The surrounding story supplies all content
 * and the [data-sky-story] boundary used to measure normal document scroll.
 */
export default function SkyStoryVisual() {
  const visualRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const audioRef = useRef<AudioContext | null>(null);
  const audioEpoch = useRef(0);
  const soundOnRef = useRef(false);
  const mountedRef = useRef(false);
  const [soundOn, setSoundOn] = useState(false);
  const [soundSupported, setSoundSupported] = useState(true);

  useEffect(() => {
    mountedRef.current = true;
    setSoundSupported(
      Boolean(window.AudioContext || (window as AudioWindow).webkitAudioContext)
    );
    return () => {
      mountedRef.current = false;
      audioEpoch.current += 1;
      soundOnRef.current = false;
      const audio = audioRef.current;
      audioRef.current = null;
      if (audio && audio.state !== "closed") void audio.close().catch(() => {});
    };
  }, []);

  const toggleSound = () => {
    if (soundOnRef.current) {
      soundOnRef.current = false;
      setSoundOn(false);
      audioEpoch.current += 1;
      const audio = audioRef.current;
      audioRef.current = null;
      if (audio && audio.state !== "closed") void audio.close().catch(() => {});
      return;
    }

    const AudioConstructor =
      window.AudioContext || (window as AudioWindow).webkitAudioContext;
    if (!AudioConstructor) {
      setSoundSupported(false);
      return;
    }

    let audio: AudioContext | null = null;
    try {
      // The context and cue are created only from this explicit button gesture.
      audio = new AudioConstructor();
      audioRef.current = audio;
      const oscillator = audio.createOscillator();
      const gain = audio.createGain();
      const now = audio.currentTime;
      oscillator.type = "sine";
      oscillator.frequency.setValueAtTime(440, now);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(0.012, now + 0.018);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);
      oscillator.connect(gain);
      gain.connect(audio.destination);
      oscillator.onended = () => {
        oscillator.disconnect();
        gain.disconnect();
      };
      oscillator.start(now);
      oscillator.stop(now + 0.19);
      soundOnRef.current = true;
      setSoundOn(true);
      const epoch = ++audioEpoch.current;
      void audio.resume().catch(() => {
        if (!mountedRef.current || audioEpoch.current !== epoch) return;
        soundOnRef.current = false;
        setSoundOn(false);
        setSoundSupported(false);
        const failedAudio = audioRef.current;
        audioRef.current = null;
        if (failedAudio && failedAudio.state !== "closed") {
          void failedAudio.close().catch(() => {});
        }
      });
    } catch {
      if (audio && audio.state !== "closed") void audio.close().catch(() => {});
      audioRef.current = null;
      soundOnRef.current = false;
      setSoundOn(false);
      setSoundSupported(false);
    }
  };

  useEffect(() => {
    const visual = visualRef.current;
    const frame = frameRef.current;
    const canvas = canvasRef.current;
    if (!visual || !frame || !canvas || !window.requestAnimationFrame) return;

    // If motion preference cannot be determined, retain the static illustration.
    const motionQuery =
      typeof window.matchMedia === "function"
        ? window.matchMedia("(prefers-reduced-motion: reduce)")
        : null;
    let reducedMotion = motionQuery ? motionQuery.matches : true;
    let disposed = false;
    let failed = false;
    let initializing = false;
    let visible = false;
    let animationFrame: number | null = null;
    let intersectionObserver: IntersectionObserver | null = null;
    let resizeObserver: ResizeObserver | null = null;
    let renderer: WebGLRenderer | null = null;
    let scene: Scene | null = null;
    let camera: OrthographicCamera | null = null;
    let draft: Group | null = null;
    let evidence: Group | null = null;
    let feedback: Group | null = null;
    let lastWidth = -1;
    let lastHeight = -1;
    const geometries = new Set<BufferGeometry>();
    const materials = new Set<Material>();

    const cancelFrame = () => {
      if (animationFrame !== null) {
        window.cancelAnimationFrame(animationFrame);
        animationFrame = null;
      }
    };

    const releaseScene = () => {
      delete visual.dataset.sceneReady;
      geometries.forEach(geometry => geometry.dispose());
      materials.forEach(material => material.dispose());
      geometries.clear();
      materials.clear();
      renderer?.dispose();
      renderer = null;
      scene = null;
      camera = null;
      draft = null;
      evidence = null;
      feedback = null;
    };

    const failToStatic = () => {
      failed = true;
      cancelFrame();
      releaseScene();
    };

    const render = () => {
      animationFrame = null;
      if (disposed || failed || reducedMotion || !visible || document.hidden)
        return;
      if (!renderer || !scene || !camera || !draft || !evidence || !feedback) {
        void initialize();
        return;
      }

      try {
        const bounds = frame.getBoundingClientRect();
        if (bounds.width <= 0 || bounds.height <= 0) return;
        const aspect = bounds.width / bounds.height;
        const worldHeight = Math.max(5.15, 5.1 / aspect);
        camera.left = (-worldHeight * aspect) / 2;
        camera.right = (worldHeight * aspect) / 2;
        camera.top = worldHeight / 2;
        camera.bottom = -worldHeight / 2;
        camera.updateProjectionMatrix();

        const pixelRatioCap = window.innerWidth <= 767 ? 1.5 : 2;
        const pixelRatio = Math.min(
          window.devicePixelRatio || 1,
          pixelRatioCap
        );
        if (renderer.getPixelRatio() !== pixelRatio)
          renderer.setPixelRatio(pixelRatio);
        if (lastWidth !== bounds.width || lastHeight !== bounds.height) {
          renderer.setSize(bounds.width, bounds.height, false);
          lastWidth = bounds.width;
          lastHeight = bounds.height;
        }

        // Scroll position comes from the actual bounded story, not the document.
        const story = visual.closest<HTMLElement>("[data-sky-story]");
        const rect = story?.getBoundingClientRect();
        const travel = rect ? Math.max(1, rect.height - window.innerHeight) : 1;
        const progress = rect ? clamp(-rect.top / travel) : 0;
        const separate = easeBetween(0.08, 0.49, progress);
        const arrange = easeBetween(0.57, 0.96, progress);

        draft.position.set(
          mix(mix(-0.35, -0.75, separate), -0.65, arrange),
          mix(mix(0.12, 0.28, separate), 0.43, arrange),
          0.3
        );
        draft.rotation.set(
          mix(-0.09, 0.04, arrange),
          mix(-0.18, 0.08, separate),
          mix(mix(-0.1, -0.16, separate), -0.08, arrange)
        );
        evidence.position.set(
          mix(mix(0.42, 0.86, separate), 0.89, arrange),
          mix(mix(0.26, 0.42, separate), 0.42, arrange),
          -0.3
        );
        evidence.rotation.set(
          mix(0.1, -0.06, arrange),
          mix(0.16, -0.1, separate),
          mix(mix(0.14, 0.2, separate), 0.1, arrange)
        );
        feedback.position.set(
          mix(mix(0.55, 0.82, separate), 0.35, arrange),
          mix(mix(-0.88, -1.08, separate), -1.14, arrange),
          0.75
        );
        feedback.rotation.set(
          mix(-0.08, 0.04, arrange),
          mix(0.1, -0.06, arrange),
          mix(mix(0.08, 0.14, separate), -0.03, arrange)
        );
        camera.position.set(
          mix(-0.15, 0.18, progress),
          mix(0.08, -0.08, progress),
          8
        );
        camera.lookAt(0, 0, 0);
        renderer.render(scene, camera);
        visual.dataset.sceneReady = "true";
      } catch {
        failToStatic();
      }
    };

    const invalidate = () => {
      if (disposed || failed || reducedMotion || !visible || document.hidden)
        return;
      if (animationFrame === null)
        animationFrame = window.requestAnimationFrame(render);
    };

    const initialize = async () => {
      if (
        initializing ||
        renderer ||
        disposed ||
        failed ||
        reducedMotion ||
        !visible ||
        document.hidden
      )
        return;
      initializing = true;
      try {
        // Keep Three.js out of routes and users that never reach the story.
        const THREE = await import("three");
        if (disposed || failed || reducedMotion || !visible || document.hidden)
          return;
        const context = canvas.getContext("webgl2", {
          alpha: true,
          antialias: true,
          powerPreference: "low-power",
        });
        if (!context) {
          failToStatic();
          return;
        }
        renderer = new THREE.WebGLRenderer({
          canvas,
          context,
          alpha: true,
          antialias: true,
          powerPreference: "low-power",
        });
        renderer.setClearColor(0x000000, 0);
        scene = new THREE.Scene();
        camera = new THREE.OrthographicCamera(-2.6, 2.6, 2.6, -2.6, 0.1, 30);
        camera.position.set(0, 0, 8);
        scene.add(new THREE.AmbientLight(0xffffff, 2));
        const light = new THREE.DirectionalLight(0xffffff, 1.1);
        light.position.set(-3, 5, 7);
        scene.add(light);

        const materialCache = new Map<string, Material>();
        const material = (color: number, lit = false) => {
          const key = `${color}:${lit}`;
          const cached = materialCache.get(key);
          if (cached) return cached;
          const created = lit
            ? new THREE.MeshLambertMaterial({ color, side: THREE.DoubleSide })
            : new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide });
          materialCache.set(key, created);
          materials.add(created);
          return created;
        };
        const mark = (
          parent: Group,
          boxes: Box[],
          color: number,
          z = 0.018
        ) => {
          const positions: number[] = [];
          boxes.forEach(([x, y, width, height]) => {
            const l = x - width / 2;
            const r = x + width / 2;
            const b = y - height / 2;
            const t = y + height / 2;
            positions.push(
              l,
              b,
              z,
              r,
              b,
              z,
              r,
              t,
              z,
              l,
              b,
              z,
              r,
              t,
              z,
              l,
              t,
              z
            );
          });
          const geometry = new THREE.BufferGeometry();
          geometry.setAttribute(
            "position",
            new THREE.Float32BufferAttribute(positions, 3)
          );
          geometries.add(geometry);
          parent.add(new THREE.Mesh(geometry, material(color)));
        };
        const sheet = (width: number, height: number, color: number) => {
          const group = new THREE.Group();
          const geometry = new THREE.PlaneGeometry(width, height);
          geometries.add(geometry);
          group.add(new THREE.Mesh(geometry, material(color, true)));
          // A hairline edge gives the planes a paper-like definition, not a shadow.
          const outline = new THREE.BufferGeometry().setFromPoints([
            new THREE.Vector3(-width / 2, -height / 2, 0.01),
            new THREE.Vector3(width / 2, -height / 2, 0.01),
            new THREE.Vector3(width / 2, height / 2, 0.01),
            new THREE.Vector3(-width / 2, height / 2, 0.01),
          ]);
          geometries.add(outline);
          const edge = new THREE.LineBasicMaterial({ color: 0x9eb3b5 });
          materials.add(edge);
          group.add(new THREE.LineLoop(outline, edge));
          scene!.add(group);
          return group;
        };

        evidence = sheet(2.12, 2.78, 0xb7d2d9);
        mark(
          evidence,
          [
            [-0.55, 0.94, 0.38, 0.045],
            [-0.19, 0.94, 0.19, 0.045],
            [-0.22, 0.53, 1.14, 0.035],
            [-0.1, 0.31, 1.38, 0.035],
            [-0.3, 0.09, 0.98, 0.035],
            [-0.12, -0.48, 1.34, 0.035],
            [-0.27, -0.7, 1.04, 0.035],
          ],
          0x789ba4
        );
        mark(evidence, [[0.68, -0.94, 0.24, 0.24]], 0xc9aa67);

        draft = sheet(2.5, 3.17, 0xeff3ed);
        mark(
          draft,
          [
            [-0.67, 1.13, 0.48, 0.07],
            [-0.38, 0.73, 1.06, 0.065],
            [-0.2, 0.53, 1.42, 0.065],
          ],
          0x354e59
        );
        mark(
          draft,
          [
            [-0.17, 0.05, 1.5, 0.035],
            [-0.22, -0.15, 1.4, 0.035],
            [-0.36, -0.35, 1.12, 0.035],
            [-0.2, -0.85, 1.45, 0.035],
            [-0.38, -1.05, 1.08, 0.035],
          ],
          0xa8babb
        );
        mark(
          draft,
          [
            [-0.69, -0.61, 0.47, 0.11],
            [0.87, 1.12, 0.12, 0.31],
          ],
          0xc4a05b
        );

        feedback = sheet(1.84, 1.29, 0xe0eae6);
        mark(
          feedback,
          [
            [-0.42, 0.27, 0.57, 0.052],
            [-0.12, 0.03, 1.16, 0.035],
            [-0.27, -0.16, 0.86, 0.035],
          ],
          0x708e95
        );
        mark(
          feedback,
          [
            [0.59, 0.28, 0.19, 0.19],
            [-0.56, -0.4, 0.26, 0.075],
          ],
          0xbe9a59
        );
        invalidate();
      } catch {
        if (!disposed) failToStatic();
      } finally {
        initializing = false;
      }
    };

    const withinViewport = () => {
      const rect = frame.getBoundingClientRect();
      return (
        rect.bottom > 0 &&
        rect.top < window.innerHeight &&
        rect.right > 0 &&
        rect.left < window.innerWidth
      );
    };
    const onScroll = () => {
      if (!intersectionObserver) visible = withinViewport();
      if (visible) invalidate();
      else cancelFrame();
    };
    const onResize = () => {
      if (!intersectionObserver) visible = withinViewport();
      invalidate();
    };
    const onVisibility = () => {
      if (document.hidden) cancelFrame();
      else onScroll();
    };
    const onMotionChange = () => {
      reducedMotion = motionQuery ? motionQuery.matches : true;
      if (reducedMotion) {
        cancelFrame();
        delete visual.dataset.sceneReady;
      } else {
        onScroll();
      }
    };
    const onContextLost = (event: Event) => {
      event.preventDefault();
      failToStatic();
    };

    canvas.addEventListener("webglcontextlost", onContextLost);
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onResize, { passive: true });
    document.addEventListener("visibilitychange", onVisibility);
    if (motionQuery) {
      if (typeof motionQuery.addEventListener === "function")
        motionQuery.addEventListener("change", onMotionChange);
      else motionQuery.addListener(onMotionChange);
    }
    if (typeof window.ResizeObserver === "function") {
      resizeObserver = new ResizeObserver(onResize);
      resizeObserver.observe(frame);
    }
    if (typeof window.IntersectionObserver === "function") {
      intersectionObserver = new IntersectionObserver(entries => {
        visible = entries.some(entry => entry.isIntersecting);
        if (visible) invalidate();
        else cancelFrame();
      });
      intersectionObserver.observe(frame);
    } else {
      onScroll();
    }

    return () => {
      disposed = true;
      cancelFrame();
      intersectionObserver?.disconnect();
      resizeObserver?.disconnect();
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onResize);
      document.removeEventListener("visibilitychange", onVisibility);
      canvas.removeEventListener("webglcontextlost", onContextLost);
      if (motionQuery) {
        if (typeof motionQuery.removeEventListener === "function")
          motionQuery.removeEventListener("change", onMotionChange);
        else motionQuery.removeListener(onMotionChange);
      }
      releaseScene();
    };
  }, []);

  return (
    <div className="sky-story-visual" ref={visualRef}>
      <div
        className="sky-story-visual__frame"
        ref={frameRef}
        aria-hidden="true"
      >
        <div className="sky-story-visual__fallback">
          <div className="sky-story-visual__sheet sky-story-visual__sheet--evidence">
            <i />
            <i />
            <i />
            <i />
            <b />
          </div>
          <div className="sky-story-visual__sheet sky-story-visual__sheet--draft">
            <i />
            <i />
            <i />
            <i />
            <i />
            <b />
          </div>
          <div className="sky-story-visual__sheet sky-story-visual__sheet--feedback">
            <i />
            <i />
            <i />
            <b />
          </div>
        </div>
        <canvas
          className="sky-story-visual__canvas"
          ref={canvasRef}
          aria-hidden="true"
        />
        <span className="sky-story-visual__cross sky-story-visual__cross--top" />
        <span className="sky-story-visual__cross sky-story-visual__cross--bottom" />
      </div>
      <div className="sky-story-visual__caption">
        <span aria-hidden="true">Research / in layers</span>
        <button
          type="button"
          className="sky-story-visual__sound"
          onClick={toggleSound}
          disabled={!soundSupported}
          aria-label={
            soundSupported ? "Sound effects" : "Sound effects unavailable"
          }
          aria-pressed={soundOn}
          title={
            soundSupported
              ? "Toggle sound effects"
              : "Sound effects unavailable in this browser"
          }
        >
          <svg
            aria-hidden="true"
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.7"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M4 9v6h4l5 4V5L8 9H4Z" />
            {soundOn ? (
              <path d="M16 9a5 5 0 0 1 0 6M18.5 6.5a8.5 8.5 0 0 1 0 11" />
            ) : (
              <path d="m17 10 4 4m0-4-4 4" />
            )}
          </svg>
          <span>Sound {soundOn ? "on" : "off"}</span>
        </button>
      </div>
    </div>
  );
}
