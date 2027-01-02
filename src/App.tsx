import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { FormEvent, MouseEvent, ReactNode, RefObject } from "react";
import { flushSync } from "react-dom";
import { answerText, missingParts } from "./answer";
import { dayStatus, longDate, statusMarks, statusWords } from "./calendar";
import {
  confirmSignUp,
  updateAccount,
  createOverride,
  deleteAccount,
  deleteItem,
  deleteOverride,
  exportAccount,
  exportSpreadsheet,
  getAccount,
  getAuthOptions,
  type AuthOptions,
  getItems,
  getOptimization,
  getPlanId,
  ServerError,
  getOverrides,
  markPaidEarly,
  getProjection,
  login,
  register,
  requestPasswordReset,
  requestSignUp,
  resetPassword,
  setCushion,
  setItemEnabled,
  signOutEverywhere,
  startDemo,
  updateBill,
  updateIncome,
} from "./api";
import type { Flexibility, NewItem, RecurrenceKind } from "./api";
import type { Account, Event, Optimization, Override, ProjectedDay, SavedItem } from "./api";
import { relativeDate, shortDate } from "./dates";
import { clearEmailLink, readEmailLink, signUpAddress } from "./emailLink";
import type { EmailLink } from "./emailLink";
import { AmountInput, DayFields, RecurrenceOptions } from "./fields";
import { chartBalance, money, plainAmount } from "./money";
import { safeToSpend } from "./safeToSpend";
import { CANNOT_CHECK, saveFailure, saveNewItem } from "./saveOnce";
import { DaysViewSwitch, ProjectionCalendar } from "./ProjectionCalendar";
import { useDaysView } from "./daysView";
import { listEntries, quietDates, quietWords } from "./quietDays";
import type { ListEntry } from "./quietDays";
import {
  billOf,
  marksOn,
  marksWarning,
  markWords,
  movedByRule,
  movedTag,
  MOVED_RULE,
  paidNotice,
  paidTag,
  unmarkedNote,
} from "./paidEarly";
import { DayEvents } from "./DayEvents";
import { onePress } from "./secondPress";
import {
  clearSession,
  endSession,
  getSession,
  rememberAccount,
  startSession,
  takeSignedOutNotice,
} from "./session";
import { Setup } from "./Setup";
import { SlowSaveNotice } from "./SlowSaveNotice";
import { hideSetup, isSetupHidden } from "./setupHidden";
import {
  BILL_GONE,
  firstDayBelowZero,
  MOVABILITY_HINT,
  MOVABILITY_QUESTION,
  movability,
  movabilityChoices,
  movableReason,
  NOT_ADVICE,
  ONLY_HERE,
  showsMove,
  suggestionState,
  suggestionWords,
  thingsToCheck,
  windowProblem,
} from "./suggestion";
import type { SuggestionState } from "./suggestion";
import { savedTheme, saveTheme, themes } from "./theme";
import { daysProblem, daysToSave, needsDays, repeats } from "./twiceAMonth";
import { purchaseProblem, whatIf } from "./whatIf";
import "./App.css";

// Each name is also the page's tab and title. "How it works" was "Assumptions" (owner decision, 2027-01-01).
type View = "Projection" | "Income" | "Bills" | "How it works" | "Settings";
const VIEWS: View[] = ["Projection", "Income", "Bills", "How it works", "Settings"];

/** The small label above each page's title, and the line under it. */
const PAGE_WORDS: Record<View, { eyebrow: string; subheading?: string }> = {
  Projection: { eyebrow: "Your next 90 days" },
  Income: { eyebrow: "Your plan", subheading: "Pay and other money coming in." },
  Bills: { eyebrow: "Your plan", subheading: "Bills and other payments going out." },
  "How it works": {
    eyebrow: "Good to know",
    subheading: "How your plan counts dates, pay, and bills.",
  },
  Settings: { eyebrow: "Your account" },
};
type ItemKind = "income" | "bill";

async function openDemo() {
  const result = await startDemo(relativeDate(0));
  startSession(result.access_token, result.account_id ?? null, true);
  return result;
}

