import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { FormEvent, MouseEvent, ReactNode, RefObject } from "react";
import { flushSync } from "react-dom";
import {
  addBill,
  addIncome,
  confirmSignUp,
  createAccount,
  updateAccount,
  createOverride,
  deleteAccount,
  deleteItem,
  deleteOverride,
  exportAccount,
  getAccount,
  getAuthOptions,
  type AuthOptions,
  getItems,
  getOptimization,
  getOverrides,
  getProjection,
  login,
  register,
  requestPasswordReset,
  requestSignUp,
  resetPassword,
  setCushion,
  setItemEnabled,
  startDemo,
  updateBill,
  updateIncome,
} from "./api";
import type { Flexibility, RecurrenceKind } from "./api";
import type { Optimization, Override, ProjectedDay, SavedItem } from "./api";
import { clearEmailLink, readEmailLink, signUpAddress } from "./emailLink";
import type { EmailLink } from "./emailLink";
import { chartBalance, isAmount, money, plainAmount } from "./money";
import { safeToSpend } from "./safeToSpend";
import { clearSession, endSession, getSession, rememberAccount, startSession } from "./session";
import {
  BILL_GONE,
  firstDayBelowZero,
  MOVABILITY_HINT,
  MOVABILITY_QUESTION,
  movability,
  movabilityChoices,
  movableReason,
  ONLY_HERE,
  showsMove,
  suggestionState,
  suggestionWords,
  thingsToCheck,
  windowProblem,
} from "./suggestion";
import type { SuggestionState } from "./suggestion";
import { savedTheme, saveTheme, themes } from "./theme";
import { dayChoices, daysProblem, daysToSave, needsDays, repeats } from "./twiceAMonth";
import { purchaseProblem, whatIf } from "./whatIf";
import "./App.css";

type View = "Projection" | "Income" | "Bills" | "Assumptions" | "Settings";
type ItemKind = "income" | "bill";

function relativeDate(daysFromToday: number) {
  const date = new Date();
  date.setHours(12, 0, 0, 0);
  date.setDate(date.getDate() + daysFromToday);
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((part) => String(part).padStart(2, "0"))
    .join("-");
}
async function openDemo() {
  const result = await startDemo(relativeDate(0));
  startSession(result.access_token, result.account_id ?? null, true);
  return result;
}

const demoDate = relativeDate;
const sampleDays: ProjectedDay[] = [
  { date: demoDate(0), opening_balance: "1860", closing_balance: "1860", events: [] },
  {
    date: demoDate(7),
    opening_balance: "1860",
    closing_balance: "2480",
    events: [
      {
        name: "Paycheck",
        amount: "620",
        source_date: demoDate(7),
        posted_date: demoDate(7),
        kind: "income",
      },
    ],
  },
  {
    date: demoDate(14),
    opening_balance: "2480",
    closing_balance: "-96",
    events: [
      {
        name: "Rent",
        amount: "-2576",
        source_date: demoDate(14),
        posted_date: demoDate(14),
        kind: "bill",
      },
    ],
  },
  {
    date: demoDate(15),
    opening_balance: "-96",
    closing_balance: "-172",
    events: [
      {
        name: "Internet",
        amount: "-76",
        source_date: demoDate(15),
        posted_date: demoDate(15),
        kind: "bill",
      },
    ],
  },
  {
    date: demoDate(21),
    opening_balance: "-172",
    closing_balance: "448",
    events: [
      {
        name: "Paycheck",
        amount: "620",
        source_date: demoDate(21),
        posted_date: demoDate(21),
        kind: "income",
      },
    ],
  },
  {
    date: demoDate(28),
    opening_balance: "448",
    closing_balance: "148",
    events: [
      {
        name: "Card payment",
        amount: "-300",
        source_date: demoDate(28),
        posted_date: demoDate(28),
        kind: "bill",
      },
    ],
  },
  {
    date: demoDate(28),
    opening_balance: "820",
    closing_balance: "2140",
    events: [
      {
        name: "Rent",
        amount: "-1500",
        source_date: demoDate(28),
        posted_date: demoDate(28),
        kind: "bill",
      },
    ],
  },
];

function amount(value: string) {
  return Number(value);
}
function shortDate(value: string) {
  return new Date(`${value}T12:00:00`).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
}

const chartWidth = 800;
const chartHeight = 220;
const chartPadding = { top: 12, right: 12, bottom: 12, left: 12 };

/** A height on the chart as a distance from its top. */
function fromTop(y: number) {
  return `${(y / chartHeight) * 100}%`;
}

function createChart(days: ProjectedDay[]) {
  const balances = days.map((day) => {
    const value = amount(day.closing_balance);
    return Number.isFinite(value) ? value : 0;
  });
  const minimum = Math.min(0, ...balances);
  const maximum = Math.max(0, ...balances);
  const balanceRange = maximum - minimum;
  const padding = balanceRange ? balanceRange * 0.1 : Math.max(Math.abs(maximum) * 0.1, 1);
  const lowerBound = minimum - padding;
  const upperBound = maximum + padding;
  const valueRange = upperBound - lowerBound;
  const plotWidth = chartWidth - chartPadding.left - chartPadding.right;
  const plotHeight = chartHeight - chartPadding.top - chartPadding.bottom;
  const yForBalance = (value: number) =>
    chartPadding.top + ((upperBound - value) / valueRange) * plotHeight;
  const points = balances.map((value, index) => ({
    value,
    x:
      days.length === 1
        ? chartWidth / 2
        : chartPadding.left + (index / (days.length - 1)) * plotWidth,
    y: yForBalance(value),
  }));
  const linePath = points.map(({ x, y }, index) => `${index ? "L" : "M"}${x} ${y}`).join(" ");
  const areaPath = points.length
    ? `${linePath} L${points[points.length - 1].x} ${yForBalance(0)} L${points[0].x} ${yForBalance(0)}Z`
    : "";
  const labelCount = Math.min(5, days.length || 1);
  const labelIndexes = Array.from({ length: labelCount }, (_, index) =>
    days.length ? Math.round((index * (days.length - 1)) / Math.max(labelCount - 1, 1)) : 0,
  );
  const dateLabels = days.length
    ? labelIndexes
        .filter(
          (index, position, indexes) =>
            indexes.indexOf(index) === position &&
            indexes.findIndex((candidate) => days[candidate].date === days[index].date) ===
              position,
        )
        .map((index) => ({ date: days[index].date, x: points[index].x }))
    : [];
  const gridLines = Array.from({ length: 5 }, (_, index) => upperBound - (index / 4) * valueRange)
    .filter((value) => Math.abs(value) > valueRange * 0.07) // Leaves room for the $0 label.
    .map((value) => ({ value, y: yForBalance(value) }));

  return { points, linePath, areaPath, zeroY: yForBalance(0), dateLabels, gridLines };
}

const authText = {
  login: {
    title: "Welcome back",
    intro: "Sign in to pick up your projection.",
    submit: "Sign in to cashflow →",
  },
  register: {
    title: "Start planning clearly",
    intro: "Create an account to save your projection.",
    submit: "Create my workspace →",
  },
  forgot: {
    title: "Reset your password",
    intro: "We will email you a link to choose a new one.",
    submit: "Email me a link →",
  },
  reset: {
    title: "Choose a new password",
    intro: "This signs you out everywhere else.",
    submit: "Save new password →",
  },
  signup: {
    title: "Choose your password",
    intro: "One step left.",
    submit: "Create my workspace →",
  },
};

