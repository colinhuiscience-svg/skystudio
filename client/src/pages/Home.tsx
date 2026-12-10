import {
  ArrowLeft,
  ArrowUpRight,
  Bell,
  BookOpen,
  Check,
  ChevronRight,
  CircleHelp,
  Coins,
  Compass,
  ConciergeBell,
  FilePlus2,
  Gift,
  Heart,
  Lightbulb,
  LogOut,
  MessageCircle,
  Moon,
  MoreHorizontal,
  Plus,
  Search,
  Send,
  Settings2,
  ShieldCheck,
  Sparkles,
  Store,
  Sun,
  ThumbsUp,
  UserRound,
  Users,
  X,
} from "lucide-react";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from "react";
import { useTheme } from "@/contexts/ThemeContext";
import { trpc } from "@/lib/trpc";
import { formatAiError } from "@/lib/aiErrors";
import {
  flattenHistoryPages,
  HistoryPagination,
  nextHistoryPage,
} from "@/lib/pagination";
import { storageErrorMessage } from "@/lib/storageErrors";
import {
  broadcastLogout,
  acknowledgeCheckoutReturn,
  readCheckoutReturn,
  rememberCheckoutSession,
  getCheckoutAttemptId,
  getClientAuthorization,
  blockClientAuthorization,
  acceptAccountChange,
  registerUnsavedWork,
  hasUnsavedWork,
  type AuthorizationState,
} from "@/lib/authSession";
import { startEmailLogin } from "@/const";
import { canAttemptAiCredit } from "@shared/aiAllowance";
import { SKY_LIMITS } from "@shared/validation";
import Auth from "./Auth";
import ResearchDesk from "./ResearchDesk";
import TeamsView, { hasTeamDrafts } from "./Teams";
import BetaDialog, {
  registerWorkspaceDirtyCheck,
  hasWorkspaceDirtyWork,
} from "@/components/BetaDialog";
import ComposerWorkspace from "@/components/ComposerWorkspace";
import FeedbackReviewPanel, {
  SafetyControls,
} from "@/components/FeedbackReviewPanel";
import SchoolEducationPlan from "@/components/SchoolEducationPlan";
import {
  ARTICLE_REACTION_EMOJI,
  ARTICLE_REACTION_LABELS,
  ARTICLE_REACTION_KEYS,
  type ArticleReactionKey,
} from "@shared/articleReactions";

function useDirtyNavigationGuard(
  check: () => boolean,
  scope: "workspace" | "dialog" | "global" = "workspace"
) {
  const token = useRef({});
  const latest = useRef(check);
  latest.current = check;
  useEffect(() => {
    const isDirty = () => latest.current();
    const unregister = registerUnsavedWork(token.current, isDirty);
    const unregisterWorkspace =
      scope === "workspace"
        ? registerWorkspaceDirtyCheck(token.current, isDirty)
        : () => {};
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (!isDirty()) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", beforeUnload);
    return () => {
      unregister();
      unregisterWorkspace();
      window.removeEventListener("beforeunload", beforeUnload);
    };
  }, [scope]);
  return () => latest.current();
}
function confirmDirtyExit(isDirty: () => boolean) {
  return (
    !isDirty() ||
    window.confirm(
      "Your latest edits are not saved. Leave without saving? Choose Cancel to keep your work here."
    )
  );
}

type View =
  | "feed"
  | "write"
  | "concierge"
  | "research"
  | "library"
  | "teams"
  | "plans"
  | "shop"
  | "profile";
type ProductId =
  "coin10" | "coin30" | "coin75" | "wisp" | "nebula" | "supernova";
type PlanId = "free" | "wisp" | "nebula" | "supernova";
type FeedbackItem = {
  id: number;
  author: string;
  authorId?: number;
  authorDecoration?: string | null;
  authorAccent?: string | null;
  authorBadges?: string[];
  body: string;
  aiReason: string | null;
  reward: number;
};
type FeedArticle = {
  id: number;
  title: string;
  excerpt: string;
  body?: string;
  author: string;
  initials: string;
  focus: string;
  time: string | Date;
  feedback: number;
  score?: number | null;
  tags: string[];
  authorId?: number;
  authorDecoration?: string | null;
  authorAccent?: string | null;
  authorBadges?: string[];
  reactions?: Array<{
    key: ArticleReactionKey;
    emoji: string;
    count: number;
    selected: boolean;
  }>;
};
type ArticleDetail = Omit<FeedArticle, "feedback"> & {
  feedbackTotal?: number;
  feedback: FeedbackItem[];
  moderationHidden?: boolean;
  moderationReason?: string | null;
};
type DraftSeed = {
  id?: number;
  clientDraftId?: string | null;
  expectedRevisionId?: number | null;
  title: string;
  abstract: string | null;
  body: string;
  focus: string;
  tags: string | null;
};

const navItems: Array<{ id: View; label: string; icon: typeof Compass }> = [
  { id: "feed", label: "Research feed", icon: Compass },
  { id: "write", label: "Write an article", icon: FilePlus2 },
  { id: "research", label: "Paper desk", icon: Search },
  { id: "concierge", label: "AI Concierge", icon: ConciergeBell },
  { id: "library", label: "My library", icon: BookOpen },
  { id: "teams", label: "Partnerships", icon: Users },
  { id: "plans", label: "Cloud plans", icon: Sparkles },
  { id: "shop", label: "Coin shop", icon: Store },
  { id: "profile", label: "Profile", icon: UserRound },
];
function Badge({
  children,
  tone = "default",
}: {
  children: ReactNode;
  tone?: "default" | "mint" | "gold" | "dark";
}) {
  return <span className={`sky-chip ${tone}`}>{children}</span>;
}
function ArticleReactionBar({
  articleId,
  reactions,
  compact = false,
}: {
  articleId: number;
  reactions?: FeedArticle["reactions"];
  compact?: boolean;
}) {
  const utils = trpc.useUtils();
  const toggle = trpc.articles.toggleReaction.useMutation();
  const [error, setError] = useState("");
  const values = reactions || ARTICLE_REACTION_KEYS.map(key => ({
    key,
    emoji: ARTICLE_REACTION_EMOJI[key],
    count: 0,
    selected: false,
  }));
  const choose = (event: MouseEvent, key: ArticleReactionKey) => {
    event.stopPropagation();
    if (toggle.isPending) return;
    setError("");
    toggle.mutate(
      { articleId, reactionKey: key },
      {
        onSuccess: () => {
          void utils.articles.listPage.invalidate();
          void utils.articles.list.invalidate();
          void utils.articles.byId.invalidate({ id: articleId });
        },
        onError: () => setError("Support reaction could not be saved. Retry."),
      }
    );
  };
  return (
    <div
      className={`sky-article-reactions${compact ? " compact" : ""}`}
      aria-label="Article reactions"
      onClick={event => event.stopPropagation()}
    >
      {!compact && (
        <span className="sky-reaction-note">Support only · no coins</span>
      )}
      <div className="sky-reaction-buttons">
        {values.map(reaction => (
          <button
            type="button"
            className={`sky-reaction-btn${reaction.selected ? " selected" : ""}`}
            key={reaction.key}
            aria-label={`${ARTICLE_REACTION_LABELS[reaction.key]} reaction, ${reaction.count} selected`}
            aria-pressed={reaction.selected}
            disabled={toggle.isPending}
            onClick={event => choose(event, reaction.key)}
          >
            <span aria-hidden="true">{reaction.emoji}</span>
            <span>{reaction.count}</span>
          </button>
        ))}
      </div>
      {error && (
        <span className="sky-reaction-error" role="alert">
          {error}
        </span>
      )}
    </div>
  );
}
function formatDate(value: string | Date) {
  return value instanceof Date
    ? value.toLocaleDateString()
    : new Date(value).toLocaleDateString();
}
function initials(name?: string | null) {
  return (name || "SKY student")
    .split(" ")
    .map(part => part[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
}
function decorationMark(decoration?: string | null, accent?: string | null) {
  if (!decoration) return null;
  const glyph =
    decoration === "constellation" ? "✦" : decoration === "orbit" ? "◌" : "☁";
  return (
    <span
      className={`sky-profile-decoration ${accent || "sky"}`}
      title={`${decoration} profile decoration`}
      aria-label={`${decoration} profile decoration`}
    >
      {glyph}
    </span>
  );
}
function planBadge(tier?: PlanId | string | null) {
  return tier === "supernova"
    ? "S"
    : tier === "nebula"
      ? "N"
      : tier === "wisp"
        ? "W"
        : "";
}
function planName(tier?: PlanId | string | null) {
  return tier === "supernova"
    ? "Supernova"
    : tier === "nebula"
      ? "Nebula"
      : tier === "wisp"
        ? "Wisp"
        : "Free";
}
function defaultAiCredits(tier?: PlanId | string | null) {
  return tier === "supernova" ? 300 : tier === "nebula" ? 100 : 0;
}

// Offset RPCs keep display history local; query keys isolate late responses.
function usePageItems<T extends { id: number }>(
  items: T[] | undefined,
  offset: number,
  key: string
) {
  const [stored, setStored] = useState<{
    key: string;
    pages: Record<number, T[]>;
  }>({ key, pages: {} });
  useEffect(() => {
    if (!items) return;
    setStored(current => ({
      key,
      pages: { ...(current.key === key ? current.pages : {}), [offset]: items },
    }));
  }, [items, offset, key]);
  const pages = {
    ...(stored.key === key ? stored.pages : {}),
    ...(items ? { [offset]: items } : {}),
  };
  const unique = new Map<number, T>();
  Object.keys(pages)
    .map(Number)
    .sort((a, b) => a - b)
    .forEach(page => pages[page].forEach(item => unique.set(item.id, item)));
  return Array.from(unique.values());
}

type DiscoveryState = {
  query: string;
  sort: "newest" | "discussed";
  focus: string | null;
};

function Nav({
  view,
  setView,
  user,
}: {
  view: View;
  setView: (view: View) => void;
  user: any;
}) {
  return (
    <aside className="sky-sidebar">
      <div className="sky-brand" aria-label="SKY Studio home">
        <img
          className="sky-brand-mark sky-logo-image"
          src="/sky-butler-logo.png"
          alt="SKY cloud served by a butler"
        />
        <div>
          <div className="sky-brand-word">
            SKY <span className="sky-beta-indicator">BETA</span>
          </div>
          <div className="sky-brand-sub">Student research studio</div>
        </div>
      </div>
      <div className="sky-section-label">Workspace</div>
      <nav className="sky-nav" aria-label="Primary navigation">
        {navItems.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            aria-label={label}
            aria-current={view === id ? "page" : undefined}
            title={label}
            className={`sky-nav-item ${view === id ? "active" : ""}`}
            onClick={() => setView(id)}
          >
            <Icon aria-hidden="true" />
            <span>{label}</span>
          </button>
        ))}
      </nav>
      <div className="sky-sidebar-bottom">
        <div className="sky-coin-panel">
          <small>Publishing runway</small>
          <div className="sky-coin-value">
            {user?.coins ?? 0}{" "}
            <span>
              <Coins size={13} /> coins
            </span>
          </div>
          <small className="sky-ai-credit-line">
            <Sparkles size={11} />{" "}
            {user?.aiCredits ?? defaultAiCredits(user?.planTier)} AI credits
            this month
          </small>
        </div>
        <button
          className="sky-profile-mini sky-profile-button"
          onClick={() => setView("profile")}
        >
          <div className="sky-avatar">{initials(user?.name)}</div>
          <div>
            <strong>
              {user?.name || "SKY student"} {planBadge(user?.planTier)}{" "}
              {user?.badges?.map((badge: string) => (
                <span className="sky-achievement" key={badge}>
                  {badge === "Heart" ? "♥" : badge}
                </span>
              ))}
            </strong>
            <small>
              {user?.focus || "Focus not set"} · {planName(user?.planTier)}
            </small>
          </div>
          <MoreHorizontal size={15} color="#91a6ae" />
        </button>
      </div>
    </aside>
  );
}

function Topbar({
  view,
  setView,
  user,
  onNotify,
  onSettings,
  onHelp,
  signalsOpen = false,
  unreadCount = 0,
  notificationTrigger,
  helpTrigger,
}: {
  view: View;
  setView: (view: View) => void;
  user: any;
  onNotify: () => void;
  onSettings: () => void;
  onHelp: () => void;
  signalsOpen?: boolean;
  unreadCount?: number;
  notificationTrigger?: React.RefObject<HTMLButtonElement | null>;
  helpTrigger?: React.RefObject<HTMLButtonElement | null>;
}) {
  const label =
    navItems.find(item => item.id === view)?.label || "Research feed";
  const { theme, toggleTheme } = useTheme();
  return (
    <header className="sky-topbar">
      <div className="sky-breadcrumb">
        <span>SKY Studio</span>
        <ChevronRight size={13} />
        <strong>{label}</strong>
      </div>
      <div className="sky-top-actions">
        <div
          className="sky-balance-cluster"
          aria-label={`${user?.coins ?? 0} publishing coins and ${user?.aiCredits ?? defaultAiCredits(user?.planTier)} Concierge credits remaining`}
        >
          <span className="sky-mobile-balance">
            <Coins size={12} /> {user?.coins ?? 0} coins
          </span>
          <span className="sky-ai-top-balance">
            <Sparkles size={12} />{" "}
            {user?.aiCredits ?? defaultAiCredits(user?.planTier)} AI credits
          </span>
        </div>
        <button
          className="sky-icon-button"
          aria-label={
            theme === "dark" ? "Switch to light mode" : "Switch to dark mode"
          }
          title={theme === "dark" ? "Light mode" : "Dark mode"}
          onClick={toggleTheme}
        >
          {theme === "dark" ? <Sun size={16} /> : <Moon size={16} />}
        </button>
        <button
          className="sky-icon-button"
          ref={notificationTrigger}
          aria-label={
            unreadCount
              ? `Notifications, ${unreadCount} unread in recent signals`
              : "Notifications"
          }
          aria-expanded={signalsOpen}
          aria-controls="sky-notifications"
          onClick={onNotify}
        >
          <Bell size={16} />
          {unreadCount > 0 && <span aria-hidden="true">{unreadCount}</span>}
        </button>
        <button
          className="sky-icon-button"
          aria-label="Settings"
          onClick={onSettings}
        >
          <Settings2 size={16} />
        </button>
        <button className="sky-primary-btn" onClick={() => setView("write")}>
          <Plus size={15} /> Start a draft
        </button>
        <button
          className="sky-icon-button"
          ref={helpTrigger}
          aria-label="Help and focus setup"
          onClick={onHelp}
        >
          <CircleHelp size={16} />
        </button>
      </div>
    </header>
  );
}

function Modal({
  title,
  children,
  close,
  restoreFocus,
  dismissDisabled = false,
}: {
  title: string;
  children: ReactNode;
  close: () => void;
  restoreFocus?: HTMLElement | null;
  dismissDisabled?: boolean;
}) {
  return (
    <BetaDialog
      title={title}
      onClose={close}
      restoreFocus={restoreFocus}
      dismissDisabled={dismissDisabled}
    >
      {children}
    </BetaDialog>
  );
}