function amount(value: string) {
  return Number(value);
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
          <span className="brand-mark" aria-hidden="true" />
          <span>cashflow</span>
        </div>
        <div className="auth-story">
          <h1>See when your balance could run low, up to 90 days ahead.</h1>
          <p>Add your balance, pay, and bills. No bank login needed.</p>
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
          <SlowSaveNotice />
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
        <h2 id="assumptions-title">The rules your plan follows</h2>
        <p>How dates, amounts, and suggestions are worked out.</p>
      </div>
      <div className="assumptions-grid">
        <article>
          <span className="assumption-index">01</span>
          <h3>Money and dates</h3>
          <p>
            Projections use US dollars and cents, and cover 90 days from your balance date. Bills
            and income dated that day are counted, unless you say they have already gone through.
            Safe to spend looks from today to the end of the projection, and counts today's bills
            and income. What if I buy this? counts a purchase on the day you pick, even on a
            weekend, and never changes your plan.
          </p>
        </article>
        <article>
          <span className="assumption-index">02</span>
          <h3>Business days</h3>
          <p>Saturdays, Sundays, and US federal holidays are not business days.</p>
        </article>
        <article>
          <span className="assumption-index">03</span>
          <h3>When money comes in</h3>
          <p>Money due on a day that is not a business day comes on the business day before.</p>
        </article>
        <article>
          <span className="assumption-index">04</span>
          <h3>When bills are paid</h3>
          <p>
            A fixed bill due on a day that is not a business day is paid on the next business day. A
            bill that can move is counted on its due date. A suggestion may move it to another
            business day it allows.
          </p>
        </article>
        <article>
          <span className="assumption-index">05</span>
          <h3>Bills that change</h3>
          <p>A bill whose amount changes is counted at its highest expected amount, to be safe.</p>
        </article>
        <article>
          <span className="assumption-index">06</span>
          <h3>Not financial advice</h3>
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
  onExportSpreadsheet,
  onDelete,
  onSignOutEverywhere,
  loading,
  canExport,
}: {
  /** Whether the full copy was downloaded. */
  onExport: () => Promise<boolean>;
  /** Rejects when the file could not be made. */
  onExportSpreadsheet: () => Promise<void>;
  onDelete: () => void;
  onSignOutEverywhere: () => void;
  loading: boolean;
  canExport: boolean;
}) {
  const [makingFile, setMakingFile] = useState(false);
  const [fileError, setFileError] = useState("");
  const [downloaded, setDownloaded] = useState("");
  const spreadsheetButton = useRef<HTMLButtonElement>(null);

  async function exportFile() {
    setMakingFile(true);
    setFileError("");
    setDownloaded("");
    try {
      await onExportSpreadsheet();
      setDownloaded("Spreadsheet downloaded");
    } catch {
      setFileError("Could not make the file. Check your connection and try again.");
    } finally {
      flushSync(() => setMakingFile(false));
      // The browser drops the keyboard from a button while it is disabled. Give it back, and nothing else.
      if (document.activeElement === document.body) spreadsheetButton.current?.focus();
    }
  }

  async function exportCopy() {
    setFileError("");
    setDownloaded("");
    if (await onExport()) setDownloaded("Full copy downloaded");
  }

  return (
    <section className="settings-panel panel" aria-labelledby="settings-title">
      <div className="settings-section">
        <ThemePicker />
      </div>
      <div className="settings-section settings-intro">
        <p className="eyebrow">Your data</p>
        <h2 id="settings-title">Keep your account in your hands</h2>
        <p>
          {canExport
            ? "Download a copy of your income, bills and projection."
            : "There is nothing to download until you have a plan."}
        </p>
        {canExport && (
          <div className="export-options">
            <div className="export-option">
              <button
                ref={spreadsheetButton}
                className="outline-button"
                onClick={() => void exportFile()}
                disabled={loading || makingFile}
                aria-describedby="spreadsheet-note"
              >
                {makingFile ? (
                  "Making the file…"
                ) : (
                  <>
                    Export a spreadsheet <span aria-hidden="true">↓</span>
                  </>
                )}
              </button>
              <p id="spreadsheet-note">
                An Excel file of your income, bills and next 90 days. Opens in Excel, Google Sheets
                or Numbers.
              </p>
            </div>
            <div className="export-option">
              <button
                className="outline-button"
                onClick={() => void exportCopy()}
                disabled={loading || makingFile}
                aria-describedby="full-copy-note"
              >
                {loading ? (
                  "Preparing export..."
                ) : (
                  <>
                    Export a full copy (JSON) <span aria-hidden="true">↓</span>
                  </>
                )}
              </button>
              <p id="full-copy-note">Every detail, for moving your plan or keeping a backup.</p>
            </div>
            {fileError && (
              <p className="form-error" role="alert">
                {fileError}
              </p>
            )}
            {/* Stays in the page while empty, so the message is read out when it appears. */}
            <div className="export-done" role="status">
              {downloaded && <p>{downloaded}</p>}
            </div>
          </div>
        )}
      </div>
      <div className="settings-section sign-out-everywhere">
        <h2 id="sign-out-everywhere-title">Sign out everywhere</h2>
        <p id="sign-out-everywhere-note">
          Ends every sign-in to this account, on every phone and computer, including this one.
        </p>
        <button
          className="outline-button"
          onClick={onSignOutEverywhere}
          disabled={loading}
          aria-describedby="sign-out-everywhere-note"
        >
          Sign out everywhere
        </button>
      </div>
      <div className="settings-section danger-section">
        <p className="eyebrow">Cannot be undone</p>
        <h2>Delete account</h2>
        <p>
          This permanently removes your account and all saved cash-flow data. This cannot be undone.
        </p>
        <button className="danger-action" onClick={onDelete} disabled={loading}>
          Delete account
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

function BalanceForm({
  onSave,
  onClose,
}: {
  onSave: (balance: string, date: string, dayComplete: boolean) => Promise<void>;
  onClose: () => void;
}) {
  const [balance, setBalance] = useState("");
  const [date, setDate] = useState(() => relativeDate(0));
  const [dayComplete, setDayComplete] = useState<boolean | null>(null);
  const [unanswered, setUnanswered] = useState(false);
  const firstAnswer = useRef<HTMLInputElement>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function handleSave(event: FormEvent) {
    event.preventDefault();
    setError("");
    if (dayComplete === null) {
      flushSync(() => setUnanswered(true));
      firstAnswer.current?.focus();
      return;
    }
    setSaving(true);
    try {
      await onSave(plainAmount(balance), date, dayComplete);
    } catch (saveError) {
      setError(saveFailure(saveError));
      setSaving(false);
    }
  }

  return (
    <Dialog labelledBy="balance-title" saving={saving} onClose={onClose}>
      <form className="item-form" onSubmit={handleSave}>
        <div className="panel-heading">
          <div>
            <p className="eyebrow">Keep your plan current</p>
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
          <AmountInput value={balance} onChange={setBalance} problem={BALANCE_PROBLEM} />
        </label>
        <label>
          Balance date
          <input
            required
            type="date"
            max={relativeDate(0)}
            value={date}
            onChange={(event) => {
              setDate(event.target.value);
              setDayComplete(null); // The answer was about the other day.
            }}
          />
        </label>
        <fieldset>
          <legend>
            Have all bills and pay for {date ? shortDate(date) : "that day"} already gone through?
          </legend>
          {[true, false].map((value) => (
            <label key={String(value)}>
              <input
                ref={value ? firstAnswer : undefined}
                type="radio"
                name="day-complete"
                checked={dayComplete === value}
                onChange={() => {
                  setDayComplete(value);
                  setUnanswered(false);
                }}
                aria-describedby={unanswered ? "answer-error" : undefined}
              />
              {value ? "Yes, or nothing was due" : "No, or only some"}
            </label>
          ))}
          <p className="form-note" role="status">
            {dayComplete === false &&
              "Enter your balance from before any of them. We will count them for you."}
          </p>
        </fieldset>
        {unanswered && (
          <p className="form-error" id="answer-error" role="alert">
            Choose yes or no.
          </p>
        )}
        <p className="form-note">Your income, bills, and moved dates stay as they are.</p>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <SlowSaveNotice />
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
        <SlowSaveNotice />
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
          <>
            <p className="form-note">Update your balance to see this.</p>
            <SlowSaveNotice />
          </>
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
            <SlowSaveNotice />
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
      <p className="advice-note">{NOT_ADVICE}</p>
    </aside>
  );
}

function blankItem() {
  return {
    name: "",
    amount: "",
    date: relativeDate(0),
    recurrence: "MONTHLY" as RecurrenceKind,
    firstDay: "",
    secondDay: "",
    flexibility: "FIXED" as Flexibility,
    windowStart: "15",
    windowEnd: "22",
    enabled: true,
  };
}

/** A day as the list shows it, month first as everywhere else in the app: "Dec" and "19". */
function listDate(date: string) {
  const day = new Date(`${date}T12:00:00`);
  return { month: day.toLocaleDateString(undefined, { month: "short" }), day: day.getDate() };
}

/**
 * What a screen reader says for a day in the list: "Saturday, Dec 19: No payments. $940". It holds the row's
 * own words in the same order, so a voice-control user can say what they see; only the weekday is added.
 */
function dayRowLabel(day: ProjectedDay, isMoved: (event: Event) => boolean) {
  const { month, day: number } = listDate(day.date);
  const events = day.events.map((event) => {
    const tag = paidTag(event, shortDate) || (isMoved(event) ? movedTag(event, shortDate) : "");
    const shown = `${amount(event.amount) > 0 ? "+" : ""}${money(amount(event.amount))}`;
    return `${event.name} ${shown}${tag ? `, ${tag}` : ""}`;
  });
  const below = amount(day.closing_balance) < 0 ? ", below zero" : "";
  const weekday = longDate(day.date).split(",")[0];
  return `${weekday}, ${month} ${number}: ${events.join(", ") || "No payments"}. ${money(amount(day.closing_balance))}${below}`;
}

/** One day in the list of days. Any day opens its details, as in the calendar. */
function DayListRow({
  day,
  isMoved,
  onOpen,
}: {
  day: ProjectedDay;
  isMoved: (event: Event) => boolean;
  onOpen: (day: ProjectedDay) => void;
}) {
  const below = amount(day.closing_balance) < 0;
  const { month, day: number } = listDate(day.date);
  return (
    <button
      type="button"
      className={below ? "day-row danger day-button" : "day-row day-button"}
      onClick={() => onOpen(day)}
      aria-label={dayRowLabel(day, isMoved)}
    >
      <div className="date-block">
        <span>{month}</span> <strong>{number}</strong>
      </div>{" "}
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
              {event.paid_early && (
                <>
                  {" "}
                  <span className="paid-tag">{paidTag(event, shortDate)}</span>
                </>
              )}
              {isMoved(event) && (
                <>
                  {" "}
                  <span className="moved-tag">{movedTag(event, shortDate)}</span>
                </>
              )}{" "}
            </span>
          ))
        ) : (
          <span className="quiet">No payments</span>
        )}
      </div>{" "}
      <strong className={below ? "day-balance negative" : "day-balance"}>
        {money(amount(day.closing_balance))}
        {below && <small> Below zero</small>}
      </strong>
    </button>
  );
}

