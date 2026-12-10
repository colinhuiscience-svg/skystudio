import fs from "node:fs";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { compile } from "./composer-fix-runtime.mjs";

// Composer repair tests: original audit assertions, using real owned source and
// a deterministic hook host. Every RPC/provider/DB dependency is mocked.
assert.equal(process.env.DATABASE_URL, "", "Run with DATABASE_URL empty");
const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../.."
);
const source = file => fs.readFileSync(path.join(root, file), "utf8");
const ticks = async () => {
  for (let i = 0; i < 45; i++) await Promise.resolve();
};
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((r, j) => {
    resolve = r;
    reject = j;
  });
  return { promise, resolve, reject };
};
let currentHost;
const hooks = {
  useState(initial) {
    const host = currentHost,
      i = host.cursor++;
    if (!(i in host.slots))
      host.slots[i] = typeof initial === "function" ? initial() : initial;
    return [
      host.slots[i],
      value => {
        host.slots[i] =
          typeof value === "function" ? value(host.slots[i]) : value;
        host.changed = true;
      },
    ];
  },
  useRef(initial) {
    const host = currentHost,
      i = host.cursor++;
    if (!(i in host.slots)) host.slots[i] = { current: initial };
    return host.slots[i];
  },
  useMemo(fn, deps) {
    const host = currentHost,
      i = host.cursor++;
    const old = host.slots[i];
    if (!old || deps.some((d, j) => !Object.is(d, old.deps[j])))
      host.slots[i] = { value: fn(), deps };
    return host.slots[i].value;
  },
  useEffect(fn, deps) {
    const host = currentHost,
      i = host.cursor++;
    const old = host.effects[i];
    if (!old || !deps || deps.some((d, j) => !Object.is(d, old.deps?.[j]))) {
      host.pending.push(() => {
        old?.cleanup?.();
        host.effects[i] = { deps, cleanup: fn() };
      });
    }
  },
};
class HookHost {
  constructor(component, props) {
    this.component = component;
    this.props = props;
    this.slots = [];
    this.effects = [];
    this.pending = [];
  }
  render() {
    for (let loop = 0; loop < 20; loop++) {
      this.cursor = 0;
      this.pending = [];
      this.changed = false;
      currentHost = this;
      this.tree = this.component(this.props);
      currentHost = null;
      this.pending.forEach(fn => fn());
      if (!this.changed) return this.tree;
    }
    throw new Error("Hook render loop did not settle");
  }
  unmount() {
    this.effects.forEach(e => e?.cleanup?.());
  }
}
function children(node) {
  if (!node || typeof node !== "object") return [];
  return [node.props?.children]
    .flat(Infinity)
    .filter(v => v !== undefined && v !== null && v !== false);
}
function flatten(node) {
  return Array.isArray(node)
    ? node.flatMap(flatten)
    : [node, ...children(node).flatMap(flatten)];
}
function text(node) {
  return typeof node === "string" || typeof node === "number"
    ? String(node)
    : children(node).map(text).join("");
}
function find(host, predicate) {
  return flatten(host.tree).find(
    n => n && typeof n === "object" && predicate(n)
  );
}
function field(host, id) {
  const node = find(
    host,
    n => n.props?.id === id || n.props?.["aria-label"] === id
  );
  assert.ok(node, `Missing field ${id}`);
  return node;
}
function button(host, label) {
  const node = find(host, n => n.type === "button" && text(n).includes(label));
  assert.ok(node, `Missing button ${label}`);
  return node;
}
function change(host, id, value) {
  field(host, id).props.onChange({ target: { value } });
  host.render();
}
function click(host, label) {
  const node = button(host, label);
  assert.ok(!node.props.disabled, `Button ${label} disabled`);
  const result = node.props.onClick();
  host.render();
  return result;
}

let timers,
  listeners,
  calls,
  api,
  article,
  revisions,
  libraryError,
  latestRevisions;