function FocusModal({
  close,
  restoreFocus,
  currentFocus,
  onSaved,
  showToast,
}: {
  close: () => void;
  restoreFocus?: HTMLElement | null;
  currentFocus?: string | null;
  onSaved: () => void;
  showToast: (text: string) => void;
}) {
  const [focus, setFocus] = useState(currentFocus || "");
  const [manual, setManual] = useState(true);
  const validate = trpc.focus.validate.useMutation();
  const inFlight = useRef(false);
  const isDirty = useDirtyNavigationGuard(
    () => focus !== (currentFocus || "") || !manual || inFlight.current,
    "dialog"
  );
  const dismiss = () => {
    if (inFlight.current || validate.isPending || !confirmDirtyExit(isDirty))
      return;
    close();
  };
  const submit = () => {
    if (inFlight.current || validate.isPending || focus.trim().length < 2)
      return;
    inFlight.current = true;
    validate.mutate(
      { focus, mode: manual ? "manual" : "auto" },
      {
        onSuccess: result => {
          inFlight.current = false;
          if (!result.valid && !result.pending) {
            showToast(result.reason);
            return;
          }
          showToast(
            result.pending
              ? "Focus saved. Human review is pending; you can continue your research."
              : `Focus reviewed and saved: ${result.normalizedFocus}`
          );
          onSaved();
          close();
        },
        onError: error => {
          inFlight.current = false;
          showToast(
            storageErrorMessage(error) ??
              "Focus could not be saved. Your text is still here; retry."
          );
        },
      }
    );
  };
  return (
    <Modal
      title="Name the field you keep returning to."
      close={dismiss}
      dismissDisabled={validate.isPending}
      restoreFocus={restoreFocus}
    >
      <p>
        Type your own research area. Human review is available without AI. If
        you choose SKY0.1, your focus is sent only with AI consent; a service
        failure still saves it for human review.
      </p>
      <label className="sky-label" htmlFor="custom-focus">
        Your focus
      </label>
      <input
        id="custom-focus"
        className="sky-input"
        value={focus}
        maxLength={160}
        disabled={validate.isPending}
        onChange={event => setFocus(event.target.value)}
        placeholder="e.g. low-cost robotics for classrooms"
      />
      <label className="sky-toggle">
        <input
          type="checkbox"
          checked={manual}
          disabled={validate.isPending}
          onChange={event => setManual(event.target.checked)}
        />{" "}
        Use human review, without AI processing
      </label>
      <p className="sky-muted">
        Your initial 10 coins come from signup. Focus review does not award
        extra coins.
      </p>
      <div className="sky-modal-actions">
        <button
          className="sky-quiet-btn"
          disabled={validate.isPending}
          onClick={dismiss}
        >
          Later
        </button>
        <button
          className="sky-primary-btn"
          disabled={validate.isPending || focus.trim().length < 2}
          onClick={submit}
        >
          {validate.isPending ? "Saving…" : "Save focus"}
        </button>
      </div>
    </Modal>
  );
}

function FeedView({
  articles,
  user,
  setView,
  openArticle,
  openFocus,
  focusReady,
  loading,
  error,
  retry,
  discovery,
  onDiscoveryChange,
  nextOffset = null,
  loadMore,
  paging = false,
}: {
  articles: FeedArticle[];
  user: any;
  setView: (view: View) => void;
  openArticle: (article: FeedArticle) => void;
  openFocus: () => void;
  focusReady: boolean;
  loading: boolean;
  error: boolean;
  retry: () => void;
  discovery?: DiscoveryState;
  onDiscoveryChange?: (next: DiscoveryState) => void;
  nextOffset?: number | null;
  loadMore?: () => void;
  paging?: boolean;
}) {
  const [localQuery, setLocalQuery] = useState("");
  const [localSort, setLocalSort] = useState<"newest" | "discussed">("newest");
  const [localFocus, setLocalFocus] = useState<string | null>(null);
  const query = discovery?.query ?? localQuery;
  const sort = discovery?.sort ?? localSort;
  const focus = discovery ? discovery.focus : localFocus;
  const setQuery = (value: string) =>
    discovery
      ? onDiscoveryChange?.({ ...discovery, query: value })
      : setLocalQuery(value);
  const setSort = (value: string) => {
    if (value !== "newest" && value !== "discussed") return;
    discovery
      ? onDiscoveryChange?.({ ...discovery, sort: value })
      : setLocalSort(value);
  };
  const setFocus = (value: string | null) =>
    discovery
      ? onDiscoveryChange?.({ ...discovery, focus: value })
      : setLocalFocus(value);
  const focusTags = Array.from(
    new Set([
      ...(focus === null ? [] : [focus]),
      ...articles.map(article => article.focus),
    ])
  ).slice(0, 7);
  const filtered = useMemo(() => {
    // Controlled discovery uses the authorized server-wide filter and order.
    if (discovery) return articles;
    const results = articles.filter(
      article =>
        (focus === null || article.focus === focus) &&
        `${article.title} ${article.excerpt} ${article.author} ${article.focus} ${article.tags.join(" ")}`
          .toLowerCase()
          .includes(query.toLowerCase())
    );
    return [...results].sort((a, b) =>
      sort === "discussed"
        ? b.feedback - a.feedback
        : sort === "newest"
          ? new Date(b.time).getTime() - new Date(a.time).getTime()
          : new Date(b.time).getTime() - new Date(a.time).getTime()
    );
  }, [articles, focus, query, sort, discovery]);
  return (
    <>
      <div className="sky-view-heading">
        <div>
          <div className="sky-eyebrow">Student research / live community</div>
          <h1 className="sky-view-title">Make the next step testable.</h1>
          <p className="sky-view-subtitle">
            Read unfinished work, leave feedback an author can use, and follow
            questions outside formal lab systems.
          </p>
        </div>
        <div className="sky-heading-actions">
          <div className="sky-search">
            <Search size={16} />
            <input
              aria-label="Search research"
              value={query}
              onChange={event => setQuery(event.target.value)}
              placeholder="Search by idea, focus, or author"
            />
          </div>
        </div>
      </div>
      <div className={`sky-onboarding ${focusReady ? "complete" : ""}`}>
        <div>
          <h2>
            {focusReady
              ? `Your focus: ${user?.focus}`
              : "Start with the field you keep returning to."}
          </h2>
          <p>
            {focusReady
              ? "Use the focus filters to explore this field and adjacent questions."
              : "Save your own focus, with human review or consent-based SKY0.1 review. Your initial 10 signup coins are already included."}
          </p>
        </div>
        <button className="sky-quiet-btn" onClick={openFocus}>
          {focusReady ? "Edit focus" : "Set a custom focus"}{" "}
          <ArrowUpRight size={14} />
        </button>
      </div>
      <div className="sky-dashboard">
        <main className="sky-dashboard-main">
          <div className="sky-filter-row">
            <div className="sky-filter-chips">
              <button
                aria-pressed={focus === null}
                className={`sky-chip ${focus === null ? "active" : ""}`}
                onClick={() => setFocus(null)}
              >
                All work
              </button>
              {focusTags.map(tag => (
                <button
                  aria-pressed={focus === tag}
                  className={`sky-chip ${focus === tag ? "active" : ""}`}
                  key={tag}
                  onClick={() => setFocus(tag)}
                >
                  {tag}
                </button>
              ))}
            </div>
            <select
              className="sky-select"
              aria-label="Sort research"
              value={sort}
              onChange={event => setSort(event.target.value)}
            >
              <option value="newest">Newest first</option>
              <option value="discussed">Most discussed</option>
            </select>
          </div>
          <div className="sky-article-list">
            {filtered.map(article => (
              <div
                key={article.id}
                role="button"
                tabIndex={0}
                aria-label={`Read ${article.title}`}
                className="sky-card sky-article"
                onClick={() => openArticle(article)}
                onKeyDown={event => {
                  if (
                    (event.key === "Enter" || event.key === " ") &&
                    !event.repeat &&
                    !event.nativeEvent?.isComposing
                  ) {
                    event.preventDefault();
                    openArticle(article);
                  }
                }}
              >
                <div className="sky-article-top">
                  <div>
                    <Badge tone="dark">{article.focus}</Badge>
                    <h3>{article.title}</h3>
                  </div>
                  <span className="sky-chip">Research in progress</span>
                </div>
                <p className="sky-article-excerpt">{article.excerpt}</p>
                <ArticleReactionBar articleId={article.id} reactions={article.reactions} />
                <div className="sky-article-meta">
                  <div
                    className="sky-avatar"
                    style={{ width: 23, height: 23, fontSize: 9 }}
                  >
                    {article.initials}
                  </div>
                  <strong>{article.author}</strong>
                  {decorationMark(
                    article.authorDecoration,
                    article.authorAccent
                  )}
                  {article.authorBadges?.map(badge => (
                    <span className="sky-achievement" key={badge}>
                      {badge === "Heart" ? "♥" : badge}
                    </span>
                  ))}
                  <span className="dot">·</span>
                  <span>{formatDate(article.time)}</span>
                  <span className="dot">·</span>
                  <span>
                    <MessageCircle
                      size={12}
                      style={{ verticalAlign: "-2px" }}
                    />{" "}
                    {article.feedback} feedback
                  </span>
                  {article.tags.map(tag => (
                    <Badge key={tag}>{tag}</Badge>
                  ))}
                  <span style={{ marginLeft: "auto", color: "#77868a" }}>
                    Read{" "}
                    <ArrowUpRight size={13} style={{ verticalAlign: "-3px" }} />
                  </span>
                </div>
              </div>
            ))}
          </div>
          {nextOffset !== null && (
            <button
              className="sky-quiet-btn"
              disabled={paging}
              onClick={loadMore}
            >
              {paging ? "Loading more…" : "Load more research"}
            </button>
          )}
          {loading ? (
            <div className="sky-card sky-empty" role="status">
              Loading research…
            </div>
          ) : error ? (
            <div className="sky-card sky-empty" role="alert">
              Research could not be loaded.{" "}
              <button className="sky-quiet-btn" onClick={retry}>
                Try again
              </button>
            </div>
          ) : (
            !filtered.length && (
              <div className="sky-card sky-empty">
                No public work matches that focus yet. Try a broader question.
              </div>
            )
          )}
        </main>
        <aside className="sky-dashboard-rail">
          <div className="sky-card sky-rail-card sky-concierge-card">
            <div className="sky-eyebrow" style={{ color: "#3f7180" }}>
              AI / open-source coach
            </div>
            <h3>Meet the Concierge.</h3>
            <p>
              Develop a question, stress-test a method, or draft peer feedback
              without losing your own voice.
            </p>
            <div className="sky-concierge-prompt">
              “What would count as evidence against my first explanation?”
            </div>
            <button
              className="sky-primary-btn"
              onClick={() => setView("concierge")}
            >
              <ConciergeBell size={14} /> Open Concierge
            </button>
          </div>
          <div className="sky-card sky-rail-card">
            <div className="sky-card-header">
              <h3 className="sky-card-title">Your studio</h3>
              <Badge tone="gold">
                <Coins size={11} /> {user?.coins ?? 0}
              </Badge>
            </div>
            <div className="sky-stat-grid">
              <div className="sky-stat">
                <strong>
                  {
                    articles.filter(article => article.authorId === user?.id)
                      .length
                  }
                </strong>
                <span>your articles loaded</span>
              </div>
              <div className="sky-stat">
                <strong>{planName(user?.planTier)}</strong>
                <span>account status</span>
              </div>
              <div className="sky-stat">
                <strong>{focusReady ? "Ready" : "Next"}</strong>
                <span>focus profile</span>
              </div>
              <div className="sky-stat">
                <strong>+3</strong>
                <span>useful feedback reward</span>
              </div>
            </div>
          </div>
        </aside>
      </div>
    </>
  );
}

const ComposerView = ComposerWorkspace;

