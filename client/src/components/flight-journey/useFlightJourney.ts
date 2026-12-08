import { useEffect, useLayoutEffect, useRef, useState } from "react";

export const FLIGHT_CHAPTERS = [
  { id: "runway", label: "Takeoff" },
  { id: "heading", label: "Your direction" },
  { id: "evidence", label: "Evidence" },
  { id: "guidance", label: "Guidance" },
  { id: "wingmate", label: "Wingmates" },
  { id: "education", label: "Schools" },
  { id: "pricing", label: "Plans" },
  { id: "faq", label: "Questions" },
  { id: "landing", label: "Enter SKY" },
] as const;
const PREFERENCE_KEY = "sky-flight-reading-mode";

/** Maps real section positions, not assumed screen heights, to chapter coordinates. */
export function chapterCoordinate(
  starts: readonly number[],
  readingLine: number,
  end?: number
) {
  if (!starts.length || !Number.isFinite(readingLine)) return 0;
  if (readingLine <= starts[0]) return 0;
  for (let i = 0; i < starts.length - 1; i++) {
    if (readingLine < starts[i + 1]) {
      const length = Math.max(1, starts[i + 1] - starts[i]);
      return i + Math.max(0, Math.min(1, (readingLine - starts[i]) / length));
    }
  }
  const last = starts.length - 1;
  return (
    last +
    (end && end > starts[last]
      ? Math.min(1, (readingLine - starts[last]) / (end - starts[last]))
      : 0)
  );
}

/** Keep the active chapter below real sticky chrome, including the mobile scene. */
export function flightReadingOffset(
  viewportHeight: number,
  toolbarBottom: number,
  stickySceneBottom?: number
) {
  return Math.max(
    viewportHeight * 0.32,
    toolbarBottom + 24,
    (stickySceneBottom ?? 0) + 24
  );
}

export function useFlightJourney() {
  const rootRef = useRef<HTMLDivElement>(null);
  const progressRef = useRef(0);
  const readingAnchor = useRef<{ element: HTMLElement; top: number } | null>(
    null
  );
  const [active, setActive] = useState(0);
  const [reading, setReading] = useState(() => {
    try {
      return (
        typeof window !== "undefined" &&
        localStorage.getItem(PREFERENCE_KEY) === "static"
      );
    } catch {
      return false;
    }
  });
  // Read the local preference before the first client paint; SSR remains static.
  const [reducedMotion, setReducedMotion] = useState(() =>
    typeof window === "undefined" || !window.matchMedia
      ? true
      : window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
  const [lowPower, setLowPower] = useState(true);
  useEffect(() => {
    try {
      setReading(localStorage.getItem(PREFERENCE_KEY) === "static");
    } catch {
      /* Storage is optional. */
    }
    const query = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    const update = () => setReducedMotion(query?.matches ?? true);
    update();
    query?.addEventListener?.("change", update);
    const connection = (
      navigator as Navigator & { connection?: { saveData?: boolean } }
    ).connection;
    setLowPower(
      Boolean(
        connection?.saveData ||
          (navigator.hardwareConcurrency && navigator.hardwareConcurrency <= 4)
      )
    );
    return () => query?.removeEventListener?.("change", update);
  }, []);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    let lastActive = -1;
    const measure = () => {
      if (document.hidden) return;
      const sections = FLIGHT_CHAPTERS.map(({ id }) =>
        root.querySelector<HTMLElement>(`#${id}`)
      );
      const starts = sections.map(section =>
        section ? section.getBoundingClientRect().top + window.scrollY : 0
      );
      const toolbar = root.querySelector<HTMLElement>(".sky-flight-toolbar");
      const header = root
        .closest(".site-shell")
        ?.querySelector<HTMLElement>(".site-header");
      const toolbarIsTopChrome =
        toolbar && getComputedStyle(toolbar).position === "sticky";
      const headerBottom = header?.getBoundingClientRect().bottom ?? 0;
      const chromeBottom = toolbarIsTopChrome
        ? Math.max(headerBottom, toolbar.getBoundingClientRect().bottom)
        : headerBottom;
      const stage = root.querySelector<HTMLElement>(".sky-flight-stage");
      const stickySceneBottom =
        window.innerWidth <= 800 &&
        stage &&
        getComputedStyle(stage).position === "sticky"
          ? stage.getBoundingClientRect().bottom
          : undefined;
      const readingOffset = flightReadingOffset(
        window.innerHeight,
        chromeBottom,
        stickySceneBottom
      );
      const rootBounds = root.getBoundingClientRect();
      root.dataset.inView =
        rootBounds.bottom > Math.max(80, headerBottom) &&
        rootBounds.top < window.innerHeight
          ? "true"
          : "false";
      const coordinate = chapterCoordinate(
        starts,
        window.scrollY + readingOffset,
        sections[8]
          ? sections[8].getBoundingClientRect().bottom + window.scrollY
          : undefined
      );
      progressRef.current = coordinate;
      const next = Math.min(8, Math.floor(coordinate));
      if (next !== lastActive) {
        lastActive = next;
        sections.forEach((section, index) => {
          if (section)
            section.dataset.chapterState =
              index === next ? "active" : index < next ? "past" : "upcoming";
        });
        setActive(next);
      }
    };
    // Synchronously update a small scalar ref; the scene owns the sole RAF.
    // This avoids losing frame handles or racing the scene's scroll listener.
    const invalidate = measure;
    const visibility = () => {
      if (!document.hidden) measure();
    };
    window.addEventListener("scroll", invalidate, { passive: true });
    window.addEventListener("resize", invalidate, { passive: true });
    document.addEventListener("visibilitychange", visibility);
    const observer =
      typeof ResizeObserver === "function"
        ? new ResizeObserver(invalidate)
        : null;
    observer?.observe(root);
    measure();
    return () => {
      observer?.disconnect();
      window.removeEventListener("scroll", invalidate);
      window.removeEventListener("resize", invalidate);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, []);

  useLayoutEffect(() => {
    const anchor = readingAnchor.current;
    readingAnchor.current = null;
    if (!anchor?.element.isConnected) return;
    const delta = anchor.element.getBoundingClientRect().top - anchor.top;
    if (Math.abs(delta) > 1)
      window.scrollTo({
        top: Math.max(0, window.scrollY + delta),
        behavior: "instant",
      });
  }, [reading]);

  const toggleReading = () => {
    const element = rootRef.current?.querySelector<HTMLElement>(
      `#${FLIGHT_CHAPTERS[active].id}`
    );
    if (element)
      readingAnchor.current = {
        element,
        top: element.getBoundingClientRect().top,
      };
    const next = !reading;
    setReading(next);
    try {
      localStorage.setItem(PREFERENCE_KEY, next ? "static" : "motion");
    } catch {
      /* Content never depends on storage. */
    }
  };
  return {
    rootRef,
    progressRef,
    active,
    reading,
    reducedMotion,
    lowPower,
    motion: !reading && !reducedMotion,
    toggleReading,
  };
}