const resetUI = () => {
  timers = new Map();
  listeners = new Map();
  let timerId = 0;
  latestRevisions = new Map();
  calls = {
    saves: [],
    publications: [],
    submits: [],
    exports: 0,
    downloads: [],
    toasts: [],
    dirty: [],
    done: 0,
    savedSeeds: [],
    revisionReads: [],
  };
  article = {
    id: 7,
    authorId: 2,
    author: "Other student",
    initials: "OS",
    title: "Study",
    focus: "Science",
    excerpt: "An abstract",
    body: "Observations",
    time: new Date(),
    feedback: [],
    tags: [],
  };
  revisions = [];
  libraryError = false;
  api = {
    save: async input => {
      calls.saves.push(structuredClone(input));
      return input.id || 7;
    },
    publish: async input => {
      calls.publications.push(structuredClone(input));
      return { articleId: 7, coins: 9 };
    },
    submit: (input, options) => {
      calls.submits.push({ input, options });
    },
  };
  return {
    setTimeout(fn, delay) {
      const id = ++timerId;
      timers.set(id, { fn, delay });
      return id;
    },
    clearTimeout(id) {
      timers.delete(id);
    },
    addEventListener(name, fn) {
      listeners.set(name, fn);
    },
    removeEventListener(name, fn) {
      if (listeners.get(name) === fn) listeners.delete(name);
    },
    confirm: () => true,
  };
};
let fakeWindow = resetUI();
const query = (data, extra = {}) => ({
  data,
  isLoading: false,
  isError: false,
  refetch: async () => ({ data }),
  ...extra,
});
const invalidate = () => Promise.resolve();
const mutation = () => ({
  mutate: () => {
    throw new Error("Unconfigured mutation prohibited");
  },
  isPending: false,
});
const trpc = {
  auth: { me: { useQuery: () => query({ id: 1 }) } },
  articles: {
    saveDraft: {
      useMutation: () => ({
        mutateAsync: async input => {
          const id = await api.save(input);
          const previous = latestRevisions.get(id);
          latestRevisions.set(id, {
            ...input,
            id: (previous?.id || 0) + 1,
            title: input.title || "Untitled research note",
            abstract: input.abstract || null,
            tags: JSON.stringify(input.tags),
          });
          return id;
        },
        isPending: false,
      }),
    },
    publish: {
      useMutation: () => ({
        mutateAsync: input => api.publish(input),
        isPending: false,
      }),
    },
    revisions: { useQuery: () => query(revisions) },
    byId: { useQuery: () => query(article) },
    exportMarkdown: {
      useQuery: () =>
        query("markdown", {
          refetch: async () => {
            calls.exports++;
            return { data: "markdown" };
          },
        }),
    },
    drafts: {
      useQuery: () =>
        query(libraryError ? undefined : [], {
          isError: libraryError,
          error: libraryError ? new Error("Synthetic transport failure") : null,
        }),
    },
    mine: {
      useQuery: () =>
        query(libraryError ? undefined : [], { isError: libraryError }),
    },
  },
  feedback: {
    submit: {
      useMutation: () => ({
        mutate: (...args) => api.submit(...args),
        isPending: false,
      }),
    },
  },
  partnerships: { request: { useMutation: mutation } },
  moderation: {
    report: { useMutation: mutation },
    block: { useMutation: mutation },
  },
  useUtils: () => ({
    articles: {
      byId: {
        invalidate,
        fetch: async ({ id }) =>
          api.readPublished ? api.readPublished(id) : undefined,
      },
      revisions: {
        fetch: async ({ id }, options) => {
          calls.revisionReads.push({ id, options });
          if (api.readRevisions) return api.readRevisions(id);
          return latestRevisions.has(id) ? [latestRevisions.get(id)] : [];
        },
      },
    },
    profile: { me: { invalidate } },
    feedback: { mine: { invalidate } },
  }),
};
const icons = Object.fromEntries(
  [
    "ArrowLeft",
    "ArrowUpRight",
    "Coins",
    "Download",
    "Send",
    "Check",
    "MessageCircle",
    "ShieldCheck",
    "Users",
    "FilePlus2",
    "Heart",
    "BookOpen",
  ].map(name => [name, () => null])
);
const draftSession = compile(
  source("client/src/lib/draftSession.ts"),
  "client/src/lib/draftSession.ts"
).exports;
const validation = compile(
  source("shared/validation.ts"),
  "shared/validation.ts"
).exports;
const storageErrors = compile(
  source("client/src/lib/storageErrors.ts"),
  "client/src/lib/storageErrors.ts"
).exports;
const composerModule = compile(
  source("client/src/components/ComposerWorkspace.tsx"),
  "client/src/components/ComposerWorkspace.tsx",
  {
    "@/lib/trpc": { trpc },
    "@/lib/draftSession": draftSession,
    "@/lib/storageErrors": storageErrors,
    "@shared/validation": validation,
    "lucide-react": icons,
    react: hooks,
  },
  {
    window: fakeWindow,
    URL: { createObjectURL: () => "blob:mock", revokeObjectURL: () => {} },
    document: {
      createElement: () => ({
        click() {
          calls.downloads.push("mock-download");
        },
      }),
    },
  }
);
const composer = composerModule.exports.default;
function composerHost(draft = null, user = {}) {
  if (draft?.id && !latestRevisions.has(draft.id))
    latestRevisions.set(draft.id, {
      ...draft,
      id: draft.expectedRevisionId || 11,
    });
  return new HookHost(composer, {
    user: { id: 1, focus: "Science", coins: 10, focusValidated: true, ...user },
    draft,
    setView: () => {},
    showToast: message => calls.toasts.push(message),
    onDirtyChange: value => calls.dirty.push(value),
    onDraftSaved: seed => calls.savedSeeds.push(seed),
    onDone: () => calls.done++,
  });
}
function reset() {
  fakeWindow = resetUI();
  composerModule.context.window = fakeWindow;
}
function fireAutosave() {
  const entries = [...timers];
  timers.clear();
  entries.forEach(([, item]) => item.fn());
}
const seed = () => ({
  id: 7,
  clientDraftId: "c77cfd80-25ec-4e2d-b751-2f8dfffe28bb",
  title: "Original title",
  abstract: "Original abstract",
  body: "Original notes",
  focus: "Science",
  tags: "[]",
});

