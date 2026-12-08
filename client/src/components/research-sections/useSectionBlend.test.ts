import { afterEach, describe, expect, it, vi } from "vitest";
import { mountSectionBlend } from "./useSectionBlend";

class Media extends EventTarget {
  constructor(public matches: boolean) {
    super();
  }
  set(matches: boolean) {
    this.matches = matches;
    this.dispatchEvent(new Event("change"));
  }
}
function setup(paused = false, desktopEnabled = true, reducedEnabled = false) {
  const desktop = new Media(desktopEnabled),
    reduced = new Media(reducedEnabled),
    fine = new Media(true);
  const windowTarget = Object.assign(new EventTarget(), {
    innerHeight: 800,
    matchMedia: vi.fn((query: string) =>
      query.includes("min-width")
        ? desktop
        : query.includes("reduced-motion")
          ? reduced
          : fine
    ),
  });
  const documentTarget = Object.assign(new EventTarget(), {
    hidden: false,
    activeElement: null as unknown,
  });
  const frames = new Map<number, FrameRequestCallback>();
  let frameId = 0;
  const request = vi.fn((callback: FrameRequestCallback) => {
    frames.set(++frameId, callback);
    return frameId;
  });
  const cancel = vi.fn((id: number) => frames.delete(id));
  const styles = Array.from({ length: 8 }, () => {
    const style = {
      transform: "",
      removeProperty: vi.fn((_name: string) => {
        style.transform = "";
      }),
    };
    return style;
  });
  const bounds = Array.from({ length: 8 }, (_, index) => ({
    top: index === 0 ? 0 : 600 + index * 800,
    bottom: index === 0 ? 1400 : 1400 + index * 800,
  }));
  const sections = styles.map((style, index) => ({
    querySelector: () => ({ style }),
    contains: (target: unknown) => target === `focus-${index}`,
    getBoundingClientRect: vi.fn(() => bounds[index]),
  }));
  const root = Object.assign(new EventTarget(), {
    dataset: {} as Record<string, string>,
    querySelectorAll: () => sections,
  });
  const observe = vi.fn(),
    disconnect = vi.fn();
  let resize: ResizeObserverCallback | undefined;
  class Observer {
    constructor(callback: ResizeObserverCallback) {
      resize = callback;
    }
    observe = observe;
    disconnect = disconnect;
  }
  vi.stubGlobal("window", windowTarget);
  vi.stubGlobal("document", documentTarget);
  vi.stubGlobal("requestAnimationFrame", request);
  vi.stubGlobal("cancelAnimationFrame", cancel);
  vi.stubGlobal("ResizeObserver", Observer);
  const cleanup = mountSectionBlend(root as unknown as HTMLElement, paused);
  const flush = () => {
    const batch = [...frames.values()];
    frames.clear();
    batch.forEach(callback => callback(16));
  };
  const key = (value: string) => {
    const event = Object.assign(new Event("keydown"), { key: value });
    windowTarget.dispatchEvent(event);
    return event;
  };
  return {
    root,
    styles,
    sections,
    bounds,
    window: windowTarget,
    document: documentTarget,
    desktop,
    reduced,
    frames,
    request,
    cancel,
    observe,
    disconnect,
    cleanup,
    flush,
    key,
    resize: () => resize?.([], {} as ResizeObserver),
  };
}

afterEach(() => vi.unstubAllGlobals());