function ConciergeView({
  showToast,
  user,
  setView,
}: {
  showToast: (text: string) => void;
  user: any;
  setView: (view: View) => void;
}) {
  const history = trpc.concierge.historyPage.useInfiniteQuery(
    { limit: 30 },
    { getNextPageParam: nextHistoryPage, retry: false }
  );
  const utils = trpc.useUtils();
  const send = trpc.concierge.send.useMutation();
  const [input, setInput] = useState("");
  const inputRevision = useRef(0);
  const inFlight = useRef(false);
  const [sendError, setSendError] = useState("");
  const [acceptedNeedsRead, setAcceptedNeedsRead] = useState(false);
  useDirtyNavigationGuard(() => Boolean(input) || inFlight.current);
  const readHistory = async () => {
    try {
      const result = await history.refetch();
      if (!result.isError && !result.error && result.data)
        setAcceptedNeedsRead(false);
    } catch {
      // An accepted send remains accepted. Recovery is a read, never a dispatch.
    }
  };
  const [creditsLeft, setCreditsLeft] = useState<number>(
    user?.aiCredits ?? defaultAiCredits(user?.planTier)
  );
  const messages = flattenHistoryPages(history.data).slice().reverse();
  useEffect(() => {
    setCreditsLeft(user?.aiCredits ?? defaultAiCredits(user?.planTier));
  }, [user?.aiCredits, user?.planTier]);
  const eligible = canAttemptAiCredit({ ...user, aiCredits: creditsLeft });
  const ask = (prompt = input, fromInput = true) => {
    if (
      inFlight.current ||
      send.isPending ||
      acceptedNeedsRead ||
      !user?.aiProcessingConsent ||
      !prompt.trim()
    )
      return;
    if (prompt.length > SKY_LIMITS.conciergePrompt) {
      setSendError(
        `Keep your prompt to ${SKY_LIMITS.conciergePrompt} characters or fewer.`
      );
      return;
    }
    if (!eligible) {
      showToast(formatAiError("AI_CREDITS_EXHAUSTED:next monthly reset"));
      return;
    }
    inFlight.current = true;
    setSendError("");
    const submittedRevision = inputRevision.current;
    const submittedInput = input;
    send.mutate(
      { prompt },
      {
        onSuccess: result => {
          inFlight.current = false;
          if (fromInput && inputRevision.current === submittedRevision)
            setInput(current => (current === submittedInput ? "" : current));
          setCreditsLeft(result.creditsRemaining);
          setAcceptedNeedsRead(true);
          void readHistory();
          utils.profile.me.invalidate();
        },
        onError: error => {
          inFlight.current = false;
          if (error.message.includes("AI_CREDITS_EXHAUSTED")) setCreditsLeft(0);
          setSendError(
            storageErrorMessage(error) ?? formatAiError(error.message)
          );
          void utils.profile.me.invalidate();
          showToast(storageErrorMessage(error) ?? formatAiError(error.message));
        },
      }
    );
  };
  return (
    <>
      <div className="sky-view-heading">
        <div>
          <div className="sky-eyebrow">AI / research thinking partner</div>
          <h1 className="sky-view-title">Guide-only Concierge.</h1>
          <p className="sky-view-subtitle">
            Ask about your own question, evidence or method. SKY0.1 availability
            is separate from your credit balance.
          </p>
        </div>
        <Badge tone="mint">
          <ConciergeBell size={12} />{" "}
          {send.isPending ? "thinking…" : `${creditsLeft} credits left`}
        </Badge>
      </div>
      {!user?.aiProcessingConsent && (
        <div className="sky-consent-banner">
          <div>
            <strong>Choose before you ask.</strong>
            <span>
              Your prompt is sent to an AI provider to generate a response.
              Outputs may be inaccurate and are not professional advice.
            </span>
          </div>
          <button className="sky-quiet-btn" onClick={() => setView("profile")}>
            Review consent
          </button>
        </div>
      )}
      <div className="sky-ai-page">
        <section className="sky-card pad sky-ai-page-main">
          <div className="sky-card-header">
            <div>
              <h3 className="sky-card-title">Research conversation</h3>
              <span className="sky-muted">
                Successful responses use one credit. For a failed request, check
                the reported credit-return status and refreshed balance. Wisp:
                none · Nebula: 100/month · Supernova: 300/month.
              </span>
            </div>
          </div>
          {history.isError && (
            <p role="alert">
              Conversation history could not be loaded.{" "}
              {messages.length
                ? "Showing the last authorized loaded messages. "
                : ""}
              <button
                className="sky-quiet-btn"
                disabled={history.isFetching}
                onClick={() => void readHistory()}
              >
                Retry history
              </button>
            </p>
          )}
          {history.isLoading && <p role="status">Loading conversation…</p>}
          {acceptedNeedsRead && (
            <p role="status" aria-live="polite">
              Your turn was accepted. Refresh history to see its saved response;
              do not send the prompt again to recover it.{" "}
              <button
                className="sky-quiet-btn"
                disabled={history.isFetching}
                onClick={() => void readHistory()}
              >
                Retry saved history
              </button>
            </p>
          )}
          <HistoryPagination
            count={messages.length}
            noun="messages"
            hasNextPage={history.hasNextPage}
            isFetching={history.isFetching}
            loadMore={() => history.fetchNextPage()}
          />
          <div className="sky-ai-thread">
            {!messages.length &&
              !history.isLoading &&
              !history.isError &&
              history.data && (
                <div className="sky-ai-message ai">
                  <strong>Concierge</strong>Bring a half-formed idea, an awkward
                  paragraph, or a result you are unsure how to interpret.
                </div>
              )}
            {messages.map(message => (
              <div
                key={message.id}
                className={`sky-ai-message ${message.role === "assistant" ? "ai" : "user"}`}
              >
                <strong>
                  {message.role === "assistant" ? "Concierge" : "You"}
                </strong>
                {message.content}
              </div>
            ))}
          </div>
          {sendError && <p role="alert">{sendError}</p>}
          <div className="sky-ai-input-row">
            <input
              aria-label="Ask the Concierge"
              className="sky-input"
              value={input}
              maxLength={SKY_LIMITS.conciergePrompt}
              aria-describedby="concierge-prompt-limit"
              onChange={event => {
                inputRevision.current++;
                setInput(event.target.value);
              }}
              onKeyDown={event => {
                if (
                  event.key === "Enter" &&
                  !event.nativeEvent?.isComposing &&
                  !event.repeat
                ) {
                  event.preventDefault();
                  ask();
                }
              }}
              placeholder="Ask about your question, method, or draft..."
            />
            <button
              className="sky-primary-btn"
              onClick={() => ask()}
              disabled={
                send.isPending ||
                acceptedNeedsRead ||
                !user?.aiProcessingConsent ||
                !eligible ||
                !input.trim()
              }
              aria-label="Send message"
            >
              {send.isPending ? "Thinking…" : <Send size={15} />}
            </button>
          </div>
          <small id="concierge-prompt-limit" className="sky-field-note">
            {input.length}/{SKY_LIMITS.conciergePrompt} characters maximum. Keep
            each prompt to one research question.
          </small>
        </section>
        <aside className="sky-card pad">
          <div className="sky-eyebrow">Shortcuts</div>
          <h3 className="sky-card-title" style={{ marginBottom: 13 }}>
            What do you need?
          </h3>
          <div className="sky-prompt-list">
            <button
              className="sky-prompt-button"
              disabled={
                send.isPending ||
                acceptedNeedsRead ||
                !user?.aiProcessingConsent ||
                !eligible
              }
              onClick={() =>
                ask(
                  "Ask me clarifying questions about my own research question. Do not invent a topic for me.",
                  false
                )
              }
            >
              <Lightbulb size={14} /> Clarify my question
            </button>
            <button
              className="sky-prompt-button"
              disabled={
                send.isPending ||
                acceptedNeedsRead ||
                !user?.aiProcessingConsent ||
                !eligible
              }
              onClick={() =>
                ask(
                  "Give me feedback on the weak point in my current method.",
                  false
                )
              }
            >
              <ThumbsUp size={14} /> Stress-test my method
            </button>
            <button
              className="sky-prompt-button"
              disabled={
                send.isPending ||
                acceptedNeedsRead ||
                !user?.aiProcessingConsent ||
                !eligible
              }
              onClick={() =>
                ask(
                  "Explain how I can check whether feedback is specific, respectful and actionable. Do not write the comment for me.",
                  false
                )
              }
            >
              <MessageCircle size={14} /> Review the feedback rubric
            </button>
          </div>
          <div className="sky-rule" style={{ margin: "19px 0" }} />
          <div className="sky-muted">
            The Concierge guides your own thinking. It does not invent topics,
            write a full submission, or publish for you.
          </div>
        </aside>
      </div>
    </>
  );
}

function ArticleView({
  articleId,
  back,
  showToast,
  onBlocked,
  onCommunityChanged,
}: {
  onCommunityChanged?: () => void;
  onBlocked?: (authorId: number) => void;
  articleId: number;
  back: () => void;
  showToast: (text: string) => void;
}) {
  const self = trpc.auth.me.useQuery();
  const query = trpc.articles.byId.useQuery({ id: articleId });
  const submit = trpc.feedback.submit.useMutation();
  const partnership = trpc.partnerships.request.useMutation();
  const exportArticle = trpc.articles.exportMarkdown.useQuery(
    { id: articleId },
    { enabled: false }
  );
  const utils = trpc.useUtils();
  const [comment, setComment] = useState("");
  const commentRevision = useRef(0);
  const submitInFlight = useRef(false);
  useDirtyNavigationGuard(() => Boolean(comment) || submitInFlight.current);
  const exportInFlight = useRef(false);
  const actionInFlight = useRef({
    partnership: false,
  });
  const [actionError, setActionError] = useState("");
  const [exporting, setExporting] = useState(false);
  const [feedbackOffset, setFeedbackOffset] = useState(0);
  const [feedbackGeneration, setFeedbackGeneration] = useState(0);
  const feedbackPage = trpc.articles.feedbackPage.useQuery({
    articleId,
    limit: 30,
    offset: feedbackOffset,
  });
  const feedbackItems = usePageItems<FeedbackItem>(
    feedbackPage.data?.items,
    feedbackOffset,
    `${articleId}:${feedbackGeneration}`
  );
  const feedbackTotal = useRef<number | null>(null);
  if (feedbackPage.data) feedbackTotal.current = feedbackPage.data.total;
  const backControl = (
    <button className="sky-back" onClick={back}>
      <ArrowLeft size={13} /> Back
    </button>
  );
  if (query.isLoading)
    return (
      <div className="sky-card sky-empty" role="status">
        {backControl} Loading article…
      </div>
    );
  if (query.isError && !query.data)
    return (
      <div className="sky-card sky-empty" role="alert">
        {backControl} The article could not be loaded.{" "}
        <button className="sky-quiet-btn" onClick={() => query.refetch()}>
          Try again
        </button>
      </div>
    );
  if (!query.data)
    return (
      <div className="sky-card sky-empty">
        {backControl} This article is no longer available.
      </div>
    );
  const article = query.data as ArticleDetail;
  const send = () => {
    if (
      submitInFlight.current ||
      submit.isPending ||
      self.data?.id === article.authorId
    )
      return;
    if (comment.trim().length < 20) {
      showToast(
        "Write at least 20 characters so the author has something specific to use."
      );
      return;
    }
    submitInFlight.current = true;
    setActionError("");
    const submittedBody = comment;
    const revision = commentRevision.current;
    submit.mutate(
      { articleId, body: submittedBody },
      {
        onSuccess: result => {
          submitInFlight.current = false;
          if (commentRevision.current === revision)
            setComment(current => (current === submittedBody ? "" : current));
          utils.articles.byId.invalidate({ id: articleId });
          utils.profile.me.invalidate();
          void utils.feedback.minePage.invalidate();
          void utils.articles.list.invalidate();
          void utils.articles.listPage.invalidate();
          if (result.status === "approved") onCommunityChanged?.();
          setFeedbackOffset(0);
          setFeedbackGeneration(value => value + 1);
          void utils.articles.feedbackPage.invalidate({ articleId });
          showToast(
            result.status === "approved"
              ? "Feedback approved · +3 coins awarded once"
              : result.status === "pending"
                ? "Feedback saved for human review. No coins yet; track the decision in Profile."
                : `Feedback not approved: ${result.reason}`
          );
        },
        onError: error => {
          submitInFlight.current = false;
          setActionError(
            storageErrorMessage(error) ??
              "Feedback could not be saved. Your text is still here; retry."
          );
          showToast(
            storageErrorMessage(error) ??
              "Feedback could not be saved. Your text is still here; retry."
          );
        },
      }
    );
  };
  const downloadMarkdown = async () => {
    if (exportInFlight.current || exportArticle.isFetching) return;
    exportInFlight.current = true;
    setExporting(true);
    setActionError("");
    try {
      const result = await exportArticle.refetch();
      if (result.isError || result.error || typeof result.data !== "string")
        throw new Error("EXPORT_FAILED");
      const blob = new Blob([result.data], { type: "text/markdown" });
      const url = URL.createObjectURL(blob);
      try {
        const link = document.createElement("a");
        link.href = url;
        link.download = `${article.title.toLowerCase().replace(/[^a-z0-9]+/g, "-") || "article"}.md`;
        link.click();
      } finally {
        URL.revokeObjectURL(url);
      }
    } catch {
      setActionError(
        "Markdown export could not be refreshed. No cached file was downloaded; retry."
      );
      showToast("Markdown export failed. Retry when connected.");
    } finally {
      exportInFlight.current = false;
      setExporting(false);
    }
  };
  const requestTeam = () => {
    if (
      actionInFlight.current.partnership ||
      partnership.isPending ||
      !article.authorId ||
      article.authorId === self.data?.id
    )
      return;
    actionInFlight.current.partnership = true;
    setActionError("");
    partnership.mutate(
      { recipientId: article.authorId || 0, articleId },
      {
        onSuccess: () => {
          actionInFlight.current.partnership = false;
          showToast(`Partnership request sent to ${article.author}.`);
        },
        onError: error => {
          actionInFlight.current.partnership = false;
          const message =
            storageErrorMessage(error) ??
            (error.message.includes("LIMIT")
              ? "You have reached your partnership limit for this plan."
              : error.message.includes("EXISTS")
                ? "A partnership is already active or pending."
                : "Partnership request could not be sent. Retry when connected.");
          setActionError(message);
          showToast(message);
        },
      }
    );
  };
  return (
    <>
      {actionError && (
        <p className="sky-card pad" role="alert">
          {actionError}
        </p>
      )}
      {query.isError && (
        <div className="sky-card pad" role="status">
          Could not refresh this article. Showing the last loaded version.{" "}
          <button className="sky-quiet-btn" onClick={() => query.refetch()}>
            Try again
          </button>
        </div>
      )}
      <div className="sky-detail-header">
        <div
          style={{
            display: "flex",
            gap: 8,
            justifyContent: "flex-end",
            marginBottom: 10,
          }}
        >
          {self.data?.id === article.authorId && (
            <button
              className="sky-quiet-btn"
              disabled={exporting || exportArticle.isFetching}
              onClick={downloadMarkdown}
            >
              {exporting ? "Exporting…" : "Export Markdown"}
            </button>
          )}
          <SafetyControls
            targetType="article"
            targetId={articleId}
            label="article"
            reference={`Article ${articleId}`}
            userId={article.authorId}
            selfId={self.data?.id}
            showToast={showToast}
            onBlocked={onBlocked}
          />
        </div>
        <button className="sky-back" onClick={back}>
          <ArrowLeft size={13} /> Back
        </button>
        <Badge tone="dark">{article.focus}</Badge>
        <h1 className="sky-detail-title">{article.title}</h1>
        <div className="sky-article-meta">
          <div
            className="sky-avatar"
            style={{ width: 27, height: 27, fontSize: 9 }}
          >
            {article.initials}
          </div>
          <strong>{article.author}</strong>
          {decorationMark(article.authorDecoration, article.authorAccent)}
          {article.authorBadges?.map(badge => (
            <span className="sky-achievement" key={badge}>
              {badge === "Heart" ? "♥" : badge}
            </span>
          ))}
          <span className="dot">·</span>
          <span>Published {formatDate(article.time)}</span>
        </div>
        <ArticleReactionBar
          articleId={article.id}
          reactions={article.reactions}
          compact
        />
      </div>
      <div className="sky-detail-body">
        <article className="sky-card sky-prose">
          {self.data?.id === article.authorId && article.moderationHidden && (
            <section role="status" className="sky-consent-banner">
              <div>
                <strong>
                  Your article is hidden from community discovery.
                </strong>
                <p>
                  {article.moderationReason ||
                    "A review reason is not available yet."}
                </p>
                <p>
                  For questions about this decision, contact ordinary support at{" "}
                  <a href="mailto:colinbearrr@icloud.com">
                    colinbearrr@icloud.com
                  </a>
                  . Include article {articleId}; response timing is not
                  confirmed.
                </p>
              </div>
            </section>
          )}
          <p>
            <strong>Abstract.</strong> {article.excerpt}
          </p>
          <h2>Research notes</h2>
          <p>{article.body}</p>
          {self.data?.id === article.authorId ? (
            <p className="sky-muted">
              Peer feedback comes from other readers; you cannot submit feedback
              on your own article.
            </p>
          ) : (
            <div className="sky-comment-box">
              <div className="sky-card-header">
                <div>
                  <div className="sky-eyebrow">Peer response</div>
                  <h3 className="sky-card-title">
                    Leave something the author can use.
                  </h3>
                </div>
                <Badge tone="gold">+3 coins if useful</Badge>
              </div>
              <textarea
                aria-label="Feedback for the author"
                className="sky-textarea"
                style={{ minHeight: 100 }}
                value={comment}
                maxLength={4000}
                onChange={event => {
                  commentRevision.current++;
                  setComment(event.target.value);
                }}
                placeholder="Name what is working, then point to one specific next move…"
              />
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: 10,
                  marginTop: 10,
                }}
              >
                <span className="sky-muted">
                  {comment.trim().length}/20 characters minimum. Use the rubric:
                  name a specific observation, explain why it matters, suggest
                  one testable next step, and stay respectful. AI review
                  requires both writers’ consent; otherwise a human reviews it.
                </span>
                <button
                  className="sky-primary-btn"
                  disabled={submit.isPending || comment.trim().length < 20}
                  onClick={send}
                >
                  {submit.isPending ? "Reviewing…" : "Send feedback"}{" "}
                  <Send size={14} />
                </button>
              </div>
            </div>
          )}
        </article>
        <aside className="sky-dashboard-rail">
          <div className="sky-card sky-rail-card">
            <div className="sky-card-header">
              <h3 className="sky-card-title">Approved feedback</h3>
              <Badge tone="mint">
                <Check size={11} />{" "}
                {feedbackTotal.current ?? article.feedbackTotal ?? "…"}
              </Badge>
            </div>
            {feedbackPage.isLoading && <p role="status">Loading feedback…</p>}
            {feedbackPage.isError && (
              <p role="alert">
                Feedback could not be loaded. Previously loaded responses are
                retained.{" "}
                <button
                  className="sky-quiet-btn"
                  onClick={() => feedbackPage.refetch()}
                >
                  Retry
                </button>
              </p>
            )}
            <div className="sky-feedback-list">
              {feedbackItems.map(item => (
                <div key={item.id} className="sky-feedback approved">
                  <div className="sky-feedback-top">
                    <strong>{item.author}</strong>
                    {decorationMark(item.authorDecoration, item.authorAccent)}
                    {item.authorBadges?.map((badge: string) => (
                      <span className="sky-achievement" key={badge}>
                        {badge === "Heart" ? "♥" : badge}
                      </span>
                    ))}
                    <span className="sky-feedback-reward">
                      +{item.reward} coins
                    </span>
                  </div>
                  <p>{item.body}</p>
                  <SafetyControls
                    targetType="feedback"
                    targetId={item.id}
                    label="feedback"
                    reference={`Article ${articleId}; feedback ${item.id}`}
                    userId={item.authorId}
                    selfId={self.data?.id}
                    showToast={showToast}
                  />
                </div>
              ))}
            </div>
            {feedbackPage.data?.nextOffset != null && (
              <button
                className="sky-quiet-btn"
                disabled={feedbackPage.isFetching}
                onClick={() => {
                  if (
                    !feedbackPage.isFetching &&
                    feedbackPage.data?.nextOffset != null
                  )
                    setFeedbackOffset(feedbackPage.data.nextOffset);
                }}
              >
                Load more feedback
              </button>
            )}
          </div>
          <div className="sky-card sky-rail-card">
            <div className="sky-card-header">
              <h3 className="sky-card-title">About the author</h3>
            </div>
            <div className="sky-profile-mini" style={{ border: 0, padding: 0 }}>
              <div className="sky-avatar">{article.initials}</div>
              <div>
                <strong>{article.author}</strong>
                <small>Student research contributor</small>
              </div>
            </div>
            <button
              className="sky-quiet-btn sky-partner-button"
              onClick={requestTeam}
              disabled={
                partnership.isPending ||
                !article.authorId ||
                article.authorId === self.data?.id
              }
            >
              {partnership.isPending ? "Sending request…" : "Invite to partner"}{" "}
              <Users size={14} />
            </button>
            <small className="sky-muted">
              Two-person team membership is free. Sending shared Concierge
              messages needs consent and Nebula/Supernova or beta AI credits;
              Wisp has no AI allowance.
            </small>
          </div>
        </aside>
      </div>
    </>
  );
}