function AuthScreen({
  link,
  initialNotice = "",
  onAuthenticated,
  onLinkClosed,
}: {
  link?: EmailLink;
  initialNotice?: string;
  onLinkClosed?: (notice: string) => void;
  onAuthenticated: (token: string, accountId?: number) => void;
}) {
  const [mode, setMode] = useState<keyof typeof authText>(link?.kind ?? "login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState(initialNotice);
  const [loading, setLoading] = useState(false);
  const [options, setOptions] = useState<Partial<AuthOptions> | null>(null);
  const verifyEmail = Boolean(options?.verify_email);
  const inviteOnly = Boolean(options?.invite_only);
  const needsEmail = !link;
  const needsPassword = mode !== "forgot" && !(mode === "register" && verifyEmail);

  useEffect(() => {
    getAuthOptions().then(
      setOptions,
      () => setOptions((known) => known ?? {}), // The server explains if the form turns out to be the wrong one.
    );
  }, [mode]);

  function switchMode(next: keyof typeof authText, message = "") {
    setMode(next);
    setPassword("");
    setError("");
    setNotice(message);
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError("");
    setNotice("");
    const normalizedEmail = email.trim();
    if (needsEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
      setError("Enter a valid email address.");
      return;
    }
    if (needsPassword && password.length < 8) {
      setError("Password must be at least 8 characters.");
      return;
    }
    setLoading(true);
    try {
      if (mode === "forgot") {
        await requestPasswordReset(normalizedEmail);
        switchMode(
          "login",
          "If that address has an account, a reset link is on its way. It works for 6 hours. If nothing arrives, use the latest email from the past 6 hours.",
        );
        return;
      }
      if (mode === "register" && verifyEmail) {
        await requestSignUp(normalizedEmail);
        setNotice(
          inviteOnly
            ? "If that address was invited, a link to finish is on its way. It works for 6 hours. If nothing arrives, use the latest email from the past 6 hours."
            : "Check your email for a link to finish. It works for 6 hours. If nothing arrives, use the latest email from the past 6 hours.",
        );
        return;
      }
      if (link?.kind === "reset") {
        await resetPassword(link.token, password);
        clearSession();
        onLinkClosed?.("Password changed. Sign in here or in the phone app.");
        return;
      }
      const result = link
        ? await confirmSignUp(link.token, password)
        : mode === "login"
          ? await login(normalizedEmail, password)
          : await register(normalizedEmail, password);
      startSession(result.access_token, result.account_id ?? null);
      onAuthenticated(result.access_token, result.account_id);
    } catch (authError) {
      setError(authError instanceof Error ? authError.message : "Could not authenticate.");
    } finally {
      setLoading(false);
    }
  }

  async function handleDemo() {
    setError("");
    setLoading(true);
    try {
      const result = await openDemo();
      onAuthenticated(result.access_token, result.account_id);
    } catch (demoError) {
      setError(demoError instanceof Error ? demoError.message : "Could not open the sample.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="auth-shell">
      <section className="auth-intro">
        <div className="brand">
          <span className="brand-mark">cf</span>
          <span>cashflow</span>
        </div>
        <div className="auth-story">
          <p className="eyebrow">See the month ahead</p>
          <h1>Make room for what matters.</h1>
          <p>
            Cashflow turns the timing of your income and bills into a clear daily picture, so
            shortfalls never arrive as a surprise.
          </p>
          <div className="auth-stats">
            <span>
              <strong>90</strong> days in view
            </span>
            <span>
              <strong>1</strong> clear next move
            </span>
          </div>
        </div>
      </section>
      <section className="auth-panel" aria-labelledby="auth-title">
        <div className="auth-panel-heading">
          <p className="eyebrow">Your private workspace</p>
          <h2 id="auth-title">{authText[mode].title}</h2>
          <p>
            {link?.kind === "signup"
              ? `This creates an account for ${signUpAddress(link.token) || "an unknown address"}.`
              : mode === "register" && inviteOnly
                ? "Accounts are by invitation for now. Use the address that was invited."
                : authText[mode].intro}
          </p>
        </div>
        {(mode === "login" || mode === "register") && (
          <div className="auth-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={mode === "login"}
              className={mode === "login" ? "selected" : ""}
              onClick={() => switchMode("login")}
            >
              Sign in
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === "register"}
              className={mode === "register" ? "selected" : ""}
              onClick={() => switchMode("register")}
            >
              Create account
            </button>
          </div>
        )}
        <form className="auth-form" onSubmit={handleSubmit}>
          {needsEmail && (
            <label>
              Email address
              <input
                type="email"
                autoComplete="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="you@example.com"
                required
              />
            </label>
          )}
          {needsPassword && (
            <label>
              {mode === "reset" ? "New password" : "Password"}
              <input
                type="password"
                autoComplete={mode === "login" ? "current-password" : "new-password"}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                placeholder="8 characters minimum"
                minLength={8}
                required
              />
            </label>
          )}
          {notice && (
            <p className="auth-notice" role="status">
              {notice}
            </p>
          )}
          {error && (
            <p className="auth-error" role="alert">
              {error}
            </p>
          )}
          <button className="auth-submit" type="submit" disabled={loading}>
            {loading
              ? "Connecting…"
              : authText[mode === "register" && verifyEmail ? "forgot" : mode].submit}
          </button>
          {mode !== "register" && (
            <button
              className="auth-link"
              type="button"
              disabled={loading}
              onClick={() =>
                link ? onLinkClosed?.("") : switchMode(mode === "login" ? "forgot" : "login")
              }
            >
              {mode === "login" ? "Forgot your password?" : "Back to sign in"}
            </button>
          )}
        </form>
        <p className="auth-footnote">Your projection stays private to your account.</p>
        {options && options.sample_data !== false && (
          <>
            <button className="demo-button" type="button" onClick={handleDemo} disabled={loading}>
              Try with sample data
            </button>
            <p className="demo-note">
              No sign-up needed. You get your own copy of a made-up plan, deleted after 24 hours.
            </p>
          </>
        )}
        <PolicyLinks />
      </section>
    </main>
  );
}

function AssumptionsPanel() {
  return (
    <section className="assumptions-panel panel" aria-labelledby="assumptions-title">
      <div className="assumptions-intro">
        <p className="eyebrow">Locked v1 contract</p>
        <h2 id="assumptions-title">The rules behind your projection</h2>
        <p>These are the calendar, money, and advisory boundaries the simulator uses today.</p>
      </div>
      <div className="assumptions-grid">
        <article>
          <span className="assumption-index">01</span>
          <h3>Money and horizon</h3>
          <p>
            Projections use US dollars and cents, and cover 90 days from your balance date. Bills
            and income dated that day are counted. Safe to spend looks from today to the end of the
            projection, and counts today's bills and income. What if I buy this? counts a purchase
            on the day you pick, even on a weekend, and never changes your plan.
          </p>
        </article>
        <article>
          <span className="assumption-index">02</span>
          <h3>Business days</h3>
          <p>US federal holidays and Saturday/Sunday are treated as non-business days.</p>
        </article>
        <article>
          <span className="assumption-index">03</span>
          <h3>Income posting</h3>
          <p>Income scheduled on a non-business day shifts to the prior business day.</p>
        </article>
        <article>
          <span className="assumption-index">04</span>
          <h3>Bill posting</h3>
          <p>
            Fixed bills post on the next business day when their scheduled date is not a business
            day. Window and flexible bills use their scheduled date in the baseline; eligible
            business-day dates are available for recommendations.
          </p>
        </article>
        <article>
          <span className="assumption-index">05</span>
          <h3>Variable bills</h3>
          <p>Variable bills use the high end of their variance as a deterministic stress amount.</p>
        </article>
        <article>
          <span className="assumption-index">06</span>
          <h3>Advisory only</h3>
          <p>
            Projections are estimates, not financial advice. Suggested changes only change your plan
            here. They never move a payment.
          </p>
        </article>
      </div>
    </section>
  );
}

const POLICY_BASE = "https://github.com/mscott9160-web/cash-flow-simulator/blob/master/docs";
const POLICIES = [
  ["Privacy", "PRIVACY"],
  ["Terms", "TERMS"],
  ["Data retention", "DATA-RETENTION"],
  ["Support", "SUPPORT"],
];

function PolicyLinks() {
  return (
    <nav className="policy-links" aria-label="Policies">
      {POLICIES.map(([label, file]) => (
        <a key={file} href={`${POLICY_BASE}/${file}.md`} target="_blank" rel="noreferrer">
          {label}
        </a>
      ))}
    </nav>
  );
}

function ThemePicker() {
  const [selected, setSelected] = useState(savedTheme);
  return (
    <>
      <p className="eyebrow">Appearance</p>
      <h2 id="theme-title">Choose your colors</h2>
      <div className="theme-choices" role="radiogroup" aria-labelledby="theme-title">
        {themes.map(([theme, label]) => (
          <label key={theme}>
            <input
              type="radio"
              name="theme"
              checked={selected === theme}
              onChange={() => {
                saveTheme(theme);
                setSelected(theme);
              }}
            />
            <span className="theme-sample" data-theme={theme}></span>
            {label}
          </label>
        ))}
      </div>
    </>
  );
}

function SettingsPanel({
  onExport,
  onDelete,
  onLogout,
  loading,
}: {
  onExport: () => void;
  onDelete: () => void;
  onLogout: () => void;
  loading: boolean;
}) {
  return (
    <section className="settings-panel panel" aria-labelledby="settings-title">
      <ThemePicker />
      <div className="settings-intro">
        <p className="eyebrow">Account management</p>
        <h2 id="settings-title">Keep your account in your hands</h2>
        <p>Export a copy of your saved cash-flow data, or manage your session and account.</p>
      </div>
      <div className="settings-actions">
        <button className="outline-button" onClick={onExport} disabled={loading}>
          {loading ? (
            "Preparing export..."
          ) : (
            <>
              Export data <span>↓</span>
            </>
          )}
        </button>
        <button className="text-button" onClick={onLogout} disabled={loading}>
          Sign out <span>↗</span>
        </button>
      </div>
      <div className="settings-policies">
        {!getSession().isDemo && (
          <p>
            Accounts are deleted after 12 months without a sign-in. Export anything you want to
            keep.
          </p>
        )}
        <PolicyLinks />
      </div>
      <div className="danger-section">
        <p className="eyebrow">Destructive action</p>
        <h2>Delete account</h2>
        <p>
          This permanently removes your account and all saved cash-flow data. This cannot be undone.
        </p>
        <button className="danger-action" onClick={onDelete} disabled={loading}>
          Delete account
        </button>
      </div>
    </section>
  );
}

/** A form or message over the page. Nothing can close it while it is saving. */
function Dialog({
  labelledBy,
  saving = false,
  onClose,
  children,
}: {
  labelledBy: string;
  saving?: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);

  // The browser keeps the keyboard inside an open dialog, and returns it to the button afterwards.
  useLayoutEffect(() => {
    const element = dialog.current;
    element?.showModal();
    const input = element?.querySelector("input");
    input?.focus();
    input?.select(); // Typing replaces a value that is already filled in.
    return () => element?.close();
  }, []);

  // The save button is disabled while saving, which takes the keyboard away from it. Give it back after a failure.
  useEffect(() => {
    if (!saving) return;
    const element = dialog.current;
    return () => {
      if (element?.isConnected && !element.querySelector(":focus"))
        element.querySelector<HTMLElement>(".form-submit")?.focus();
    };
  }, [saving]);

  // Closing early would hide whether the change was saved.
  function close() {
    if (!saving) onClose();
  }

  return (
    <dialog
      ref={dialog}
      className="modal-backdrop"
      aria-labelledby={labelledBy}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.preventDefault(); // Browsers force a dialog closed when Escape is pressed repeatedly.
        close();
      }}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      onClose={() => {
        if (dialog.current?.open) return;
        if (saving) dialog.current?.showModal();
        else onClose();
      }}
      onMouseDown={(event) => {
        // The second press of a double-click on the button that opened this is not a click outside.
        if (event.target !== event.currentTarget || event.detail > 1) return;
        event.preventDefault(); // Otherwise the click also takes the focus that closing gives back.
        close();
      }}
    >
      {children}
    </dialog>
  );
}