describe("Native-scroll blend lifecycle", () => {
  it("samples eight unchanged section rectangles, moves only copy and stays idle without input", () => {
    const state = setup();
    state.flush();
    expect(state.root.dataset.blending).toBe("on");
    expect(state.styles[0].transform).toBe("translate3d(0, 0.000px, 0)");
    expect(state.styles[1].transform).toBe("translate3d(0, 18.000px, 0)");
    expect(state.observe).toHaveBeenCalledTimes(8);
    expect(
      state.sections.every(
        section => section.getBoundingClientRect.mock.calls.length === 1
      )
    ).toBe(true);
    expect(state.frames.size).toBe(0);
    state.cleanup();
  });
  it("coalesces bursty native scroll and resize into a single frame without cancelling events", () => {
    const state = setup();
    state.flush();
    state.request.mockClear();
    for (let index = 0; index < 20; index++) {
      const event = new Event("scroll", { cancelable: true });
      state.window.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(false);
      state.window.dispatchEvent(new Event("resize"));
    }
    expect(state.request).toHaveBeenCalledTimes(1);
    state.flush();
    expect(state.frames.size).toBe(0);
    state.cleanup();
  });
  it("reverses the incoming transition directly, without a replay queue", () => {
    const state = setup();
    state.flush();
    state.bounds[1] = { top: 500, bottom: 1500 };
    state.window.dispatchEvent(new Event("scroll"));
    state.flush();
    const middle = state.styles[1].transform;
    expect(middle).not.toBe("translate3d(0, 18.000px, 0)");
    state.bounds[1] = { top: 300, bottom: 1300 };
    state.window.dispatchEvent(new Event("scroll"));
    state.flush();
    expect(state.styles[1].transform).toBe("translate3d(0, 0.000px, 0)");
    state.bounds[1] = { top: 500, bottom: 1500 };
    state.window.dispatchEvent(new Event("scroll"));
    state.flush();
    expect(state.styles[1].transform).toBe(middle);
    state.cleanup();
  });
  it.each([
    [true, true, false],
    [false, false, false],
    [false, true, true],
  ])(
    "keeps paused/mobile/reduced-motion reading static (%s/%s/%s)",
    (paused, desktop, reduced) => {
      const state = setup(paused, desktop, reduced);
      state.flush();
      expect(state.root.dataset.blending).toBe("off");
      expect(state.styles.every(style => style.transform === "")).toBe(true);
      state.cleanup();
    }
  );
  it("resets immediately for live preference changes, then restores without remounting", () => {
    const state = setup();
    state.flush();
    state.reduced.set(true);
    expect(state.root.dataset.blending).toBe("off");
    expect(state.styles[1].transform).toBe("");
    state.reduced.set(false);
    expect(state.root.dataset.blending).toBe("on");
    state.desktop.set(false);
    expect(state.styles[1].transform).toBe("");
    state.desktop.set(true);
    expect(state.styles[1].transform).toContain("18.000");
    state.cleanup();
  });
  it("resets keyboard reading synchronously without preventing native key or wheel events", () => {
    const state = setup();
    state.flush();
    const event = state.key("PageDown");
    expect(event.defaultPrevented).toBe(false);
    expect(state.root.dataset.blending).toBe("off");
    expect(state.frames.size).toBe(0);
    state.window.dispatchEvent(new Event("scroll"));
    state.flush();
    expect(state.root.dataset.blending).toBe("off");
    const wheel = new Event("wheel", { cancelable: true });
    state.window.dispatchEvent(wheel);
    state.flush();
    expect(wheel.defaultPrevented).toBe(false);
    expect(state.root.dataset.blending).toBe("on");
    state.cleanup();
  });
  it("does not transform the section containing keyboard or pointer focus", () => {
    const state = setup();
    state.flush();
    state.document.activeElement = "focus-1";
    state.root.dispatchEvent(new Event("focusin"));
    state.flush();
    expect(state.styles[1].transform).toBe("");
    expect(state.styles[2].transform).toContain("18.000");
    state.document.activeElement = null;
    state.root.dispatchEvent(new Event("focusout"));
    state.flush();
    expect(state.styles[1].transform).toContain("18.000");
    state.cleanup();
  });
  it("remeasures expanded FAQ bounds through ResizeObserver with a still long-copy plateau", () => {
    const state = setup();
    state.flush();
    state.bounds[7] = { top: 0, bottom: 1000 };
    state.resize();
    state.flush();
    const before = state.styles[7].transform;
    state.bounds[7] = { top: 0, bottom: 4000 };
    state.resize();
    state.flush();
    expect(state.styles[7].transform).toBe(before);
    expect(before).toContain("0.000");
    state.cleanup();
  });
  it("cancels the queued frame and removes motion immediately while hidden", () => {
    const state = setup();
    state.flush();
    state.window.dispatchEvent(new Event("scroll"));
    expect(state.frames.size).toBe(1);
    state.document.hidden = true;
    state.document.dispatchEvent(new Event("visibilitychange"));
    expect(state.frames.size).toBe(0);
    expect(state.root.dataset.blending).toBe("off");
    state.window.dispatchEvent(new Event("scroll"));
    expect(state.frames.size).toBe(0);
    state.document.hidden = false;
    state.document.dispatchEvent(new Event("visibilitychange"));
    state.flush();
    expect(state.root.dataset.blending).toBe("on");
    state.cleanup();
  });
  it("cleans frames, observer, listeners and inline transforms without reacting after teardown", () => {
    const state = setup();
    state.flush();
    state.window.dispatchEvent(new Event("scroll"));
    state.cleanup();
    expect(state.cancel).toHaveBeenCalled();
    expect(state.frames.size).toBe(0);
    expect(state.disconnect).toHaveBeenCalledOnce();
    expect(state.styles.every(style => style.transform === "")).toBe(true);
    state.request.mockClear();
    for (const event of ["scroll", "resize", "wheel", "pointermove", "keydown"])
      state.window.dispatchEvent(new Event(event));
    state.root.dispatchEvent(new Event("focusin"));
    state.document.dispatchEvent(new Event("visibilitychange"));
    state.reduced.set(true);
    expect(state.request).not.toHaveBeenCalled();
    expect(state.root.dataset.blending).toBe("off");
  });
});
