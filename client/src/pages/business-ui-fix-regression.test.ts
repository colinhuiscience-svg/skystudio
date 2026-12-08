import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";

// The real components and real tRPC input validator run here; no DOM/browser,
// listener, DB, provider, payment, notification or email operation can run.
const f = vi.hoisted(() => ({
  slots: [] as any[],
  cursor: 0,
  effects: [] as (() => any)[],
  auth: {} as any,
  status: {} as any,
  pending: false,
  mutationHook: {} as any,
  mutationData: undefined as any,
  sent: [] as any[],
  refetch: vi.fn(async () => ({})),
  registerTester: vi.fn(async () => ({
    id: 1,
    status: "waitlist",
    track: "beta",
  })),
  navigate: vi.fn(),
}));
vi.mock("react", async importOriginal => {
  const actual = await importOriginal<typeof import("react")>();
  return {
    ...actual,
    useState(initial: unknown) {
      const i = f.cursor++;
      if (!(i in f.slots))
        f.slots[i] = typeof initial === "function" ? initial() : initial;
      return [
        f.slots[i],
        (next: any) => {
          f.slots[i] = typeof next === "function" ? next(f.slots[i]) : next;
        },
      ];
    },
    useRef(initial: unknown) {
      const i = f.cursor++;
      if (!(i in f.slots)) f.slots[i] = { current: initial };
      return f.slots[i];
    },
    useEffect(effect: () => any) {
      f.effects.push(effect);
    },
  };
});
vi.mock("wouter", () => ({
  Link: ({ children, href, ...props }: any) =>
    React.createElement("a", { href, ...props }, children),
  useLocation: () => ["/404", f.navigate],
}));
vi.mock("@/lib/trpc", () => ({
  trpc: {
    auth: { me: { useQuery: () => f.auth } },
    testers: {
      status: { useQuery: () => f.status },
      register: {
        useMutation: (hook: any) => {
          f.mutationHook = hook;
          return {
            data: f.mutationData,
            isPending: f.pending,
            mutate: (input: any) => f.sent.push(input),
          };
        },
      },
    },
  },
}));
vi.mock("../../../server/db.ts", () => ({
  ACTIVATION_EVENT_SOURCES: ["studio", "manual"],
  registerTester: f.registerTester,
}));
vi.mock("../../../server/ai.ts", () => ({}));
vi.mock("../../../server/emailAuth.ts", () => ({}));
vi.mock("../../../server/stripe.ts", () => ({ PRODUCTS: {} }));
vi.mock("../../../server/beta.ts", () => ({}));
vi.mock("../../../server/research.ts", () => ({}));
vi.mock("../../../server/betaModeration.ts", () => ({}));
vi.mock("../../../server/_core/notification.ts", () => ({
  notifyOwner: vi.fn(() => {
    throw Error("No notifications allowed");
  }),
}));

import BusinessSite from "./BusinessSite.tsx";
import Legal from "./Legal.tsx";
import Status from "./Status.tsx";
import NotFound from "./NotFound.tsx";
import { appRouter } from "../../../server/routers.ts";

type Node = { type: any; props: Record<string, any> };
let tree: any;
function nodes(value?: any): Node[] {
  if (arguments.length === 0) value = tree;
  if (Array.isArray(value)) return value.flatMap(nodes);
  if (!React.isValidElement(value)) return [];
  const n = value as unknown as Node;
  return [n, ...nodes(n.props.children)];
}
function text(value?: any): string {
  if (arguments.length === 0) value = tree;
  if (Array.isArray(value)) return value.map(text).join("");
  if (typeof value === "string" || typeof value === "number")
    return String(value);
  if (!React.isValidElement(value)) return "";
  const n = value as unknown as Node;
  // PageIntro is pure and contains no hooks.
  if (typeof n.type === "function" && n.type.name === "PageIntro")
    return text(n.type(n.props));
  return text(n.props.children);
}
function renderBusinessPart(page: any, part: string) {
  f.cursor = 0;
  f.effects = [];
  const root = BusinessSite({ page });
  const node = nodes(root).find(
    n => typeof n.type === "function" && n.type.name === part
  );
  if (!node) throw Error(`Missing real component ${part}`);
  tree = node.type(node.props);
  return tree;
}
function renderStatus() {
  f.cursor = 0;
  f.effects = [];
  tree = Status();
  return tree;
}
function button(label: string) {
  const found = nodes().find(
    n => n.type === "button" && text(n).includes(label)
  );
  if (!found) throw Error(`Missing button ${label}`);
  return found;
}
function testerField(label: string) {
  const found = nodes().find(
    n => n.type === "label" && text(n).includes(label)
  );
  if (!found) throw Error(`Missing label ${label}`);
  return nodes(found).find(n => n.type === "input" || n.type === "textarea")!;
}
function changeTester(label: string, value: string | boolean) {
  testerField(label).props.onChange({
    target: typeof value === "boolean" ? { checked: value } : { value },
  });
  renderBusinessPart("testers", "TestersPage");
}
function eligible() {
  f.auth = { data: { id: 1 }, isLoading: false, isError: false };
  f.status = {
    data: {
      planTier: "supernova",
      eligibility: { eligible: true, reason: null },
      registration: null,
    },
    isLoading: false,
    isError: false,
    refetch: f.refetch,
  };
}
const caller = () =>
  appRouter.createCaller({
    user: { id: 1 } as any,
    req: { headers: {} } as any,
    res: {} as any,
  });