function LibraryView({
  setView,
  openDraft,
  openArticle,
}: {
  setView: (view: View) => void;
  openDraft: (draft: DraftSeed) => void;
  openArticle: (id: number) => void;
}) {
  const drafts = trpc.articles.draftsPage.useInfiniteQuery(
    { limit: 30 },
    { getNextPageParam: nextHistoryPage, retry: false }
  );
  const draftItems = flattenHistoryPages(drafts.data);
  const [publishedOffset, setPublishedOffset] = useState(0);
  const mine = trpc.articles.publishedPage.useQuery({
    limit: 30,
    offset: publishedOffset,
  });
  const published = usePageItems<
    DraftSeed & {
      id: number;
      publishedAt?: string | Date | null;
      createdAt: string | Date;
    }
  >(mine.data?.items, publishedOffset, "published");
  return (
    <>
      <div className="sky-view-heading">
        <div>
          <div className="sky-eyebrow">Your working shelf</div>
          <h1 className="sky-view-title">Keep the thread.</h1>
          <p className="sky-view-subtitle">
            Drafts and published notes stay together so the next experiment is
            never far away.
          </p>
        </div>
        <button className="sky-primary-btn" onClick={() => setView("write")}>
          <FilePlus2 size={14} /> New draft
        </button>
      </div>
      <div className="sky-dashboard">
        <main className="sky-dashboard-main">
          <div className="sky-card pad">
            <div className="sky-card-header">
              <h3 className="sky-card-title">Drafts</h3>
              <Badge>{drafts.data ? `${draftItems.length} loaded` : "…"}</Badge>
            </div>
            {drafts.isLoading && <p role="status">Loading drafts…</p>}
            {drafts.isError && (
              <p role="alert">
                Drafts could not be loaded. Any last loaded work is retained.{" "}
                <button
                  className="sky-quiet-btn"
                  onClick={() => drafts.refetch()}
                >
                  Retry
                </button>
              </p>
            )}
            {draftItems.length ? (
              <div className="sky-article-list">
                {draftItems.map(draft => (
                  <button
                    className="sky-article sky-library-item"
                    key={draft.id}
                    onClick={() => openDraft(draft)}
                  >
                    <Badge tone="gold">Draft</Badge>
                    <h3>{draft.title}</h3>
                    <span className="sky-muted">
                      Updated {formatDate(draft.updatedAt)}
                    </span>
                    <span className="sky-library-action">
                      Resume draft <ArrowUpRight size={13} />
                    </span>
                  </button>
                ))}
              </div>
            ) : !drafts.isLoading && !drafts.isError && drafts.data ? (
              <div className="sky-empty">
                No drafts yet. Give the first rough idea a place to land.
              </div>
            ) : null}
            <HistoryPagination
              count={draftItems.length}
              noun="drafts"
              hasNextPage={drafts.hasNextPage}
              isFetching={drafts.isFetching}
              loadMore={() => drafts.fetchNextPage()}
            />
          </div>
          <div className="sky-card pad" style={{ marginTop: 15 }}>
            <div className="sky-card-header">
              <h3 className="sky-card-title">Published by you</h3>
              <Badge tone="mint">
                {mine.data || published.length
                  ? `${published.length}${mine.data?.nextOffset != null ? "+" : ""} loaded`
                  : "…"}
              </Badge>
            </div>
            {mine.isLoading && <p role="status">Loading publications…</p>}
            {mine.isError && (
              <p role="alert">
                Publications could not be loaded. Any last loaded work is
                retained.{" "}
                <button
                  className="sky-quiet-btn"
                  onClick={() => mine.refetch()}
                >
                  Retry
                </button>
              </p>
            )}
            {!mine.isLoading &&
              !mine.isError &&
              mine.data &&
              !published.length && <p>No publications yet.</p>}
            {published.map(item => (
              <button
                className="sky-article sky-library-item"
                key={item.id}
                onClick={() => openArticle(item.id)}
              >
                <Badge tone="dark">{item.focus}</Badge>
                <h3>{item.title}</h3>
                <span className="sky-muted">
                  Published {formatDate(item.publishedAt || item.createdAt)}
                </span>
                <span className="sky-library-action">
                  Read article <ArrowUpRight size={13} />
                </span>
              </button>
            ))}
            {mine.data?.nextOffset != null && (
              <button
                className="sky-quiet-btn"
                disabled={mine.isFetching}
                onClick={() => {
                  if (!mine.isFetching && mine.data?.nextOffset != null)
                    setPublishedOffset(mine.data.nextOffset);
                }}
              >
                Load more publications
              </button>
            )}
          </div>
        </main>
      </div>
    </>
  );
}

function PlansView({
  user,
  checkout,
  setView,
  manage,
  pending = false,
}: {
  user: any;
  checkout: (product: ProductId) => void;
  setView: (view: View) => void;
  manage?: () => void;
  pending?: boolean;
}) {
  const current = user?.planTier || "free";
  const plans = [
    {
      id: "wisp" as const,
      label: "Wisp",
      price: "USD $3",
      badge: "W",
      eyebrow: "A light lift",
      accent: "soft",
      coins: "30 coins / month",
      ai: "No Concierge allowance",
      benefits: [
        "Cloud icon beside your username",
        "30 monthly publishing coins",
        "Custom focus validation and research desk",
        "Quiet profile accent and plan badge",
      ],
    },
    {
      id: "nebula" as const,
      label: "Nebula",
      price: "USD $8",
      badge: "N",
      eyebrow: "For regular contributors",
      accent: "gold",
      coins: "75 coins / month",
      ai: "100 AI credits / month",
      benefits: [
        "Everything in Wisp",
        "100 model-backed Concierge responses",
        "Paper tutor and glossary access",
        "Upgraded cloud marker and profile accent",
      ],
    },
    {
      id: "supernova" as const,
      label: "Supernova",
      price: "USD $18",
      badge: "S",
      eyebrow: "The full SKY studio",
      accent: "supernova",
      coins: "150 coins / month",
      ai: "300 AI credits / month",
      benefits: [
        "Everything in Nebula",
        "Profile picture decorations",
        "Founder DM requests",
        "Early access to beta features",
      ],
    },
  ];
  return (
    <>
      <div className="sky-view-heading">
        <div>
          <div className="sky-eyebrow">Cloud plans / monthly membership</div>
          <h1 className="sky-view-title">Choose how much sky you need.</h1>
          <p className="sky-view-subtitle">
            Every tier supports the same student research community. Higher
            clouds add publishing runway, model-backed thinking time, and closer
            access to the people building SKY.
          </p>
        </div>
      </div>
      <div className="sky-plan-grid sky-plan-grid-three">
        {plans.map(plan => (
          <section
            key={plan.id}
            className={`sky-card sky-plan ${plan.accent === "supernova" ? "featured supernova-plan" : plan.accent === "gold" ? "featured nebula-plan" : ""}`}
          >
            <div className="sky-eyebrow">{plan.eyebrow}</div>
            <div className="sky-plan-title-row">
              <h3>{plan.label}</h3>
              <span className={`sky-plan-cloud ${plan.id}`}>{plan.badge}</span>
            </div>
            <div className="sky-price">
              {plan.price} <small>/ month</small>
            </div>
            <div className="sky-plan-allowance">
              <strong>{plan.coins}</strong>
              <span>{plan.ai}</span>
            </div>
            <ul className="sky-benefits">
              {plan.benefits.map(benefit => (
                <li key={benefit}>
                  <Check size={13} /> {benefit}
                </li>
              ))}
            </ul>
            <button
              className={plan.id === "wisp" ? "sky-quiet-btn" : "sky-gold-btn"}
              disabled={pending}
              onClick={() => {
                if (pending) return;
                if (
                  user?.hasBillingSubscription ||
                  (current === plan.id &&
                    user?.hasBillingSubscription !== false)
                )
                  (manage || (() => setView("profile")))();
                else checkout(plan.id);
              }}
            >
              {pending
                ? "Opening billing…"
                : user?.hasBillingSubscription ||
                    (current === plan.id &&
                      user?.hasBillingSubscription !== false)
                  ? "Manage this plan"
                  : `Choose ${plan.label}`}{" "}
              <ArrowUpRight size={14} />
            </button>
            <small className="sky-renewal-note">
              Monthly recurring subscription. Renews automatically until
              cancelled. Manage cancellation in Stripe’s billing portal; the
              portal shows when cancellation and access changes take effect.
            </small>
          </section>
        ))}
      </div>
      <SchoolEducationPlan variant="studio" />
      <div className="sky-card pad" style={{ marginTop: 15 }}>
        <div className="sky-card-header">
          <div>
            <div className="sky-eyebrow">Coin economy</div>
            <h3 className="sky-card-title">
              Coins still fund the research loop
            </h3>
          </div>
          <button className="sky-quiet-btn" onClick={() => setView("shop")}>
            Open coin shop <Store size={14} />
          </button>
        </div>
        <p className="sky-muted">
          Cloud plans add monthly publishing coins. Publishing costs 1 coin, and
          an approved constructive response earns 3. AI credits are a separate
          monthly allowance and never replace the community feedback economy.
        </p>
      </div>
    </>
  );
}

