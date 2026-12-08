import { useEffect, type RefObject } from "react";
import { sectionBlend } from "./sectionBlend";

/** Independent of WebGL readiness: all content remains ordinary, opaque HTML. */
export function mountSectionBlend(root: HTMLElement, paused: boolean) {
  const sections = Array.from(
    root.querySelectorAll<HTMLElement>("[data-research-section]")
  ).flatMap(section => {
    const copy = section.querySelector<HTMLElement>(".sky-research-copy");
    return copy ? [{ section, copy }] : [];
  });
  const desktop = window.matchMedia("(min-width: 701px)");
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
  const finePointer = window.matchMedia("(hover: hover) and (pointer: fine)");
  let frame: number | null = null;
  let disposed = false;
  let keyboardReading = false;
  const cancel = () => {
    if (frame !== null) cancelAnimationFrame(frame);
    frame = null;
  };
  const reset = () => {
    root.dataset.blending = "off";
    sections.forEach(({ copy }) => copy.style.removeProperty("transform"));
  };
  const update = () => {
    frame = null;
    if (disposed) return;
    if (
      paused ||
      reduced.matches ||
      !desktop.matches ||
      keyboardReading ||
      document.hidden
    ) {
      reset();
      return;
    }
    // Batch layout reads before writes; the copy transforms never feed the math.
    const samples = sections.map(({ section, copy }) => ({
      copy,
      focused: section.contains(document.activeElement),
      bounds: section.getBoundingClientRect(),
    }));
    root.dataset.blending = "on";
    samples.forEach(({ copy, focused, bounds }) => {
      if (focused) {
        copy.style.removeProperty("transform");
        return;
      }
      const offset = sectionBlend(
        bounds.top,
        bounds.bottom,
        window.innerHeight
      );
      const transform = `translate3d(0, ${offset.toFixed(3)}px, 0)`;
      if (copy.style.transform !== transform) copy.style.transform = transform;
    });
  };
  const invalidate = () => {
    if (disposed || document.hidden || frame !== null) return;
    frame = requestAnimationFrame(update);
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
      cancel();
      reset();
    }
  };
  const onWheel = () => {
    keyboardReading = false;
    invalidate();
  };
  const onPointer = (event: PointerEvent) => {
    if (
      event.pointerType === "touch" ||
      !finePointer.matches ||
      !keyboardReading
    )
      return;
    keyboardReading = false;
    invalidate();
  };
  const onPreference = () => {
    cancel();
    update();
  };
  const onVisibility = () => {
    cancel();
    if (document.hidden) reset();
    else invalidate();
  };
  window.addEventListener("scroll", invalidate, { passive: true });
  window.addEventListener("resize", invalidate, { passive: true });
  window.addEventListener("wheel", onWheel, { passive: true });
  window.addEventListener("pointermove", onPointer, { passive: true });
  window.addEventListener("keydown", onKey);
  root.addEventListener("focusin", invalidate);
  root.addEventListener("focusout", invalidate);
  document.addEventListener("visibilitychange", onVisibility);
  desktop.addEventListener("change", onPreference);
  reduced.addEventListener("change", onPreference);
  const observer =
    typeof ResizeObserver === "function"
      ? new ResizeObserver(invalidate)
      : null;
  sections.forEach(({ section }) => observer?.observe(section));
  invalidate();
  return () => {
    disposed = true;
    cancel();
    observer?.disconnect();
    window.removeEventListener("scroll", invalidate);
    window.removeEventListener("resize", invalidate);
    window.removeEventListener("wheel", onWheel);
    window.removeEventListener("pointermove", onPointer);
    window.removeEventListener("keydown", onKey);
    root.removeEventListener("focusin", invalidate);
    root.removeEventListener("focusout", invalidate);
    document.removeEventListener("visibilitychange", onVisibility);
    desktop.removeEventListener("change", onPreference);
    reduced.removeEventListener("change", onPreference);
    reset();
  };
}

export function useSectionBlend(
  rootRef: RefObject<HTMLDivElement | null>,
  paused: boolean
) {
  useEffect(() => {
    const root = rootRef.current;
    if (root) return mountSectionBlend(root, paused);
  }, [rootRef, paused]);
}