const cases = new Map();
const check = (name, fn) => cases.set(name, fn);
check("draft-clear-does-not-silently-disable-save", async () => {
  reset();
  const host = composerHost(seed());
  host.render();
  change(host, "article-title", "");
  change(host, "article-body", "");
  assert.equal(
    calls.dirty.at(-1),
    true,
    "Clearing a saved draft must remain dirty"
  );
  assert.equal(
    button(host, "Save draft").props.disabled,
    false,
    "Cleared draft must remain savable"
  );
});
check("abstract-only-draft-keeps-work", async () => {
  reset();
  const host = composerHost();
  host.render();
  change(
    host,
    "article-abstract",
    "My research abstract written before the title"
  );
  assert.equal(calls.dirty.at(-1), true, "Abstract-only work must be dirty");
  assert.equal(
    button(host, "Save draft").props.disabled,
    false,
    "Abstract-only work must be savable"
  );
});
check("draft-keeps-its-own-focus-on-resume", async () => {
  reset();
  const host = composerHost(
    { ...seed(), focus: "Astronomy" },
    { focus: "Robotics" }
  );
  host.render();
  change(host, "article-body", "Updated astronomy notes");
  click(host, "Save draft");
  await ticks();
  host.render();
  assert.equal(
    calls.saves[0].focus,
    "Astronomy",
    "Saving an existing draft must not relabel it to a changed profile focus"
  );
});
check("revision-restores-focus-too", async () => {
  reset();
  revisions = [
    {
      id: 99,
      title: "Older revision",
      abstract: "",
      body: "Old evidence",
      tags: "[]",
      focus: "Astronomy",
      createdAt: new Date(),
    },
  ];
  const host = composerHost(seed());
  host.render();
  click(host, "Older revision");
  click(host, "Save draft");
  await ticks();
  assert.equal(
    calls.saves[0].focus,
    "Astronomy",
    "Restoring a revision must restore all saved content including focus"
  );
});
check("published-recovery-does-not-get-stuck-after-remount", async () => {
  reset();
  let committed = false;
  api.save = async value => {
    calls.saves.push(structuredClone(value));
    if (committed) throw new Error("ARTICLE_ALREADY_PUBLISHED");
    return 7;
  };
  api.publish = async value => {
    calls.publications.push(structuredClone(value));
    if (!committed) {
      committed = true;
      throw new Error("Lost acknowledgement after commit");
    }
    return { articleId: 7, coins: 9 };
  };
  const first = composerHost(seed());
  first.render();
  click(first, "Publish");
  await ticks();
  first.render();
  assert.ok(text(first.tree).includes("Confirm publication"));
  first.unmount();
  const resumed = composerHost(seed());
  resumed.render();
  click(resumed, "Publish");
  await ticks();
  resumed.render();
  assert.equal(
    calls.done,
    1,
    "Resuming the same uncertain publication must reconcile the published article"
  );
});
check("manual-save-keeps-later-edits-dirty", async () => {
  reset();
  const wait = deferred();
  api.save = async value => {
    calls.saves.push(structuredClone(value));
    return wait.promise;
  };
  const host = composerHost(seed());
  host.render();
  change(host, "article-body", "Snapshot A");
  click(host, "Save draft");
  await ticks();
  change(host, "article-body", "Newer snapshot B");
  wait.resolve(7);
  await ticks();
  host.render();
  assert.equal(field(host, "article-body").props.value, "Newer snapshot B");
  assert.equal(calls.dirty.at(-1), true);
  assert.equal(calls.savedSeeds[0].body, "Snapshot A");
});
check("slow-autosave-publish-serializes-final-snapshot", async () => {
  reset();
  const wait = deferred();
  let first = true;
  api.save = async value => {
    calls.saves.push(structuredClone(value));
    if (first) {
      first = false;
      return wait.promise;
    }
    return 7;
  };
  const host = composerHost(seed());
  host.render();
  change(host, "article-body", "Autosave snapshot");
  fireAutosave();
  await ticks();
  change(host, "article-body", "Final approved snapshot");
  const task = click(host, "Publish");
  await ticks();
  assert.equal(calls.publications.length, 0);
  wait.resolve(7);
  await task;
  await ticks();
  host.render();
  assert.equal(calls.publications.length, 1);
  assert.equal(calls.publications[0].body, "Final approved snapshot");
  assert.equal(calls.done, 1);
});
check("publishing-remains-dirty-after-autosave-completion", async () => {
  reset();
  const saveWait = deferred(),
    publishWait = deferred();
  let first = true;
  api.save = async value => {
    calls.saves.push(structuredClone(value));
    if (first) {
      first = false;
      return saveWait.promise;
    }
    return 7;
  };
  api.publish = async value => {
    calls.publications.push(structuredClone(value));
    return publishWait.promise;
  };
  const host = composerHost(seed());
  host.render();
  change(host, "article-body", "Autosaved and published snapshot");
  fireAutosave();
  await ticks();
  click(host, "Publish");
  saveWait.resolve(7);
  await ticks();
  host.render();
  const observed = calls.dirty.at(-1);
  assert.equal(calls.publications.length, 1);
  assert.equal(field(host, "article-body").props.disabled, true);
  // Settle/unmount before the assertion so a red result cannot leak work to another case.
  host.unmount();
  publishWait.resolve({ articleId: 7, coins: 9 });
  await ticks();
  assert.equal(
    observed,
    true,
    "An in-flight public write must retain the navigation guard after another save sets busy=false"
  );
});
check("composer-fix-untouched-new-editor-is-clean", async () => {
  reset();
  const host = composerHost();
  host.render();
  assert.equal(calls.dirty.at(-1), false);
  assert.equal(button(host, "Save draft").props.disabled, true);
  assert.equal(timers.size, 0);
  host.props.user.focus = "Astronomy";
  host.render();
  assert.equal(
    calls.dirty.at(-1),
    false,
    "Profile changes cannot silently mutate editor focus"
  );
});
check(
  "composer-fix-tags-only-manual-and-abstract-only-autosave-persist",
  async () => {
    reset();
    let host = composerHost();
    host.render();
    change(host, "article-tags", "evidence, question");
    assert.equal(calls.dirty.at(-1), true);
    click(host, "Save draft");
    await ticks();
    host.render();
    assert.equal(calls.saves.length, 1);
    assert.deepEqual(calls.saves[0].tags, ["evidence", "question"]);
    assert.equal(
      calls.saves[0].expectedRevisionId,
      null,
      "A new revision-aware draft explicitly has no previous revision"
    );
    assert.equal(calls.dirty.at(-1), false);
    assert.equal(calls.savedSeeds[0].id, 7);
    assert.equal(typeof calls.savedSeeds[0].id, "number");
    host.unmount();
    reset();
    host = composerHost();
    host.render();
    change(host, "article-abstract", "Abstract without a title or body");
    fireAutosave();
    await ticks();
    host.render();
    assert.equal(calls.saves.length, 1);
    assert.equal(calls.saves[0].abstract, "Abstract without a title or body");
    assert.equal(calls.dirty.at(-1), false);
  }
);
check("composer-fix-cleared-existing-draft-reaches-persistence", async () => {
  reset();
  const host = composerHost(seed());
  host.render();
  for (const id of [
    "article-title",
    "article-abstract",
    "article-body",
    "article-tags",
  ])
    change(host, id, "");
  click(host, "Save draft");
  await ticks();
  host.render();
  assert.equal(calls.saves.length, 1);
  assert.equal(calls.saves[0].title, "");
  assert.equal(calls.saves[0].body, "");
  assert.equal(calls.saves[0].abstract, "");
  assert.equal(calls.saves[0].id, 7);
  assert.equal(calls.saves[0].expectedRevisionId, 11);
  assert.equal(calls.dirty.at(-1), false);
});
check(
  "composer-fix-raw-tag-edits-and-invalid-tags-remain-guarded",
  async () => {
    reset();
    const host = composerHost();
    host.render();
    change(host, "article-tags", ", ");
    assert.equal(
      calls.dirty.at(-1),
      true,
      "Raw editable tag text is part of the dirty baseline"
    );
    change(host, "article-tags", "x".repeat(61));
    assert.equal(button(host, "Save draft").props.disabled, true);
    assert.equal(calls.dirty.at(-1), true);
    assert.equal(timers.size, 0);
    fireAutosave();
    await ticks();
    assert.equal(calls.saves.length, 0);
  }
);
check(
  "composer-fix-unassigned-draft-focus-default-retains-original-revision-base",
  async () => {
    reset();
    const host = composerHost(
      { ...seed(), focus: "Unassigned" },
      { focus: "Astronomy" }
    );
    host.render();
    change(host, "article-body", "New observations");
    click(host, "Save draft");
    await ticks();
    host.render();
    assert.equal(calls.saves[0].focus, "Astronomy");
    assert.equal(calls.saves[0].expectedRevisionId, 11);
    assert.equal(calls.dirty.at(-1), false);
  }
);
check("composer-fix-revision-restoration-keeps-current-cas-base", async () => {
  reset();
  revisions = [
    {
      ...seed(),
      id: 3,
      focus: "Astronomy",
      title: "Old astronomy revision",
      createdAt: new Date(),
    },
  ];
  const host = composerHost(seed());
  host.render();
  click(host, "Old astronomy revision");
  click(host, "Save draft");
  await ticks();
  assert.equal(calls.saves[0].focus, "Astronomy");
  assert.equal(
    calls.saves[0].expectedRevisionId,
    11,
    "Restoring old content does not rebase the CAS to the historical revision"
  );
});
check(
  "composer-fix-caller-conflict-preserves-local-work-and-stops-autosave",
  async () => {
    reset();
    const host = composerHost(seed());
    host.render();
    await ticks();
    change(host, "article-body", "Unsaved local research");
    api.save = async input => {
      calls.saves.push(structuredClone(input));
      throw new Error("DRAFT_CONFLICT");
    };
    click(host, "Save draft");
    await ticks();
    host.render();
    assert.equal(calls.saves[0].expectedRevisionId, 11);
    assert.equal(
      field(host, "article-body").props.value,
      "Unsaved local research"
    );
    assert.equal(field(host, "article-body").props.disabled, false);
    assert.equal(calls.dirty.at(-1), true);
    assert.match(text(host.tree), /newer saved revision/i);
    assert.equal(timers.size, 0);
    change(host, "article-body", "Even newer local research");
    fireAutosave();
    await ticks();
    assert.equal(calls.saves.length, 1);
    assert.equal(calls.publications.length, 0);
  }
);
check("composer-fix-latest-query-cannot-bless-a-stale-seed", async () => {
  reset();
  const host = composerHost(seed());
  host.render();
  await ticks();
  latestRevisions.set(7, {
    ...seed(),
    id: 12,
    body: "Another editor saved newer work",
  });
  change(host, "article-body", "My unsaved text");
  click(host, "Save draft");
  await ticks();
  host.render();
  assert.equal(
    calls.saves.length,
    0,
    "Mismatch must reject before calling persistence"
  );
  assert.equal(field(host, "article-body").props.value, "My unsaved text");
  assert.equal(calls.dirty.at(-1), true);
  assert.match(text(host.tree), /newer saved revision/i);
});
check("composer-fix-revision-read-failure-is-safe-and-retryable", async () => {
  reset();
  const host = composerHost(seed());
  host.render();
  await ticks();
  api.readRevisions = async () => {
    throw new Error("SECRET_DRIVER_CONNECTION_STRING");
  };
  change(host, "article-body", "Local research");
  click(host, "Save draft");
  await ticks();
  host.render();
  assert.equal(calls.saves.length, 0);
  assert.equal(calls.dirty.at(-1), true);
  assert.ok(!text(host.tree).includes("SECRET_DRIVER"));
  assert.equal(field(host, "article-body").props.disabled, false);
  delete api.readRevisions;
  click(host, "Save draft");
  await ticks();
  host.render();
  assert.equal(calls.saves.length, 1);
  assert.equal(calls.dirty.at(-1), false);
});
check(
  "composer-fix-remount-stale-seed-zero-coins-no-focus-reconciles-once",
  async () => {
    reset();
    let committed = null,
      debits = 0;
    api.readPublished = async () => committed;
    api.save = async input => {
      calls.saves.push(structuredClone(input));
      if (committed) throw new Error("ARTICLE_ALREADY_PUBLISHED");
      return 7;
    };
    api.publish = async input => {
      calls.publications.push(structuredClone(input));
      if (!committed) {
        committed = { ...structuredClone(input), id: 7, authorId: 1 };
        debits++;
        throw new Error("Lost acknowledgement after commit");
      }
      return { articleId: 7, coins: 0 };
    };
    const first = composerHost(seed(), { coins: 1 });
    first.render();
    change(first, "article-body", "The immutable approved final publication");
    click(first, "Publish");
    await ticks();
    first.render();
    assert.equal(debits, 1);
    first.unmount();
    const resumed = composerHost(seed(), { coins: 0, focus: null });
    resumed.render();
    await ticks();
    resumed.render();
    assert.equal(field(resumed, "article-body").props.disabled, true);
    assert.equal(button(resumed, "Confirm publication").props.disabled, false);
    click(resumed, "Confirm publication");
    await ticks();
    resumed.render();
    assert.equal(calls.done, 1);
    assert.equal(debits, 1);
    assert.equal(calls.saves.length, 1);
    assert.equal(committed.body, "The immutable approved final publication");
    assert.equal(calls.publications[1].id, 7);
    assert.equal(calls.publications[1].clientDraftId, seed().clientDraftId);
  }
);
check(
  "composer-fix-other-author-read-never-enables-reconciliation",
  async () => {
    reset();
    api.readPublished = async () => ({ id: 7, authorId: 2 });
    const host = composerHost(seed(), { coins: 0 });
    host.render();
    await ticks();
    host.render();
    assert.equal(field(host, "article-body").props.disabled, false);
    assert.ok(!text(host.tree).includes("Confirm publication"));
    assert.equal(calls.publications.length, 0);
  }
);
check(
  "composer-fix-publication-in-flight-retains-operation-count",
  async () => {
    reset();
    const saveWait = deferred(),
      publishWait = deferred();
    let first = true;
    api.save = async input => {
      calls.saves.push(structuredClone(input));
      if (first) {
        first = false;
        return saveWait.promise;
      }
      return 7;
    };
    api.publish = async input => {
      calls.publications.push(structuredClone(input));
      return publishWait.promise;
    };
    const host = composerHost(seed());
    host.render();
    change(host, "article-body", "Final guarded research");
    fireAutosave();
    await ticks();
    click(host, "Publish");
    saveWait.resolve(7);
    await ticks();
    host.render();
    assert.equal(calls.publications.length, 1);
    assert.equal(button(host, "Saving…").props.disabled, true);
    assert.equal(calls.dirty.at(-1), true);
    assert.match(text(host.tree), /then publishing/);
    const event = {
      prevented: false,
      preventDefault() {
        this.prevented = true;
      },
    };
    listeners.get("beforeunload")(event);
    assert.equal(event.prevented, true);
    publishWait.resolve({ articleId: 7, coins: 9 });
    await ticks();
    host.render();
    assert.equal(calls.dirty.at(-1), false);
  }
);
check(
  "composer-fix-cross-editor-delayed-autosave-carries-stale-base",
  async () => {
    const original = {
      title: "Question",
      abstract: "",
      body: "Original",
      focus: "Science",
      tags: [],
    };
    let latest = { ...original, id: 11, tags: "[]" };
    const gate = deferred();
    let requests = [],
      debits = 0;
    const persist = async input => {
      requests.push(structuredClone(input));
      if (input.body === "Old queued autosave") await gate.promise;
      if (input.expectedRevisionId !== latest.id)
        throw new Error("DRAFT_CONFLICT");
      latest = {
        ...input,
        id: latest.id + 1,
        tags: JSON.stringify(input.tags),
      };
      return 7;
    };
    const track = () => ({
      baseline: original,
      expectedRevisionId: 11,
      readLatest: async () => latest,
    });
    const older = new draftSession.DraftSession(
      persist,
      async () => {
        debits++;
      },
      7,
      seed().clientDraftId,
      track()
    );
    const newer = new draftSession.DraftSession(
      persist,
      async () => {
        debits++;
      },
      7,
      seed().clientDraftId,
      track()
    );
    const pending = older.save({ ...original, body: "Old queued autosave" });
    await ticks();
    assert.equal(
      await newer.save({ ...original, body: "New manual research" }),
      7
    );
    gate.resolve();
    await assert.rejects(pending, /DRAFT_CONFLICT/);
    assert.equal(latest.body, "New manual research");
    assert.equal(requests[0].expectedRevisionId, 11);
    assert.equal(requests[1].expectedRevisionId, 11);
    assert.equal(debits, 0);
  }
);
check(
  "composer-fix-own-queued-saves-advance-base-with-numeric-results",
  async () => {
    const original = {
      title: "Question",
      abstract: "",
      body: "Original",
      focus: "Science",
      tags: [],
    };
    let latest = { ...original, id: 11, tags: "[]" },
      requests = [];
    const session = new draftSession.DraftSession(
      async input => {
        requests.push(structuredClone(input));
        assert.equal(input.expectedRevisionId, latest.id);
        latest = {
          ...input,
          id: latest.id + 1,
          tags: JSON.stringify(input.tags),
        };
        return 7;
      },
      async () => ({ articleId: 7, coins: 9 }),
      7,
      seed().clientDraftId,
      {
        baseline: original,
        expectedRevisionId: 11,
        readLatest: async () => latest,
      }
    );
    const results = await Promise.all([
      session.save({ ...original, body: "First" }),
      session.save({ ...original, body: "Second" }),
    ]);
    assert.deepEqual(results, [7, 7]);
    assert.deepEqual(
      requests.map(input => input.expectedRevisionId),
      [11, 12]
    );
    assert.equal(session.expectedRevisionId, 13);
  }
);
check(
  "composer-fix-postsave-query-cannot-adopt-another-editors-content",
  async () => {
    const original = {
      title: "Question",
      abstract: "",
      body: "Original",
      focus: "Science",
      tags: [],
    };
    let writes = 0,
      latest = { ...original, id: 11, tags: "[]" };
    const session = new draftSession.DraftSession(
      async input => {
        writes++;
        latest = {
          ...input,
          id: 13,
          body: "Another editor won after my save",
          tags: "[]",
        };
        return 7;
      },
      async () => ({ articleId: 7, coins: 9 }),
      7,
      seed().clientDraftId,
      {
        baseline: original,
        expectedRevisionId: 11,
        readLatest: async () => latest,
      }
    );
    await assert.rejects(
      session.save({ ...original, body: "My saved work" }),
      /DRAFT_CONFLICT/
    );
    assert.equal(session.expectedRevisionId, undefined);
    await assert.rejects(
      session.save({ ...original, body: "My next edit" }),
      /DRAFT_CONFLICT/
    );
    assert.equal(writes, 1);
  }
);
check(
  "composer-fix-session-pins-publication-and-keeps-legacy-save-contract",
  async () => {
    const original = {
      title: "Question",
      abstract: "",
      body: "Approved research",
      focus: "Science",
      tags: ["evidence"],
    };
    let saves = [],
      publications = [],
      committed = false;
    const session = new draftSession.DraftSession(
      async input => {
        saves.push(structuredClone(input));
        return 7;
      },
      async input => {
        publications.push(structuredClone(input));
        if (!committed) {
          committed = true;
          throw new Error("Lost response");
        }
        return { articleId: 7, coins: 0 };
      },
      undefined,
      seed().clientDraftId
    );
    await assert.rejects(session.publish(original), /Lost response/);
    original.tags.push("later edit");
    await assert.rejects(
      session.save({ ...original, body: "Unapproved edit" }),
      /PUBLICATION_CONFIRMATION_REQUIRED/
    );
    await session.publish({ ...original, body: "Unapproved edit" });
    assert.equal(saves.length, 1);
    assert.ok(
      !("expectedRevisionId" in saves[0]),
      "Legacy callers remain compatible"
    );
    assert.deepEqual(publications[1], publications[0]);
    assert.deepEqual(publications[1].tags, ["evidence"]);
    assert.equal(session.needsPublishConfirmation, false);
  }
);
check(
  "composer-fix-final-save-failure-never-dispatches-publication",
  async () => {
    let dispatched = 0;
    const session = new draftSession.DraftSession(
      async () => {
        throw new Error("Connection lost");
      },
      async () => {
        dispatched++;
      },
      7,
      seed().clientDraftId
    );
    await assert.rejects(
      session.publish({
        title: "Question",
        body: "Evidence",
        focus: "Science",
        tags: [],
      }),
      /Connection lost/
    );
    assert.equal(dispatched, 0);
    assert.equal(session.needsPublishConfirmation, false);
  }
);
check(
  "composer-fix-insufficient-coins-leaves-private-editor-editable",
  async () => {
    reset();
    api.publish = async input => {
      calls.publications.push(structuredClone(input));
      throw new Error("INSUFFICIENT_COINS");
    };
    const host = composerHost(seed());
    host.render();
    click(host, "Publish");
    await ticks();
    host.render();
    assert.equal(field(host, "article-body").props.disabled, false);
    assert.match(calls.toasts.at(-1), /need 1 coin/);
    change(host, "article-body", "Still private research");
    click(host, "Save draft");
    await ticks();
    host.render();
    assert.equal(calls.saves.length, 2);
    assert.equal(calls.dirty.at(-1), false);
  }
);
check(
  "composer-fix-overlapping-save-completions-keep-remaining-operation-guarded",
  async () => {
    reset();
    const first = deferred(),
      second = deferred();
    let count = 0;
    api.save = async input => {
      calls.saves.push(structuredClone(input));
      return ++count === 1 ? first.promise : second.promise;
    };
    const host = composerHost(seed());
    host.render();
    change(host, "article-body", "Current content");
    const staleClick = button(host, "Save draft").props.onClick;
    staleClick();
    staleClick();
    host.render();
    await ticks();
    first.resolve(7);
    await ticks();
    host.render();
    assert.equal(calls.saves.length, 2);
    assert.equal(calls.dirty.at(-1), true);
    assert.equal(button(host, "Saving…").props.disabled, true);
    second.resolve(7);
    await ticks();
    host.render();
    assert.equal(calls.dirty.at(-1), false);
  }
);
check(
  "composer-fix-authoritative-save-result-recovers-without-read-preflight",
  async () => {
    reset();
    api.readPublished = async () => {
      throw new Error("Read unavailable");
    };
    api.save = async input => {
      calls.saves.push(structuredClone(input));
      throw new Error("ARTICLE_ALREADY_PUBLISHED");
    };
    const host = composerHost(seed(), { id: undefined, coins: 0, focus: null });
    host.render();
    await ticks();
    click(host, "Save draft");
    await ticks();
    host.render();
    assert.equal(button(host, "Confirm publication").props.disabled, false);
    assert.equal(field(host, "article-body").props.disabled, true);
    click(host, "Confirm publication");
    await ticks();
    host.render();
    assert.equal(calls.done, 1);
    assert.equal(calls.saves.length, 1);
    assert.equal(calls.publications.length, 1);
    assert.equal(calls.publications[0].id, 7);
  }
);
check("composer-fix-sensitive-drafts-have-no-local-storage-path", async () => {
  assert.ok(
    !source("client/src/components/ComposerWorkspace.tsx").includes(
      "localStorage"
    )
  );
  assert.ok(!source("client/src/lib/draftSession.ts").includes("localStorage"));
});
const requested = process.argv.indexOf("--case");
const selected =
  requested >= 0 ? [process.argv[requested + 1]] : [...cases.keys()];
let failures = 0;
for (const name of selected) {
  if (!cases.has(name)) throw new Error(`Unknown case ${name}`);
  try {
    await cases.get(name)();
    console.log(`PASS ${name}`);
  } catch (error) {
    failures++;
    console.log(`FAIL ${name}\n  ${error.message}`);
  }
}
console.log(
  `Research audit: ${selected.length - failures} passed, ${failures} failed; DATABASE_URL=${JSON.stringify(process.env.DATABASE_URL)}; no external effects.`
);
process.exitCode = failures ? 1 : 0;