/**
 * A run of days with no money in or out, as one row that opens to show those days under it. Its name is its
 * own words: "Dec 19 to Dec 27: No payments for 9 days. $940". Whether it is open is said by aria-expanded.
 */
function QuietDays({
  group,
  open,
  onToggle,
  children,
}: {
  group: Extract<ListEntry<ProjectedDay>, { kind: "quiet" }>;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  const id = `quiet-days-${group.key}`;
  const dates = quietDates(group, shortDate);
  const balance = money(amount(group.balance));
  return (
    <>
      <button
        type="button"
        className="quiet-group"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-label={`${dates}: ${quietWords(group)}. ${balance}`}
        onClick={onToggle}
      >
        <span className="quiet-dates">
          <strong>{dates}</strong> <span>{quietWords(group)}</span>
        </span>{" "}
        <strong className="day-balance">{balance}</strong>
      </button>
      {open && (
        <div className="quiet-days" id={id}>
          {children}
        </div>
      )}
    </>
  );
}

function CashflowApp({ authNotice }: { authNotice: string }) {
  const [token, setToken] = useState(() => getSession().token);
  const [isDemo, setIsDemo] = useState(() => getSession().isDemo);
  const [activeView, setActiveView] = useState<View>("Projection");
  const [days, setDays] = useState<ProjectedDay[]>([]);
  const [items, setItems] = useState<SavedItem[]>([]);
  const [optimization, setOptimization] = useState<Optimization | null>(null);
  const [overrides, setOverrides] = useState<Override[]>([]);
  const [accountId, setAccountId] = useState(() => getSession().accountId);
  const [cushion, setSavedCushion] = useState("0");
  const [balanceDayComplete, setBalanceDayComplete] = useState(false); // Whether the balance includes its whole day.
  const latestLoad = useRef(0);
  // Without a plan, setup comes first. "Continue" on the card opens the steps that are missing.
  const [settingUp, setSettingUp] = useState(() => !getSession().accountId);
  const [hasNoPlan, setHasNoPlan] = useState(false); // Only once the server says so.
  const [setupHidden, setSetupHidden] = useState(false);
  const tries = useRef<NewItem[]>([]); // New items that may have been saved although the reply was lost.
  const [showAllDays, setShowAllDays] = useState(false);
  const [openQuiet, setOpenQuiet] = useState<string[]>([]); // The first date of each quiet run that is open.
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
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [selectedDay, setSelectedDay] = useState<ProjectedDay | null>(null);
  const [markingPaid, setMarkingPaid] = useState(false);
  const [dayView, setDayView] = useDaysView();
  const [deletingItem, setDeletingItem] = useState<SavedItem | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const addButton = useRef<HTMLButtonElement>(null);
  const deleteButton = useRef<HTMLButtonElement>(null);
  const focusAfterLoad = useRef<Element>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const suggestionHeading = useRef<HTMLHeadingElement>(null);
  const [undoNote, setUndoNote] = useState("");
  const undoNotice = useRef<HTMLParagraphElement>(null);
  // The plan on the screen is from before the last change, so its suggestion may no longer be right.
  const [isPlanOld, setIsPlanOld] = useState(false);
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

  /** Returns null when a newer load replaced this one, so an old answer never overwrites new data. */
  const refreshAccount = useCallback(async (id: number) => {
    const load = ++latestLoad.current;
    setLoading(true);
    setUndoNote("");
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
      if (load !== latestLoad.current) return null;
      setSavedCushion(account.cushion);
      setBalanceDayComplete(account.day_complete ?? false);
      setDays(projection);
      setItems([...incomes, ...bills]);
      setOptimization(savedOptimization);
      setOverrides(savedOverrides);
      setIsPlanOld(false);
      return { account, projection };
    } catch (loadError) {
      if (load !== latestLoad.current) return null;
      setIsPlanOld(true);
      throw loadError;
    } finally {
      if (load === latestLoad.current) setLoading(false);
    }
  }, []);

  function openPlan(id: number) {
    rememberAccount(id);
    setAccountId(id);
    setSettingUp(false);
  }

  /** Setup opens only for someone the server has no plan for. A second plan would hide the first. */
  const findPlan = useCallback(async () => {
    setLoading(true);
    try {
      const id = await getPlanId();
      setError("");
      if (id) openPlan(id);
      else setHasNoPlan(true);
    } catch {
      setError(CANNOT_CHECK);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    // The check owns loading state, like the refresh below.
    if (token && !accountId && !hasNoPlan) void findPlan();
  }, [token, accountId, hasNoPlan, findPlan]);

  useEffect(() => {
    if (!accountId || settingUp) return; // Setup loads the plan once, after its last step.
    // The refresh owns loading state and synchronizes the account snapshot.
    refreshAccount(accountId)
      .then((current) => {
        // Balances are typed in, never read from a bank, so nothing here says "synced".
        if (current) setNotice("");
      })
      .catch(() =>
        setError(
          isDemo
            ? "Your sample plan could not be loaded. If it has expired, choose Start over."
            : "The saved projection could not be loaded.",
        ),
      );
  }, [accountId, isDemo, settingUp, refreshAccount]);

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
  /** Whether the weekend and holiday rule moved a payment off its own date. */
  const isMoved = (event: Event) => movedByRule(event, items);
  const listHasMoved = visibleDays.some((day) => day.events.some(isMoved));
  const chart = createChart(days);
  const activeItems = items.filter((item) =>
    activeView === "Income" ? item.kind === "income" : item.kind === "bill",
  );
  const suggestion =
    accountId && optimization ? findSuggestion(days, cushion, items, optimization) : null;
  const unchosenDays = items.filter((item) => item.enabled && needsDays(item.recurrence));
  const planStart = days[0]?.date ?? "";
  // A move that was over before the balance date no longer affects the projection.
  const inPlan = (override: Override) =>
    (override.occurrence_date >= planStart || override.new_date >= planStart) &&
    items.some((item) => item.kind === "bill" && item.item_id === override.item_id);
  // Moves from a suggestion. Payments marked paid early are listed apart, each with its own Undo.
  const appliedOverride = overrides.findLast(
    (override) => !override.paid_early && inPlan(override),
  );
  const paidMarks = overrides
    .filter((override) => override.paid_early && inPlan(override))
    .reverse();
  // A bill's new dates remove its paid-early marks that no longer match a payment, so the form says so first.
  const savedRule = editingItem?.recurrence;
  const datesChanged =
    savedRule !== undefined &&
    (form.date !== savedRule.anchor ||
      form.recurrence !== savedRule.kind ||
      (form.recurrence === "SEMI_MONTHLY" &&
        (form.firstDay !== String(savedRule.day_of_month ?? "") ||
          form.secondDay !== String(savedRule.second_day_of_month ?? ""))));
  const marksNote =
    editingItem?.kind === "bill" && datesChanged
      ? marksWarning(marksOn(editingItem.item_id, overrides, planStart))
      : "";
  // The open day, as the plan shows it now.
  const shownDay =
    selectedDay && (days.find((day) => day.date === selectedDay.date) ?? selectedDay);

  /** Whether the balance already includes a bill that went back to its own date. */
  function isCovered(
    { item_id, bill_name, occurrence_date }: Override,
    { account, projection }: { account: Account; projection: ProjectedDay[] },
  ) {
    const isActive = items.some((item) => item.item_id === item_id && item.enabled);
    const isCounted = projection.some((day) =>
      day.events.some(
        (event) =>
          event.kind === "bill" &&
          event.name === bill_name &&
          event.source_date === occurrence_date,
      ),
    );
    return isActive && occurrence_date <= account.as_of && !isCounted;
  }

  /** Applies or undoes a move, then says what the suggestion is now. */
  async function changeSchedule(
    button: HTMLElement,
    change: () => Promise<unknown>,
    done: string,
    undone?: Override,
  ) {
    if (!accountId) return;
    setAnnounceSuggestion(false);
    setLoading(true);
    setError("");
    let changed = false;
    let note = "";
    try {
      await change();
      const plan = await refreshAccount(accountId);
      if (undone && plan && isCovered(undone, plan)) {
        const day = shortDate(undone.occurrence_date);
        note = undone.paid_early
          ? unmarkedNote(undone.bill_name, undone.occurrence_date, shortDate, true)
          : `${undone.bill_name} is back on ${day}. Your balance already includes that day, so it is not counted again.`;
      }
      changed = true;
    } catch (changeError) {
      setError(changeError instanceof Error ? changeError.message : "Could not change your plan.");
      // The suggestion may be out of date, so look for a new one. The message stays.
      await refreshAccount(accountId).catch(() => undefined);
    }
    flushSync(() => {
      setUndoNote(note);
      if (changed) setNotice(done);
      setLoading(false);
    });
    if (note) {
      undoNotice.current?.focus(); // Brings it into view and reads it out.
      return setAnnounceSuggestion(true);
    }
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
      () =>
        createOverride(accountId, move.item_id, move.original_date, move.new_date).catch(
          (error) => {
            // Names the move, because a different suggestion may load while this message stays.
            throw new Error(
              error instanceof ServerError
                ? `Could not move ${move.bill_name} to ${shortDate(move.new_date)}. ${error.message}`
                : "Could not apply this change. Check your connection and try again.",
            );
          },
        ),
      "Change applied to your plan",
    );
  }

  function handleUndoRecommendation(event: MouseEvent<HTMLButtonElement>) {
    if (!accountId || !appliedOverride) return;
    void changeSchedule(
      event.currentTarget,
      () => deleteOverride(accountId, appliedOverride.id),
      "Change undone",
      appliedOverride,
    );
  }

  function handleUndoPaid(button: HTMLElement, mark: Override) {
    if (!accountId) return;
    void changeSchedule(
      button,
      () => deleteOverride(accountId, mark.id),
      unmarkedNote(mark.bill_name, mark.occurrence_date, shortDate, false),
      mark,
    );
  }

  /** Marks one payment paid early. A refusal is thrown, so the form can show it. */
  async function handleMarkPaid(event: Event, paidDate: string, inBalance: boolean) {
    const bill = billOf(event, items);
    if (!accountId || !bill) throw new ServerError(`${event.name} is no longer in your plan.`, 404);
    await markPaidEarly(accountId, bill.item_id, event.source_date, paidDate, inBalance);
    setError("");
    try {
      await refreshAccount(accountId);
      setNotice(paidNotice(event.name, event.source_date, paidDate, shortDate, inBalance));
    } catch {
      setError("It was marked paid early, but the new projection could not be loaded.");
    }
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

  /** Downloads the full copy. Settings says when it is done; a failure shows above the page. */
  async function handleExport() {
    if (!accountId) return false;
    setLoading(true);
    setError("");
    try {
      const data = await exportAccount(accountId);
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `cashflow-account-${accountId}.json`;
      link.click();
      URL.revokeObjectURL(url);
      return true;
    } catch (exportError) {
      setError(
        exportError instanceof Error ? exportError.message : "Could not export your account.",
      );
      return false;
    } finally {
      setLoading(false);
    }
  }

  /** Downloads the plan as a workbook. Its name has the local date and nothing the person typed. */
  async function handleExportSpreadsheet() {
    if (!accountId) return;
    const file = await exportSpreadsheet(accountId);
    if (file.size === 0) throw new Error("The spreadsheet was empty");
    const url = URL.createObjectURL(file);
    const link = document.createElement("a");
    link.href = url;
    link.download = `cash-flow-plan-${relativeDate(0)}.xlsx`;
    document.body.append(link);
    link.click();
    link.remove();
    // Some browsers start reading the file only after the click returns.
    setTimeout(() => URL.revokeObjectURL(url), 1000);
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

  async function handleSignOutEverywhere() {
    if (
      !window.confirm(
        "Sign out on every device? You'll need to sign in again everywhere, including here.",
      )
    )
      return;
    setLoading(true);
    setError("");
    setNotice("Signing out on every device...");
    try {
      await signOutEverywhere();
      endSession("Signed out on every device.");
    } catch (signOutError) {
      setNotice("");
      setError(
        signOutError instanceof ServerError && signOutError.explained
          ? signOutError.message
          : "Could not sign out on every device. Try again in a moment.",
      );
    } finally {
      setLoading(false);
    }
  }

  async function handleUpdateBalance(balance: string, date: string, dayComplete: boolean) {
    if (!accountId) return;
    /** Loads the plan again behind the form, because the old suggestion may no longer be right. */
    const reload = () => {
      setIsPlanOld(true);
      void refreshAccount(accountId).catch(() =>
        setError("The saved projection could not be loaded."),
      );
    };
    try {
      await updateAccount(accountId, balance, date, dayComplete);
    } catch (saveError) {
      // A lost reply can mean that it was saved.
      if (!(saveError instanceof ServerError) || saveError.status >= 500) reload();
      throw saveError; // The form shows it.
    }
    setIsPlanOld(true);
    let saved: Account;
    try {
      saved = await getAccount(accountId); // The reply to the change has only an id.
    } catch {
      setShowBalance(false);
      setError("Your balance was saved, but the new projection could not be loaded.");
      return;
    }
    if (saved.day_complete !== dayComplete) {
      // An older server ignores the answer. Its numbers would be wrong without any sign of it.
      reload();
      throw new ServerError(
        "Your answer about that day was not saved. Try again in a few minutes.",
        200,
      );
    }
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

  /** Shows a new item before the plan is loaded, also when loading it fails. */
  function keepItem(item_id: number, item: NewItem) {
    const saved: SavedItem = { variance_pct: "0", enabled: true, ...item, item_id };
    setItems((current) => [...current.filter((other) => other.item_id !== item_id), saved]);
  }

  function closeItemForm() {
    setShowForm(false);
    if (editingItem) setForm(blankItem()); // Or the next new item would start as a copy.
    setEditingItem(null);
    setItemError("");
    setFieldError(null);
    // The item may have been saved after all. Show it, so nobody adds it again.
    if (tries.current.length && accountId) refreshAccount(accountId).catch(() => undefined);
    tries.current = [];
  }

  /** Changes part of the item form. An error about those fields no longer applies. */
  function changeForm(change: Partial<typeof form>) {
    setForm({ ...form, ...change });
    setFieldError(null);
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!accountId) return;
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
    try {
      if (editingItem) {
        if (editingItem.kind === "income")
          await updateIncome(
            accountId,
            editingItem.item_id,
            form.name,
            amount,
            recurrence,
            form.enabled,
          );
        else
          await updateBill(
            accountId,
            editingItem.item_id,
            form.name,
            amount,
            recurrence,
            form.flexibility,
            windowStart,
            windowEnd,
            form.enabled,
          );
      } else {
        const knownIds = items.map((item) => item.item_id);
        const item: NewItem = {
          kind: itemKind,
          name: form.name,
          amount,
          recurrence,
          ...(itemKind === "bill" && {
            flexibility: form.flexibility,
            window_start: windowStart,
            window_end: windowEnd,
          }),
        };
        const id = await saveNewItem(tries, accountId, knownIds, item, (found) =>
          keepItem(found.item_id, found),
        );
        keepItem(id, item);
      }
      flushSync(closeItemForm);
      focusAfterLoad.current = document.activeElement;
      setForm(blankItem());
      setSavingItem(false); // Another form can open while the plan reloads.
      await refreshAfterSaving(
        accountId,
        "Your item was saved",
        editingItem ? "Changes saved to your account" : "Saved to your account",
      );
    } catch (submitError) {
      setItemError(saveFailure(submitError));
      setSavingItem(false);
    }
  }

  const incomes = items.filter((item) => item.kind === "income");
  const bills = items.filter((item) => item.kind === "bill");
  const missing = missingParts(incomes, bills);
  const showMissing =
    missing.length > 0 &&
    !isDemo &&
    !setupHidden &&
    accountId !== null &&
    !isSetupHidden(accountId);

  const isSetupOpen = settingUp && (accountId !== null || hasNoPlan);
  // After "Continue" on the card there is a plan, so Income and Bills show what is saved.
  const inSetup =
    isSetupOpen &&
    (activeView === "Projection" ||
      (!optimization && (activeView === "Income" || activeView === "Bills")));

  // Settings adds nothing to the plan, and the Income and Bills lists have their own add button.
  const showAddItem =
    activeView === "Projection" ||
    ((activeView === "Income" || activeView === "Bills") && !(optimization && suggestion));

  let subheading = inSetup ? "" : (PAGE_WORDS[activeView].subheading ?? "");
  if (activeView === "Projection" && !inSetup && optimization)
    subheading = answerText(days, relativeDate(0), { incomes, bills }, shortDate, money);

  function finishSetup() {
    flushSync(() => {
      setSettingUp(false);
      setActiveView("Projection");
      setOptimization(null); // What was loaded before does not have the new items.
      setError("");
    });
    title.current?.focus();
  }

  function handleHideSetup() {
    if (!accountId) return;
    hideSetup(accountId);
    flushSync(() => setSetupHidden(true));
    title.current?.focus();
  }

  // At the top of the plan's pages, and beside the suggestion that explains them.
  const scheduleButtons = (
    <>
      {appliedOverride && (
        <button className="outline-button" onClick={handleUndoRecommendation} disabled={loading}>
          Undo change <span>↶</span>
        </button>
      )}
      {suggestion?.bill && (
        <button
          className="primary-button"
          onClick={handleApplyRecommendation}
          disabled={loading || isPlanOld}
        >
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
          setSettingUp(!newAccountId);
        }}
      />
    );

  return (
    <main className="app-shell">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true" />
          <span>cashflow</span>
        </div>
        <nav aria-label="Main navigation">
          {VIEWS.map((item) => (
            <button
              className={activeView === item ? "nav-item active" : "nav-item"}
              aria-current={activeView === item ? "page" : undefined}
              key={item}
              onClick={() => {
                // The last action's message belongs to the page it happened on.
                if (item !== activeView) setNotice("");
                setActiveView(item);
              }}
            >
              {item}
            </button>
          ))}
        </nav>
        <button className="profile" onClick={() => endSession()}>
          Sign out
        </button>
      </header>
      <section className="content">
        <div className="heading-row">
          <div>
            <p className="eyebrow">
              {inSetup ? "Getting started" : PAGE_WORDS[activeView].eyebrow}
            </p>
            <h1 ref={title} tabIndex={-1}>
              {inSetup ? "Set up your plan" : activeView}
            </h1>
            {subheading && <p className="subheading">{subheading}</p>}
          </div>
          {/* How it works and Settings change nothing in the plan, so they have no plan buttons. */}
          {activeView !== "How it works" &&
            activeView !== "Settings" &&
            !inSetup &&
            (optimization || !settingUp) && (
              <div className="heading-actions">
                {scheduleButtons}
                {showAddItem && (
                  <button
                    className="primary-button"
                    onClick={() => {
                      setEditingItem(null);
                      setShowForm(true);
                    }}
                  >
                    <span>+</span> Add item
                  </button>
                )}
              </div>
            )}
        </div>
        {error && (
          <div className="notice error-notice">
            <span role="alert">{error}</span>
            <button
              className="retry-button"
              onClick={() =>
                accountId
                  ? refreshAccount(accountId)
                      .then((current) => current && setError(""))
                      .catch(() => undefined)
                  : findPlan()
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
        {undoNote && (
          <p className="notice undo-note" ref={undoNotice} tabIndex={-1}>
            {undoNote}
          </p>
        )}
        <p className="sr-only" role="status">
          {announceSuggestion && suggestion?.heading}
        </p>
        {isSetupOpen && (
          // Stays while another page is open, so nothing typed is lost.
          <div hidden={!inSetup}>
            <Setup
              accountId={accountId}
              items={items}
              missing={missing}
              onAccount={(id) => {
                rememberAccount(id);
                setAccountId(id);
              }}
              onPlanFound={(id) => {
                flushSync(() => openPlan(id));
                title.current?.focus();
              }}
              onItem={keepItem}
              onDone={finishSetup}
              shown={inSetup}
            />
          </div>
        )}
        {activeView === "Settings" ? (
          <SettingsPanel
            canExport={accountId !== null}
            onExport={handleExport}
            onExportSpreadsheet={handleExportSpreadsheet}
            onDelete={handleDeleteAccount}
            onSignOutEverywhere={handleSignOutEverywhere}
            loading={loading}
          />
        ) : activeView === "How it works" ? (
          <AssumptionsPanel />
        ) : inSetup ? null : !optimization || !suggestion ? (
          !error && (
            <p className="empty-state" role="status">
              Loading your plan…
            </p>
          )
        ) : (
          <>
            {activeView === "Projection" && (
              <>
                {showMissing && (
                  <section
                    className="setup-card panel"
                    aria-labelledby="finish-title"
                    {...onePress}
                  >
                    <h2 id="finish-title">Finish setting up</h2>
                    <ul>
                      {missing.map((part) => (
                        <li key={part}>{part}</li>
                      ))}
                    </ul>
                    <div className="setup-actions">
                      <button
                        className="primary-button"
                        onClick={() => setSettingUp(true)}
                        disabled={loading}
                      >
                        Continue
                      </button>
                      <button className="outline-button" onClick={handleHideSetup}>
                        Hide this
                      </button>
                    </div>
                  </section>
                )}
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
                    {days.length > 0 && (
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
                <SafeToSpendCard
                  days={days}
                  cushion={cushion}
                  hasBills={bills.length > 0}
                  onChangeCushion={() => setShowCushion(true)}
                  onTryPurchase={() => setShowPurchase(true)}
                />
                {paidMarks.length > 0 && (
                  <section className="paid-marks panel" aria-labelledby="paid-marks-title">
                    <h2 id="paid-marks-title">Paid early</h2>
                    <ul>
                      {paidMarks.map((mark) => (
                        <li key={mark.id}>
                          <span>
                            <strong>{mark.bill_name}</strong>: {markWords(mark, shortDate)}
                          </span>
                          <button
                            className="outline-button"
                            onClick={(event) => handleUndoPaid(event.currentTarget, mark)}
                            disabled={loading}
                            aria-label={`Undo ${mark.bill_name}, ${markWords(mark, shortDate)}`}
                          >
                            Undo
                          </button>
                        </li>
                      ))}
                    </ul>
                  </section>
                )}
              </>
            )}
            {activeView === "Income" || activeView === "Bills" ? (
              <section className="item-library panel">
                <div className="panel-heading">
                  <div>
                    <h2>Your {activeView.toLowerCase()}</h2>
                    <p>
                      {activeView === "Income"
                        ? "Your plan counts each one on the day it comes in."
                        : "Your plan counts each one on the day it is paid."}
                    </p>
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
                {!activeItems.length && (
                  <p className="empty-state">No {activeView.toLowerCase()} added yet.</p>
                )}
                <div className="saved-items">
                  {activeItems.map((item) => (
                    <div
                      className={item.enabled ? "saved-item" : "saved-item disabled"}
                      key={`${item.kind}-${item.item_id}`}
                    >
                      <div className="item-copy">
                        <strong>{item.name}</strong>
                        <span>
                          {repeats(item.recurrence)} ·{" "}
                          <span className="item-date">{shortDate(item.recurrence.anchor)}</span>
                        </span>
                        {/* Only a bill that can move says so; most cannot. */}
                        {item.kind === "bill" && movability(item) && (
                          <span className="item-moves">{movability(item)}</span>
                        )}
                        {needsDays(item.recurrence) && (
                          <span>Days not chosen. Using the 1st and 15th.</span>
                        )}
                        {!item.enabled && (
                          <span className="item-status" aria-label={`${item.name} is paused`}>
                            Paused
                          </span>
                        )}
                      </div>
                      <strong className="item-amount">{money(amount(item.amount))}</strong>
                      <div className="item-actions">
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
                  <SuggestionPanel
                    suggestion={suggestion}
                    optimization={optimization}
                    balanceDate={planStart}
                    headingRef={suggestionHeading}
                    actions={scheduleButtons}
                    onReview={handleReview}
                  />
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
                    <div className="day-view-actions">
                      <DaysViewSwitch view={dayView} onChange={setDayView} />
                      {dayView === "list" && (
                        <button
                          className="text-button"
                          onClick={() => setShowAllDays(!showAllDays)}
                        >
                          {showAllDays ? "Show less" : "View all days"} <span>→</span>
                        </button>
                      )}
                    </div>
                  </div>
                  {dayView !== "list" ? (
                    <ProjectionCalendar
                      view={dayView}
                      days={days}
                      cushion={cushion}
                      isMoved={isMoved}
                      onOpen={setSelectedDay}
                    />
                  ) : (
                    <>
                      <div className="day-list">
                        {listEntries(visibleDays, days, relativeDate(0), cushion).map((entry) =>
                          entry.kind === "day" ? (
                            <DayListRow
                              key={entry.day.date}
                              day={entry.day}
                              isMoved={isMoved}
                              onOpen={setSelectedDay}
                            />
                          ) : (
                            <QuietDays
                              key={entry.key}
                              group={entry}
                              open={openQuiet.includes(entry.key)}
                              onToggle={() =>
                                setOpenQuiet((open) =>
                                  open.includes(entry.key)
                                    ? open.filter((key) => key !== entry.key)
                                    : [...open, entry.key],
                                )
                              }
                            >
                              {entry.days.map((day) => (
                                <DayListRow
                                  key={day.date}
                                  day={day}
                                  isMoved={isMoved}
                                  onOpen={setSelectedDay}
                                />
                              ))}
                            </QuietDays>
                          ),
                        )}
                      </div>
                      {listHasMoved && <p className="moved-rule">{MOVED_RULE}</p>}
                    </>
                  )}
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
            <SlowSaveNotice />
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
      <SlowSaveNotice onPage />
      <footer>
        <span>cashflow</span>
        <span>{loading || (!settingUp && !optimization && !error) ? "Loading…" : notice}</span>
        <span>90 days · US dollars</span>
      </footer>
      {shownDay && (
        <Dialog
          labelledBy="shortfall-title"
          saving={markingPaid}
          onClose={() => setSelectedDay(null)}
        >
          <section className="detail-panel">
            <button
              className="close-button"
              onClick={() => setSelectedDay(null)}
              disabled={markingPaid}
              aria-label="Close"
            >
              ×
            </button>
            <p className="eyebrow">
              {amount(shownDay.closing_balance) < 0 ? "Negative day" : "Projected day"}
            </p>
            <h2 id="shortfall-title">{longDate(shownDay.date)}</h2>
            <p>
              Opening balance: <strong>{money(amount(shownDay.opening_balance))}</strong>
            </p>
            <DayEvents
              events={shownDay.events}
              isMoved={isMoved}
              amountOf={(event) => money(amount(event.amount))}
              balance={
                days[0]
                  ? {
                      date: days[0].date,
                      amount: money(amount(days[0].opening_balance)),
                      complete: balanceDayComplete,
                    }
                  : null
              }
              disabled={loading}
              onSave={handleMarkPaid}
              onSaving={setMarkingPaid}
            />
            <p>
              Closing balance:{" "}
              <strong className={amount(shownDay.closing_balance) < 0 ? "negative" : undefined}>
                {money(amount(shownDay.closing_balance))}
              </strong>
            </p>
            <p className={`day-status ${dayStatus(shownDay.closing_balance, cushion)}`}>
              {statusMarks[dayStatus(shownDay.closing_balance, cushion)]}{" "}
              {statusWords[dayStatus(shownDay.closing_balance, cushion)]}
            </p>
            {amount(shownDay.closing_balance) < 0 && (
              <p className="fine-print">
                The bills on this day take the balance below $0. The closing balance counts
                everything that happens that day.
              </p>
            )}
            <SlowSaveNotice />
          </section>
        </Dialog>
      )}
      {showForm && (
        <Dialog labelledBy="item-title" saving={savingItem} onClose={closeItemForm}>
          <form className="item-form" onSubmit={handleSubmit}>
            <div className="panel-heading">
              <div>
                <p className="eyebrow">{editingItem ? "Edit saved item" : "Add to projection"}</p>
                <h2 id="item-title">{editingItem ? "Edit item" : "New item"}</h2>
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
            <div className="segmented">
              <button
                type="button"
                className={itemKind === "bill" ? "selected" : ""}
                aria-pressed={itemKind === "bill"}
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
                aria-pressed={itemKind === "income"}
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
                <RecurrenceOptions />
              </select>
            </label>
            {form.recurrence === "SEMI_MONTHLY" && (
              <DayFields
                firstDay={form.firstDay}
                secondDay={form.secondDay}
                error={fieldError?.field === "days" ? fieldError.text : null}
                onChange={changeForm}
              />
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
            {editingItem?.kind === "bill" && (
              <p className="form-note marks-warning" role="status">
                {marksNote}
              </p>
            )}
            {itemError && (
              <p className="form-error" role="alert">
                {itemError}
              </p>
            )}
            <SlowSaveNotice />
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
  const [authNotice, setAuthNotice] = useState(takeSignedOutNotice);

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