const BALANCE_PROBLEM = "Enter a balance, such as 1200.50.";

/** A text box, because a number box drops what it cannot read and would turn 1200,50 into 120050. */
function AmountInput({
  value,
  onChange,
  problem,
  least,
  placeholder,
}: {
  value: string;
  onChange: (value: string) => void;
  problem: string;
  least?: number;
  placeholder?: string;
}) {
  const usable = isAmount(value) && (least === undefined || Number(plainAmount(value)) >= least);
  return (
    <input
      ref={(input) => input?.setCustomValidity(value && !usable ? problem : "")}
      required
      inputMode={least === undefined ? undefined : "decimal"} // Some number pads have no minus sign.
      autoComplete="off"
      value={value}
      onChange={(event) => onChange(event.target.value)}
      placeholder={placeholder}
    />
  );
}

const BALANCE_HINT =
  "Use your balance from before that day's bills and income. The projection still counts them.";

function BalanceForm({
  onSave,
  onClose,
}: {
  onSave: (balance: string, date: string) => Promise<void>;
  onClose: () => void;
}) {
  const [balance, setBalance] = useState("");
  const [date, setDate] = useState(() => relativeDate(0));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function handleSave(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      await onSave(plainAmount(balance), date);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Could not update your balance.");
      setSaving(false);
    }
  }

  return (
    <Dialog labelledBy="balance-title" saving={saving} onClose={onClose}>
      <form className="item-form" onSubmit={handleSave}>
        <div className="panel-heading">
          <div>
            <p className="eyebrow">Keep your projection current</p>
            <h2 id="balance-title">Update balance</h2>
          </div>
          <button
            type="button"
            className="close-button"
            onClick={onClose}
            disabled={saving}
            aria-label="Close"
          >
            ×
          </button>
        </div>
        <label>
          Current balance
          <AmountInput
            value={balance}
            onChange={setBalance}
            problem={BALANCE_PROBLEM}
            placeholder="1000.00"
          />
        </label>
        <label>
          Balance date
          <input
            required
            type="date"
            max={relativeDate(0)}
            value={date}
            onChange={(event) => setDate(event.target.value)}
          />
        </label>
        <p className="form-note">
          {BALANCE_HINT} Your income, bills, and moved dates stay as they are.
        </p>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <button className="primary-button form-submit" disabled={saving}>
          {saving ? "Saving…" : "Save balance"}
        </button>
      </form>
    </Dialog>
  );
}

function CushionForm({
  cushion,
  onSave,
  onClose,
}: {
  cushion: string;
  onSave: (cushion: string) => Promise<void>;
  onClose: () => void;
}) {
  const [value, setValue] = useState(cushion);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function handleSave(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      await onSave(plainAmount(value));
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Could not save your cushion.");
      setSaving(false);
    }
  }

  return (
    <Dialog labelledBy="cushion-title" saving={saving} onClose={onClose}>
      <form className="item-form" onSubmit={handleSave}>
        <div className="panel-heading">
          <h2 id="cushion-title">Your cushion</h2>
          <button
            type="button"
            className="close-button"
            onClick={onClose}
            disabled={saving}
            aria-label="Close"
          >
            ×
          </button>
        </div>
        <label>
          Cushion
          <AmountInput
            value={value}
            onChange={setValue}
            problem="Enter $0 or more, such as 100."
            least={0}
          />
        </label>
        <p className="form-note">
          The least you want left in your account on any day. It applies on the web and your phone.
        </p>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <button className="primary-button form-submit" disabled={saving}>
          {saving ? "Saving…" : "Save cushion"}
        </button>
      </form>
    </Dialog>
  );
}

type ComparisonRow = [label: string, now: string | number, then: string | number];

