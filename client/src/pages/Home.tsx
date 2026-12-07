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
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useTheme } from "@/contexts/ThemeContext";
import { trpc } from "@/lib/trpc";
import { formatAiError } from "@/lib/aiErrors";
import {
  broadcastLogout,
  clearCheckoutAttempt,
  clearCheckoutAttempts,
  getCheckoutAttemptId,
} from "@/lib/authSession";
import { SKY_LIMITS } from "@shared/validation";
import Auth from "./Auth";
import ResearchDesk from "./ResearchDesk";
import TeamsView from "./Teams";
import BetaDialog from "@/components/BetaDialog";
import ComposerWorkspace from "@/components/ComposerWorkspace";
import FeedbackReviewPanel from "@/components/FeedbackReviewPanel";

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
  | "coin10"
  | "coin30"
  | "coin75"
  | "wisp"
  | "nebula"
  | "supernova";
type PlanId = "free" | "wisp" | "nebula" | "supernova";
type FeedbackItem = {
  id: number;
  author: string;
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
};
type ArticleDetail = Omit<FeedArticle, "feedback"> & {
  feedback: FeedbackItem[];
};
type DraftSeed = {
  id?: number;
  clientDraftId?: string | null;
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
}: {
  view: View;
  setView: (view: View) => void;
  user: any;
  onNotify: () => void;
  onSettings: () => void;
  onHelp: () => void;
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
          aria-label="Notifications"
          onClick={onNotify}
        >
          <Bell size={16} />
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
}: {
  title: string;
  children: ReactNode;
  close: () => void;
}) {
  return (
    <BetaDialog title={title} onClose={close}>
      {children}
    </BetaDialog>
  );
}