const flush = async () => {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
};
const goodReadiness = () => ({
  status: "degraded",
  coreStatus: "healthy",
  launchReady: false,
  checks: { databaseReachable: true, qwenIdentityVerified: false },
  ai: { reachability: "not_verified", provenance: "unverified" },
});

beforeEach(() => {
  f.slots = [];
  f.cursor = 0;
  f.effects = [];
  f.sent = [];
  f.pending = false;
  f.mutationData = undefined;
  f.refetch.mockReset().mockResolvedValue({});
  f.registerTester.mockClear();
  f.navigate.mockClear();
  f.auth = { data: null, isLoading: false, isError: false };
  f.status = {
    data: undefined,
    isLoading: false,
    isError: false,
    refetch: f.refetch,
  };
  vi.stubEnv("DATABASE_URL", "");
  vi.stubGlobal("React", React);
  vi.stubGlobal("window", {
    setTimeout: globalThis.setTimeout,
    location: { pathname: "/404", replace: vi.fn() },
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(() => {
      throw Error("Unconfigured network interception: no live calls allowed");
    })
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("business-ui-fix: passing public control and content checks", () => {
  it("renders all nine pages, with only declared internal destinations and deliberate external links", () => {
    const valid = new Set([
      "/",
      "/features",
      "/education",
      "/pricing",
      "/updates",
      "/events",
      "/help",
      "/about",
      "/testers",
      "/auth",
      "/auth#signup",
      "/dashboard",
      "/status",
      "/legal/terms",
      "/legal/ai",
      "/legal/refunds",
      "/flight/CREDITS.md",
      "/research-objects/CREDITS.md",
      "#runway",
      "#heading",
      "#evidence",
      "#guidance",
      "#wingmate",
      "#education",
      "#pricing",
      "#faq",
      "#landing",
    ]);
    for (const page of [
      "home",
      "features",
      "education",
      "pricing",
      "updates",
      "events",
      "help",
      "about",
      "testers",
    ] as const) {
      f.slots = [];
      f.cursor = 0;
      const html = renderToStaticMarkup(
        React.createElement(BusinessSite, { page })
      );
      expect(html).toContain("<h1");
      for (const match of html.matchAll(/<a\b[^>]*href="([^"]*)"/g)) {
        const href = match[1];
        expect(
          valid.has(href) ||
            href === "https://luma.com/pieg596q" ||
            href === "https://poly.pizza/m/7cvx6ex-xfL" ||
            href === "https://creativecommons.org/licenses/by/3.0/" ||
            (href.startsWith("mailto:") &&
              href.split("?")[0] === "mailto:colinbearrr@icloud.com")
        ).toBe(true);
      }
      expect(html).toContain("sky-butler-logo.png");
      expect(html).toContain("UI made by Colin Hui");
    }
  });
  it("keeps all 13 V labels and the same About timeline", () => {
    for (const page of ["updates", "about"] as const) {
      f.slots = [];
      f.cursor = 0;
      const html = renderToStaticMarkup(
        React.createElement(BusinessSite, { page })
      );
      for (let version = 1; version <= 13; version++)
        expect(html).toMatch(new RegExp(`>V${version}<`));
      expect(html).toContain("The beta remains 13+");
    }
  });
  it("keeps the four intentionally labelled portrait placeholders", () => {
    renderBusinessPart("about", "AboutPage");
    const portraits = nodes().filter(n => n.props.role === "img");
    expect(portraits).toHaveLength(4);
    expect(portraits.map(n => n.props["aria-label"])).toEqual(
      ["01", "02", "03", "04"].map(
        n => `Portrait placeholder for team member ${n}`
      )
    );
  });
  it("keeps Luma RSVP safe and the contest deliberately disabled", () => {
    renderBusinessPart("events", "EventsPage");
    const rsvp = nodes().find(n => n.type === "a")!;
    expect(rsvp.props.href).toBe("https://luma.com/pieg596q");
    expect(rsvp.props.target).toBe("_blank");
    expect(rsvp.props.rel).toBe("noopener noreferrer");
    expect(button("RSVP").props.disabled).toBe(true);
    expect(button("RSVP").props.title).toContain("announced later");
  });
  it("toggles mobile navigation both ways with matching expanded state", () => {
    renderBusinessPart("home", "PublicHeader");
    let toggle = nodes().find(n => n.type === "button")!;
    expect(toggle.props["aria-expanded"]).toBe(false);
    toggle.props.onClick();
    renderBusinessPart("home", "PublicHeader");
    toggle = nodes().find(n => n.type === "button")!;
    expect(toggle.props["aria-expanded"]).toBe(true);
    expect(nodes().find(n => n.type === "nav")!.props.className).toContain(
      "open"
    );
    toggle.props.onClick();
    renderBusinessPart("home", "PublicHeader");
    expect(nodes().find(n => n.type === "button")!.props["aria-expanded"]).toBe(
      false
    );
  });
  it("all nine FAQ controls expand exclusively and can be collapsed", () => {
    renderBusinessPart("help", "HelpPage");
    const labels = nodes()
      .filter(n => n.type === "button")
      .map(text);
    expect(labels).toHaveLength(9);
    for (const label of labels) {
      if (button(label).props["aria-expanded"]) {
        button(label).props.onClick();
        renderBusinessPart("help", "HelpPage");
      }
      button(label).props.onClick();
      renderBusinessPart("help", "HelpPage");
      expect(
        nodes().filter(n => n.type === "button" && n.props["aria-expanded"])
      ).toHaveLength(1);
      expect(button(label).props["aria-expanded"]).toBe(true);
      expect(nodes().filter(n => n.type === "p").length).toBeGreaterThan(0);
      button(label).props.onClick();
      renderBusinessPart("help", "HelpPage");
      expect(
        nodes().filter(n => n.type === "button" && n.props["aria-expanded"])
      ).toHaveLength(0);
    }
  });
  it("renders all eight legal notices and ordinary unknown sections safely", () => {
    for (const section of [
      "terms",
      "privacy",
      "acceptable",
      "refunds",
      "cookies",
      "dmca",
      "ai",
      "launch",
      "missing-policy",
    ]) {
      expect(() =>
        renderToStaticMarkup(React.createElement(Legal, { section }))
      ).not.toThrow();
    }
  });
  it("gates registry consent, keeps values on ordinary save failure and maps eligibility errors", () => {
    eligible();
    renderBusinessPart("testers", "TestersPage");
    expect(button("Join the beta registry").props.disabled).toBe(true);
    changeTester("Device / platform", "MacBook");
    changeTester("What do you want to test?", "Paper Desk");
    changeTester("Availability", "two sessions monthly");
    changeTester("I agree to be contacted", true);
    expect(button("Join the beta registry").props.disabled).toBe(false);
    nodes()
      .find(n => n.type === "form")!
      .props.onSubmit({ preventDefault: vi.fn() });
    expect(f.sent[0]).toEqual({
      track: "beta",
      device: "MacBook",
      interests: "Paper Desk",
      availability: "two sessions monthly",
      consent: true,
    });
    f.mutationHook.onError({ message: "network failure" });
    renderBusinessPart("testers", "TestersPage");
    expect(testerField("Device / platform").props.value).toBe("MacBook");
    expect(text()).toContain("Please try again");
    for (const [code, expected] of [
      ["EMAIL_NOT_VERIFIED", "Verify your email"],
      ["INVITE_CODE_REQUIRED", "invite code"],
      ["TESTER_ALREADY_REGISTERED", "already registered"],
    ]) {
      f.mutationHook.onError({ message: code });
      renderBusinessPart("testers", "TestersPage");
      expect(text()).toContain(expected);
    }
  });
  it("shows existing waitlist/accepted registration rather than a second form", () => {
    eligible();
    for (const status of ["waitlist", "accepted", "rejected"]) {
      f.status.data.registration = { status };
      renderBusinessPart("testers", "TestersPage");
      expect(text()).toContain(`Current status: ${status}`);
      expect(nodes().find(n => n.type === "form")).toBeUndefined();
    }
  });
  it("shows healthy core without certifying launch for the intentional 503 readiness contract", async () => {
    vi.mocked(fetch).mockResolvedValue({
      status: 503,
      ok: false,
      json: async () => goodReadiness(),
    } as any);
    renderStatus();
    f.effects[0]();
    await flush();
    renderStatus();
    expect(text()).toContain("Core server is responding");
    expect(text()).not.toContain("Launch gates have been explicitly verified");
    expect(button("Refresh checks").props.disabled).toBe(false);
  });
  it("handles a rejected status fetch and allows a recovery refresh", async () => {
    vi.mocked(fetch)
      .mockRejectedValueOnce(Error("offline"))
      .mockResolvedValueOnce({ json: async () => goodReadiness() } as any);
    renderStatus();
    f.effects[0]();
    await flush();
    renderStatus();
    expect(text()).toContain("Service could not be confirmed");
    button("Refresh checks").props.onClick();
    await flush();
    renderStatus();
    expect(text()).toContain("Core server is responding");
  });
  it("times out a compliant fetch and restores the status refresh control", async () => {
    vi.useFakeTimers();
    (window as any).setTimeout = globalThis.setTimeout;
    vi.mocked(fetch).mockImplementation(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init!.signal!.addEventListener("abort", () =>
            reject(Error("aborted"))
          );
        })
    );
    renderStatus();
    f.effects[0]();
    await vi.advanceTimersByTimeAsync(8000);
    renderStatus();
    expect(text()).toContain("Service could not be confirmed");
    expect(button("Refresh checks").props.disabled).toBe(false);
  });
  it("does not redirect /404 again and Go Home navigates to the public home", () => {
    const remove = vi.fn();
    vi.stubGlobal("document", {
      createElement: () => ({ remove }),
      head: { appendChild: vi.fn() },
    });
    f.cursor = 0;
    tree = NotFound();
    const cleanup = f.effects[0]();
    expect(window.location.replace).not.toHaveBeenCalled();
    button("Go Home").props.onClick();
    expect(f.navigate).toHaveBeenCalledWith("/");
    cleanup();
    expect(remove).toHaveBeenCalledOnce();
  });
  it("redirects missing public routes to /404 and creates noindex", () => {
    const meta: any = { remove: vi.fn() };
    const append = vi.fn();
    vi.stubGlobal("document", {
      createElement: () => meta,
      head: { appendChild: append },
    });
    window.location.pathname = "/missing-page";
    f.cursor = 0;
    tree = NotFound();
    f.effects[0]();
    expect(window.location.replace).toHaveBeenCalledWith("/404");
    expect(meta).toMatchObject({ name: "robots", content: "noindex" });
  });
});

describe("business-ui-fix: confirmed defect regressions", () => {
  it("B1: inherited legal-section names must use the normal fallback, not crash", () => {
    const failures = [
      "constructor",
      "toString",
      "__proto__",
      "valueOf",
      "hasOwnProperty",
    ].flatMap(section => {
      try {
        renderToStaticMarkup(React.createElement(Legal, { section }));
        return [];
      } catch (error) {
        return [`${section}: ${String(error)}`];
      }
    });
    expect(failures).toEqual([]);
  });
  it("B2: a failed registry eligibility read must offer retry, not tell an invited user to sign up again", () => {
    eligible();
    f.status = {
      data: undefined,
      isLoading: false,
      isError: true,
      error: { message: "transport failure" },
      refetch: f.refetch,
    };
    renderBusinessPart("testers", "TestersPage");
    expect(text()).not.toContain(
      "Enter a valid beta invite code during signup"
    );
    expect(
      nodes().some(
        n => n.type === "button" && /retry|try again|check again/i.test(text(n))
      )
    ).toBe(true);
  });
  it("B2-loading: eligibility instructions must not be rendered while the status is unresolved", () => {
    eligible();
    f.status.data = undefined;
    f.status.isLoading = true;
    renderBusinessPart("testers", "TestersPage");
    expect(text()).toContain("Checking your account");
    expect(text()).not.toContain(
      "Enter a valid beta invite code during signup"
    );
  });
  it("B3: valid HTML one-character fields must be blocked locally rather than produce an unexplained permanent API failure", async () => {
    eligible();
    renderBusinessPart("testers", "TestersPage");
    changeTester("Device / platform", "x");
    changeTester("What do you want to test?", "x");
    changeTester("Availability", "x");
    changeTester("I agree to be contacted", true);
    // Nonempty fields must also satisfy the real server bounds, even on a direct callback.
    expect(testerField("Device / platform").props.required).toBe(true);
    nodes()
      .find(n => n.type === "form")!
      .props.onSubmit({ preventDefault: vi.fn() });
    expect(f.sent).toEqual([]);
    renderBusinessPart("testers", "TestersPage");
    expect(text()).toContain("2–160");
    expect(text()).toContain("2–1000");
    expect(text()).not.toContain("Please try again");
    for (const label of [
      "Device / platform",
      "What do you want to test?",
      "Availability",
    ]) {
      expect(testerField(label).props.minLength).toBe(2);
    }
    const payload = {
      track: "beta" as const,
      device: "x",
      interests: "x",
      availability: "x",
      consent: true as const,
    };
    await expect(caller().testers.register(payload)).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
    expect(f.registerTester).not.toHaveBeenCalled();
    f.mutationHook.onError({
      data: { code: "BAD_REQUEST" },
      message: "invalid fields",
    });
    renderBusinessPart("testers", "TestersPage");
    expect(text()).toContain("2–160");
    expect(text()).toContain("2–1000");
    expect(text()).not.toContain("Please try again");
  });
  it("B3-max: registry fields must constrain the actual server maximums", () => {
    eligible();
    renderBusinessPart("testers", "TestersPage");
    expect(testerField("Device / platform").props.maxLength).toBe(160);
    expect(testerField("What do you want to test?").props.maxLength).toBe(1000);
    expect(testerField("Availability").props.maxLength).toBe(160);
  });
  it("B4: successful registry writes must stay acknowledged if the follow-up status read fails", async () => {
    eligible();
    renderBusinessPart("testers", "TestersPage");
    changeTester("Device / platform", "MacBook");
    changeTester("What do you want to test?", "Paper Desk");
    changeTester("Availability", "monthly");
    changeTester("I agree to be contacted", true);
    nodes()
      .find(n => n.type === "form")!
      .props.onSubmit({ preventDefault: vi.fn() });
    f.refetch.mockImplementationOnce(async () => {
      f.status.isError = true;
      f.status.error = { message: "status transport failure" };
      // React Query retains the prior eligibility object when this read fails.
      return { isError: true, error: f.status.error };
    });
    f.mutationData = { id: 1, status: "waitlist", track: "beta" };
    f.mutationHook.onSuccess(f.mutationData);
    await flush();
    renderBusinessPart("testers", "TestersPage");
    expect(f.status.isError).toBe(true);
    expect(text()).toContain("You are on the beta waitlist");
    expect(nodes().find(n => n.type === "form")).toBeUndefined();
  });
  it("B5: malformed readiness booleans must never certify launch gates", async () => {
    vi.mocked(fetch).mockResolvedValue({
      status: 503,
      json: async () => ({
        ...goodReadiness(),
        launchReady: "false",
        checks: { qwenIdentityVerified: "false" },
      }),
    } as any);
    renderStatus();
    f.effects[0]();
    await flush();
    renderStatus();
    expect({
      certifiesLaunch: text().includes(
        "Launch gates have been explicitly verified"
      ),
      marksStringFalseAsPassed: text().includes("This specific check passed"),
    }).toEqual({ certifiesLaunch: false, marksStringFalseAsPassed: false });
  });
  it("B5-shape: malformed readiness notes must not crash the public status page", async () => {
    vi.mocked(fetch).mockResolvedValue({
      json: async () => ({
        ...goodReadiness(),
        note: { message: "proxy error" },
      }),
    } as any);
    renderStatus();
    f.effects[0]();
    await flush();
    renderStatus();
    expect(() => renderToStaticMarkup(tree)).not.toThrow();
  });
  it("B6: create-workspace CTA must select the existing signup deep link", () => {
    const html = renderToStaticMarkup(
      React.createElement(BusinessSite, { page: "home" })
    );
    expect(html).toMatch(
      /href="\/auth#signup"[^>]*class="site-primary-button"/
    );
    expect(html).toContain("Create your workspace");
    const authSource = readFileSync(
      new URL("./Auth.tsx", import.meta.url),
      "utf8"
    );
    expect(authSource).toContain('window.location.hash === "#signup"');
  });
  it("B7: FAQ disclosures must expose a control-to-answer association", () => {
    renderBusinessPart("help", "HelpPage");
    for (const b of nodes().filter(n => n.type === "button")) {
      expect(b.props["aria-controls"]).toBeTruthy();
      expect(nodes().some(n => n.props.id === b.props["aria-controls"])).toBe(
        true
      );
    }
  });
});

import SkyStoryVisual from "../components/SkyStoryVisual.tsx";
function renderStory() {
  f.cursor = 0;
  f.effects = [];
  tree = SkyStoryVisual();
  return tree;
}
function fakeAudio() {
  const parameter = () => ({
    setValueAtTime: vi.fn(),
    exponentialRampToValueAtTime: vi.fn(),
  });
  const oscillator = {
    type: "",
    frequency: parameter(),
    connect: vi.fn(),
    disconnect: vi.fn(),
    start: vi.fn(),
    stop: vi.fn(),
    onended: null as any,
  };
  const gain = { gain: parameter(), connect: vi.fn(), disconnect: vi.fn() };
  const audio = {
    state: "running",
    currentTime: 0,
    destination: {},
    createOscillator: () => oscillator,
    createGain: () => gain,
    resume: vi.fn(async () => {}),
    close: vi.fn(async () => {
      audio.state = "closed";
    }),
  };
  return { audio, oscillator, gain };
}
describe("business-ui-fix: passing boundary, public-story and negative-state checks", () => {
  it("disables story sound on browsers without AudioContext and leaves the static visual available", () => {
    renderStory();
    f.effects[0]();
    renderStory();
    expect(button("Sound off").props.disabled).toBe(true);
    expect(button("Sound off").props["aria-label"]).toBe(
      "Sound effects unavailable"
    );
    expect(nodes().find(n => n.type === "canvas")!.props["aria-hidden"]).toBe(
      "true"
    );
  });
  it("sound requires an explicit click, toggles off and closes its context", () => {
    const { audio, oscillator } = fakeAudio();
    const construct = vi.fn(function () {
      return audio;
    });
    (window as any).AudioContext = construct;
    renderStory();
    f.effects[0]();
    renderStory();
    expect(construct).not.toHaveBeenCalled();
    expect(button("Sound off").props["aria-pressed"]).toBe(false);
    button("Sound off").props.onClick();
    renderStory();
    expect(construct).toHaveBeenCalledOnce();
    expect(oscillator.start).toHaveBeenCalledOnce();
    expect(button("Sound on").props["aria-pressed"]).toBe(true);
    button("Sound on").props.onClick();
    renderStory();
    expect(audio.close).toHaveBeenCalledOnce();
    expect(button("Sound off").props["aria-pressed"]).toBe(false);
  });
  it("a late failed resume cannot disable or close a newer sound context", async () => {
    const first = fakeAudio(),
      second = fakeAudio();
    let rejectFirst!: (error: Error) => void;
    first.audio.resume.mockImplementation(
      () =>
        new Promise((_resolve, reject) => {
          rejectFirst = reject;
        })
    );
    let calls = 0;
    (window as any).AudioContext = function () {
      return calls++ === 0 ? first.audio : second.audio;
    };
    renderStory();
    f.effects[0]();
    renderStory();
    button("Sound off").props.onClick();
    renderStory();
    button("Sound on").props.onClick();
    renderStory();
    button("Sound off").props.onClick();
    renderStory();
    rejectFirst(Error("late failure"));
    await flush();
    renderStory();
    expect(button("Sound on").props.disabled).toBe(false);
    expect(button("Sound on").props["aria-pressed"]).toBe(true);
    expect(second.audio.close).not.toHaveBeenCalled();
  });
  it("unmount closes sound and ignores a late failed resume", async () => {
    const { audio } = fakeAudio();
    let rejectResume!: (error: Error) => void;
    audio.resume.mockImplementation(
      () =>
        new Promise((_resolve, reject) => {
          rejectResume = reject;
        })
    );
    (window as any).AudioContext = function () {
      return audio;
    };
    renderStory();
    const cleanup = f.effects[0]();
    renderStory();
    button("Sound off").props.onClick();
    renderStory();
    cleanup();
    expect(audio.close).toHaveBeenCalledOnce();
    rejectResume(Error("late failure"));
    await flush();
    expect(audio.close).toHaveBeenCalledOnce();
  });
  it("disables pending registry saves and retains an acknowledged registration after a successful refetch", () => {
    eligible();
    renderBusinessPart("testers", "TestersPage");
    changeTester("I agree to be contacted", true);
    f.pending = true;
    renderBusinessPart("testers", "TestersPage");
    expect(button("Saving registration").props.disabled).toBe(true);
    f.pending = false;
    f.status.data.registration = { status: "waitlist" };
    renderBusinessPart("testers", "TestersPage");
    expect(text()).toContain("Beta registration received");
    expect(nodes().find(n => n.type === "form")).toBeUndefined();
  });
  it("matches actual server registration length boundaries without touching the mocked DB", async () => {
    const payload = {
      track: "beta" as const,
      device: "xx",
      availability: "xx",
      interests: "xx",
      consent: true as const,
    };
    await expect(caller().testers.register(payload)).resolves.toMatchObject({
      status: "waitlist",
    });
    for (const [key, max] of [
      ["device", 160],
      ["availability", 160],
      ["interests", 1000],
    ] as const) {
      await expect(
        caller().testers.register({ ...payload, [key]: "x".repeat(max) })
      ).resolves.toMatchObject({ status: "waitlist" });
      await expect(
        caller().testers.register({ ...payload, [key]: "x".repeat(max + 1) })
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });
      await expect(
        caller().testers.register({ ...payload, [key]: "x" })
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    }
    // Calls that pass validation reach only the explicit spy, never real db/registerTester.
    expect(f.registerTester).toHaveBeenCalledTimes(4);
  });
});

describe("business-ui-fix: targeted safety and accessibility regressions", () => {
  it("mobile navigation links its toggle and returns focus on Escape without trapping Tab", () => {
    renderBusinessPart("home", "PublicHeader");
    const toggle = nodes().find(n => n.type === "button")!;
    const nav = nodes().find(n => n.type === "nav")!;
    expect(nav.props.id).toBeTruthy();
    expect(toggle.props["aria-controls"]).toBe(nav.props.id);
    const focus = vi.fn();
    expect(toggle.props.ref).toBeTruthy();
    toggle.props.ref.current = { focus };
    toggle.props.onClick();
    renderBusinessPart("home", "PublicHeader");
    const header = nodes().find(n => n.type === "header")!;
    const preventDefault = vi.fn();
    expect(header.props.onKeyDown).toBeTypeOf("function");
    header.props.onKeyDown({ key: "Tab", preventDefault });
    expect(preventDefault).not.toHaveBeenCalled();
    expect(focus).not.toHaveBeenCalled();
    header.props.onKeyDown({ key: "Escape", preventDefault });
    renderBusinessPart("home", "PublicHeader");
    expect(nodes().find(n => n.type === "button")!.props["aria-expanded"]).toBe(
      false
    );
    expect(focus).toHaveBeenCalledOnce();
    expect(preventDefault).toHaveBeenCalledOnce();
  });
  it("mobile navigation closes after a navigation selection and when its page changes", () => {
    renderBusinessPart("home", "PublicHeader");
    nodes()
      .find(n => n.type === "button")!
      .props.onClick();
    renderBusinessPart("home", "PublicHeader");
    nodes()
      .find(n => n.type === "nav")!
      .props.onClick();
    renderBusinessPart("home", "PublicHeader");
    expect(nodes().find(n => n.type === "button")!.props["aria-expanded"]).toBe(
      false
    );
    nodes()
      .find(n => n.type === "button")!
      .props.onClick();
    renderBusinessPart("pricing", "PublicHeader");
    for (const effect of f.effects) effect();
    renderBusinessPart("pricing", "PublicHeader");
    expect(nodes().find(n => n.type === "button")!.props["aria-expanded"]).toBe(
      false
    );
  });
  it("registry eligibility retry invokes the intercepted status refetch", () => {
    eligible();
    f.status.isError = true;
    f.status.data = undefined;
    renderBusinessPart("testers", "TestersPage");
    button("Retry").props.onClick();
    expect(f.refetch).toHaveBeenCalledOnce();
    expect(nodes().find(n => n.type === "form")).toBeUndefined();
    expect(text()).not.toContain(
      "Enter a valid beta invite code during signup"
    );
  });
  it("registry auth pending/error do not impersonate a confirmed logged-out account", () => {
    f.auth = { data: undefined, isLoading: true, isError: false };
    renderBusinessPart("testers", "TestersPage");
    expect(text()).toContain("Checking your account");
    expect(text()).not.toContain("Sign in or create an account first");
    const authRefetch = vi.fn(async () => ({}));
    f.auth = {
      data: undefined,
      isLoading: false,
      isError: true,
      refetch: authRefetch,
    };
    renderBusinessPart("testers", "TestersPage");
    expect(text()).not.toContain("Sign in or create an account first");
    button("Retry").props.onClick();
    expect(authRefetch).toHaveBeenCalledOnce();
  });
  it("cached registration remains acknowledged after status-refresh failure", () => {
    eligible();
    f.status.data.registration = { status: "accepted" };
    f.status.isError = true;
    renderBusinessPart("testers", "TestersPage");
    expect(text()).toContain("Current status: accepted");
    expect(nodes().find(n => n.type === "form")).toBeUndefined();
  });
  it("confirmed registration survives rejected refetch without sharing completion with another account", async () => {
    eligible();
    renderBusinessPart("testers", "TestersPage");
    changeTester("Device / platform", "xx");
    changeTester("What do you want to test?", "xx");
    changeTester("Availability", "xx");
    changeTester("I agree to be contacted", true);
    nodes()
      .find(n => n.type === "form")!
      .props.onSubmit({ preventDefault: vi.fn() });
    f.refetch.mockRejectedValueOnce(Error("offline"));
    f.mutationData = { id: 1, status: "waitlist", track: "beta" };
    f.mutationHook.onSuccess(f.mutationData);
    await flush();
    renderBusinessPart("testers", "TestersPage");
    expect(text()).toContain("Beta registration received");
    expect(nodes().find(n => n.type === "form")).toBeUndefined();
    f.auth.data = { id: 2 };
    renderBusinessPart("testers", "TestersPage");
    expect(text()).not.toContain("Beta registration received");
    expect(text()).not.toContain("You are on the beta waitlist");
  });
  it("direct registry submit respects maximums, explicit consent and pending-write guards", () => {
    eligible();
    renderBusinessPart("testers", "TestersPage");
    changeTester("Device / platform", "x".repeat(161));
    changeTester("What do you want to test?", "xx");
    changeTester("Availability", "xx");
    changeTester("I agree to be contacted", true);
    nodes()
      .find(n => n.type === "form")!
      .props.onSubmit({ preventDefault: vi.fn() });
    expect(f.sent).toEqual([]);
    changeTester("Device / platform", "xx");
    changeTester("I agree to be contacted", false);
    nodes()
      .find(n => n.type === "form")!
      .props.onSubmit({ preventDefault: vi.fn() });
    expect(f.sent).toEqual([]);
    changeTester("I agree to be contacted", true);
    f.pending = true;
    renderBusinessPart("testers", "TestersPage");
    nodes()
      .find(n => n.type === "form")!
      .props.onSubmit({ preventDefault: vi.fn() });
    expect(f.sent).toEqual([]);
  });
  it("FAQ panels are labelled by their questions and expose their hidden state", () => {
    renderBusinessPart("help", "HelpPage");
    for (const control of nodes().filter(n => n.type === "button")) {
      const panel = nodes().find(
        n => n.props.id === control.props["aria-controls"]
      );
      expect(control.props.id).toBeTruthy();
      expect(panel).toBeDefined();
      expect(panel!.props["aria-labelledby"]).toBe(control.props.id);
      expect(panel!.props.hidden).toBe(!control.props["aria-expanded"]);
    }
  });
  it.each([
    ["null body", null],
    ["array body", []],
    [
      "missing launch flag",
      {
        status: "degraded",
        coreStatus: "healthy",
        checks: {},
        ai: { reachability: "not_verified", provenance: "unverified" },
      },
    ],
    ["object core status", { ...goodReadiness(), coreStatus: {} }],
    ["object status", { ...goodReadiness(), status: {} }],
    ["array checks", { ...goodReadiness(), checks: [true] }],
    [
      "numeric check",
      { ...goodReadiness(), checks: { qwenIdentityVerified: 1 } },
    ],
    [
      "object AI reachability",
      {
        ...goodReadiness(),
        ai: { reachability: {}, provenance: "unverified" },
      },
    ],
    [
      "numeric AI provenance",
      {
        ...goodReadiness(),
        ai: { reachability: "not_verified", provenance: 1 },
      },
    ],
    ["object blocker", { ...goodReadiness(), externalBlockers: [{}] }],
  ])(
    "strict readiness validation fails closed for %s",
    async (_label, body) => {
      vi.mocked(fetch).mockResolvedValue({
        status: 503,
        json: async () => body,
      } as any);
      renderStatus();
      f.effects[0]();
      await flush();
      renderStatus();
      expect(() => renderToStaticMarkup(tree)).not.toThrow();
      expect(text()).toContain("Service could not be confirmed");
      expect(text()).not.toContain(
        "Launch gates have been explicitly verified"
      );
      expect(text()).not.toContain("This specific check passed");
      expect(button("Refresh checks").props.disabled).toBe(false);
    }
  );
});