function ShopView({
  checkout,
  user,
  showToast,
  checkoutPending = false,
}: {
  checkout: (product: ProductId) => void;
  user: any;
  showToast: (text: string) => void;
  checkoutPending?: boolean;
}) {
  const purchases = trpc.profile.purchasesPage.useInfiniteQuery(
    { limit: 30 },
    { getNextPageParam: nextHistoryPage, retry: false }
  );
  const purchaseItems = flattenHistoryPages(purchases.data);
  const donation = trpc.payments.donation.useMutation();
  const donationInFlight = useRef(false);
  const [amount, setAmount] = useState("5");
  const donationAttempt = useRef<{ key: string; id: string } | null>(null);
  const [donationError, setDonationError] = useState("");
  const cents = Math.round(Number(amount) * 100);
  const amountValid =
    amount.trim() !== "" &&
    Number.isFinite(cents) &&
    cents >= 100 &&
    cents <= 100000000;
  const packs = [
    {
      id: "coin10" as const,
      label: "10 coins",
      price: "USD $2",
      note: "A first publish and a few replies",
    },
    {
      id: "coin30" as const,
      label: "30 coins",
      price: "USD $5",
      note: "For a month of publishing",
    },
    {
      id: "coin75" as const,
      label: "75 coins",
      price: "USD $10",
      note: "For a busy research sprint",
    },
  ];
  const donate = () => {
    if (
      getClientAuthorization().blocked ||
      !Number.isSafeInteger(user?.id) ||
      donationInFlight.current ||
      donation.isPending ||
      checkoutPending
    )
      return;
    if (!amountValid) {
      setDonationError("Enter a donation from USD $1 to USD $1,000,000.");
      return;
    }
    donationInFlight.current = true;
    setDonationError("");
    const key = `user:${user?.id}:donation:${cents}`;
    if (donationAttempt.current?.key !== key)
      donationAttempt.current = {
        key,
        id: getCheckoutAttemptId("donation", {
          userId: user.id,
          amountCents: cents,
        }),
      };
    const attemptId = donationAttempt.current.id;
    const ownerId = user.id;
    donation.mutate(
      { amountCents: cents, origin: window.location.origin, attemptId },
      {
        onSuccess: result => {
          donationInFlight.current = false;
          rememberCheckoutSession(
            "donation",
            { userId: ownerId, amountCents: cents },
            attemptId,
            result.sessionId
          );
          if (
            !getClientAuthorization().blocked &&
            getClientAuthorization().userId === ownerId
          )
            window.location.assign(result.url);
        },
        onError: error => {
          donationInFlight.current = false;
          setDonationError(
            storageErrorMessage(error) ??
              "Donation checkout was not confirmed. Your amount and retry identity are retained; retry when connected."
          );
          showToast(
            storageErrorMessage(error) ??
              "Donation checkout unavailable. Retry the same amount when connected."
          );
        },
      }
    );
  };
  return (
    <>
      <div className="sky-view-heading">
        <div>
          <div className="sky-eyebrow">One-time support</div>
          <h1 className="sky-view-title">Top up your runway.</h1>
          <p className="sky-view-subtitle">
            Secure Stripe Checkout supports cards and eligible wallets. SKY
            never sees or stores card details.
          </p>
        </div>
        <Badge tone="gold">
          <Coins size={12} /> Current balance · {user?.coins ?? 0}
        </Badge>
      </div>
      <div className="sky-shop-grid">
        {packs.map(pack => (
          <section key={pack.id} className="sky-card sky-shop-item">
            <div className="sky-coin-pack">
              <div>
                <strong>{pack.label}</strong>
                <span style={{ display: "block" }}>{pack.note}</span>
              </div>
              <b>{pack.price}</b>
            </div>
            <p className="sky-muted">
              One-time purchase. No subscription and no expiry.
            </p>
            <button
              className="sky-primary-btn"
              style={{ marginTop: 16 }}
              disabled={checkoutPending || donation.isPending}
              onClick={() => {
                if (!checkoutPending && !donation.isPending) checkout(pack.id);
              }}
            >
              Continue to Stripe <ArrowUpRight size={14} />
            </button>
          </section>
        ))}
        <section className="sky-card sky-shop-item sky-donation-card">
          <div className="sky-eyebrow">Optional / no product benefit</div>
          <h3>Support the student research room.</h3>
          <p className="sky-muted">
            Donate any amount from USD $1 upward. Donors receive only a heart
            badge beside their profile name; donations do not unlock features.
          </p>
          <div className="sky-donation-row">
            <label className="sky-label" htmlFor="donation-amount">
              Amount in USD
            </label>
            <input
              id="donation-amount"
              className="sky-input"
              type="number"
              min="1"
              max="1000000"
              step="0.01"
              disabled={donation.isPending}
              value={amount}
              onChange={event => setAmount(event.target.value)}
            />
          </div>
          {donationError && <p role="alert">{donationError}</p>}
          <button
            className="sky-primary-btn"
            style={{ marginTop: 16 }}
            onClick={donate}
            disabled={donation.isPending || checkoutPending || !amountValid}
          >
            {donation.isPending
              ? "Opening secure checkout…"
              : "Donate securely"}{" "}
            <Heart size={14} />
          </button>
        </section>
      </div>
      <div className="sky-card pad" style={{ marginTop: 15 }}>
        <div className="sky-card-header">
          <h3 className="sky-card-title">Purchase history</h3>
          <Badge>
            {purchases.data ? `${purchaseItems.length} loaded` : "…"}
          </Badge>
        </div>
        {purchases.isLoading && <p role="status">Loading purchase history…</p>}
        {purchases.isError && (
          <p role="alert">
            Purchase history could not be loaded. Last loaded records are
            retained.{" "}
            <button
              className="sky-quiet-btn"
              onClick={() => purchases.refetch()}
            >
              Retry
            </button>
          </p>
        )}
        {purchaseItems.length ? (
          <div className="sky-activity">
            {purchaseItems.map(item => (
              <div className="sky-activity-row" key={item.id}>
                <span className="sky-activity-icon">
                  {item.kind === "donation" ? (
                    <Heart size={13} />
                  ) : (
                    <Coins size={13} />
                  )}
                </span>
                <span>
                  <strong>
                    {item.planTier && item.planTier !== "free"
                      ? planName(item.planTier)
                      : item.kind.replace("_", " ")}
                  </strong>
                  <br />
                  <small>
                    {item.refundState === "full"
                      ? "Refunded"
                      : item.refundState === "partial"
                        ? "Partially refunded"
                        : item.status}{" "}
                    · {formatDate(item.createdAt)} · USD $
                    {(item.amountCents / 100).toFixed(2)}
                    {(item.refundState === "full" ||
                      item.refundState === "partial") && (
                      <>
                        {" "}
                        · Refunded USD $
                        {(item.refundAmountCents / 100).toFixed(2)}
                      </>
                    )}
                  </small>
                </span>
              </div>
            ))}
          </div>
        ) : !purchases.isLoading && !purchases.isError && purchases.data ? (
          <div className="sky-empty">No purchases yet.</div>
        ) : null}
        <HistoryPagination
          count={purchaseItems.length}
          noun="purchases"
          hasNextPage={purchases.hasNextPage}
          isFetching={purchases.isFetching}
          loadMore={() => purchases.fetchNextPage()}
        />
      </div>
    </>
  );
}

function ProfileView({
  user,
  openFocus,
  showToast,
  onUpdated,
}: {
  user: any;
  openFocus: () => void;
  showToast: (text: string) => void;
  onUpdated: () => void;
}) {
  const update = trpc.profile.update.useMutation();
  const portal = trpc.payments.portal.useMutation();
  const exportProfile = trpc.profile.export.useQuery(undefined, {
    enabled: false,
  });
  const revokeSessions = trpc.profile.revokeSessions.useMutation();
  const deleteAccount = trpc.profile.delete.useMutation({ retry: false });
  const logout = trpc.auth.logout.useMutation();
  const [name, setName] = useState(user?.name || "");
  const [bio, setBio] = useState(user?.profileBio || "");
  const [notifications, setNotifications] = useState(
    user?.notificationsEnabled ?? true
  );
  const [aiConsent, setAiConsent] = useState(
    user?.aiProcessingConsent ?? false
  );
  const [metricsConsent, setMetricsConsent] = useState(
    user?.betaMetricsConsent ?? false
  );
  const [deleteConfirmation, setDeleteConfirmation] = useState("");
  const [currentPassword, setCurrentPassword] = useState("");
  const [profileDecoration, setProfileDecoration] = useState(
    user?.profileDecoration || "cloud"
  );
  const [profileAccent, setProfileAccent] = useState(
    user?.profileAccent || "sky"
  );
  const dirtyFields = useRef<Set<string>>(new Set());
  const fieldVersions = useRef<Record<string, number>>({});
  const pendingActions = useRef({
    save: false,
    export: false,
    revoke: false,
    portal: false,
    logout: false,
    delete: false,
  });
  const [profileError, setProfileError] = useState("");
  const [exporting, setExporting] = useState(false);
  const accountClosed = useRef(false);
  useDirtyNavigationGuard(
    () =>
      !accountClosed.current &&
      (dirtyFields.current.size > 0 ||
        Boolean(deleteConfirmation || currentPassword) ||
        pendingActions.current.delete)
  );
  const edit = (key: string, setter: (value: any) => void, value: any) => {
    if (pendingActions.current.delete || deleteAccount.isPending) return;
    dirtyFields.current.add(key);
    fieldVersions.current[key] = (fieldVersions.current[key] || 0) + 1;
    setter(value);
  };
  useEffect(() => {
    const sync = (key: string, setter: (value: any) => void, value: any) => {
      if (!dirtyFields.current.has(key)) setter(value);
    };
    sync("name", setName, user?.name || "");
    sync("profileBio", setBio, user?.profileBio || "");
    sync(
      "notificationsEnabled",
      setNotifications,
      user?.notificationsEnabled ?? true
    );
    sync(
      "aiProcessingConsent",
      setAiConsent,
      user?.aiProcessingConsent ?? false
    );
    sync(
      "betaMetricsConsent",
      setMetricsConsent,
      user?.betaMetricsConsent ?? false
    );
    sync(
      "profileDecoration",
      setProfileDecoration,
      user?.profileDecoration || "cloud"
    );
    sync("profileAccent", setProfileAccent, user?.profileAccent || "sky");
  }, [
    user?.name,
    user?.profileBio,
    user?.notificationsEnabled,
    user?.aiProcessingConsent,
    user?.betaMetricsConsent,
    user?.profileDecoration,
    user?.profileAccent,
  ]);
  const save = () => {
    if (
      pendingActions.current.save ||
      update.isPending ||
      deleteAccount.isPending ||
      pendingActions.current.delete
    )
      return;
    if (dirtyFields.current.has("name") && !name.trim()) {
      showToast("Add a display name before saving.");
      return;
    }
    const values: Record<string, any> = {
      name: name.trim(),
      profileBio: bio,
      notificationsEnabled: notifications,
      aiProcessingConsent: aiConsent,
      betaMetricsConsent: metricsConsent,
      ...(user?.premium && user?.planTier === "supernova"
        ? { profileDecoration, profileAccent }
        : {}),
    };
    const submitted = Object.fromEntries(
      [...dirtyFields.current]
        .filter(key => key in values)
        .map(key => [key, values[key]])
    );
    if (!Object.keys(submitted).length) {
      showToast("No profile changes to save.");
      return;
    }
    const versions = { ...fieldVersions.current };
    pendingActions.current.save = true;
    setProfileError("");
    update.mutate(submitted, {
      onSuccess: () => {
        pendingActions.current.save = false;
        Object.keys(submitted).forEach(key => {
          if (fieldVersions.current[key] === versions[key])
            dirtyFields.current.delete(key);
        });
        showToast("Profile saved");
        onUpdated();
      },
      onError: () => {
        pendingActions.current.save = false;
        setProfileError(
          "Profile could not be saved. Your changes are retained; retry."
        );
        showToast("Profile could not be saved. Retry when connected.");
      },
    });
  };
  const downloadProfile = async () => {
    if (pendingActions.current.export || exportProfile.isFetching) return;
    pendingActions.current.export = true;
    setExporting(true);
    setProfileError("");
    try {
      const result = await exportProfile.refetch();
      if (result.isError || result.error || !result.data)
        throw new Error("EXPORT_FAILED");
      const blob = new Blob([JSON.stringify(result.data, null, 2)], {
        type: "application/json",
      });
      const url = URL.createObjectURL(blob);
      try {
        const link = document.createElement("a");
        link.href = url;
        link.download = "sky-studio-profile-export.json";
        link.click();
      } finally {
        URL.revokeObjectURL(url);
      }
    } catch {
      setProfileError(
        "Data export could not be refreshed. No cached backup was downloaded. Retry before closing your account."
      );
      showToast("Data export failed. Retry when connected.");
    } finally {
      pendingActions.current.export = false;
      setExporting(false);
    }
  };
  const openPortal = () => {
    if (
      portal.isPending ||
      pendingActions.current.portal ||
      deleteAccount.isPending
    )
      return;
    if (!confirmDirtyExit(hasWorkspaceDirtyWork)) return;
    pendingActions.current.portal = true;
    setProfileError("");
    const ownerId = user?.id;
    portal.mutate(
      { origin: window.location.origin },
      {
        onSuccess: result => {
          pendingActions.current.portal = false;
          if (
            !getClientAuthorization().blocked &&
            getClientAuthorization().userId === ownerId
          )
            window.location.assign(result.url);
        },
        onError: () => {
          pendingActions.current.portal = false;
          setProfileError("Billing portal unavailable. Retry when connected.");
          showToast("Billing portal unavailable. Retry when connected.");
        },
      }
    );
  };
  return (
    <>
      {profileError && (
        <p className="sky-card pad" role="alert">
          {profileError}
        </p>
      )}
      <div className="sky-view-heading">
        <div>
          <div className="sky-eyebrow">Your research identity</div>
          <h1 className="sky-view-title">A profile that shows the work.</h1>
        </div>
        <div className="sky-heading-actions">
          <button
            className="sky-quiet-btn"
            disabled={deleteAccount.isPending}
            onClick={openFocus}
          >
            Edit custom focus
          </button>
          <button
            className="sky-quiet-btn"
            disabled={
              exporting || exportProfile.isFetching || deleteAccount.isPending
            }
            onClick={downloadProfile}
          >
            {exporting ? "Exporting…" : "Export my data"}
          </button>
          <button
            className="sky-quiet-btn"
            disabled={revokeSessions.isPending || deleteAccount.isPending}
            onClick={() => {
              if (
                revokeSessions.isPending ||
                pendingActions.current.revoke ||
                deleteAccount.isPending
              )
                return;
              if (!confirmDirtyExit(hasWorkspaceDirtyWork)) return;
              pendingActions.current.revoke = true;
              setProfileError("");
              revokeSessions.mutate(undefined, {
                onSuccess: () => {
                  broadcastLogout();
                  startEmailLogin();
                },
                onError: () => {
                  pendingActions.current.revoke = false;
                  setProfileError(
                    "Session sign-out was not confirmed. Retry; you are still signed in here."
                  );
                  showToast("Session sign-out failed. Retry when connected.");
                },
              });
            }}
          >
            {revokeSessions.isPending
              ? "Signing out…"
              : "Sign out all sessions"}
          </button>
          {user?.premium && (
            <button
              className="sky-quiet-btn"
              onClick={openPortal}
              disabled={portal.isPending || deleteAccount.isPending}
            >
              {portal.isPending
                ? "Opening billing…"
                : "Manage / cancel cloud plan"}
            </button>
          )}
          <button
            className="sky-quiet-btn"
            disabled={logout.isPending || deleteAccount.isPending}
            onClick={() => {
              if (
                logout.isPending ||
                pendingActions.current.logout ||
                deleteAccount.isPending
              )
                return;
              if (!confirmDirtyExit(hasWorkspaceDirtyWork)) return;
              pendingActions.current.logout = true;
              setProfileError("");
              logout.mutate(undefined, {
                onSuccess: () => {
                  broadcastLogout();
                  startEmailLogin();
                },
                onError: () => {
                  pendingActions.current.logout = false;
                  setProfileError(
                    "Logout was not confirmed. Retry when connected."
                  );
                  showToast("Logout was not confirmed. Retry when connected.");
                },
              });
            }}
          >
            <LogOut size={14} /> {logout.isPending ? "Logging out…" : "Log out"}
          </button>
        </div>
      </div>
      <div className="sky-card pad">
        <div className="sky-profile-header">
          <div className="sky-avatar large">{initials(user?.name)}</div>
          <div>
            <h2>
              {user?.name || "SKY student"}{" "}
              {user?.premium &&
                user?.planTier === "supernova" &&
                decorationMark(
                  user?.profileDecoration,
                  user?.profileAccent
                )}{" "}
              {planBadge(user?.planTier) && (
                <span style={{ fontSize: 17 }}>
                  {planBadge(user?.planTier)}
                </span>
              )}{" "}
              {user?.badges?.map((badge: string) => (
                <span className="sky-achievement" key={badge}>
                  {badge === "Heart" ? "♥" : badge}
                </span>
              ))}
            </h2>
            <p>{user?.focus || "Custom focus not set"} · student account</p>
          </div>
        </div>
        <div className="sky-profile-kpis">
          <div className="sky-kpi">
            <strong>{user?.coins ?? 0}</strong>
            <span>coins available</span>
          </div>
          <div className="sky-kpi">
            <strong>
              {user?.aiCredits ?? defaultAiCredits(user?.planTier)}
            </strong>
            <span>AI credits left</span>
          </div>
          <div className="sky-kpi">
            <strong>{planName(user?.planTier)}</strong>
            <span>plan</span>
          </div>
          <div className="sky-kpi">
            <strong>
              {user?.focusValidated
                ? "Reviewed"
                : user?.focus
                  ? "Pending / unverified"
                  : "Not set"}
            </strong>
            <span>focus status</span>
          </div>
          <div className="sky-kpi">
            <strong>{user?.notificationsEnabled ? "On" : "Off"}</strong>
            <span>notifications</span>
          </div>
        </div>
        <div className="sky-rule" style={{ margin: "19px 0" }} />
        <fieldset
          className="sky-form"
          disabled={deleteAccount.isPending}
          style={{ border: 0, padding: 0, margin: 0 }}
        >
          <div>
            <label className="sky-label" htmlFor="profile-name">
              Display name
            </label>
            <input
              id="profile-name"
              className="sky-input"
              value={name}
              maxLength={SKY_LIMITS.displayName}
              dir="auto"
              onChange={event => edit("name", setName, event.target.value)}
            />
            <small className="sky-field-note">
              {name.length}/{SKY_LIMITS.displayName}
            </small>
          </div>
          <div>
            <label className="sky-label" htmlFor="profile-bio">
              About your research
            </label>
            <textarea
              id="profile-bio"
              className="sky-textarea"
              style={{ minHeight: 100 }}
              value={bio}
              maxLength={SKY_LIMITS.profileBio}
              dir="auto"
              onChange={event => edit("profileBio", setBio, event.target.value)}
              placeholder="What are you exploring?"
            />
            <small className="sky-field-note">
              {bio.length}/{SKY_LIMITS.profileBio} characters · longer bios are
              shortened at the editor boundary
            </small>
          </div>
          <label className="sky-toggle">
            <input
              type="checkbox"
              checked={notifications}
              onChange={event =>
                edit(
                  "notificationsEnabled",
                  setNotifications,
                  event.target.checked
                )
              }
            />{" "}
            In-app notifications about feedback
          </label>
          <label className="sky-toggle">
            <input
              type="checkbox"
              checked={aiConsent}
              onChange={event =>
                edit("aiProcessingConsent", setAiConsent, event.target.checked)
              }
            />{" "}
            Allow SKY to send my focus, prompts, selected paper context,
            published article context and feedback to the configured SKY0.1
            service, including shared team history when all participants consent
          </label>
          <p className="sky-muted">
            AI output can be inaccurate and is not legal, medical, financial, or
            other professional advice. SKY does not currently train models on
            your content. This does not establish the external AI host’s
            training or retention practices; those remain unverified. Consent
            can be withdrawn here. See the{" "}
            <a href="/legal/privacy" target="_blank" rel="noopener noreferrer">
              Privacy Notice
            </a>{" "}
            and{" "}
            <a href="/legal/ai" target="_blank" rel="noopener noreferrer">
              AI notice
            </a>
            .
          </p>
          <label className="sky-toggle">
            <input
              type="checkbox"
              checked={metricsConsent}
              onChange={event =>
                edit(
                  "betaMetricsConsent",
                  setMetricsConsent,
                  event.target.checked
                )
              }
            />{" "}
            Share limited beta activity events with SKY’s owner, such as draft
            saved or onboarding completed. No research text is included; events
            are account-linked, not anonymous.
          </label>
          {user?.premium && user?.planTier === "supernova" && (
            <div className="sky-tier-perks">
              <div>
                <strong>Supernova profile customization</strong>
                <span>
                  Choose a small identity marker that appears beside your name
                  in the studio.
                </span>
              </div>
              <div className="sky-profile-customization">
                <label className="sky-label" htmlFor="profile-decoration">
                  Decoration
                  <select
                    id="profile-decoration"
                    className="sky-select"
                    value={profileDecoration}
                    onChange={event =>
                      edit(
                        "profileDecoration",
                        setProfileDecoration,
                        event.target.value
                      )
                    }
                  >
                    <option value="cloud">Cloud</option>
                    <option value="constellation">Constellation</option>
                    <option value="orbit">Orbit</option>
                  </select>
                </label>
                <label className="sky-label" htmlFor="profile-accent">
                  Accent
                  <select
                    id="profile-accent"
                    className="sky-select"
                    value={profileAccent}
                    onChange={event =>
                      edit(
                        "profileAccent",
                        setProfileAccent,
                        event.target.value
                      )
                    }
                  >
                    <option value="sky">Sky</option>
                    <option value="mint">Mint</option>
                    <option value="gold">Gold</option>
                  </select>
                </label>
              </div>
            </div>
          )}
          <button
            className="sky-primary-btn"
            style={{ width: "fit-content" }}
            onClick={save}
            disabled={update.isPending || deleteAccount.isPending}
          >
            {update.isPending ? "Saving…" : "Save profile"}
          </button>
        </fieldset>
      </div>
      <FeedbackReviewPanel showToast={showToast} />
      <section className="sky-card pad" style={{ marginTop: 16 }}>
        <h2 className="sky-card-title">Close your account</h2>
        <p>
          Export your data first. Closing removes your private drafts, source
          notes and personal conversations and retires your profile. Shared work
          and teammate contributions remain; consumed invites cannot be reused.
          Limited financial/safety records may be retained. This cannot be
          undone from the interface. Closing your account does not cancel a
          provider subscription; manage or cancel it in the billing portal
          first.
        </p>
        <label className="sky-label" htmlFor="delete-confirmation">
          Type DELETE MY ACCOUNT
        </label>
        <input
          id="delete-confirmation"
          className="sky-input"
          value={deleteConfirmation}
          disabled={deleteAccount.isPending}
          maxLength={17}
          onChange={event => setDeleteConfirmation(event.target.value)}
        />
        <label className="sky-label" htmlFor="closure-current-password">
          Current password
        </label>
        <input
          id="closure-current-password"
          className="sky-input"
          type="password"
          autoComplete="current-password"
          value={currentPassword}
          maxLength={SKY_LIMITS.password}
          disabled={deleteAccount.isPending}
          onChange={event => setCurrentPassword(event.target.value)}
        />
        <p className="sky-field-note">
          Your current password is required to close the account. It is not
          saved in browser storage.
        </p>
        <button
          className="sky-quiet-btn"
          disabled={deleteAccount.isPending}
          onClick={() => {
            if (pendingActions.current.delete) return;
            setCurrentPassword("");
            setDeleteConfirmation("");
          }}
        >
          Cancel account closure
        </button>
        <button
          className="sky-quiet-btn"
          disabled={
            deleteAccount.isPending ||
            update.isPending ||
            !currentPassword ||
            deleteConfirmation !== "DELETE MY ACCOUNT"
          }
          onClick={() => {
            if (
              deleteAccount.isPending ||
              pendingActions.current.delete ||
              update.isPending ||
              !currentPassword ||
              deleteConfirmation !== "DELETE MY ACCOUNT"
            )
              return;
            if (
              window.confirm(
                "Close your SKY account and remove private data? Shared teammate work and limited retained records remain."
              )
            ) {
              pendingActions.current.delete = true;
              setProfileError("");
              deleteAccount.mutate(
                { confirmation: "DELETE MY ACCOUNT", currentPassword },
                {
                  onSuccess: () => {
                    accountClosed.current = true;
                    pendingActions.current.delete = false;
                    dirtyFields.current.clear();
                    setCurrentPassword("");
                    setDeleteConfirmation("");
                    broadcastLogout();
                    startEmailLogin();
                  },
                  onError: error => {
                    pendingActions.current.delete = false;
                    const message = error.message.includes(
                      "INVALID_CREDENTIALS"
                    )
                      ? "The current password is not correct. Account closure was not completed."
                      : error.message.includes("CURRENT_PASSWORD_REQUIRED")
                        ? "Enter your current password to close the account."
                        : error.message.includes("AUTH_RATE_LIMITED")
                          ? "Too many attempts. Wait before trying account closure again."
                          : "Account closure was not confirmed. Check account access before trying again or contact support. No automatic retry was made.";
                    setProfileError(message);
                    showToast(message);
                  },
                }
              );
            } else {
              setCurrentPassword("");
              setDeleteConfirmation("");
            }
          }}
        >
          {deleteAccount.isPending ? "Closing…" : "Close account"}
        </button>
      </section>
    </>
  );
}