/** The plan now and after a change, stacked so that it fits on a phone. */
function Comparisons({ change, rows }: { change: string; rows: ComparisonRow[] }) {
  return (
    <dl className="comparisons">
      {rows.map(([label, now, then]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>Now: {now}</dd>
          <dd>
            {change}: {then}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function oldBalanceText(balanceDate: string) {
  return `Based on your ${shortDate(balanceDate)} balance. If you have spent anything since then that is not in your plan, update your balance first.`;
}

/** The cushion as the sentences name it. Without one, the line to stay above is $0. */
function cushionText(cushion: string) {
  return amount(cushion) > 0 ? `your ${money(amount(cushion))} cushion` : "$0";
}

/** Tries a purchase against the loaded plan. Nothing is sent or saved. */
function PurchaseForm({
  days,
  cushion,
  onClose,
}: {
  days: ProjectedDay[];
  cushion: string;
  onClose: () => void;
}) {
  const today = relativeDate(0);
  const [price, setPrice] = useState("");
  const [date, setDate] = useState(today);
  const [tried, setTried] = useState<{ price: string; date: string } | null>(null);
  const priceInput = useRef<HTMLInputElement>(null);
  const dateInput = useRef<HTMLInputElement>(null);
  const resultArea = useRef<HTMLDivElement>(null);

  // Worked out on every draw, so it stays right if the plan reloads or the day changes.
  const problem = tried && purchaseProblem(days, today, tried.price, tried.date);
  const result = tried && !problem && whatIf(days, today, cushion, tried.price, tried.date);
  const lastDate = days[days.length - 1]?.date ?? "";
  const priceError = problem === "price" ? "Enter a price above $0, such as 49.99." : "";
  let dateError = "";
  if (problem === "date") dateError = "Enter a date.";
  if (problem === "early") dateError = "Pick today or a later day.";
  if (problem === "late")
    dateError = `Your plan only reaches ${shortDate(lastDate)}. Pick that day or an earlier one.`;

  useEffect(() => {
    resultArea.current?.scrollIntoView({ block: "nearest" });
  }, [tried]);

  function handleTry(event: FormEvent) {
    event.preventDefault();
    const purchase = { price: plainAmount(price), date };
    setTried(purchase);
    const found = purchaseProblem(days, today, purchase.price, purchase.date);
    if (found) (found === "price" ? priceInput : dateInput).current?.focus();
  }

  return (
    <Dialog labelledBy="purchase-title" onClose={onClose}>
      <form className="item-form" onSubmit={handleTry} noValidate>
        <div className="panel-heading">
          <h2 id="purchase-title">What if I buy this?</h2>
          <button type="button" className="close-button" onClick={onClose} aria-label="Close">
            ×
          </button>
        </div>
        {lastDate < today ? (
          <p className="form-note">Update your balance to see this.</p>
        ) : (
          <>
            <label>
              Price
              <input
                ref={priceInput}
                inputMode="decimal"
                autoComplete="off"
                value={price}
                onChange={(event) => {
                  setPrice(event.target.value);
                  setTried(null);
                }}
                placeholder="49.99"
                aria-invalid={Boolean(priceError)}
                aria-describedby={priceError ? "price-error" : undefined}
              />
            </label>
            {priceError && (
              <p className="form-error" id="price-error" role="alert">
                {priceError}
              </p>
            )}
            <label>
              Payment date
              <input
                ref={dateInput}
                type="date"
                value={date}
                onChange={(event) => {
                  setDate(event.target.value);
                  setTried(null);
                }}
                aria-invalid={Boolean(dateError)}
                aria-describedby={dateError ? "date-error" : undefined}
              />
            </label>
            {dateError && (
              <p className="form-error" id="date-error" role="alert">
                {dateError}
              </p>
            )}
            <p className="form-note">
              Use the full price, with tax and delivery. This counts all of it on one day.
            </p>
            <button className="primary-button form-submit">Show the effect</button>
            <div className="purchase-result" role="status" ref={resultArea}>
              {tried && result && (
                <PurchaseResult
                  price={Number(tried.price)}
                  date={tried.date}
                  cushion={cushion}
                  balanceDate={days[0].date < today ? days[0].date : null}
                  result={result}
                />
              )}
            </div>
          </>
        )}
      </form>
    </Dialog>
  );
}

function PurchaseResult({
  price,
  date,
  cushion,
  balanceDate,
  result: { before, after, verdict },
}: {
  price: number;
  date: string;
  cushion: string;
  balanceDate: string | null;
  result: NonNullable<ReturnType<typeof whatIf>>;
}) {
  const limit = cushionText(cushion);
  const lowest = `the lowest balance would be ${money(after.lowest)}, on ${shortDate(after.lowDate)}.`;
  const summary = {
    stays: `With this purchase, your plan would stay at or above ${limit} through ${shortDate(after.safe.lastDate)}. T${lowest.slice(1)}`,
    belowCushion: `With this purchase, your plan would go below ${limit}. T${lowest.slice(1)}`,
    belowZero: `With this purchase, your plan would go below $0. T${lowest.slice(1)}`,
    alreadyBelowCushion: `Your plan already goes below ${limit} without this purchase. With it, ${lowest}`,
    alreadyBelowZero: `Your plan already goes below $0 without this purchase. With it, ${lowest}`,
  }[verdict];
  const comparisons: ComparisonRow[] = [
    [
      "Lowest balance",
      `${money(before.lowest)} on ${shortDate(before.lowDate)}`,
      `${money(after.lowest)} on ${shortDate(after.lowDate)}`,
    ],
    ["Days below $0", before.daysBelowZero, after.daysBelowZero],
    [
      amount(cushion) > 0 ? `Safe to spend today, with ${limit}` : "Safe to spend today",
      money(before.safe.amount),
      money(after.safe.amount),
    ],
  ];

  return (
    <>
      <h3>
        If you paid {money(price)} on {shortDate(date)}
      </h3>
      <p>{summary}</p>
      <Comparisons change="With this purchase" rows={comparisons} />
      {balanceDate && (
        <p className="form-note">
          {oldBalanceText(balanceDate)} These numbers start today, so the lowest balance on your
          plan can be different.
        </p>
      )}
      <p className="form-note">
        An estimate from your plan, not financial advice. Your saved plan has not changed.
      </p>
    </>
  );
}

function SafeToSpendCard({
  days,
  cushion,
  hasBills,
  onChangeCushion,
  onTryPurchase,
}: {
  days: ProjectedDay[];
  cushion: string;
  hasBills: boolean;
  onChangeCushion: () => void;
  onTryPurchase: () => void;
}) {
  const today = relativeDate(0);
  const result = safeToSpend(days, today, cushion);
  const hasCushion = amount(cushion) > 0;
  const floor = cushionText(cushion);

  let text = "Update your balance to see this.";
  if (result && !hasBills) text = "Add your bills to see this.";
  else if (result) {
    const lowDay = shortDate(result.lowDate);
    if (result.amount > 0)
      text = `If you spent this today, your plan would still be at or above ${floor} through ${shortDate(result.lastDate)}. Its lowest day is ${lowDay}.`;
    else if (result.shortfall > 0)
      text = `At its lowest, on ${lowDay}, your plan is ${money(result.shortfall)} below ${floor}, before any extra spending.`;
    else text = `Your plan already comes down to ${floor} on ${lowDay}.`;
  }
  const showAmount = result && hasBills;

  return (
    <section className="safe-card" aria-labelledby="safe-title">
      <div>
        <h2 id="safe-title" className="card-label">
          Safe to spend today
        </h2>
        {showAmount && <strong>{money(result.amount)}</strong>}
        <p>{text}</p>
        {showAmount && days[0].date < today && <p>{oldBalanceText(days[0].date)}</p>}
        {showAmount && (
          <p className="safe-note">An estimate from your plan, not financial advice.</p>
        )}
      </div>
      <div className="safe-actions">
        <button className="outline-button" onClick={onChangeCushion}>
          {hasCushion ? "Change cushion" : "Set a cushion"}
        </button>
        {showAmount && (
          <button className="outline-button" onClick={onTryPurchase}>
            What if I buy this?
          </button>
        )}
      </div>
    </section>
  );
}

type Suggestion = {
  state: SuggestionState;
  heading: string;
  text: string;
  move?: Optimization["moves"][number];
  /** Missing when the bill was deleted after the plan was loaded. */
  bill?: SavedItem;
};

function findSuggestion(
  days: ProjectedDay[],
  cushion: string,
  items: SavedItem[],
  optimization: Optimization,
): Suggestion {
  const today = relativeDate(0);
  const incomes = items.filter((item) => item.kind === "income");
  const bills = items.filter((item) => item.kind === "bill");
  const state = suggestionState(days, today, incomes, bills, optimization);
  const move = showsMove(state) ? optimization.moves[0] : undefined;
  const belowZero = firstDayBelowZero(days, today);
  const belowCushion = days.some(
    (day) => day.date >= today && amount(day.closing_balance) < amount(cushion),
  );
  return {
    state,
    ...suggestionWords(state, {
      lastDay: shortDate(days[days.length - 1]?.date ?? today),
      cushion: belowCushion ? money(amount(cushion)) : undefined,
      belowZero: belowZero && shortDate(belowZero),
      move: move && {
        bill: move.bill_name,
        from: shortDate(move.original_date),
        to: shortDate(move.new_date),
      },
    }),
    move,
    bill: move && bills.find((bill) => bill.item_id === move.item_id),
  };
}

function SuggestionPanel({
  suggestion: { state, heading, text, move, bill },
  optimization,
  balanceDate,
  headingRef,
  actions,
  onReview,
}: {
  suggestion: Suggestion;
  optimization: Optimization;
  balanceDate: string;
  headingRef: RefObject<HTMLHeadingElement | null>;
  actions: ReactNode;
  onReview: (view: View) => void;
}) {
  const billGone = move && !bill;
  return (
    <aside className="recommendation panel" aria-labelledby="suggestion-title">
      <div className="recommendation-icon">↗</div>
      <p className="eyebrow">Suggested change</p>
      <h2 id="suggestion-title" ref={headingRef} tabIndex={-1}>
        {heading}
      </h2>
      <p>{billGone ? BILL_GONE : text}</p>
      {move && bill && (
        <>
          {balanceDate < relativeDate(0) && <p>Based on your {shortDate(balanceDate)} balance.</p>}
          <Comparisons
            change="With this change"
            rows={[
              [
                "Lowest balance",
                money(amount(optimization.before_min_balance)),
                money(amount(move.after_min_balance)),
              ],
              ["Days below $0", optimization.before_negative_days, move.after_negative_days],
            ]}
          />
          <p>{movableReason(bill)}</p>
          <p>{ONLY_HERE}</p>
        </>
      )}
      <div className="suggestion-actions">{actions}</div>
      {!billGone && ["partial", "noneMovable", "noHelp"].includes(state) && (
        <>
          <h3>Things to check</h3>
          <ul>
            {thingsToCheck.map((thing) => (
              <li key={thing}>{thing}</li>
            ))}
          </ul>
          <div className="suggestion-actions">
            <button className="outline-button" onClick={() => onReview("Bills")}>
              Review bills
            </button>
            <button className="outline-button" onClick={() => onReview("Income")}>
              Review income
            </button>
          </div>
        </>
      )}
    </aside>
  );
}

function blankItem() {
  return {
    name: "",
    amount: "",
    date: relativeDate(0),
    balance: "",
    balanceDate: relativeDate(0),
    recurrence: "MONTHLY" as RecurrenceKind,
    firstDay: "",
    secondDay: "",
    flexibility: "FIXED" as Flexibility,
    windowStart: "15",
    windowEnd: "22",
    enabled: true,
  };
}

function CashflowApp({ authNotice }: { authNotice: string }) {
  const [token, setToken] = useState(() => getSession().token);
  const [isDemo, setIsDemo] = useState(() => getSession().isDemo);
  const [activeView, setActiveView] = useState<View>("Projection");
  const [days, setDays] = useState(sampleDays);
  const [items, setItems] = useState<SavedItem[]>([]);
  const [optimization, setOptimization] = useState<Optimization | null>(null);
  const [overrides, setOverrides] = useState<Override[]>([]);
  const [accountId, setAccountId] = useState(() => getSession().accountId);
  const [cushion, setSavedCushion] = useState("0");
  const latestLoad = useRef(0);
  const loadingNewPlan = useRef(false); // Saving the first item already loads the plan.
  const [showAllDays, setShowAllDays] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [savingItem, setSavingItem] = useState(false);
  const [itemError, setItemError] = useState("");
  const [fieldError, setFieldError] = useState<{ field: "days" | "window"; text: string } | null>(
    null,
  );
  const [showBalance, setShowBalance] = useState(false);
  const [showCushion, setShowCushion] = useState(false);
  const [showPurchase, setShowPurchase] = useState(false);
  const [editingItem, setEditingItem] = useState<SavedItem | null>(null);
  const [itemKind, setItemKind] = useState<ItemKind>("bill");
  const [form, setForm] = useState(blankItem);
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState("Sample projection");
  const [error, setError] = useState("");
  const [selectedNegative, setSelectedNegative] = useState<ProjectedDay | null>(null);
  const [deletingItem, setDeletingItem] = useState<SavedItem | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const addButton = useRef<HTMLButtonElement>(null);
  const deleteButton = useRef<HTMLButtonElement>(null);
  const focusAfterLoad = useRef<Element>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const suggestionHeading = useRef<HTMLHeadingElement>(null);
  const [announceSuggestion, setAnnounceSuggestion] = useState(false);

  // Edit and Pause are disabled during a load, which takes the keyboard away from them.
  useEffect(() => {
    if (loading) return;
    const button = focusAfterLoad.current;
    focusAfterLoad.current = null;
    if (!(button instanceof HTMLElement) || document.activeElement !== document.body) return;
    // "Choose days" goes away once the days are saved.
    (button.isConnected ? button : (suggestionHeading.current ?? title.current))?.focus();
  }, [loading]);

  async function handleRestartDemo() {
    setLoading(true);
    setError("");
    try {
      await openDemo();
      window.location.reload();
    } catch (demoError) {
      setError(demoError instanceof Error ? demoError.message : "Could not start over.");
      setLoading(false);
    }
  }

  const [, setToday] = useState(() => relativeDate(0)); // Draws the page again when the day changes.
  useEffect(() => {
    const update = () => setToday(relativeDate(0));
    document.addEventListener("visibilitychange", update);
    return () => document.removeEventListener("visibilitychange", update);
  }, []);

  /** Returns false when a newer load replaced this one, so an old answer never overwrites new data. */
  const refreshAccount = useCallback(async (id: number) => {
    const load = ++latestLoad.current;
    setLoading(true);
    try {
      const [account, projection, incomes, bills, savedOptimization, savedOverrides] =
        await Promise.all([
          getAccount(id),
          getProjection(id),
          getItems(id, "income"),
          getItems(id, "bill"),
          getOptimization(id),
          getOverrides(id),
        ]);
      if (load !== latestLoad.current) return false;
      setSavedCushion(account.cushion);
      setDays(projection);
      setItems([...incomes, ...bills]);
      setOptimization(savedOptimization);
      setOverrides(savedOverrides);
      return true;
    } catch (loadError) {
      if (load !== latestLoad.current) return false;
      throw loadError;
    } finally {
      if (load === latestLoad.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!accountId) return;
    if (loadingNewPlan.current) {
      loadingNewPlan.current = false;
      return;
    }
    // The refresh owns loading state and synchronizes the account snapshot.
    refreshAccount(accountId)
      .then((current) => {
        // An error stays: it can be from the first item, which creates the plan that this loads.
        if (current) setNotice("Synced from your account");
      })
      .catch(() =>
        setError(
          isDemo
            ? "Your sample plan could not be loaded. If it has expired, choose Start over."
            : "The saved projection could not be loaded.",
        ),
      );
  }, [accountId, isDemo, refreshAccount]);

  const lowest = days.reduce(
    (current, day) => Math.min(current, amount(day.closing_balance)),
    Infinity,
  );
  const negativeDays = days.filter((day) => amount(day.closing_balance) < 0);
  const currentBalance = amount(days[0]?.opening_balance ?? "0");
  const incomeTotal = days
    .flatMap((day) => day.events)
    .filter((event) => event.kind === "income")
    .reduce((total, event) => total + amount(event.amount), 0);
  const billTotal = Math.abs(
    days
      .flatMap((day) => day.events)
      .filter((event) => event.kind === "bill")
      .reduce((total, event) => total + amount(event.amount), 0),
  );
  const visibleDays = showAllDays ? days : days.slice(0, 7);
  const chart = createChart(days);
  const activeItems = items.filter((item) =>
    activeView === "Income" ? item.kind === "income" : item.kind === "bill",
  );
  const suggestion =
    accountId && optimization ? findSuggestion(days, cushion, items, optimization) : null;
  const unchosenDays = items.filter((item) => item.enabled && needsDays(item.recurrence));
  const planStart = days[0]?.date ?? "";
  // A move that was over before the balance date no longer affects the projection.
  const appliedOverride = overrides.findLast(
    (override) =>
      (override.occurrence_date >= planStart || override.new_date >= planStart) &&
      items.some((item) => item.kind === "bill" && item.item_id === override.item_id),
  );

  /** Applies or undoes a move, then says what the suggestion is now. */
  async function changeSchedule(button: HTMLElement, change: () => Promise<unknown>, done: string) {
    if (!accountId) return;
    setAnnounceSuggestion(false);
    setLoading(true);
    setError("");
    let changed = false;
    try {
      await change();
      await refreshAccount(accountId);
      changed = true;
    } catch (changeError) {
      setError(changeError instanceof Error ? changeError.message : "Could not change your plan.");
    }
    flushSync(() => {
      if (changed) setNotice(done);
      setLoading(false);
    });
    // Moving to the heading reads it out. Otherwise it is announced from where the person is.
    const heading = button.isConnected ? null : suggestionHeading.current;
    if (document.activeElement === document.body)
      (button.isConnected ? button : (heading ?? title.current))?.focus();
    setAnnounceSuggestion(changed && (!heading || document.activeElement !== heading));
  }

  function handleApplyRecommendation(event: MouseEvent<HTMLButtonElement>) {
    const move = suggestion?.move;
    if (!accountId || !move) return;
    void changeSchedule(
      event.currentTarget,
      () => createOverride(accountId, move.item_id, move.original_date, move.new_date),
      "Change applied to your plan",
    );
  }

  function handleUndoRecommendation(event: MouseEvent<HTMLButtonElement>) {
    if (!accountId || !appliedOverride) return;
    void changeSchedule(
      event.currentTarget,
      () => deleteOverride(accountId, appliedOverride.id),
      "Change undone",
    );
  }

  function closePurchase() {
    flushSync(() => setShowPurchase(false));
    // The button that opened it is gone when the plan has run out of days.
    if (document.activeElement === document.body) title.current?.focus();
  }

  function handleReview(view: View) {
    flushSync(() => setActiveView(view));
    title.current?.focus();
  }

  function openEditForm(item: SavedItem) {
    const { kind, anchor, day_of_month, second_day_of_month } = item.recurrence;
    const daysChosen = kind === "SEMI_MONTHLY" && !needsDays(item.recurrence);
    setEditingItem(item);
    setItemKind(item.kind);
    setForm({
      name: item.name,
      amount: item.amount,
      date: anchor,
      balance: "",
      balanceDate: relativeDate(0),
      recurrence: kind,
      firstDay: daysChosen ? String(day_of_month) : "",
      secondDay: daysChosen ? String(second_day_of_month) : "",
      flexibility: item.flexibility ?? "FIXED",
      windowStart: String(item.window_start ?? 15),
      windowEnd: String(item.window_end ?? 22),
      enabled: item.enabled,
    });
    setShowForm(true);
  }

  async function handleToggleItem(item: SavedItem) {
    if (!accountId) return;
    const enabled = !item.enabled;
    focusAfterLoad.current = document.activeElement;
    setLoading(true);
    setError("");
    try {
      await setItemEnabled(accountId, item, enabled);
      await refreshAccount(accountId);
      setNotice(`${item.name} ${enabled ? "resumed" : "paused"}`);
    } catch (toggleError) {
      setError(toggleError instanceof Error ? toggleError.message : "Could not update item.");
    } finally {
      setLoading(false);
    }
  }

  function closeDelete() {
    setDeletingItem(null);
    setDeleteError("");
  }

  async function handleDeleteItem() {
    if (!accountId || !deletingItem) return;
    const { name, kind, item_id } = deletingItem;
    setDeleting(true);
    setDeleteError("");
    try {
      await deleteItem(accountId, deletingItem);
    } catch (error) {
      flushSync(() => {
        setDeleteError(error instanceof Error ? error.message : `Could not delete ${name}.`);
        setDeleting(false);
      });
      deleteButton.current?.focus();
      return;
    }
    flushSync(() => {
      setDeleting(false);
      closeDelete();
      setItems((current) =>
        current.filter((item) => item.kind !== kind || item.item_id !== item_id),
      );
    });
    addButton.current?.focus(); // The button that opened this is about to go away.
    await refreshAfterSaving(accountId, `${name} was deleted`, `${name} deleted`);
  }

  async function handleExport() {
    if (!accountId) return;
    setLoading(true);
    setError("");
    setNotice("Preparing account export...");
    try {
      const data = await exportAccount(accountId);
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `cashflow-account-${accountId}.json`;
      link.click();
      URL.revokeObjectURL(url);
      setNotice("Account export downloaded");
    } catch (exportError) {
      setError(
        exportError instanceof Error ? exportError.message : "Could not export your account.",
      );
    } finally {
      setLoading(false);
    }
  }

  async function handleDeleteAccount() {
    if (!window.confirm("Delete your account and all saved cash-flow data? This cannot be undone."))
      return;
    setLoading(true);
    setError("");
    setNotice("Deleting your account...");
    try {
      await deleteAccount();
      endSession();
    } catch (deleteError) {
      setError(
        deleteError instanceof Error ? deleteError.message : "Could not delete your account.",
      );
    } finally {
      setLoading(false);
    }
  }

  async function handleUpdateBalance(balance: string, date: string) {
    if (!accountId) return;
    await updateAccount(accountId, balance, date); // The form shows a failure here.
    setShowBalance(false);
    await refreshAfterSaving(accountId, "Your balance was saved", "Balance updated");
  }

  async function handleSaveCushion(value: string) {
    if (!accountId) return;
    await setCushion(accountId, value); // The form shows a failure here.
    setShowCushion(false);
    await refreshAfterSaving(accountId, "Your cushion was saved", "Cushion saved");
  }

  async function refreshAfterSaving(id: number, done: string, notice: string) {
    setNotice(notice);
    setError("");
    try {
      await refreshAccount(id);
    } catch {
      setError(`${done}, but the new projection could not be loaded.`);
    }
  }

  function closeItemForm() {
    setShowForm(false);
    if (editingItem) setForm(blankItem()); // Or the next new item would start as a copy.
    setEditingItem(null);
    setItemError("");
    setFieldError(null);
  }

  /** Changes part of the item form. An error about those fields no longer applies. */
  function changeForm(change: Partial<typeof form>) {
    setForm({ ...form, ...change });
    setFieldError(null);
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setItemError("");
    const [firstDay, secondDay] = [Number(form.firstDay), Number(form.secondDay)];
    const badDays = form.recurrence === "SEMI_MONTHLY" ? daysProblem(firstDay, secondDay) : null;
    const hasWindow = itemKind === "bill" && form.flexibility === "WINDOW";
    const badWindow = hasWindow ? windowProblem(form.windowStart, form.windowEnd) : null;
    if (badDays || badWindow) {
      const element = event.currentTarget as HTMLFormElement;
      flushSync(() =>
        setFieldError(
          badDays ? { field: "days", text: badDays } : { field: "window", text: badWindow! },
        ),
      );
      element.querySelector<HTMLElement>("[aria-invalid=true]")?.focus();
      return;
    }
    const recurrence = {
      kind: form.recurrence,
      anchor: form.date,
      ...daysToSave(form.recurrence, firstDay, secondDay),
    };
    const amount = plainAmount(form.amount);
    const windowStart = hasWindow ? Number(form.windowStart) : undefined;
    const windowEnd = hasWindow ? Number(form.windowEnd) : undefined;
    setSavingItem(true);
    let id = accountId;
    try {
      if (!id) {
        const created = await createAccount(plainAmount(form.balance), form.balanceDate);
        id = created.id;
        rememberAccount(id);
      }
      if (editingItem) {
        if (editingItem.kind === "income")
          await updateIncome(id, editingItem.item_id, form.name, amount, recurrence, form.enabled);
        else
          await updateBill(
            id,
            editingItem.item_id,
            form.name,
            amount,
            recurrence,
            form.flexibility,
            windowStart,
            windowEnd,
            form.enabled,
          );
      } else if (itemKind === "income") await addIncome(id, form.name, amount, recurrence);
      else
        await addBill(id, form.name, amount, recurrence, form.flexibility, windowStart, windowEnd);
      flushSync(closeItemForm);
      focusAfterLoad.current = document.activeElement;
      setForm(blankItem());
      setSavingItem(false); // Another form can open while the plan reloads.
      loadingNewPlan.current = id !== accountId;
      setAccountId(id); // Not sooner, or a new plan could be loaded without its first item.
      await refreshAfterSaving(
        id,
        "Your item was saved",
        editingItem ? "Changes saved to your account" : "Saved to your account",
      );
    } catch (submitError) {
      setAccountId(id);
      setItemError(
        submitError instanceof Error ? submitError.message : "Could not save this item.",
      );
      setSavingItem(false);
    }
  }

  // At the top of every page, and beside the suggestion that explains them.
  const scheduleButtons = (
    <>
      {appliedOverride && (
        <button className="outline-button" onClick={handleUndoRecommendation} disabled={loading}>
          Undo change <span>↶</span>
        </button>
      )}
      {suggestion?.bill && (
        <button className="primary-button" onClick={handleApplyRecommendation} disabled={loading}>
          Apply this change <span>→</span>
        </button>
      )}
    </>
  );

  if (!token)
    return (
      <AuthScreen
        initialNotice={authNotice}
        onAuthenticated={(newToken, newAccountId) => {
          setToken(newToken);
          setAccountId(newAccountId ?? null);
          setIsDemo(getSession().isDemo);
          setNotice("Sample projection");
        }}
      />
    );

  return (
    <main className="app-shell">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark">cf</span>
          <span>cashflow</span>
        </div>
        <nav aria-label="Main navigation">
          {(["Projection", "Income", "Bills", "Assumptions", "Settings"] as View[]).map((item) => (
            <button
              className={activeView === item ? "nav-item active" : "nav-item"}
              key={item}
              onClick={() => setActiveView(item)}
            >
              {item}
            </button>
          ))}
        </nav>
        {accountId && (
          <button className="profile" onClick={endSession} aria-label="Sign out">
            Sign out <span>↗</span>
          </button>
        )}
      </header>
      <section className="content">
        <div className="heading-row">
          <div>
            <p className="eyebrow">
              {activeView === "Projection"
                ? "Cash health"
                : activeView === "Assumptions"
                  ? "Product boundaries"
                  : "Setup"}
            </p>
            <h1 ref={title} tabIndex={-1}>
              {activeView}
            </h1>
            <p className="subheading">
              {activeView === "Assumptions"
                ? "A clear reference for how the simulator treats timing, money, and recommendations."
                : accountId && days.length
                  ? `Your daily balance, projected through ${shortDate(days[days.length - 1].date)}.`
                  : "Start with a balance, then add what you make and owe."}
            </p>
          </div>
          {activeView !== "Assumptions" && (
            <div className="heading-actions">
              {scheduleButtons}
              <button
                className="primary-button"
                onClick={() => {
                  setEditingItem(null);
                  setShowForm(true);
                }}
              >
                <span>+</span> Add item
              </button>
            </div>
          )}
        </div>
        {error && (
          <div className="notice error-notice">
            {error}
            <button
              className="retry-button"
              onClick={() =>
                accountId &&
                refreshAccount(accountId)
                  .then((current) => current && setError(""))
                  .catch(() => undefined)
              }
              disabled={loading}
            >
              {loading ? "Retrying..." : "Retry loading account data"}
            </button>
          </div>
        )}
        {isDemo && (
          <div className="notice">
            Sample data: this income and these bills are made up. Your copy is deleted after 24
            hours.{" "}
            <button
              className="text-button demo-restart"
              onClick={handleRestartDemo}
              disabled={loading}
            >
              Start over
            </button>
          </div>
        )}
        {appliedOverride && (
          <div className="notice recommendation-applied">
            Change applied to your plan for {appliedOverride.bill_name}. This does not make or
            schedule a real payment.
          </div>
        )}
        <p className="sr-only" role="status">
          {announceSuggestion && suggestion?.heading}
        </p>
        {activeView === "Settings" ? (
          <SettingsPanel
            onExport={handleExport}
            onDelete={handleDeleteAccount}
            onLogout={endSession}
            loading={loading}
          />
        ) : activeView === "Assumptions" ? (
          <AssumptionsPanel />
        ) : accountId && !optimization ? (
          !error && (
            <p className="empty-state" role="status">
              Loading your plan…
            </p>
          )
        ) : (
          <>
            {activeView === "Projection" && (
              <>
                {unchosenDays.map((item) => (
                  <div className="notice days-notice" key={`${item.kind}-${item.item_id}`}>
                    <span>
                      Check the days for {item.name}. You have not chosen them yet, so we are using
                      the 1st and 15th.
                    </span>
                    <button
                      className="retry-button"
                      onClick={() => openEditForm(item)}
                      disabled={loading}
                      aria-label={`Choose days for ${item.name}`}
                    >
                      Choose days
                    </button>
                  </div>
                ))}
                <div className="summary-grid">
                  <article className="balance-card">
                    <div className="card-label">
                      Current balance <span className="tiny-dot"></span>
                    </div>
                    <strong>{money(currentBalance)}</strong>
                    <p className="positive">{notice}</p>
                    {accountId && days.length > 0 && (
                      <>
                        <p className="balance-date">
                          As of {shortDate(planStart)}
                          {planStart < relativeDate(0) && ". Update it to keep this accurate."}
                        </p>
                        <button className="balance-button" onClick={() => setShowBalance(true)}>
                          Update balance
                        </button>
                      </>
                    )}
                  </article>
                  <article className="metric-card">
                    <div className="card-label">Lowest projected</div>
                    <strong className={lowest < 0 ? "negative" : ""}>{money(lowest)}</strong>
                    <p>
                      {negativeDays.length
                        ? `${negativeDays.length} negative day${negativeDays.length === 1 ? "" : "s"}`
                        : "No negative days"}
                    </p>
                    <div className="metric-rule negative-rule"></div>
                  </article>
                  <article className="metric-card">
                    <div className="card-label">Income in view</div>
                    <strong>{money(incomeTotal)}</strong>
                    <p>
                      {
                        days.flatMap((day) => day.events).filter((event) => event.kind === "income")
                          .length
                      }{" "}
                      deposits expected
                    </p>
                    <div className="metric-rule income-rule"></div>
                  </article>
                  <article className="metric-card">
                    <div className="card-label">Bills in view</div>
                    <strong>{money(billTotal)}</strong>
                    <p>
                      {
                        days.flatMap((day) => day.events).filter((event) => event.kind === "bill")
                          .length
                      }{" "}
                      payments expected
                    </p>
                    <div className="metric-rule bill-rule"></div>
                  </article>
                </div>
                {accountId && (
                  <SafeToSpendCard
                    days={days}
                    cushion={cushion}
                    hasBills={items.some((item) => item.kind === "bill")}
                    onChangeCushion={() => setShowCushion(true)}
                    onTryPurchase={() => setShowPurchase(true)}
                  />
                )}
              </>
            )}
            {activeView === "Income" || activeView === "Bills" ? (
              <section className="item-library panel">
                <div className="panel-heading">
                  <div>
                    <h2>{activeView} sources</h2>
                    <p>Saved items used by the projection engine</p>
                  </div>
                  <button
                    ref={addButton}
                    className="text-button"
                    onClick={() => {
                      setItemKind(activeView === "Income" ? "income" : "bill");
                      setEditingItem(null);
                      setShowForm(true);
                    }}
                  >
                    Add {activeView === "Income" ? "income" : "bill"} <span>+</span>
                  </button>
                </div>
                {!accountId && (
                  <p className="empty-state">
                    Create your first account from the Projection tab to start saving items.
                  </p>
                )}
                {accountId && !activeItems.length && (
                  <p className="empty-state">No {activeView.toLowerCase()} sources yet.</p>
                )}
                <div className="saved-items">
                  {activeItems.map((item) => (
                    <div
                      className={item.enabled ? "saved-item" : "saved-item disabled"}
                      key={`${item.kind}-${item.item_id}`}
                    >
                      <div>
                        <strong>{item.name}</strong>
                        <span>
                          {repeats(item.recurrence)} · {shortDate(item.recurrence.anchor)}
                          {item.kind === "bill" ? ` · ${movability(item)}` : ""}
                        </span>
                        {needsDays(item.recurrence) && (
                          <span>Days not chosen. Using the 1st and 15th.</span>
                        )}
                        <span
                          className="item-status"
                          aria-label={`${item.name} is ${item.enabled ? "active" : "paused"}`}
                        >
                          {item.enabled ? "Active" : "Paused"}
                        </span>
                      </div>
                      <strong>{money(amount(item.amount))}</strong>
                      <button
                        className="toggle-button"
                        onClick={() => openEditForm(item)}
                        disabled={loading}
                        aria-label={`Edit ${item.name}`}
                      >
                        Edit
                      </button>
                      <button
                        className="toggle-button"
                        onClick={() => handleToggleItem(item)}
                        disabled={loading}
                        aria-label={`${item.enabled ? "Pause" : "Resume"} ${item.name}`}
                      >
                        {item.enabled ? "Pause" : "Resume"}
                      </button>
                      <button
                        className="delete-button"
                        onClick={() => setDeletingItem(item)}
                        aria-label={`Delete ${item.name}`}
                      >
                        ×
                      </button>
                    </div>
                  ))}
                </div>
              </section>
            ) : null}
            {activeView === "Projection" && (
              <>
                <div className="main-grid">
                  <section className="projection-panel panel">
                    <div className="panel-heading">
                      <div>
                        <h2>90-day projection</h2>
                        <p>
                          {days.length
                            ? `${shortDate(days[0].date)} — ${shortDate(days[days.length - 1].date)}`
                            : "No projection yet"}
                        </p>
                      </div>
                      <div className="legend">
                        <span>
                          <i className="legend-line"></i> Balance
                        </span>
                        <span>
                          <i className="legend-red"></i> Below zero
                        </span>
                      </div>
                    </div>
                    <div className="chart">
                      <div className="chart-y">
                        {chart.gridLines.map(({ value, y }) => (
                          <span key={value} style={{ top: fromTop(y) }}>
                            {chartBalance(value)}
                          </span>
                        ))}
                        <span style={{ top: fromTop(chart.zeroY) }}>$0</span>
                      </div>
                      <div className="chart-area">
                        <div className="chart-plot">
                          {chart.gridLines.map(({ value, y }) => (
                            <div className="gridline" key={value} style={{ top: fromTop(y) }}></div>
                          ))}
                          {chart.points.some((point) => point.value < 0) && (
                            <div className="negative-zone" style={{ top: fromTop(chart.zeroY) }}>
                              Below zero
                            </div>
                          )}
                          <svg
                            viewBox={`0 0 ${chartWidth} ${chartHeight}`}
                            preserveAspectRatio="none"
                            aria-label="Projected balance line chart"
                          >
                            <clipPath id="above-zero">
                              <rect width={chartWidth} height={chart.zeroY}></rect>
                            </clipPath>
                            <path
                              className="area-fill"
                              d={chart.areaPath}
                              clipPath="url(#above-zero)"
                            ></path>
                            <path className="line-fill" d={chart.linePath}></path>
                            {/* A line too short to see, so its end caps draw a dot or a square. */}
                            {chart.points.map((point) => (
                              <path
                                className={point.value < 0 ? "danger-point" : "good-point"}
                                d={`M${point.x} ${point.y}h0.01`}
                                key={`${point.x}-${point.value}`}
                              ></path>
                            ))}
                          </svg>
                          <div className="zero-line" style={{ top: fromTop(chart.zeroY) }}></div>
                        </div>
                        <div className="chart-labels">
                          {chart.dateLabels.map((label, index) => (
                            <span
                              key={`${label.date}-${index}`}
                              style={{ left: `${(label.x / chartWidth) * 100}%` }}
                            >
                              {label.date ? shortDate(label.date) : ""}
                            </span>
                          ))}
                        </div>
                      </div>
                    </div>
                  </section>
                  {suggestion && optimization ? (
                    <SuggestionPanel
                      suggestion={suggestion}
                      optimization={optimization}
                      balanceDate={planStart}
                      headingRef={suggestionHeading}
                      actions={scheduleButtons}
                      onReview={handleReview}
                    />
                  ) : (
                    <aside className="recommendation panel">
                      <div className="recommendation-icon">↗</div>
                      <p className="eyebrow">Suggested change</p>
                      <h2>Review your first negative day</h2>
                      <p>
                        {negativeDays.length > 0 &&
                          `Open ${shortDate(negativeDays[0].date)} to see which event pushes the balance below zero.`}
                      </p>
                      <p className="fine-print">Sample projection fallback</p>
                    </aside>
                  )}
                </div>
                <section className="activity panel">
                  <div className="panel-heading">
                    <div>
                      <h2>Upcoming days</h2>
                      <p>
                        {negativeDays.length
                          ? `First shortfall: ${shortDate(negativeDays[0].date)} · lowest ${money(
                              lowest,
                            )} · ${negativeDays.length} negative day${
                              negativeDays.length === 1 ? "" : "s"
                            }`
                          : "No shortfalls in this projection"}
                      </p>
                    </div>
                    <button className="text-button" onClick={() => setShowAllDays(!showAllDays)}>
                      {showAllDays ? "Show less" : "View all days"} <span>→</span>
                    </button>
                  </div>
                  <div className="day-list">
                    {visibleDays.map((day, index) => (
                      <button
                        className={
                          amount(day.closing_balance) < 0
                            ? "day-row danger day-button"
                            : "day-row day-button"
                        }
                        key={`${day.date}-${index}`}
                        onClick={() => amount(day.closing_balance) < 0 && setSelectedNegative(day)}
                      >
                        <div className="date-block">
                          <strong>
                            {new Date(`${day.date}T12:00:00`).getDate().toString().padStart(2, "0")}
                          </strong>
                          <span>
                            {new Date(`${day.date}T12:00:00`).toLocaleDateString(undefined, {
                              month: "short",
                            })}
                          </span>
                        </div>
                        <div className="events">
                          {day.events.length ? (
                            day.events.map((event, index) => (
                              <span
                                className={event.kind === "income" ? "event income" : "event bill"}
                                key={`${event.name}-${index}`}
                              >
                                <i></i>
                                {event.name}{" "}
                                <em>
                                  {amount(event.amount) > 0 ? "+" : ""}
                                  {money(amount(event.amount))}
                                </em>
                              </span>
                            ))
                          ) : (
                            <span className="quiet">No scheduled events</span>
                          )}
                        </div>
                        <strong
                          className={
                            amount(day.closing_balance) < 0 ? "day-balance negative" : "day-balance"
                          }
                        >
                          {money(amount(day.closing_balance))}
                          {amount(day.closing_balance) < 0 && <small>Below zero</small>}
                        </strong>
                      </button>
                    ))}
                  </div>
                </section>
              </>
            )}
          </>
        )}
      </section>
      {showBalance && (
        <BalanceForm onSave={handleUpdateBalance} onClose={() => setShowBalance(false)} />
      )}
      {showCushion && (
        <CushionForm
          cushion={cushion}
          onSave={handleSaveCushion}
          onClose={() => setShowCushion(false)}
        />
      )}
      {showPurchase && <PurchaseForm days={days} cushion={cushion} onClose={closePurchase} />}
      {deletingItem && (
        <Dialog labelledBy="delete-title" saving={deleting} onClose={closeDelete}>
          <section className="detail-panel">
            <p className="eyebrow">Delete saved item</p>
            <h2 id="delete-title">Delete {deletingItem.name}?</h2>
            <p>This will remove future occurrences from the projection.</p>
            {deleteError && (
              <p className="form-error" role="alert">
                {deleteError}
              </p>
            )}
            <div className="dialog-actions">
              <button className="outline-button" onClick={closeDelete} disabled={deleting}>
                Cancel
              </button>
              <button
                ref={deleteButton}
                className="primary-button"
                onClick={handleDeleteItem}
                disabled={deleting}
              >
                {deleting ? "Deleting..." : "Delete item"}
              </button>
            </div>
          </section>
        </Dialog>
      )}
      <footer>
        <span>cashflow</span>
        <span>
          {loading || (Boolean(accountId) && !optimization && !error) ? "Syncing…" : notice}
        </span>
        <span>90 day horizon · USD</span>
      </footer>
      {selectedNegative && (
        <Dialog labelledBy="shortfall-title" onClose={() => setSelectedNegative(null)}>
          <section className="detail-panel">
            <button
              className="close-button"
              onClick={() => setSelectedNegative(null)}
              aria-label="Close"
            >
              ×
            </button>
            <p className="eyebrow">Shortfall investigation</p>
            <h2 id="shortfall-title">{shortDate(selectedNegative.date)}</h2>
            <p>
              Opening balance: <strong>{money(amount(selectedNegative.opening_balance))}</strong>
            </p>
            {selectedNegative.events.map((event, index) => (
              <p key={`${event.name}-${index}`}>
                {event.name}: {money(amount(event.amount))}
              </p>
            ))}
            <p>
              Closing balance:{" "}
              <strong className="negative">
                {money(amount(selectedNegative.closing_balance))}
              </strong>
            </p>
            <p className="fine-print">
              Crossing event: the listed bills reduce the opening balance below zero; the closing
              balance reflects every event posted that day.
            </p>
          </section>
        </Dialog>
      )}
      {showForm && (
        <Dialog labelledBy="item-title" saving={savingItem} onClose={closeItemForm}>
          <form className="item-form" onSubmit={handleSubmit}>
            <div className="panel-heading">
              <div>
                <p className="eyebrow">{editingItem ? "Edit saved item" : "Add to projection"}</p>
                <h2 id="item-title">
                  {editingItem ? "Edit item" : accountId ? "New item" : "Start your account"}
                </h2>
              </div>
              <button
                type="button"
                className="close-button"
                onClick={closeItemForm}
                disabled={savingItem}
                aria-label="Close"
              >
                ×
              </button>
            </div>
            {!accountId && (
              <>
                <label>
                  Starting balance
                  <AmountInput
                    value={form.balance}
                    onChange={(balance) => setForm({ ...form, balance })}
                    problem={BALANCE_PROBLEM}
                    placeholder="1000.00"
                  />
                </label>
                <label>
                  Balance date
                  <input
                    required
                    type="date"
                    max={relativeDate(0)}
                    value={form.balanceDate}
                    onChange={(event) => setForm({ ...form, balanceDate: event.target.value })}
                  />
                </label>
                <p className="form-note">{BALANCE_HINT}</p>
              </>
            )}
            <div className="segmented">
              <button
                type="button"
                className={itemKind === "bill" ? "selected" : ""}
                onClick={() => {
                  setItemKind("bill");
                  setFieldError(null);
                }}
              >
                Bill
              </button>
              <button
                type="button"
                className={itemKind === "income" ? "selected" : ""}
                onClick={() => {
                  setItemKind("income");
                  setFieldError(null);
                }}
              >
                Income
              </button>
            </div>
            <label>
              Name
              <input
                required
                value={form.name}
                onChange={(event) => setForm({ ...form, name: event.target.value })}
                placeholder={itemKind === "bill" ? "Rent" : "Paycheck"}
              />
            </label>
            <label>
              Amount
              <AmountInput
                value={form.amount}
                onChange={(amount) => setForm({ ...form, amount })}
                problem="Enter an amount above $0, such as 49.99."
                least={0.01}
                placeholder="500.00"
              />
            </label>
            <label>
              Recurrence
              <select
                value={form.recurrence}
                onChange={(event) =>
                  changeForm({ recurrence: event.target.value as RecurrenceKind })
                }
              >
                <option value="ONCE">One time</option>
                <option value="WEEKLY">Weekly</option>
                <option value="BIWEEKLY">Every two weeks</option>
                <option value="SEMI_MONTHLY">Twice a month</option>
                <option value="MONTHLY">Monthly</option>
              </select>
            </label>
            {form.recurrence === "SEMI_MONTHLY" && (
              <>
                <div className="window-fields day-fields">
                  {(["firstDay", "secondDay"] as const).map((field) => (
                    <label key={field}>
                      {field === "firstDay" ? "First day" : "Second day"}
                      <select
                        value={form[field]}
                        onChange={(event) => changeForm({ [field]: event.target.value })}
                        aria-describedby={
                          fieldError?.field === "days" ? "days-hint days-error" : "days-hint"
                        }
                        aria-invalid={
                          // With one day missing, only that list is wrong.
                          fieldError?.field === "days" &&
                          (!form[field] || Boolean(form.firstDay && form.secondDay))
                        }
                      >
                        <option value="">Choose a day</option>
                        {dayChoices.map(({ day, label }) => (
                          <option key={day} value={day}>
                            {label}
                          </option>
                        ))}
                      </select>
                    </label>
                  ))}
                </div>
                {fieldError?.field === "days" && (
                  <p className="form-error" id="days-error" role="alert">
                    {fieldError.text}
                  </p>
                )}
                <p className="form-note" id="days-hint">
                  In a shorter month, we use the last day.
                </p>
              </>
            )}
            <label>
              {form.recurrence === "SEMI_MONTHLY" ? "Start counting from" : "First date"}
              <input
                required
                type="date"
                value={form.date}
                onChange={(event) => setForm({ ...form, date: event.target.value })}
              />
            </label>
            {itemKind === "bill" && (
              <>
                <fieldset aria-describedby="movable-hint">
                  <legend>{MOVABILITY_QUESTION}</legend>
                  {movabilityChoices.map(({ value, label }) => (
                    <label key={value}>
                      <input
                        type="radio"
                        name="flexibility"
                        checked={form.flexibility === value}
                        onChange={() => changeForm({ flexibility: value })}
                      />
                      {label}
                    </label>
                  ))}
                </fieldset>
                {form.flexibility === "WINDOW" && (
                  <>
                    <div className="window-fields">
                      {(["windowStart", "windowEnd"] as const).map((field) => (
                        <label key={field}>
                          {field === "windowStart" ? "Earliest day" : "Latest day"}
                          <input
                            type="number"
                            step="any" // Our own message explains what is wrong.
                            value={form[field]}
                            onChange={(event) => changeForm({ [field]: event.target.value })}
                            aria-describedby={
                              fieldError?.field === "window" ? "window-error" : undefined
                            }
                            aria-invalid={fieldError?.field === "window"}
                          />
                        </label>
                      ))}
                    </div>
                    {fieldError?.field === "window" && (
                      <p className="form-error" id="window-error" role="alert">
                        {fieldError.text}
                      </p>
                    )}
                  </>
                )}
                <p className="form-note" id="movable-hint">
                  {MOVABILITY_HINT}
                </p>
              </>
            )}
            {itemError && (
              <p className="form-error" role="alert">
                {itemError}
              </p>
            )}
            <button className="primary-button form-submit" disabled={savingItem}>
              {savingItem ? "Saving…" : editingItem ? "Save changes" : "Save and project"}
            </button>
          </form>
        </Dialog>
      )}
    </main>
  );
}

/** Keeps forms opened from an email apart from the app, so they never share a signed-in person's data or requests. */
function App() {
  const [link, setLink] = useState(readEmailLink);
  const [authNotice, setAuthNotice] = useState("");

  useEffect(() => {
    // Opening a link in a tab that already shows the app only changes the hash.
    const openLink = () => setLink(readEmailLink());
    window.addEventListener("hashchange", openLink);
    return () => window.removeEventListener("hashchange", openLink);
  }, []);

  function closeLink(notice: string) {
    clearEmailLink();
    setAuthNotice(notice);
    setLink(null);
  }

  if (link)
    return (
      <AuthScreen
        key={link.token}
        link={link}
        onAuthenticated={() => closeLink("")}
        onLinkClosed={closeLink}
      />
    );
  return <CashflowApp authNotice={authNotice} />;
}

export default App;