function FocusModal({
  close,
  currentFocus,
  onSaved,
  showToast,
}: {
  close: () => void;
  currentFocus?: string | null;
  onSaved: () => void;
  showToast: (text: string) => void;
}) {
  const [focus, setFocus] = useState(currentFocus || "");
  const [manual, setManual] = useState(true);
  const validate = trpc.focus.validate.useMutation();
  const submit = () =>
    validate.mutate(
      { focus, mode: manual ? "manual" : "auto" },
      {
        onSuccess: result => {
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
        onError: () =>
          showToast(
            "Focus could not be saved. Your text is still here; retry."
          ),
      }
    );
  return (
    <Modal title="Name the field you keep returning to." close={close}>
      <p>
        Type your own research area. Human review is available without AI. If
        you choose Qwen, your focus is sent only with AI consent; a service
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
        onChange={event => setFocus(event.target.value)}
        placeholder="e.g. low-cost robotics for classrooms"
      />
      <label className="sky-toggle">
        <input
          type="checkbox"
          checked={manual}
          onChange={event => setManual(event.target.checked)}
        />{" "}
        Use human review, without AI processing
      </label>
      <p className="sky-muted">
        Your initial 10 coins come from signup. Focus review does not award
        extra coins.
      </p>
      <div className="sky-modal-actions">
        <button className="sky-quiet-btn" onClick={close}>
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
}) {
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState("newest");
  const focusTags = Array.from(
    new Set(articles.map(article => article.focus))
  ).slice(0, 7);
  const [focus, setFocus] = useState("All work");
  const filtered = useMemo(() => {
    const results = articles.filter(
      article =>
        (focus === "All work" || article.focus === focus) &&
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
  }, [articles, focus, query, sort]);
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
              : "Save your own focus, with human review or consent-based Qwen review. Your initial 10 signup coins are already included."}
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
                aria-pressed={focus === "All work"}
                className={`sky-chip ${focus === "All work" ? "active" : ""}`}
                onClick={() => setFocus("All work")}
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
                onKeyDown={event =>
                  (event.key === "Enter" || event.key === " ") &&
                  openArticle(article)
                }
              >
                <div className="sky-article-top">
                  <div>
                    <Badge tone="dark">{article.focus}</Badge>
                    <h3>{article.title}</h3>
                  </div>
                  <span className="sky-chip">Research in progress</span>
                </div>
                <p className="sky-article-excerpt">{article.excerpt}</p>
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
                <span>articles shared</span>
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
  const history = trpc.concierge.history.useQuery();
  const utils = trpc.useUtils();
  const send = trpc.concierge.send.useMutation();
  const [input, setInput] = useState("");
  const [creditsLeft, setCreditsLeft] = useState<number>(
    user?.aiCredits ?? defaultAiCredits(user?.planTier)
  );
  const messages = history.data || [];
  useEffect(() => {
    setCreditsLeft(user?.aiCredits ?? defaultAiCredits(user?.planTier));
  }, [user?.aiCredits, user?.planTier]);
  const ask = (prompt = input) => {
    if (!prompt.trim()) return;
    if (creditsLeft === 0) {
      showToast(formatAiError("AI_CREDITS_EXHAUSTED:next monthly reset"));
      return;
    }
    send.mutate(
      { prompt },
      {
        onSuccess: result => {
          setInput("");
          setCreditsLeft(result.creditsRemaining);
          utils.concierge.history.invalidate();
          utils.profile.me.invalidate();
        },
        onError: error => {
          if (error.message.includes("AI_CREDITS_EXHAUSTED")) setCreditsLeft(0);
          showToast(formatAiError(error.message));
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
            Ask about your own question, evidence or method. Qwen availability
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
                One credit is used only when the Concierge returns a response.
                Wisp: none · Nebula: 100/month · Supernova: 300/month.
              </span>
            </div>
          </div>
          <div className="sky-ai-thread">
            {!messages.length && (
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
          <div className="sky-ai-input-row">
            <input
              aria-label="Ask the Concierge"
              className="sky-input"
              value={input}
              onChange={event => setInput(event.target.value)}
              onKeyDown={event => event.key === "Enter" && ask()}
              placeholder="Ask about your question, method, or draft..."
            />
            <button
              className="sky-primary-btn"
              onClick={() => ask()}
              disabled={
                send.isPending ||
                !user?.aiProcessingConsent ||
                creditsLeft === 0
              }
              aria-label="Send message"
            >
              {send.isPending ? "Thinking…" : <Send size={15} />}
            </button>
          </div>
        </section>
        <aside className="sky-card pad">
          <div className="sky-eyebrow">Shortcuts</div>
          <h3 className="sky-card-title" style={{ marginBottom: 13 }}>
            What do you need?
          </h3>
          <div className="sky-prompt-list">
            <button
              className="sky-prompt-button"
              disabled={!user?.aiProcessingConsent || creditsLeft === 0}
              onClick={() =>
                ask(
                  "Ask me clarifying questions about my own research question. Do not invent a topic for me."
                )
              }
            >
              <Lightbulb size={14} /> Clarify my question
            </button>
            <button
              className="sky-prompt-button"
              disabled={!user?.aiProcessingConsent || creditsLeft === 0}
              onClick={() =>
                ask("Give me feedback on the weak point in my current method.")
              }
            >
              <ThumbsUp size={14} /> Stress-test my method
            </button>
            <button
              className="sky-prompt-button"
              disabled={!user?.aiProcessingConsent || creditsLeft === 0}
              onClick={() =>
                ask(
                  "Explain how I can check whether feedback is specific, respectful and actionable. Do not write the comment for me."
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
}: {
  articleId: number;
  back: () => void;
  showToast: (text: string) => void;
}) {
  const self = trpc.auth.me.useQuery();
  const query = trpc.articles.byId.useQuery({ id: articleId });
  const submit = trpc.feedback.submit.useMutation();
  const partnership = trpc.partnerships.request.useMutation();
  const report = trpc.moderation.report.useMutation();
  const block = trpc.moderation.block.useMutation();
  const exportArticle = trpc.articles.exportMarkdown.useQuery(
    { id: articleId },
    { enabled: false }
  );
  const utils = trpc.useUtils();
  const [comment, setComment] = useState("");
  if (query.isLoading)
    return (
      <div className="sky-card sky-empty" role="status">
        Loading article…
      </div>
    );
  if (query.isError && !query.data)
    return (
      <div className="sky-card sky-empty" role="alert">
        The article could not be loaded.{" "}
        <button className="sky-quiet-btn" onClick={() => query.refetch()}>
          Try again
        </button>
      </div>
    );
  if (!query.data)
    return (
      <div className="sky-card sky-empty">
        This article is no longer available.
      </div>
    );
  const article = query.data as ArticleDetail;
  const send = () => {
    if (comment.trim().length < 20) {
      showToast(
        "Write at least 20 characters so the author has something specific to use."
      );
      return;
    }
    submit.mutate(
      { articleId, body: comment },
      {
        onSuccess: result => {
          setComment("");
          utils.articles.byId.invalidate({ id: articleId });
          utils.profile.me.invalidate();
          utils.feedback.mine.invalidate();
          showToast(
            result.status === "approved"
              ? "Feedback approved · +3 coins awarded once"
              : result.status === "pending"
                ? "Feedback saved for human review. No coins yet; track the decision in Profile."
                : `Feedback not approved: ${result.reason}`
          );
        },
        onError: error => showToast(error.message),
      }
    );
  };
  const downloadMarkdown = async () => {
    const result = await exportArticle.refetch();
    if (result.data) {
      const blob = new Blob([result.data], { type: "text/markdown" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `${article.title.toLowerCase().replace(/[^a-z0-9]+/g, "-") || "article"}.md`;
      link.click();
      URL.revokeObjectURL(url);
    }
  };
  const requestTeam = () =>
    partnership.mutate(
      { recipientId: article.authorId || 0, articleId },
      {
        onSuccess: () =>
          showToast(`Partnership request sent to ${article.author}.`),
        onError: error =>
          showToast(
            error.message.includes("LIMIT")
              ? "You have reached your partnership limit for this plan."
              : error.message.includes("EXISTS")
                ? "A partnership is already active or pending."
                : error.message
          ),
      }
    );
  return (
    <>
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
          {self.data?.id === article.authorId &&
            article.authorId !== self.data?.id && (
              <button className="sky-quiet-btn" onClick={downloadMarkdown}>
                Export Markdown
              </button>
            )}
          <button
            className="sky-quiet-btn"
            onClick={() =>
              report.mutate(
                {
                  targetType: "article",
                  targetId: articleId,
                  reason: "community report",
                },
                {
                  onSuccess: () =>
                    showToast("Report received by the moderation team."),
                }
              )
            }
          >
            Report
          </button>
          {article.authorId && article.authorId !== self.data?.id && (
            <button
              className="sky-quiet-btn"
              onClick={() =>
                block.mutate(
                  { userId: article.authorId! },
                  {
                    onSuccess: () => {
                      showToast(
                        "Author blocked. New contact and team access are restricted in both directions."
                      );
                      back();
                    },
                  }
                )
              }
            >
              Block author
            </button>
          )}
        </div>
        <button className="sky-back" onClick={back}>
          <ArrowLeft size={13} /> Back to research feed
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
      </div>
      <div className="sky-detail-body">
        <article className="sky-card sky-prose">
          <p>
            <strong>Abstract.</strong> {article.excerpt}
          </p>
          <h2>Research notes</h2>
          <p>{article.body}</p>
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
              onChange={event => setComment(event.target.value)}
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
                name a specific observation, explain why it matters, suggest one
                testable next step, and stay respectful. AI review requires both
                writers’ consent; otherwise a human reviews it.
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
        </article>
        <aside className="sky-dashboard-rail">
          <div className="sky-card sky-rail-card">
            <div className="sky-card-header">
              <h3 className="sky-card-title">Approved feedback</h3>
              <Badge tone="mint">
                <Check size={11} /> {article.feedback.length}
              </Badge>
            </div>
            <div className="sky-feedback-list">
              {article.feedback.map(item => (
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
                  <small className="sky-muted">{item.aiReason}</small>
                </div>
              ))}
            </div>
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
  const drafts = trpc.articles.drafts.useQuery();
  const mine = trpc.articles.mine.useQuery();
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
              <Badge>{drafts.data?.length || 0}</Badge>
            </div>
            {drafts.data?.length ? (
              <div className="sky-article-list">
                {drafts.data.map(draft => (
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
            ) : (
              <div className="sky-empty">
                No drafts yet. Give the first rough idea a place to land.
              </div>
            )}
          </div>
          <div className="sky-card pad" style={{ marginTop: 15 }}>
            <div className="sky-card-header">
              <h3 className="sky-card-title">Published by you</h3>
              <Badge tone="mint">
                {mine.data?.filter(item => item.status === "published")
                  .length || 0}
              </Badge>
            </div>
            {mine.data
              ?.filter(item => item.status === "published")
              .map(item => (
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
}: {
  user: any;
  checkout: (product: ProductId) => void;
  setView: (view: View) => void;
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
              onClick={() => checkout(plan.id)}
            >
              {current === plan.id
                ? "Manage this plan"
                : `Choose ${plan.label}`}{" "}
              <ArrowUpRight size={14} />
            </button>
            <small className="sky-renewal-note">
              Monthly recurring subscription. Renews automatically until
              cancelled; cancel in Stripe’s billing portal and access continues
              through the current paid period.
            </small>
          </section>
        ))}
      </div>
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
}: {
  checkout: (product: ProductId) => void;
  user: any;
}) {
  const purchases = trpc.profile.purchases.useQuery();
  const donation = trpc.payments.donation.useMutation();
  const donationInFlight = useRef(false);
  const [amount, setAmount] = useState("5");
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
    if (donationInFlight.current) return;
    const cents = Math.round(Number(amount) * 100);
    if (!Number.isFinite(cents) || cents < 100) return;
    donationInFlight.current = true;
    const attemptId = crypto.randomUUID();
    donation.mutate(
      { amountCents: cents, origin: window.location.origin, attemptId },
      {
        onSuccess: result => window.location.assign(result.url),
        onError: () => {
          donationInFlight.current = false;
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
              onClick={() => checkout(pack.id)}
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
              step="1"
              value={amount}
              onChange={event => setAmount(event.target.value)}
            />
          </div>
          <button
            className="sky-primary-btn"
            style={{ marginTop: 16 }}
            onClick={donate}
            disabled={donation.isPending || Number(amount) < 1}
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
          <Badge>{purchases.data?.length || 0}</Badge>
        </div>
        {purchases.data?.length ? (
          <div className="sky-activity">
            {purchases.data.map(item => (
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
                    {item.status} · {formatDate(item.createdAt)} · USD $
                    {(item.amountCents / 100).toFixed(2)}
                  </small>
                </span>
              </div>
            ))}
          </div>
        ) : (
          <div className="sky-empty">No purchases yet.</div>
        )}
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
  const deleteAccount = trpc.profile.delete.useMutation();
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
  const [profileDecoration, setProfileDecoration] = useState(
    user?.profileDecoration || "cloud"
  );
  const [profileAccent, setProfileAccent] = useState(
    user?.profileAccent || "sky"
  );
  const save = () => {
    if (!name.trim()) {
      showToast("Add a display name before saving.");
      return;
    }
    update.mutate(
      {
        name: name.trim(),
        profileBio: bio,
        notificationsEnabled: notifications,
        aiProcessingConsent: aiConsent,
        betaMetricsConsent: metricsConsent,
        ...(user?.planTier === "supernova"
          ? { profileDecoration, profileAccent }
          : {}),
      },
      {
        onSuccess: () => {
          showToast("Profile saved");
          onUpdated();
        },
        onError: error => showToast(error.message),
      }
    );
  };
  const downloadProfile = async () => {
    const result = await exportProfile.refetch();
    if (result.data) {
      const blob = new Blob([JSON.stringify(result.data, null, 2)], {
        type: "application/json",
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "sky-studio-profile-export.json";
      link.click();
      URL.revokeObjectURL(url);
    }
  };
  const openPortal = () =>
    portal.mutate(
      { origin: window.location.origin },
      {
        onSuccess: result => window.location.assign(result.url),
        onError: error =>
          showToast(`Billing portal unavailable: ${error.message}`),
      }
    );
  return (
    <>
      <div className="sky-view-heading">
        <div>
          <div className="sky-eyebrow">Your research identity</div>
          <h1 className="sky-view-title">A profile that shows the work.</h1>
        </div>
        <div className="sky-heading-actions">
          <button className="sky-quiet-btn" onClick={openFocus}>
            Edit custom focus
          </button>
          <button className="sky-quiet-btn" onClick={downloadProfile}>
            Export my data
          </button>
          <button
            className="sky-quiet-btn"
            onClick={() =>
              revokeSessions.mutate(undefined, {
                onSuccess: () => {
                  broadcastLogout();
                  window.location.assign("/auth");
                },
              })
            }
          >
            Sign out all sessions
          </button>
          {user?.premium && (
            <button
              className="sky-quiet-btn"
              onClick={openPortal}
              disabled={portal.isPending}
            >
              {portal.isPending
                ? "Opening billing…"
                : "Manage / cancel cloud plan"}
            </button>
          )}
          <button
            className="sky-quiet-btn"
            disabled={logout.isPending}
            onClick={() =>
              logout.mutate(undefined, {
                onSuccess: () => {
                  broadcastLogout();
                  window.location.assign("/auth");
                },
                onError: error => showToast(`Logout failed: ${error.message}`),
              })
            }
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
              {decorationMark(user?.profileDecoration, user?.profileAccent)}{" "}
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
        <div className="sky-form">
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
              onChange={event => setName(event.target.value)}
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
              onChange={event => setBio(event.target.value)}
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
              onChange={event => setNotifications(event.target.checked)}
            />{" "}
            In-app notifications about feedback
          </label>
          <label className="sky-toggle">
            <input
              type="checkbox"
              checked={aiConsent}
              onChange={event => setAiConsent(event.target.checked)}
            />{" "}
            Allow SKY to send my focus, prompts, selected paper context,
            published article context and feedback to the configured Qwen
            service, including shared team history when all participants consent
          </label>
          <p className="sky-muted">
            AI output can be inaccurate and is not legal, medical, financial, or
            other professional advice. SKY does not currently train models on
            your content. The Qwen host operator’s data handling must be
            verified before release. Consent can be withdrawn here.
          </p>
          <label className="sky-toggle">
            <input
              type="checkbox"
              checked={metricsConsent}
              onChange={event => setMetricsConsent(event.target.checked)}
            />{" "}
            Share limited beta activity events with SKY’s owner, such as draft
            saved or onboarding completed. No research text is included; events
            are account-linked, not anonymous.
          </label>
          {user?.planTier === "supernova" && (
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
                    onChange={event => setProfileDecoration(event.target.value)}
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
                    onChange={event => setProfileAccent(event.target.value)}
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
            disabled={update.isPending}
          >
            {update.isPending ? "Saving…" : "Save profile"}
          </button>
        </div>
      </div>
      <FeedbackReviewPanel showToast={showToast} />
      <section className="sky-card pad" style={{ marginTop: 16 }}>
        <h2 className="sky-card-title">Close your account</h2>
        <p>
          Export your data first. Closing removes your private drafts, source
          notes and personal conversations and retires your profile. Shared work
          and teammate contributions remain; consumed invites cannot be reused.
          Limited financial/safety records may be retained. This cannot be
          undone from the interface.
        </p>
        <label className="sky-label" htmlFor="delete-confirmation">
          Type DELETE MY ACCOUNT
        </label>
        <input
          id="delete-confirmation"
          className="sky-input"
          value={deleteConfirmation}
          onChange={event => setDeleteConfirmation(event.target.value)}
        />
        <button
          className="sky-quiet-btn"
          disabled={
            deleteAccount.isPending ||
            deleteConfirmation !== "DELETE MY ACCOUNT"
          }
          onClick={() => {
            if (
              window.confirm(
                "Close your SKY account and remove private data? Shared teammate work and limited retained records remain."
              )
            )
              deleteAccount.mutate(
                { confirmation: "DELETE MY ACCOUNT" },
                {
                  onSuccess: () => {
                    broadcastLogout();
                    window.location.assign("/auth");
                  },
                  onError: () =>
                    showToast(
                      "Account closure failed. No completion is confirmed; retry or contact the beta owner."
                    ),
                }
              );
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
  user,
  onUpdated,
  showToast,
}: {
  close: () => void;
  user: any;
  onUpdated: () => void;
  showToast: (text: string) => void;
}) {
  const update = trpc.profile.update.useMutation();
  const [enabled, setEnabled] = useState(user?.notificationsEnabled ?? true);
  const save = () =>
    update.mutate(
      { notificationsEnabled: enabled },
      {
        onSuccess: () => {
          showToast("Settings saved");
          onUpdated();
          close();
        },
      }
    );
  return (
    <Modal title="Workspace settings" close={close}>
      <p>Choose how SKY keeps you aware of feedback and Concierge activity.</p>
      <label className="sky-toggle">
        <input
          type="checkbox"
          checked={enabled}
          onChange={event => setEnabled(event.target.checked)}
        />{" "}
        Show feedback and Concierge notifications
      </label>
      <button className="sky-primary-btn" onClick={save}>
        Save settings
      </button>
    </Modal>
  );
}

function HelpPanel({
  close,
  openFocus,
  openGuide,
  showToast,
}: {
  close: () => void;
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
  return (
    <Modal title="How SKY works" close={close}>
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
      <input
        aria-label="What were you trying to do?"
        className="sky-input"
        value={task}
        onChange={event => setTask(event.target.value)}
        placeholder="What were you trying to do?"
      />
      <textarea
        aria-label="What got in the way?"
        className="sky-textarea"
        value={blocker}
        onChange={event => setBlocker(event.target.value)}
        placeholder="What got in the way?"
      />
      <select
        aria-label="Feedback severity"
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
        onClick={() =>
          sendFeedback.mutate(
            { task, blocker, severity, followUp: false },
            {
              onSuccess: () => {
                showToast("Thanks. Your beta feedback was saved.");
                close();
              },
            }
          )
        }
        disabled={!task.trim() || !blocker.trim() || sendFeedback.isPending}
      >
        Send beta feedback
      </button>
      <div className="sky-modal-actions">
        <button
          className="sky-quiet-btn"
          onClick={() => {
            close();
            openFocus();
          }}
        >
          Set my custom focus
        </button>
        <button
          className="sky-primary-btn"
          onClick={() => {
            close();
            openGuide();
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
  go,
  onComplete,
}: {
  close: () => void;
  go: (view: View) => void;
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
    <Modal title={current.title} close={close}>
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
                go(current.view);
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
  state: "returned" | "cancelled";
  dismiss: () => void;
}) {
  const returned = state === "returned";
  return (
    <div className="sky-checkout-banner" role="status">
      <div>
        <strong>
          {returned
            ? "You are back from Stripe Checkout."
            : "Stripe Checkout was cancelled."}
        </strong>
        <span>
          {returned
            ? "Your payment is being confirmed securely. Refresh your balances in a moment if the plan or coins do not appear yet."
            : "No charge was completed. Your draft and account are unchanged."}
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
  const completeOnboarding = trpc.beta.completeOnboarding.useMutation();
  const betaEvent = trpc.beta.event.useMutation();
  const [composerDirty, setComposerDirty] = useState(false);
  const [researchDirty, setResearchDirty] = useState(false);
  const [editorEpoch, setEditorEpoch] = useState(0);
  const notificationsQuery = trpc.notifications.list.useQuery(undefined, {
    enabled: Boolean(auth.data),
  });
  const markNotificationsRead = trpc.notifications.markRead.useMutation();
  const userQuery = trpc.profile.me.useQuery(undefined, {
    enabled: Boolean(auth.data),
  });
  const articlesQuery = trpc.articles.list.useQuery(undefined, {
    enabled: Boolean(auth.data),
  });
  const utils = trpc.useUtils();
  const [checkoutReturn, setCheckoutReturn] = useState<
    "returned" | "cancelled" | null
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
  const showToast = (text: string) => {
    setToast(text);
    window.setTimeout(() => setToast(""), 3500);
  };
  const refresh = () => {
    utils.auth.me.invalidate();
    utils.profile.me.invalidate();
    utils.articles.list.invalidate();
    utils.articles.drafts.invalidate();
    utils.articles.mine.invalidate();
    utils.profile.purchases.invalidate();
  };
  useEffect(() => {
    const billing = new URLSearchParams(window.location.search).get("billing");
    if (billing === "returned" || billing === "cancelled") {
      clearCheckoutAttempts();
      setCheckoutReturn(billing);
      const cleanUrl = new URL(window.location.href);
      cleanUrl.searchParams.delete("billing");
      window.history.replaceState(
        {},
        "",
        `${cleanUrl.pathname}${cleanUrl.search}${cleanUrl.hash}`
      );
    }
  }, []);
  const checkout = trpc.payments.checkout.useMutation();
  const checkoutInFlight = useRef(false);
  const startCheckout = (productId: ProductId) => {
    if (checkoutInFlight.current) return;
    checkoutInFlight.current = true;
    const attemptId = getCheckoutAttemptId(productId);
    checkout.mutate(
      { productId, origin: window.location.origin, attemptId },
      {
        onSuccess: result => {
          showToast("Opening secure Stripe Checkout…");
          window.location.assign(result.url);
        },
        onError: error => {
          checkoutInFlight.current = false;
          clearCheckoutAttempt(productId);
          showToast(`Checkout unavailable: ${error.message}`);
        },
      }
    );
  };
  const openedFor = useRef<number | null>(null);
  useEffect(() => {
    if (
      userQuery.data?.betaMetricsConsent &&
      openedFor.current !== userQuery.data.id
    ) {
      openedFor.current = userQuery.data.id;
      betaEvent.mutate({ name: "studio_opened" });
    }
  }, [userQuery.data?.id, userQuery.data?.betaMetricsConsent]);
  useEffect(() => {
    if (!userQuery.data?.id) return;
    setDraftToEdit(null);
    setComposerDirty(false);
    setResearchDirty(false);
    setEditorEpoch(value => value + 1);
    setSelectedArticle(null);
    setView("feed");
    try {
      setGuideOpen(
        !userQuery.data.onboardingCompletedAt &&
          localStorage.getItem(
            `sky.welcome-guide-seen:${userQuery.data.id}`
          ) !== "1"
      );
    } catch {
      setGuideOpen(!userQuery.data.onboardingCompletedAt);
    }
  }, [userQuery.data?.id]);
  if (auth.isLoading)
    return (
      <div className="sky-loading sky-studio-loading" role="status">
        Loading your studio…
      </div>
    );
  if (!auth.data) return <Auth />;
  if (userQuery.isLoading)
    return (
      <div className="sky-loading sky-studio-loading" role="status">
        Loading your profile…
      </div>
    );
  if (userQuery.isError || !userQuery.data)
    return (
      <div className="sky-loading sky-studio-loading">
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
  const user = userQuery.data;
  const articles = (articlesQuery.data || []) as FeedArticle[];
  const goToView = (next: View) => {
    if (
      ((view === "write" && next !== "write" && composerDirty) ||
        (view === "research" && next !== "research" && researchDirty)) &&
      !window.confirm(
        "Your latest edits are not saved. Leave without saving? Choose Cancel to save or download a copy first."
      )
    )
      return;
    setSelectedArticle(null);
    setView(next);
  };
  const content = selectedArticle ? (
    <ArticleView
      articleId={selectedArticle}
      back={() => setSelectedArticle(null)}
      showToast={showToast}
    />
  ) : view === "feed" ? (
    <FeedView
      articles={articles}
      user={user}
      setView={goToView}
      openArticle={article => setSelectedArticle(article.id)}
      openFocus={() => setFocusOpen(true)}
      focusReady={Boolean(user.focus)}
      loading={articlesQuery.isLoading}
      error={articlesQuery.isError}
      retry={() => {
        void articlesQuery.refetch();
      }}
    />
  ) : view === "write" ? (
    <>
      <button
        className="sky-quiet-btn"
        style={{ marginBottom: 16 }}
        onClick={() => {
          if (
            composerDirty &&
            !window.confirm(
              "Start a separate draft? Unsaved changes in this editor will be discarded. Cancel to save or download them first."
            )
          )
            return;
          setDraftToEdit(null);
          setComposerDirty(false);
          setEditorEpoch(value => value + 1);
        }}
      >
        Start a separate new draft
      </button>
      <ComposerView
        key={editorEpoch}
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
  ) : view === "research" ? (
    <ResearchDesk
      user={user}
      showToast={showToast}
      onDirtyChange={setResearchDirty}
    />
  ) : view === "concierge" ? (
    <ConciergeView user={user} setView={goToView} showToast={showToast} />
  ) : view === "library" ? (
    <LibraryView
      setView={goToView}
      openDraft={draft => {
        setDraftToEdit(draft);
        setEditorEpoch(value => value + 1);
        setView("write");
      }}
      openArticle={id => setSelectedArticle(id)}
    />
  ) : view === "teams" ? (
    <TeamsView user={user} showToast={showToast} />
  ) : view === "plans" ? (
    <PlansView user={user} checkout={startCheckout} setView={goToView} />
  ) : view === "shop" ? (
    <ShopView user={user} checkout={startCheckout} />
  ) : (
    <ProfileView
      user={user}
      openFocus={() => setFocusOpen(true)}
      showToast={showToast}
      onUpdated={refresh}
    />
  );
  return (
    <div className="sky-app">
      <Nav view={view} setView={goToView} user={user} />
      <div className="sky-main">
        <Topbar
          view={view}
          setView={goToView}
          user={user}
          onNotify={() => setSignalsOpen(value => !value)}
          onSettings={() => setSettingsOpen(true)}
          onHelp={() => setHelpOpen(true)}
        />
        {checkoutReturn && (
          <CheckoutReturnBanner
            state={checkoutReturn}
            dismiss={() => setCheckoutReturn(null)}
          />
        )}
        {signalsOpen && (
          <div className="sky-popover">
            <div style={{ display: "flex", justifyContent: "space-between" }}>
              <strong>Recent signals</strong>
              <button
                className="sky-text-button"
                onClick={() =>
                  markNotificationsRead.mutate(undefined, {
                    onSuccess: () => notificationsQuery.refetch(),
                    onError: () =>
                      showToast(
                        "Notifications could not be marked read. Retry."
                      ),
                  })
                }
              >
                Mark read
              </button>
            </div>
            {user.notificationsEnabled ? (
              notificationsQuery.data?.length ? (
                notificationsQuery.data.slice(0, 5).map(item => (
                  <div key={item.id} className="sky-activity-row">
                    <span>
                      <strong>{item.title}</strong>
                      <br />
                      <small>{item.body}</small>
                    </span>
                  </div>
                ))
              ) : (
                <p>No new signals yet.</p>
              )
            ) : (
              <p>Notifications are paused in settings.</p>
            )}
            <button
              className="sky-quiet-btn"
              onClick={() => {
                setSignalsOpen(false);
                goToView("profile");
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
          close={() => setFocusOpen(false)}
          currentFocus={user.focus}
          onSaved={refresh}
          showToast={showToast}
        />
      )}
      {settingsOpen && (
        <SettingsPanel
          close={() => setSettingsOpen(false)}
          user={user}
          onUpdated={refresh}
          showToast={showToast}
        />
      )}
      {helpOpen && (
        <HelpPanel
          close={() => setHelpOpen(false)}
          openFocus={() => setFocusOpen(true)}
          openGuide={() => setGuideOpen(true)}
          showToast={showToast}
        />
      )}
      {guideOpen && (
        <WelcomeGuide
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