function SettingsPanel({
  close,
  restoreFocus,
  user,
  onUpdated,
  showToast,
}: {
  close: () => void;
  restoreFocus?: HTMLElement | null;
  user: any;
  onUpdated: () => void;
  showToast: (text: string) => void;
}) {
  const update = trpc.profile.update.useMutation();
  const [enabled, setEnabled] = useState(user?.notificationsEnabled ?? true);
  const inFlight = useRef(false);
  const [failure, setFailure] = useState("");
  const isDirty = useDirtyNavigationGuard(
    () => enabled !== (user?.notificationsEnabled ?? true) || inFlight.current,
    "dialog"
  );
  const dismiss = () => {
    if (inFlight.current || update.isPending || !confirmDirtyExit(isDirty))
      return;
    close();
  };
  const save = () => {
    if (inFlight.current || update.isPending) return;
    inFlight.current = true;
    setFailure("");
    update.mutate(
      { notificationsEnabled: enabled },
      {
        onSuccess: () => {
          inFlight.current = false;
          showToast("Settings saved");
          onUpdated();
          close();
        },
        onError: () => {
          inFlight.current = false;
          setFailure(
            "Settings could not be saved. Your choice is retained; retry."
          );
          showToast("Settings could not be saved. Retry when connected.");
        },
      }
    );
  };
  return (
    <Modal
      title="Workspace settings"
      close={dismiss}
      dismissDisabled={update.isPending}
      restoreFocus={restoreFocus}
    >
      <p>Choose how SKY keeps you aware of feedback and Concierge activity.</p>
      <label className="sky-toggle">
        <input
          type="checkbox"
          checked={enabled}
          disabled={update.isPending}
          onChange={event => setEnabled(event.target.checked)}
        />{" "}
        Show feedback and Concierge notifications
      </label>
      {failure && <p role="alert">{failure}</p>}
      <button
        className="sky-primary-btn"
        disabled={update.isPending}
        onClick={save}
      >
        {update.isPending ? "Saving…" : "Save settings"}
      </button>
    </Modal>
  );
}

function HelpPanel({
  close,
  restoreFocus,
  openFocus,
  openGuide,
  showToast,
}: {
  close: () => void;
  restoreFocus?: HTMLElement | null;
  openFocus: () => void;
  openGuide: () => void;
  showToast: (text: string) => void;
}) {
  const sendFeedback = trpc.beta.feedback.useMutation();
  const [task, setTask] = useState("");
  const [blocker, setBlocker] = useState("");
  const [severity, setSeverity] = useState<
    "low" | "medium" | "high" | "critical"
  >("medium");
  const inFlight = useRef(false);
  const [failure, setFailure] = useState("");
  const isDirty = useDirtyNavigationGuard(
    () => Boolean(task || blocker) || severity !== "medium" || inFlight.current,
    "dialog"
  );
  const dismiss = () => {
    if (
      inFlight.current ||
      sendFeedback.isPending ||
      !confirmDirtyExit(isDirty)
    )
      return false;
    close();
    return true;
  };
  return (
    <Modal
      title="How SKY works"
      close={dismiss}
      dismissDisabled={sendFeedback.isPending}
      restoreFocus={restoreFocus}
    >
      <p>
        SKY is a feedback studio for students doing independent or school-based
        research. Publish the part of the work you want help with, then leave
        feedback that names a specific next step.
      </p>
      <div className="sky-activity">
        <div className="sky-activity-row">
          <span className="sky-activity-icon">
            <Gift size={13} />
          </span>
          <span>
            <strong>Custom focus</strong>
            <br />
            <small>
              Save a custom focus and continue manual research while review is
              pending.
            </small>
          </span>
        </div>
        <div className="sky-activity-row">
          <span className="sky-activity-icon">
            <ThumbsUp size={13} />
          </span>
          <span>
            <strong>Useful feedback</strong>
            <br />
            <small>
              Approved feedback appears on the article and earns 3 coins.
            </small>
          </span>
        </div>
      </div>
      <div className="sky-rule" style={{ margin: "18px 0" }} />
      <div className="sky-eyebrow">Beta feedback</div>
      {failure && <p role="alert">{failure}</p>}
      <input
        aria-label="What were you trying to do?"
        disabled={sendFeedback.isPending}
        className="sky-input"
        value={task}
        maxLength={160}
        onChange={event => setTask(event.target.value)}
        placeholder="What were you trying to do?"
      />
      <textarea
        aria-label="What got in the way?"
        disabled={sendFeedback.isPending}
        className="sky-textarea"
        value={blocker}
        maxLength={4000}
        onChange={event => setBlocker(event.target.value)}
        placeholder="What got in the way?"
      />
      <select
        aria-label="Feedback severity"
        disabled={sendFeedback.isPending}
        className="sky-select"
        value={severity}
        onChange={event => setSeverity(event.target.value as typeof severity)}
      >
        <option value="low">Low</option>
        <option value="medium">Medium</option>
        <option value="high">High</option>
        <option value="critical">Critical</option>
      </select>
      <button
        className="sky-primary-btn"
        onClick={() => {
          if (
            inFlight.current ||
            sendFeedback.isPending ||
            !task.trim() ||
            !blocker.trim()
          )
            return;
          inFlight.current = true;
          setFailure("");
          sendFeedback.mutate(
            { task, blocker, severity, followUp: false },
            {
              onSuccess: () => {
                inFlight.current = false;
                showToast("Thanks. Your beta feedback was saved.");
                close();
              },
              onError: error => {
                inFlight.current = false;
                setFailure(
                  storageErrorMessage(error) ??
                    "Beta feedback could not be saved. Your text is retained; retry."
                );
                showToast(
                  storageErrorMessage(error) ??
                    "Beta feedback could not be saved. Retry when connected."
                );
              },
            }
          );
        }}
        disabled={!task.trim() || !blocker.trim() || sendFeedback.isPending}
      >
        Send beta feedback
      </button>
      <div className="sky-modal-actions">
        <button
          className="sky-quiet-btn"
          disabled={sendFeedback.isPending}
          onClick={() => {
            if (dismiss()) openFocus();
          }}
        >
          Set my custom focus
        </button>
        <button
          className="sky-primary-btn"
          disabled={sendFeedback.isPending}
          onClick={() => {
            if (dismiss()) openGuide();
          }}
        >
          Replay full tour <ArrowUpRight size={14} />
        </button>
      </div>
    </Modal>
  );
}

function WelcomeGuide({
  close,
  restoreFocus,
  go,
  onComplete,
}: {
  close: () => void;
  restoreFocus?: HTMLElement | null;
  go: (view: View) => boolean;
  onComplete: () => void;
}) {
  const steps: Array<{
    view: View;
    label: string;
    title: string;
    body: string;
  }> = [
    {
      view: "feed",
      label: "01 / DISCOVER",
      title: "Start in the research feed",
      body: "This is your public research room. Search by idea, focus, or author; sort by newest work or discussion; then open an article to leave feedback that can earn 3 coins.",
    },
    {
      view: "write",
      label: "02 / PUBLISH",
      title: "Write one honest edge",
      body: "Use the composer for a working title, one-line abstract, tags, and research notes. Save a draft for later or publish when your custom focus is set. Publishing costs 1 coin.",
    },
    {
      view: "research",
      label: "03 / FIND SOURCES",
      title: "Use Paper Desk for source work",
      body: "Search ArXiv and PubMed in one place. Open an abstract, save a paper to your library, annotate what matters, and keep working notes beside the reader.",
    },
    {
      view: "concierge",
      label: "04 / THINK",
      title: "Ask the AI Concierge",
      body: "Bring a question, method, or awkward paragraph to the model-backed thinking partner. Review AI consent in Profile first; one credit is used only when a response succeeds.",
    },
    {
      view: "library",
      label: "05 / KEEP THE THREAD",
      title: "Return to My library",
      body: "Your drafts and published articles stay together here. Use it as a working shelf: pick up an unfinished question or revisit the work you have already shared.",
    },
    {
      view: "teams",
      label: "06 / PARTNER",
      title: "Build a research team",
      body: "Invite another SKY student from an article. Accepted requests create a free team page with a shared thread. Team membership is free. Shared AI sending needs everyone’s consent and the sender’s Nebula, Supernova or beta credits. Wisp has zero AI credits.",
    },
    {
      view: "plans",
      label: "07 / CHOOSE YOUR CLOUD",
      title: "Understand Cloud plans",
      body: "Wisp adds publishing runway and a cloud marker. Nebula adds 100 AI credits. Supernova adds 300 AI credits, decorations, founder DM requests, and beta access.",
    },
    {
      view: "shop",
      label: "08 / TOP UP",
      title: "Use the Coin shop",
      body: "Buy one-time coin packs through secure Stripe Checkout when you need more publishing runway. Coins and AI credits are separate balances.",
    },
    {
      view: "profile",
      label: "09 / MAKE IT YOURS",
      title: "Finish your Profile",
      body: "Save a custom focus for human or AI review, edit your name and bio, choose notification settings, give AI-processing consent, manage your cloud plan, and log out.",
    },
  ];
  const [step, setStep] = useState(0);
  const current = steps[step];
  return (
    <Modal title={current.title} close={close} restoreFocus={restoreFocus}>
      <div className="sky-guide-content">
        <div className="sky-eyebrow">SKY Studio / full interface tour</div>
        <div className="sky-guide-progress">
          {steps.map((_, index) => (
            <span key={index} className={index <= step ? "active" : ""} />
          ))}
        </div>
        <div className="sky-guide-label">{current.label}</div>
        <p>{current.body}</p>
        <div className="sky-guide-step">
          <strong>{step + 1}</strong>
          <span>of {steps.length}</span>
        </div>
        <div className="sky-modal-actions">
          <button className="sky-quiet-btn" onClick={close}>
            Skip guide
          </button>
          <div className="sky-guide-nav">
            {step > 0 && (
              <button
                className="sky-quiet-btn"
                onClick={() => setStep(value => value - 1)}
              >
                Back
              </button>
            )}
            <button
              className="sky-primary-btn"
              onClick={() => {
                if (!go(current.view)) return;
                if (step === steps.length - 1) {
                  onComplete();
                  close();
                } else setStep(value => value + 1);
              }}
            >
              {step === steps.length - 1 ? "Enter workspace" : "Next"}{" "}
              <ArrowUpRight size={14} />
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
}

function CheckoutReturnBanner({
  state,
  dismiss,
}: {
  state: "returned" | "cancelled" | "portal";
  dismiss: () => void;
}) {
  const returned = state === "returned";
  return (
    <div className="sky-checkout-banner" role="status">
      <div>
        <strong>
          {state === "portal"
            ? "You are back from subscription management."
            : returned
              ? "You are back from Stripe Checkout."
              : "Stripe Checkout was cancelled."}
        </strong>
        <span>
          {state === "portal"
            ? "Your account is being refreshed. A portal return alone does not confirm a plan change or cancellation."
            : returned
              ? "Your payment is being confirmed securely. Refresh your balances in a moment if the plan or coins do not appear yet."
              : "Checkout did not confirm a payment here. Check purchase history before starting a new purchase; your draft is unchanged."}
        </span>
      </div>
      <button className="sky-quiet-btn" onClick={dismiss}>
        Dismiss
      </button>
    </div>
  );
}

export default function Home() {
  const auth = trpc.auth.me.useQuery();
  const [authorizationState, setAuthorizationState] = useState(
    getClientAuthorization
  );
  const completeOnboarding = trpc.beta.completeOnboarding.useMutation();
  const betaEvent = trpc.beta.event.useMutation();
  const [composerDirty, setComposerDirty] = useState(false);
  const [researchDirty, setResearchDirty] = useState(false);
  const [editorEpoch, setEditorEpoch] = useState(0);
  const notificationsQuery = trpc.notifications.list.useQuery(undefined, {
    enabled: Boolean(auth.data) && !auth.isError && !authorizationState.blocked,
  });
  const markNotificationsRead = trpc.notifications.markRead.useMutation();
  const userQuery = trpc.profile.me.useQuery(undefined, {
    enabled: Boolean(auth.data) && !auth.isError && !authorizationState.blocked,
  });
  // This is tab memory for the already-mounted workspace, not an authorization
  // credential or a query-cache fallback for a different account.
  const retainedUser = useRef<typeof userQuery.data>(undefined);
  if (
    auth.data?.id === userQuery.data?.id &&
    userQuery.data &&
    !auth.isError &&
    !authorizationState.blocked
  )
    retainedUser.current = userQuery.data;
  const user = retainedUser.current;
  const workspaceAccount = useRef(user?.id);
  const accountChanged = Boolean(user && auth.data && user.id !== auth.data.id);
  const sessionBlocked =
    authorizationState.blocked ||
    auth.isError ||
    (!auth.isLoading && !auth.data) ||
    accountChanged;
  useDirtyNavigationGuard(
    () => composerDirty || researchDirty || hasTeamDrafts(user?.id),
    "global"
  );
  useEffect(() => {
    const required = () => {
      blockClientAuthorization("session-expired");
      setAuthorizationState(getClientAuthorization());
    };
    const changed = (event: Event) =>
      setAuthorizationState((event as CustomEvent<AuthorizationState>).detail);
    const beforeAuth = (event: Event) => {
      if (hasUnsavedWork()) event.preventDefault();
    };
    window.addEventListener("sky:auth-required", required);
    window.addEventListener("sky:session-state", changed);
    window.addEventListener("sky:before-auth-navigation", beforeAuth);
    return () => {
      window.removeEventListener("sky:auth-required", required);
      window.removeEventListener("sky:session-state", changed);
      window.removeEventListener("sky:before-auth-navigation", beforeAuth);
    };
  }, []);
  useEffect(() => {
    if (auth.isError) blockClientAuthorization("service-unavailable");
    else if (!auth.isLoading && !auth.data)
      blockClientAuthorization("session-expired");
  }, [auth.isError, auth.isLoading, auth.data]);
  const [discovery, setDiscovery] = useState<DiscoveryState>({
    query: "",
    sort: "newest",
    focus: null,
  });
  const [feedOffset, setFeedOffset] = useState(0);
  const [feedGeneration, setFeedGeneration] = useState(0);
  const [blockedAuthors, setBlockedAuthors] = useState<number[]>([]);
  const feedInput = {
    limit: 30,
    offset: feedOffset,
    search: discovery.query,
    focus: discovery.focus,
    sort: discovery.sort,
  };
  const articlesQuery = trpc.articles.listPage.useQuery(feedInput, {
    enabled: Boolean(auth.data) && !sessionBlocked,
  });
  const feedItems = usePageItems(
    articlesQuery.data?.items,
    feedOffset,
    JSON.stringify([
      auth.data?.id,
      discovery.query,
      discovery.focus,
      discovery.sort,
      feedGeneration,
    ])
  );

  const utils = trpc.useUtils();
  const [checkoutReturn, setCheckoutReturn] = useState<
    "returned" | "cancelled" | "portal" | null
  >(null);
  const [view, setView] = useState<View>("feed");
  const [selectedArticle, setSelectedArticle] = useState<number | null>(null);
  const [draftToEdit, setDraftToEdit] = useState<DraftSeed | null>(null);
  const [focusOpen, setFocusOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [signalsOpen, setSignalsOpen] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [toast, setToast] = useState("");
  const toastTimer = useRef<number | null>(null);
  const toastAlive = useRef(true);
  const notificationTrigger = useRef<HTMLButtonElement>(null);
  const notificationPanel = useRef<HTMLDivElement>(null);
  const notificationClose = useRef<HTMLButtonElement>(null);
  const notificationMarkInFlight = useRef(false);
  const helpTrigger = useRef<HTMLButtonElement>(null);
  const [dialogRestoreFocus, setDialogRestoreFocus] =
    useState<HTMLElement | null>(null);
  const [notificationError, setNotificationError] = useState("");
  const unreadCount =
    notificationsQuery.data?.filter(item => !item.readAt).length || 0;
  const closeSignals = (restore = false) => {
    setSignalsOpen(false);
    const active = document.activeElement;
    if (
      restore &&
      (!active ||
        active === document.body ||
        notificationPanel.current?.contains(active))
    )
      notificationTrigger.current?.focus({ preventScroll: true });
  };
  useEffect(() => {
    toastAlive.current = true;
    return () => {
      toastAlive.current = false;
      if (toastTimer.current !== null) window.clearTimeout(toastTimer.current);
    };
  }, []);
  useEffect(() => {
    if (!signalsOpen) return;
    notificationClose.current?.focus({ preventScroll: true });
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.isComposing) {
        event.preventDefault();
        closeSignals(true);
      }
    };
    const outside = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (
        target &&
        !notificationPanel.current?.contains(target) &&
        !notificationTrigger.current?.contains(target)
      )
        closeSignals();
    };
    window.addEventListener("keydown", key);
    window.addEventListener("pointerdown", outside);
    return () => {
      window.removeEventListener("keydown", key);
      window.removeEventListener("pointerdown", outside);
    };
  }, [signalsOpen]);

  const showToast = (text: string) => {
    if (!toastAlive.current) return;
    setToast(text);
    if (toastTimer.current !== null) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => {
      toastTimer.current = null;
      setToast("");
    }, 3500);
  };
  const refresh = () => {
    utils.auth.me.invalidate();
    utils.profile.me.invalidate();
    utils.articles.list.invalidate();
    utils.articles.listPage.invalidate();
    utils.articles.publishedPage.invalidate();
    utils.articles.feedbackPage.invalidate();
    setFeedOffset(0);
    setFeedGeneration(value => value + 1);
    void utils.articles.draftsPage.invalidate();
    utils.articles.mine.invalidate();
    void utils.profile.purchasesPage.invalidate();
  };
  const pendingReturnSearch = useRef(window.location.search);
  const returnAcknowledged = useRef(false);
  useEffect(() => {
    const hint = readCheckoutReturn(pendingReturnSearch.current);
    const state =
      hint === "success" ? "returned" : hint === "returned" ? "portal" : hint;
    if (
      state &&
      !returnAcknowledged.current &&
      auth.data?.id &&
      !auth.isError
    ) {
      returnAcknowledged.current = true;
      if (state !== "portal")
        acknowledgeCheckoutReturn(pendingReturnSearch.current, auth.data.id);
      setCheckoutReturn(state);
      refresh();
      const cleanUrl = new URL(window.location.href);
      [
        "billing",
        "payment",
        "session_id",
        "product_id",
        "product",
        "productId",
        "amount_cents",
        "amountCents",
      ].forEach(name => cleanUrl.searchParams.delete(name));
      if (cleanUrl.pathname === "/") cleanUrl.pathname = "/dashboard";
      window.history.replaceState(
        {},
        "",
        `${cleanUrl.pathname}${cleanUrl.search}${cleanUrl.hash}`
      );
    }
  }, [auth.data?.id, auth.isError]);
  const checkout = trpc.payments.checkout.useMutation();
  const checkoutInFlight = useRef(false);
  const checkoutAttempts = useRef<Record<string, string>>({});
  const billingPortal = trpc.payments.portal.useMutation();
  const portalInFlight = useRef(false);
  const openBillingPortal = () => {
    if (
      sessionBlocked ||
      getClientAuthorization().blocked ||
      portalInFlight.current ||
      billingPortal.isPending ||
      checkoutInFlight.current
    )
      return;
    portalInFlight.current = true;
    const ownerId = user?.id;
    billingPortal.mutate(
      { origin: window.location.origin },
      {
        onSuccess: result => {
          portalInFlight.current = false;
          if (
            !getClientAuthorization().blocked &&
            getClientAuthorization().userId === ownerId
          )
            window.location.assign(result.url);
        },
        onError: () => {
          portalInFlight.current = false;
          showToast(
            "Subscription management unavailable. Retry when connected."
          );
        },
      }
    );
  };
  const startCheckout = (productId: ProductId) => {
    if (
      sessionBlocked ||
      getClientAuthorization().blocked ||
      !user?.id ||
      checkoutInFlight.current ||
      checkout.isPending ||
      billingPortal.isPending
    )
      return;
    checkoutInFlight.current = true;
    const ownerId = user!.id;
    const key = `user:${ownerId}:product:${productId}`;
    const attemptId = (checkoutAttempts.current[key] ||= getCheckoutAttemptId(
      productId,
      { userId: ownerId }
    ));
    checkout.mutate(
      { productId, origin: window.location.origin, attemptId },
      {
        onSuccess: result => {
          checkoutInFlight.current = false;
          rememberCheckoutSession(
            productId,
            { userId: ownerId },
            attemptId,
            result.sessionId
          );
          if (
            getClientAuthorization().blocked ||
            getClientAuthorization().userId !== ownerId
          )
            return;
          showToast("Opening secure Stripe Checkout…");
          window.location.assign(result.url);
        },
        onError: error => {
          checkoutInFlight.current = false;
          const storageMessage = storageErrorMessage(error);
          if (storageMessage) {
            showToast(storageMessage);
            return;
          }
          if (error.message.includes("SUBSCRIPTION_MANAGEMENT_REQUIRED")) {
            openBillingPortal();
            return;
          }
          showToast(
            "Checkout was not confirmed. Your retry identity is retained; retry when connected."
          );
        },
      }
    );
  };
  const openedFor = useRef<number | null>(null);
  useEffect(() => {
    if (
      !sessionBlocked &&
      userQuery.data?.betaMetricsConsent &&
      openedFor.current !== userQuery.data.id
    ) {
      openedFor.current = userQuery.data.id;
      betaEvent.mutate({ name: "studio_opened" });
    }
  }, [userQuery.data?.id, userQuery.data?.betaMetricsConsent]);
  useEffect(() => {
    if (!user?.id) return;
    workspaceAccount.current = user.id;
    setDraftToEdit(null);
    setComposerDirty(false);
    setResearchDirty(false);
    setEditorEpoch(value => value + 1);
    setSelectedArticle(null);
    setFocusOpen(false);
    setSettingsOpen(false);
    setHelpOpen(false);
    setSignalsOpen(false);
    setView("feed");
    setDiscovery({ query: "", sort: "newest", focus: null });
    setFeedOffset(0);
    setFeedGeneration(value => value + 1);
    setBlockedAuthors([]);
    checkoutAttempts.current = {};
    checkoutInFlight.current = false;
    portalInFlight.current = false;
    try {
      setGuideOpen(
        !user.onboardingCompletedAt &&
          localStorage.getItem(`sky.welcome-guide-seen:${user.id}`) !== "1"
      );
    } catch {
      setGuideOpen(!user.onboardingCompletedAt);
    }
  }, [user?.id]);
  if (auth.isLoading && !user)
    return (
      <div className="sky-loading sky-studio-loading" role="status">
        Loading your studio…
      </div>
    );
  if (auth.isError && !auth.data && !user)
    return (
      <div className="sky-loading sky-studio-loading" role="alert">
        <div>
          <p>
            Your session could not be checked. This does not confirm that you
            are signed out.
          </p>
          <button className="sky-primary-btn" onClick={() => auth.refetch()}>
            Try again
          </button>
        </div>
      </div>
    );
  if (!auth.data && !user) return <Auth />;
  if (userQuery.isLoading && !user)
    return (
      <div className="sky-loading sky-studio-loading" role="status">
        Loading your profile…
      </div>
    );
  if (!user)
    return (
      <div className="sky-loading sky-studio-loading" role="alert">
        <div>
          <p>We could not load your profile.</p>
          <button
            className="sky-primary-btn"
            onClick={() => userQuery.refetch()}
          >
            Try again
          </button>
        </div>
      </div>
    );
  const articles = (feedItems as FeedArticle[]).filter(
    article => !blockedAuthors.includes(article.authorId || 0)
  );
  const goToView = (next: View) => {
    if (next === view && selectedArticle === null) return true;
    if (
      ((view === "write" && next !== "write" && composerDirty) ||
        (view === "research" && next !== "research" && researchDirty) ||
        (view === "teams" && next !== "teams" && hasTeamDrafts(user.id)) ||
        hasWorkspaceDirtyWork()) &&
      !window.confirm(
        "Your latest edits are not saved. Leave without saving? Choose Cancel to save or download a copy first."
      )
    )
      return false;
    setSelectedArticle(null);
    setView(next);
    return true;
  };
  const startNewDraft = () => {
    if (
      ((view === "write" && composerDirty) ||
        (view === "research" && researchDirty) ||
        (view === "teams" && hasTeamDrafts(user.id)) ||
        hasWorkspaceDirtyWork()) &&
      !window.confirm(
        "Start a separate draft? Unsaved changes will be discarded. Cancel to save or download them first."
      )
    )
      return false;
    setDraftToEdit(null);
    setComposerDirty(false);
    setEditorEpoch(value => value + 1);
    setSelectedArticle(null);
    setView("write");
    return true;
  };
  const navigate = (next: View) =>
    next === "write" && view !== "write" ? startNewDraft() : goToView(next);
  const openFocusDialog = () => {
    setDialogRestoreFocus(
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null
    );
    setFocusOpen(true);
  };
  // Keep prior-account selections out of the first accepted-account render.
  const visibleView = workspaceAccount.current === user.id ? view : "feed";
  const visibleArticleId =
    workspaceAccount.current === user.id ? selectedArticle : null;
  const content = visibleArticleId ? (
    <ArticleView
      key={`${user.id}:${visibleArticleId}`}
      articleId={visibleArticleId}
      back={() => {
        if (confirmDirtyExit(hasWorkspaceDirtyWork)) setSelectedArticle(null);
      }}
      showToast={showToast}
      onCommunityChanged={() => {
        setFeedOffset(0);
        setFeedGeneration(value => value + 1);
      }}
      onBlocked={authorId => {
        setBlockedAuthors(current => [...current, authorId]);
        setFeedOffset(0);
        setFeedGeneration(value => value + 1);
      }}
    />
  ) : visibleView === "feed" ? (
    <FeedView
      articles={articles}
      user={user}
      setView={navigate}
      discovery={discovery}
      onDiscoveryChange={next => {
        setDiscovery(next);
        setFeedOffset(0);
      }}
      nextOffset={articlesQuery.data?.nextOffset ?? null}
      paging={articlesQuery.isFetching}
      loadMore={() => {
        if (!articlesQuery.isFetching && articlesQuery.data?.nextOffset != null)
          setFeedOffset(articlesQuery.data.nextOffset);
      }}
      openArticle={article => setSelectedArticle(article.id)}
      openFocus={openFocusDialog}
      focusReady={Boolean(user.focus)}
      loading={articlesQuery.isLoading}
      error={articlesQuery.isError}
      retry={() => {
        void articlesQuery.refetch();
      }}
    />
  ) : visibleView === "write" ? (
    <>
      <button
        className="sky-quiet-btn"
        style={{ marginBottom: 16 }}
        onClick={startNewDraft}
      >
        Start a separate new draft
      </button>
      <ComposerView
        key={`${user.id}:${editorEpoch}`}
        onPublished={refresh}
        onDirtyChange={setComposerDirty}
        onDraftSaved={setDraftToEdit}
        user={user}
        setView={goToView}
        showToast={showToast}
        draft={draftToEdit}
        onDone={() => {
          setDraftToEdit(null);
          setComposerDirty(false);
          setView("feed");
          refresh();
        }}
      />
    </>
  ) : visibleView === "research" ? (
    <ResearchDesk
      key={user.id}
      user={user}
      showToast={showToast}
      onDirtyChange={setResearchDirty}
    />
  ) : visibleView === "concierge" ? (
    <ConciergeView
      key={user.id}
      user={user}
      setView={goToView}
      showToast={showToast}
    />
  ) : visibleView === "library" ? (
    <LibraryView
      key={user.id}
      setView={next => (next === "write" ? startNewDraft() : goToView(next))}
      openDraft={draft => {
        if (!goToView("write")) return;
        setComposerDirty(false);
        setDraftToEdit(draft);
        setEditorEpoch(value => value + 1);
        setView("write");
      }}
      openArticle={id => setSelectedArticle(id)}
    />
  ) : visibleView === "teams" ? (
    <TeamsView
      user={user}
      showToast={showToast}
      authorizationBlocked={sessionBlocked}
    />
  ) : visibleView === "plans" ? (
    <PlansView
      user={user}
      checkout={startCheckout}
      setView={goToView}
      manage={openBillingPortal}
      pending={checkout.isPending || billingPortal.isPending}
    />
  ) : visibleView === "shop" ? (
    <ShopView
      key={user.id}
      user={user}
      checkout={startCheckout}
      showToast={showToast}
      checkoutPending={checkout.isPending}
    />
  ) : (
    <ProfileView
      key={user.id}
      user={user}
      openFocus={openFocusDialog}
      showToast={showToast}
      onUpdated={refresh}
    />
  );
  return (
    <div className="sky-app">
      <Nav view={visibleView} setView={navigate} user={user} />
      <div className="sky-main">
        <Topbar
          view={visibleView}
          setView={next =>
            next === "write" ? startNewDraft() : goToView(next)
          }
          user={user}
          signalsOpen={signalsOpen}
          unreadCount={unreadCount}
          notificationTrigger={notificationTrigger}
          helpTrigger={helpTrigger}
          onNotify={() => setSignalsOpen(value => !value)}
          onSettings={() => {
            setDialogRestoreFocus(
              document.activeElement instanceof HTMLElement
                ? document.activeElement
                : null
            );
            setSettingsOpen(true);
          }}
          onHelp={() => {
            setDialogRestoreFocus(helpTrigger.current);
            setHelpOpen(true);
          }}
        />
        {sessionBlocked && (
          <div className="sky-card pad" role="alert" aria-live="polite">
            <p>
              {accountChanged
                ? "A different account is signed in. Your previous account's unsaved work remains here and cannot be saved to the new account."
                : auth.isError
                  ? "Your session could not be checked. This does not confirm sign-out."
                  : "Your session has expired or was signed out."}{" "}
              Keep this page open; copy or download local work before leaving.
              Account changes and sending are paused.
            </p>
            <button className="sky-quiet-btn" onClick={() => auth.refetch()}>
              Recheck session
            </button>
            {accountChanged && (
              <button
                className="sky-quiet-btn"
                onClick={() => {
                  if (
                    !window.confirm(
                      "Switch accounts and discard this page's unsaved work? Cancel to copy or download it first."
                    )
                  )
                    return;
                  if (auth.data && acceptAccountChange(auth.data.id)) {
                    retainedUser.current = undefined;
                    setAuthorizationState(getClientAuthorization());
                    void userQuery.refetch();
                  }
                }}
              >
                Continue with the signed-in account
              </button>
            )}
            <a
              className="sky-quiet-btn"
              href="/auth"
              target="_blank"
              rel="noopener noreferrer"
            >
              Sign in in another tab
            </a>
          </div>
        )}
        {userQuery.isError && (
          <p className="sky-card pad" role="alert">
            Profile refresh failed. Showing the last loaded profile.{" "}
            <button
              className="sky-quiet-btn"
              onClick={() => userQuery.refetch()}
            >
              Retry
            </button>
          </p>
        )}
        {checkoutReturn && (
          <CheckoutReturnBanner
            state={checkoutReturn}
            dismiss={() => setCheckoutReturn(null)}
          />
        )}
        {signalsOpen && (
          <div
            className="sky-popover"
            id="sky-notifications"
            ref={notificationPanel}
            role="region"
            aria-label="Recent signals"
            onKeyDown={event => {
              if (event.key === "Escape" && !event.nativeEvent?.isComposing) {
                event.preventDefault();
                event.stopPropagation();
                closeSignals(true);
              }
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between" }}>
              <strong>Recent signals</strong>
              <button
                ref={notificationClose}
                className="sky-text-button"
                onClick={() => closeSignals(true)}
              >
                Close notifications
              </button>
              <button
                className="sky-text-button"
                disabled={
                  markNotificationsRead.isPending ||
                  notificationsQuery.isFetching ||
                  !notificationsQuery.data ||
                  !unreadCount
                }
                onClick={() => {
                  if (
                    notificationMarkInFlight.current ||
                    markNotificationsRead.isPending ||
                    !notificationsQuery.data ||
                    !unreadCount
                  )
                    return;
                  notificationMarkInFlight.current = true;
                  setNotificationError("");
                  markNotificationsRead.mutate(undefined, {
                    onSuccess: () => {
                      notificationMarkInFlight.current = false;
                      void notificationsQuery.refetch();
                      showToast("All notifications marked read.");
                    },
                    onError: () => {
                      notificationMarkInFlight.current = false;
                      setNotificationError(
                        "Notifications could not be marked read. Retry."
                      );
                      showToast(
                        "Notifications could not be marked read. Retry."
                      );
                    },
                  });
                }}
              >
                {markNotificationsRead.isPending ? "Marking…" : "Mark all read"}
              </button>
            </div>
            {notificationError && <p role="alert">{notificationError}</p>}
            {user.notificationsEnabled ? (
              <>
                {notificationsQuery.isLoading && (
                  <p role="status">Loading notifications…</p>
                )}
                {notificationsQuery.isError && (
                  <p role="alert">
                    Notifications could not be loaded. Last loaded signals are
                    retained.{" "}
                    <button
                      className="sky-quiet-btn"
                      onClick={() => notificationsQuery.refetch()}
                    >
                      Retry
                    </button>
                  </p>
                )}
                {notificationsQuery.data?.length ? (
                  <ul style={{ listStyle: "none", padding: 0 }}>
                    {[...notificationsQuery.data]
                      .sort(
                        (a, b) =>
                          Number(Boolean(a.readAt)) - Number(Boolean(b.readAt))
                      )
                      .map(item => (
                        <li key={item.id} className="sky-activity-row">
                          <span>
                            <strong>{item.title}</strong>
                            <br />
                            <small>{item.body}</small>
                            <br />
                            <small>{item.readAt ? "Read" : "Unread"}</small>
                          </span>
                        </li>
                      ))}
                  </ul>
                ) : !notificationsQuery.isLoading &&
                  !notificationsQuery.isError &&
                  notificationsQuery.data ? (
                  <p>No new signals yet.</p>
                ) : null}
              </>
            ) : (
              <p>Notifications are paused in settings.</p>
            )}
            <button
              className="sky-quiet-btn"
              onClick={() => {
                if (goToView("profile")) closeSignals();
              }}
            >
              Open profile settings
            </button>
          </div>
        )}
        <div className="sky-content">{content}</div>
      </div>
      {focusOpen && (
        <FocusModal
          restoreFocus={dialogRestoreFocus}
          close={() => setFocusOpen(false)}
          currentFocus={user.focus}
          onSaved={refresh}
          showToast={showToast}
        />
      )}
      {settingsOpen && (
        <SettingsPanel
          restoreFocus={dialogRestoreFocus}
          close={() => setSettingsOpen(false)}
          user={user}
          onUpdated={refresh}
          showToast={showToast}
        />
      )}
      {helpOpen && (
        <HelpPanel
          restoreFocus={dialogRestoreFocus}
          close={() => setHelpOpen(false)}
          openFocus={() => setFocusOpen(true)}
          openGuide={() => setGuideOpen(true)}
          showToast={showToast}
        />
      )}
      {guideOpen && (
        <WelcomeGuide
          restoreFocus={dialogRestoreFocus}
          close={() => {
            try {
              localStorage.setItem(`sky.welcome-guide-seen:${user.id}`, "1");
            } catch {}
            setGuideOpen(false);
          }}
          go={goToView}
          onComplete={() =>
            completeOnboarding.mutate(undefined, {
              onSuccess: refresh,
              onError: () =>
                showToast(
                  "Tour complete on this device. The server could not record completion; retry from Help."
                ),
            })
          }
        />
      )}
      {toast && (
        <div className="sky-toast" role="status">
          {toast}
        </div>
      )}
    </div>
  );
}
