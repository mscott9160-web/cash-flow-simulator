import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentRef,
  type ReactNode,
  type Ref,
} from "react";

import { Ionicons } from "@expo/vector-icons";
import { SafeAreaProvider, useSafeAreaInsets } from "react-native-safe-area-context";
import { answerText, missingParts } from "./answer";
import {
  updateAccount,
  createOverride,
  deleteAccount,
  isActiveSession,
  onSessionEnded,
  requestPasswordReset,
  requestSignUp,
  deleteItem,
  deleteOverride,
  exportAccount,
  exportSpreadsheet,
  getAccount,
  getAuthOptions,
  getBills,
  getIncomes,
  getOptimization,
  getOverrides,
  getProjection,
  markPaidEarly,
  hideSetup,
  isSetupHidden,
  restoreSession,
  setCushion,
  setItemEnabled,
  signIn,
  signOut,
  signOutEverywhere,
  updateBill,
  updateIncome,
  type Bill,
  type BillFlexibility,
  type Event,
  type Optimization,
  type Override,
  type ProjectedDay,
  type RecurrenceKind,
  type SavedItem,
  ServerError,
} from "./api";
import {
  COULD_NOT_MAKE_FILE,
  EXPORTS,
  FULL_COPY,
  MAKING_FILE,
  SPREADSHEET,
  fullCopyName,
  spreadsheetName,
  type ExportKey,
} from "./exportFiles";
import { safeToSpend } from "./safeToSpend";
import { ShareError, shareFile } from "./shareFile";
import { saveBalance, undoNote } from "./planChanges";
import { couldNotSave, useSaveItem } from "./saveItem";
import { dayStatus, itemCount, longDate, STATUS } from "./calendar";
import { ProjectionCalendar, ViewSwitch } from "./ProjectionCalendar";
import { useDaysView } from "./daysView";
import { listEntries, quietDates, quietLabel, quietWords, type ListEntry } from "./quietDays";
import { DayEvents } from "./DayEvents";
import {
  billOf,
  marksOn,
  marksWarning,
  markWords,
  movedByRule,
  movedTag,
  MOVED_RULE,
  paidTag,
  unmarkedNote,
  type Balance,
} from "./paidEarly";
import { Setup } from "./Setup";
import { SlowSaveNotice } from "./SlowSaveNotice";
import {
  BILL_GONE,
  firstDayBelowZero,
  movability,
  MOVABILITY_HINT,
  MOVABILITY_QUESTION,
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
import { daysProblem, daysToSave, needsDays, repeats } from "./twiceAMonth";
import { purchaseProblem, whatIf } from "./whatIf";
import { themed, themeChoices, ThemeProvider, useTheme } from "./useTheme";
import { fontSizes, fonts, radii, spacing } from "./theme";
import {
  AccessibilityInfo,
  Action,
  Alert,
  AppState,
  DateField,
  Field,
  Header,
  Keyboard,
  KeyboardAvoidingView,
  Loading,
  Modal,
  Platform,
  Pressable,
  RadioRow,
  RepeatChoices,
  Screen,
  ScrollView,
  StyleSheet,
  Text,
  TwoDays,
  View,
  dateLabel,
  isAmount,
  money,
  plainAmount,
  shortMoney,
  today,
  useStyles,
  useWindowDimensions,
} from "./ui";

const useRecommendationStyles = themed((color) =>
  StyleSheet.create({
    recommendation: {
      backgroundColor: color.tint,
      borderWidth: 1,
      borderColor: color.line,
      padding: 18,
      marginTop: spacing.xxl,
    },
    recommendationTitle: {
      color: color.ink,
      fontFamily: fonts.serif,
      fontSize: 22,
      marginBottom: 7,
    },
    recommendationText: { color: color.ink, fontSize: fontSizes.base, lineHeight: 21 },
    checks: {
      borderTopWidth: 1,
      borderTopColor: color.line,
      paddingTop: 14,
      marginTop: spacing.lg,
    },
    check: { color: color.ink, fontSize: fontSizes.base, lineHeight: 21, marginTop: 6 },
    applied: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      backgroundColor: color.panel,
      borderWidth: 1,
      borderColor: color.line,
      padding: spacing.lg,
      marginTop: 14,
    },
    appliedCopy: { flex: 1, paddingRight: spacing.md },
    undo: { borderWidth: 1, borderColor: color.accent, paddingHorizontal: 14, paddingVertical: 10 },
    undoText: { color: color.accent, fontSize: fontSizes.md, fontWeight: "700" },
  }),
);
const useItemStyles = themed((color) =>
  StyleSheet.create({
    itemsHeader: {
      flexDirection: "row",
      alignItems: "baseline",
      justifyContent: "space-between",
      marginTop: 34,
      marginBottom: spacing.md,
    },
    row: {
      backgroundColor: color.panel,
      borderWidth: 1,
      borderColor: color.line,
      padding: spacing.lg,
      marginBottom: 10,
    },
    copy: { marginBottom: 14 },
    titleLine: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: spacing.sm,
    },
    name: { color: color.ink, fontSize: fontSizes.lg, fontWeight: "700", flex: 1 },
    amount: { color: color.ink, fontFamily: fonts.serif, fontSize: fontSizes.lg },
    moves: { color: color.ink },
    state: { color: color.muted, fontSize: fontSizes.sm, fontWeight: "800", marginTop: spacing.xs },
    pausedText: { color: color.muted },
    details: { color: color.muted, fontSize: fontSizes.sm, lineHeight: 19, marginTop: spacing.xs },
    daysMissing: { color: color.ink, fontWeight: "700" },
    actions: { flexDirection: "row", justifyContent: "flex-end", gap: 18 },
    actionText: { color: color.accent, fontSize: fontSizes.sm, fontWeight: "800" },
    deleteText: { color: color.danger, fontSize: fontSizes.sm, fontWeight: "800" },
  }),
);
/** Today's date, kept right when the app is opened again on a later day. */
function useToday() {
  const [, setDate] = useState(today); // Draws the page again when the day changes.
  useEffect(() => {
    const subscription = AppState.addEventListener("change", () => setDate(today()));
    return () => subscription.remove();
  }, []);
  return today();
}
function balanceProblem(balance: string, date: string) {
  return isAmount(balance) ? balanceDateProblem(date) : "Enter a balance, such as 1200.50.";
}
function balanceDateProblem(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return "Enter the date as YYYY-MM-DD.";
  return value > today() ? "The balance date cannot be in the future." : "";
}

const BALANCE_NOT_SHOWN = "Your balance was saved, but the new projection could not be loaded.";

type Session = { token: string; accountId: number | null };

export default function App() {
  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <CashflowApp />
      </ThemeProvider>
    </SafeAreaProvider>
  );
}
function CashflowApp() {
  const [session, setSession] = useState<Session | null>(null);
  const [projection, setProjection] = useState<ProjectedDay[]>([]);
  const [optimization, setOptimization] = useState<Optimization | null>(null);
  const [overrides, setOverrides] = useState<Override[]>([]);
  const [incomes, setIncomes] = useState<SavedItem[]>([]);
  const [bills, setBills] = useState<Bill[]>([]);
  const [cushion, setSavedCushion] = useState<string | null>(null); // null until the plan loads
  const [balanceDayComplete, setBalanceDayComplete] = useState(false); // Whether the balance includes its whole day.
  const [finishing, setFinishing] = useState(false); // Adding the parts that setup skipped.
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [signedOutNotice, setSignedOutNotice] = useState(""); // Shown once on the sign-in screen.
  useEffect(() => {
    restoreSession()
      .then((saved) => {
        setSession(saved);
        setLoading(false);
      })
      .catch(() => setLoading(false));
  }, []);
  useEffect(() => onSessionEnded(logout), []);
  // Changes at once on sign-out, so an answer to the last person cannot start a refresh for the next one.
  const activeToken = useRef<string | undefined>(undefined);
  useEffect(() => {
    activeToken.current = session?.token;
    if (session?.accountId) refresh(session.token, session.accountId);
  }, [session?.token, session?.accountId]); // eslint-disable-line react-hooks/exhaustive-deps
  // A slow refresh must not replace the result of a later one.
  const latestRefresh = useRef(0);
  async function refresh(
    token = session?.token,
    accountId = session?.accountId,
    failure?: string, // What to say instead of the server's message.
  ) {
    if (!token || !accountId || token !== activeToken.current) return;
    const turn = ++latestRefresh.current;
    const isCurrent = async () => (await isActiveSession(token)) && turn === latestRefresh.current;
    setLoading(true);
    setError("");
    try {
      const [nextProjection, nextOptimization, nextOverrides, nextIncomes, nextBills, nextAccount] =
        await Promise.all([
          getProjection(token, accountId),
          getOptimization(token, accountId),
          getOverrides(token, accountId),
          getIncomes(token, accountId),
          getBills(token, accountId),
          getAccount(token, accountId),
        ]);
      if (!(await isCurrent())) return;
      setProjection(nextProjection);
      setOptimization(nextOptimization);
      setOverrides(nextOverrides);
      setIncomes(nextIncomes);
      setBills(nextBills);
      setSavedCushion(nextAccount.cushion);
      setBalanceDayComplete(nextAccount.day_complete ?? false);
    } catch (caught) {
      if (!(await isCurrent())) return;
      setError(failure ?? (caught instanceof Error ? caught.message : "Could not load your plan"));
      if (failure) AccessibilityInfo.announceForAccessibility(failure);
    } finally {
      if (turn === latestRefresh.current) setLoading(false);
    }
  }
  function balanceSaved(isRead: boolean) {
    if (isRead) return void refresh(undefined, undefined, BALANCE_NOT_SHOWN);
    if (!session || session.token !== activeToken.current) return;
    latestRefresh.current += 1; // A refresh from before the change must not hide this.
    setLoading(false);
    setError(BALANCE_NOT_SHOWN);
    AccessibilityInfo.announceForAccessibility(BALANCE_NOT_SHOWN);
  }
  function logoutEverywhere() {
    logout();
    setSignedOutNotice(SIGNED_OUT_EVERYWHERE);
    AccessibilityInfo.announceForAccessibility(SIGNED_OUT_EVERYWHERE);
  }
  function logout() {
    setSignedOutNotice("");
    signOut();
    activeToken.current = undefined;
    latestRefresh.current += 1; // Ignores a refresh that is still running.
    setLoading(false);
    setSession(null);
    setError("");
    setFinishing(false);
    setProjection([]);
    setOptimization(null);
    setOverrides([]);
    setIncomes([]);
    setBills([]);
    setSavedCushion(null);
  }
  if (loading && !session) return <Loading />;
  if (!session)
    return (
      <AuthScreen
        initialNotice={signedOutNotice}
        onAuthenticated={() => {
          setSignedOutNotice("");
          return restoreSession().then(setSession);
        }}
      />
    );
  if (!session.accountId || finishing)
    return (
      <Setup
        token={session.token}
        accountId={session.accountId}
        incomes={incomes}
        bills={bills}
        onDone={(id) => {
          setFinishing(false);
          if (session.accountId) {
            setSavedCushion(null); // The plan that was loaded is out of date.
            refresh();
          } else
            setSession((current) =>
              current?.token === session.token ? { ...current, accountId: id } : current,
            );
        }}
        onLogout={logout}
        onDelete={() => confirmDeleteAccount(session.token, logout)}
      />
    );
  // Until the plan loads, there are no numbers to show.
  if (cushion === null && !error) return <Loading />;
  return (
    <TabbedDashboard
      token={session.token}
      accountId={session.accountId}
      projection={projection}
      balanceDayComplete={balanceDayComplete}
      optimization={optimization}
      overrides={overrides}
      incomes={incomes}
      bills={bills}
      cushion={cushion}
      loading={loading}
      error={error}
      onRefresh={() => refresh()}
      onBalanceSaved={balanceSaved}
      onDeleted={(deleted) => {
        // Gone at once, even if the plan cannot load again.
        if (deleted.kind === "income")
          setIncomes((all) => all.filter(({ item_id }) => item_id !== deleted.item_id));
        else setBills((all) => all.filter(({ item_id }) => item_id !== deleted.item_id));
        refresh();
      }}
      onFinishSetup={() => setFinishing(true)}
      onLogout={logout}
      onSignedOutEverywhere={logoutEverywhere}
    />
  );
}

function AuthScreen({
  initialNotice = "",
  onAuthenticated,
}: {
  initialNotice?: string;
  onAuthenticated: () => void;
}) {
  const styles = useStyles();
  const itemStyles = useItemStyles();
  const [mode, setMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState(initialNotice);
  const [verifyEmail, setVerifyEmail] = useState(false);
  const [inviteOnly, setInviteOnly] = useState(false);
  const emailsLink = mode === "register" && verifyEmail;
  useEffect(() => {
    getAuthOptions().then(
      (options) => {
        setVerifyEmail(options.verify_email);
        setInviteOnly(Boolean(options.invite_only));
      },
      () => undefined, // The server explains if the form turns out to be the wrong one.
    );
  }, [mode]);
  async function forgotPassword() {
    setError("");
    setNotice("");
    if (!email.trim()) {
      setError("Enter your email above first.");
      return;
    }
    setBusy(true);
    try {
      await requestPasswordReset(email.trim());
      setNotice(
        "If that address has an account, a reset link is on its way. Open it, choose a new password, then log in here. It works for 6 hours. If nothing arrives, use the latest email from the past 6 hours.",
      );
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not send the link");
    } finally {
      setBusy(false);
    }
  }
  async function submit() {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      if (emailsLink) {
        await requestSignUp(email.trim());
        setNotice(
          inviteOnly
            ? "If that address was invited, a link is on its way. Open it, choose a password, then log in here. It works for 6 hours. If nothing arrives, use the latest email from the past 6 hours."
            : "Check your email for a link. Open it, choose a password, then log in here. It works for 6 hours. If nothing arrives, use the latest email from the past 6 hours.",
        );
        return;
      }
      await signIn(email, password, mode);
      onAuthenticated();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not authenticate");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Screen hasFields>
      {/* The name is written just below, so the mark is hidden from screen readers. */}
      <View
        style={styles.authMark}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        <Text style={styles.markText}>$</Text>
      </View>
      <Text style={styles.kicker}>CASHFLOW SIMULATOR</Text>
      <Text style={styles.hero}>See when your balance could run low, up to 90 days ahead.</Text>
      <Text style={styles.intro}>Add your balance, pay, and bills. No bank login needed.</Text>
      <View style={styles.panel}>
        <View accessibilityRole="tablist" style={styles.tabs}>
          <Tab label="Log in" selected={mode === "login"} onPress={() => setMode("login")} />
          <Tab
            label="Register"
            selected={mode === "register"}
            onPress={() => setMode("register")}
          />
        </View>
        {mode === "register" && inviteOnly ? (
          <Text style={styles.muted}>
            Accounts are by invitation for now. Use the address that was invited.
          </Text>
        ) : null}
        <Field
          label="Email"
          value={email}
          onChangeText={setEmail}
          keyboardType="email-address"
          autoCapitalize="none"
        />
        {emailsLink ? null : (
          <Field label="Password" value={password} onChangeText={setPassword} secureTextEntry />
        )}
        <SlowSaveNotice />
        <Action
          title={
            busy
              ? "Working..."
              : mode === "login"
                ? "Open my plan"
                : emailsLink
                  ? "Email me a link"
                  : "Create account"
          }
          onPress={submit}
          disabled={busy || !email || (!emailsLink && password.length < 8)}
        />
        {mode === "login" ? (
          <Pressable
            accessibilityRole="button"
            onPress={forgotPassword}
            disabled={busy}
            style={styles.forgot}
          >
            <Text style={itemStyles.actionText}>Forgot your password?</Text>
          </Pressable>
        ) : null}
        {notice ? <Text style={styles.muted}>{notice}</Text> : null}
        {error ? <Text style={styles.error}>{error}</Text> : null}
      </View>
    </Screen>
  );
}

function BalanceModal({
  token,
  accountId,
  onClose,
  onReload,
  onSaved,
}: {
  token: string;
  accountId: number;
  onClose: () => void;
  /** Loads the plan again behind the form, which stays open. */
  onReload: () => void;
  /** `isRead` is false when the balance was saved but could not be read back. */
  onSaved: (isRead: boolean) => void;
}) {
  const { color } = useTheme();
  const styles = useStyles();
  const [balance, setBalance] = useState("");
  const [asOf, setAsOf] = useState(today);
  const [dayComplete, setDayComplete] = useState<boolean | null>(null);
  const sheet = useRef<ComponentRef<typeof ScrollView>>(null);
  const [busy, setBusy] = useState(false);
  const close = () => !busy && onClose(); // Closing early would hide whether it was saved.
  const [error, setError] = useState("");
  const asOfDate = asOf.trim();
  const question = `Have all bills and pay for ${balanceDateProblem(asOfDate) ? "that day" : dateLabel(asOfDate)} already gone through?`;
  async function submit() {
    Keyboard.dismiss();
    const problem = balanceProblem(balance, asOfDate);
    if (problem || dayComplete === null) {
      const text = problem || "Choose yes or no.";
      setError(text);
      AccessibilityInfo.announceForAccessibility(text);
      return;
    }
    setError("");
    setBusy(true);
    try {
      const result = await saveBalance(dayComplete, {
        save: () => updateAccount(token, accountId, plainAmount(balance), asOfDate, dayComplete),
        read: () => getAccount(token, accountId),
      });
      if (result !== "answerLost") return onSaved(result === "saved");
      onReload(); // The balance itself was saved.
      const text = "Your answer about that day was not saved. Try again in a few minutes.";
      setError(text);
      AccessibilityInfo.announceForAccessibility(text);
      setBusy(false);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not update your balance.");
      setBusy(false);
      onReload(); // It may have been saved although this failed.
    }
  }
  return (
    <Modal visible animationType="slide" transparent onRequestClose={close}>
      <KeyboardAvoidingView behavior="padding" style={styles.modalBackdrop}>
        <Sheet scrollRef={sheet}>
          <View style={styles.sheetHeader}>
            <Text style={styles.sectionTitle}>Update balance</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={close}>
              <Ionicons name="close" size={26} color={color.muted} />
            </Pressable>
          </View>
          <Field
            label="Current balance"
            value={balance}
            onChangeText={setBalance}
            // The decimal pad has no minus sign, which an overdrawn balance needs.
            keyboardType={Platform.OS === "ios" ? "numbers-and-punctuation" : "default"}
          />
          <DateField
            label="Balance as of"
            value={asOf}
            onChange={(value) => {
              setAsOf(value);
              setDayComplete(null); // The answer was about another day.
            }}
            latest={today()}
          />
          <Text style={styles.question}>{question}</Text>
          <View accessibilityRole="radiogroup" accessibilityLabel={question}>
            <RadioRow
              label="Yes, or nothing was due"
              testID="gone-through-yes"
              selected={dayComplete === true}
              onPress={() => {
                setDayComplete(true);
                setError("");
              }}
            />
            <RadioRow
              label="No, or only some"
              testID="gone-through-no"
              selected={dayComplete === false}
              onPress={() => {
                setDayComplete(false);
                setError("");
              }}
            />
          </View>
          {dayComplete === false ? (
            <Text
              accessibilityLiveRegion="polite"
              style={[styles.safeText, { marginBottom: spacing.xs }]}
            >
              Enter your balance from before any of them. We will count them for you.
            </Text>
          ) : null}
          <Text style={[styles.muted, { marginTop: spacing.sm, marginBottom: 14 }]}>
            Your income, bills, and moved dates stay as they are.
          </Text>
          {error ? (
            <Text
              key={error}
              onLayout={({ nativeEvent }) =>
                sheet.current?.scrollTo({ y: nativeEvent.layout.y - 200, animated: true })
              }
              style={[styles.error, { marginTop: 0, marginBottom: spacing.md }]}
            >
              {error}
            </Text>
          ) : null}
          <SlowSaveNotice />
          <Action
            title={busy ? "Saving..." : "Save balance"}
            onPress={submit}
            disabled={busy || !balance.trim() || !asOf}
          />
        </Sheet>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function CushionModal({
  token,
  accountId,
  cushion,
  onClose,
  onSaved,
}: {
  token: string;
  accountId: number;
  cushion: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { color } = useTheme();
  const styles = useStyles();
  const [amount, setAmount] = useState(cushion);
  const [busy, setBusy] = useState(false);
  const close = () => !busy && onClose(); // Closing early would hide whether it was saved.
  const [error, setError] = useState("");
  async function submit() {
    const usable = isAmount(amount) && Number(plainAmount(amount)) >= 0;
    setError(usable ? "" : "Enter $0 or more, such as 100.");
    if (!usable) return;
    setBusy(true);
    try {
      await setCushion(token, accountId, plainAmount(amount));
      onSaved();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not save your cushion.");
      setBusy(false);
    }
  }
  return (
    <Modal visible animationType="slide" transparent onRequestClose={close}>
      <KeyboardAvoidingView behavior="padding" style={styles.modalBackdrop}>
        <Sheet>
          <View style={styles.sheetHeader}>
            <Text style={styles.sectionTitle}>Your cushion</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={close}>
              <Ionicons name="close" size={26} color={color.muted} />
            </Pressable>
          </View>
          <Field
            label="Cushion"
            value={amount}
            onChangeText={setAmount}
            keyboardType="decimal-pad"
            placeholder="0.00"
          />
          <Text style={[styles.muted, { marginBottom: spacing.md }]}>
            The least you want left in your account on any day. It applies on the web and your
            phone.
          </Text>
          <SlowSaveNotice />
          <Action
            title={busy ? "Saving…" : "Save cushion"}
            onPress={submit}
            disabled={busy || !amount.trim()}
          />
          {error ? <Text style={styles.error}>{error}</Text> : null}
        </Sheet>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function Comparison({
  label,
  change,
  now,
  then,
}: {
  label: string;
  change: "purchase" | "change";
  now: string;
  then: string;
}) {
  const styles = useStyles();
  return (
    <View style={styles.comparison}>
      <Text style={styles.comparisonLabel}>{label}</Text>
      <Text style={styles.comparisonLine}>
        Now: <Text style={styles.comparisonValue}>{now}</Text>
      </Text>
      <Text style={styles.comparisonLine}>
        With this {change}: <Text style={styles.comparisonValue}>{then}</Text>
      </Text>
    </View>
  );
}

const ESTIMATE = "An estimate from your plan, not financial advice.";
const oldBalanceNote = (date: string) =>
  `Based on your ${dateLabel(date)} balance. If you have spent anything since then that is not in your plan, update your balance first.`;

/** Tries a purchase against the plan that is already loaded. Nothing is sent or saved. */
function PurchaseModal({
  projection,
  cushion,
  today: date,
  onClose,
}: {
  projection: ProjectedDay[];
  cushion: string;
  today: string;
  onClose: () => void;
}) {
  const { color } = useTheme();
  const styles = useStyles();
  const [price, setPrice] = useState("");
  const [payment, setPayment] = useState(date);
  const [tried, setTried] = useState<{ price: string; payment: string } | null>(null);
  const sheet = useRef<ComponentRef<typeof ScrollView>>(null);
  const noDays = !safeToSpend(projection, date, cushion);
  const answer = tried && !noDays ? tryPurchase(tried) : null;

  function tryPurchase({ price, payment }: { price: string; payment: string }) {
    const problem = purchaseProblem(projection, date, price, payment);
    const effect = problem ? null : whatIf(projection, date, cushion, price, payment);
    if (problem || !effect) {
      const error = {
        price: "Enter a price above $0, such as 49.99.",
        date: "Enter the date as YYYY-MM-DD.",
        early: "Pick today or a later day.",
        late: `Your plan only reaches ${dateLabel(projection[projection.length - 1].date)}. Pick that day or an earlier one.`,
      }[problem ?? "date"];
      return { error, spoken: error };
    }
    const { before, after, verdict } = effect;
    const floor = Number(cushion) > 0 ? `your ${shortMoney(cushion)} cushion` : "$0";
    const lowest = `lowest balance would be ${shortMoney(after.lowest)}, on ${dateLabel(after.lowDate)}.`;
    const heading = `If you paid ${shortMoney(price)} on ${dateLabel(payment)}`;
    const summary = {
      stays: `With this purchase, your plan would stay at or above ${floor} through ${dateLabel(after.safe.lastDate)}. The ${lowest}`,
      belowCushion: `With this purchase, your plan would go below ${floor}. The ${lowest}`,
      belowZero: `With this purchase, your plan would go below $0. The ${lowest}`,
      alreadyBelowCushion: `Your plan already goes below ${floor} without this purchase. With it, the ${lowest}`,
      alreadyBelowZero: `Your plan already goes below $0 without this purchase. With it, the ${lowest}`,
    }[verdict];
    const comparisons = [
      {
        label: "Lowest balance",
        now: `${shortMoney(before.lowest)} on ${dateLabel(before.lowDate)}`,
        then: `${shortMoney(after.lowest)} on ${dateLabel(after.lowDate)}`,
      },
      {
        label: "Days below $0",
        now: String(before.daysBelowZero),
        then: String(after.daysBelowZero),
      },
      {
        label: `Safe to spend today${Number(cushion) > 0 ? `, with ${floor}` : ""}`,
        now: shortMoney(before.safe.amount),
        then: shortMoney(after.safe.amount),
      },
    ];
    return { heading, summary, comparisons, spoken: `${heading}. ${summary}` };
  }
  function submit() {
    Keyboard.dismiss();
    const next = { price: plainAmount(price), payment: payment.trim() };
    setTried(next);
    AccessibilityInfo.announceForAccessibility(tryPurchase(next).spoken);
  }
  return (
    <Modal visible animationType="slide" transparent onRequestClose={onClose}>
      <KeyboardAvoidingView behavior="padding" style={styles.modalBackdrop}>
        <Sheet scrollRef={sheet}>
          <View style={styles.sheetHeader}>
            <Text style={[styles.sectionTitle, { flex: 1 }]}>What if I buy this?</Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close"
              hitSlop={12}
              onPress={onClose}
            >
              <Ionicons name="close" size={26} color={color.muted} />
            </Pressable>
          </View>
          <SlowSaveNotice />
          {noDays ? (
            <Text style={styles.safeText}>Update your balance to see this.</Text>
          ) : (
            <>
              <Field
                label="Price"
                value={price}
                onChangeText={(value) => {
                  setPrice(value);
                  setTried(null);
                }}
                keyboardType="decimal-pad"
                placeholder="0.00"
              />
              <DateField
                label="Payment date"
                value={payment}
                onChange={(value) => {
                  setPayment(value);
                  setTried(null);
                }}
                earliest={date}
                latest={projection.at(-1)?.date} // The plan cannot show a later day.
              />
              <Text style={[styles.muted, { marginBottom: spacing.md }]}>
                Use the full price, with tax and delivery. This counts all of it on one day.
              </Text>
              <Action title="Show the effect" onPress={submit} />
            </>
          )}
          {answer ? (
            <View
              onLayout={({ nativeEvent }) =>
                sheet.current?.scrollTo({ y: nativeEvent.layout.y, animated: true })
              }
            >
              {"error" in answer ? (
                <Text style={styles.error}>{answer.error}</Text>
              ) : (
                <>
                  <Text accessibilityRole="header" style={[styles.sectionTitle, styles.answer]}>
                    {answer.heading}
                  </Text>
                  <Text style={[styles.safeText, { marginBottom: 14 }]}>{answer.summary}</Text>
                  {answer.comparisons.map((comparison) => (
                    <Comparison key={comparison.label} change="purchase" {...comparison} />
                  ))}
                  {projection[0].date < date ? (
                    <Text style={styles.safeNote}>
                      {oldBalanceNote(projection[0].date)} These numbers start today, so the lowest
                      balance on your plan can be different.
                    </Text>
                  ) : null}
                  <Text style={styles.safeNote}>{ESTIMATE} Your saved plan has not changed.</Text>
                </>
              )}
            </View>
          ) : null}
        </Sheet>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function SafeToSpendPanel({
  token,
  accountId,
  projection,
  hasBills,
  cushion,
  date,
  onRefresh,
}: {
  token: string;
  accountId: number;
  projection: ProjectedDay[];
  hasBills: boolean;
  cushion: string;
  date: string;
  onRefresh: () => void;
}) {
  const { color } = useTheme();
  const styles = useStyles();
  const [showCushion, setShowCushion] = useState(false);
  const [showPurchase, setShowPurchase] = useState(false);
  const hasCushion = Number(cushion) > 0;
  const floor = hasCushion ? `your ${shortMoney(cushion)} cushion` : "$0";
  const result = safeToSpend(projection, date, cushion);
  let message: string;
  if (!result) message = "Update your balance to see this.";
  else if (!hasBills) message = "Add your bills to see this.";
  else if (result.amount > 0)
    message = `If you spent this today, your plan would still be at or above ${floor} through ${dateLabel(result.lastDate)}. Its lowest day is ${dateLabel(result.lowDate)}.`;
  else if (result.shortfall > 0)
    message = `At its lowest, on ${dateLabel(result.lowDate)}, your plan is ${shortMoney(result.shortfall)} below ${floor}, before any extra spending.`;
  else message = `Your plan already comes down to ${floor} on ${dateLabel(result.lowDate)}.`;
  return (
    <View style={styles.safePanel}>
      <Text style={styles.cardLabel}>Safe to spend today</Text>
      {result && hasBills ? (
        <Text style={[styles.balance, { color: color.ink }]}>{shortMoney(result.amount)}</Text>
      ) : null}
      <Text style={styles.safeText}>{message}</Text>
      {result && hasBills ? (
        <>
          {projection[0].date < date ? (
            <Text style={styles.safeNote}>{oldBalanceNote(projection[0].date)}</Text>
          ) : null}
          <Text style={styles.safeNote}>{ESTIMATE}</Text>
        </>
      ) : null}
      <View style={styles.safeActions}>
        <Pressable
          accessibilityRole="button"
          testID="cushion"
          onPress={() => setShowCushion(true)}
          style={[styles.balanceButton, { borderColor: color.accent }]}
        >
          <Text style={[styles.actionText, { color: color.accent }]}>
            {hasCushion ? "Change cushion" : "Set a cushion"}
          </Text>
        </Pressable>
        {result && hasBills ? (
          <Pressable
            accessibilityRole="button"
            testID="try-purchase"
            onPress={() => setShowPurchase(true)}
            style={[styles.balanceButton, { borderColor: color.accent }]}
          >
            <Text style={[styles.actionText, { color: color.accent }]}>What if I buy this?</Text>
          </Pressable>
        ) : null}
      </View>
      {showPurchase ? (
        <PurchaseModal
          projection={projection}
          cushion={cushion}
          today={date}
          onClose={() => setShowPurchase(false)}
        />
      ) : null}
      {showCushion ? (
        <CushionModal
          token={token}
          accountId={accountId}
          cushion={cushion}
          onClose={() => setShowCushion(false)}
          onSaved={() => {
            setShowCushion(false);
            onRefresh();
          }}
        />
      ) : null}
    </View>
  );
}

const SIGNED_OUT_EVERYWHERE = "Signed out on every device.";

function confirmSignOutEverywhere(token: string, onSignedOut: () => void) {
  async function signOutAll() {
    try {
      if (await signOutEverywhere(token)) onSignedOut();
    } catch (caught) {
      Alert.alert(
        "Sign out failed",
        caught instanceof ServerError
          ? caught.message
          : "Could not sign out on every device. Try again in a moment.",
      );
    }
  }
  Alert.alert(
    "Sign out on every device?",
    "You'll need to sign in again everywhere, including here.",
    [
      { text: "Cancel", style: "cancel" },
      { text: "Sign out everywhere", style: "destructive", onPress: () => void signOutAll() },
    ],
  );
}

function confirmDeleteAccount(token: string, onDeleted: () => void) {
  async function remove() {
    try {
      if (await deleteAccount(token)) onDeleted();
    } catch (caught) {
      Alert.alert(
        "Delete failed",
        caught instanceof Error ? caught.message : "Could not delete your account.",
      );
    }
  }
  Alert.alert(
    "Delete account?",
    "This permanently removes your account and all saved cash-flow data.",
    [
      { text: "Cancel", style: "cancel" },
      { text: "Delete permanently", style: "destructive", onPress: () => void remove() },
    ],
  );
}

type MobileTab = "projection" | "income" | "bills" | "assumptions";
/** The small label above each tab's title, the same words as on the website. */
const KICKERS: Record<MobileTab, string> = {
  projection: "YOUR NEXT 90 DAYS",
  income: "YOUR PLAN",
  bills: "YOUR PLAN",
  assumptions: "THE RULES",
};

function TabbedDashboard({
  token,
  accountId,
  projection,
  balanceDayComplete,
  optimization,
  overrides,
  incomes,
  bills,
  cushion,
  loading,
  error,
  onRefresh,
  onBalanceSaved,
  onDeleted,
  onFinishSetup,
  onLogout,
  onSignedOutEverywhere,
}: {
  token: string;
  accountId: number;
  projection: ProjectedDay[];
  /** Everything paid on the balance date is already in the balance. */
  balanceDayComplete: boolean;
  optimization: Optimization | null;
  overrides: Override[];
  incomes: SavedItem[];
  bills: Bill[];
  cushion: string | null;
  loading: boolean;
  error: string;
  /** Done once the plan has loaded again, or could not. */
  onRefresh: () => Promise<void>;
  onBalanceSaved: (isRead: boolean) => void;
  onDeleted: (item: SavedItem) => void;
  onFinishSetup: () => void;
  onLogout: () => void;
  onSignedOutEverywhere: () => void;
}) {
  const { color } = useTheme();
  const styles = useStyles();
  const accountActionStyles = useAccountActionStyles();
  const [activeTab, setActiveTab] = useState<MobileTab>("projection");
  const [modalItem, setModalItem] = useState<SavedItem | null>(null);
  const balance: Balance | null = projection[0]
    ? {
        date: projection[0].date,
        amount: money(projection[0].opening_balance),
        complete: balanceDayComplete,
      }
    : null;
  const [showAdd, setShowAdd] = useState(false);
  const [addKind, setAddKind] = useState<"income" | "bill">("bill");
  const [showSettings, setShowSettings] = useState(false);
  const screen = useRef<ComponentRef<typeof ScrollView>>(null);
  useEffect(() => {
    // The message is at the top, and the form that it is about has just closed.
    if (error === BALANCE_NOT_SHOWN) screen.current?.scrollTo({ y: 0, animated: false });
  }, [error]);
  const summary = useMemo(
    () => ({
      current: projection[0]?.opening_balance ?? "0",
      lowest: projection.reduce(
        (lowest, day) => Math.min(lowest, Number(day.closing_balance)),
        Infinity,
      ),
      negatives: projection.filter((day) => Number(day.closing_balance) < 0).length,
    }),
    [projection],
  );
  const upcoming = projection;
  const selectedItems = activeTab === "income" ? incomes : bills;
  const tabs: { key: MobileTab; label: string; icon: keyof typeof Ionicons.glyphMap }[] = [
    { key: "projection", label: "Projection", icon: "analytics-outline" },
    { key: "income", label: "Income", icon: "arrow-down-circle-outline" },
    { key: "bills", label: "Bills", icon: "receipt-outline" },
    // Named "How it works" for people (owner decision, 2027-01-01). The key stays the same.
    { key: "assumptions", label: "How it works", icon: "information-circle-outline" },
  ];
  // Like the website: the Income tab adds income, everywhere else adds a bill.
  const openAdd = (kind: "income" | "bill") => {
    setAddKind(kind);
    setModalItem(null);
    setShowAdd(true);
  };
  /** Rejects when the file could not be made. */
  async function handleExport(key: ExportKey) {
    if (key === "spreadsheet") {
      const bytes = await exportSpreadsheet(token, accountId);
      return shareFile(spreadsheetName(), bytes, SPREADSHEET);
    }
    const data = await exportAccount(token, accountId);
    await shareFile(fullCopyName(accountId), JSON.stringify(data, null, 2), FULL_COPY);
  }
  return (
    // Pausing, deleting, and moving a bill happen outside a form, so they are explained here.
    <Screen
      scrollRef={screen}
      footer={<SlowSaveNotice style={{ marginHorizontal: spacing.xxl, marginTop: spacing.md }} />}
    >
      <Header onLogout={onLogout} onSettings={() => setShowSettings(true)} />
      <NavigationTabs tabs={tabs} activeTab={activeTab} onSelect={setActiveTab} />
      <View style={styles.heading}>
        <View style={{ flex: 1 }}>
          <Text style={styles.kicker}>{KICKERS[activeTab]}</Text>
          <Text style={styles.title}>{tabs.find((tab) => tab.key === activeTab)?.label}</Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={error ? "Retry loading account data" : "Refresh account data"}
          onPress={onRefresh}
          style={styles.iconButton}
        >
          <Ionicons name="refresh" size={20} color={color.accent} />
        </Pressable>
      </View>
      {error ? (
        <View style={accountActionStyles.errorBlock}>
          <Text style={styles.error}>{error}</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Retry loading account data"
            onPress={onRefresh}
            style={accountActionStyles.retryButton}
          >
            <Ionicons name="refresh" size={17} color={color.onAccent} />
            <Text style={accountActionStyles.retryText}>Retry loading account data</Text>
          </Pressable>
        </View>
      ) : null}
      {activeTab === "projection" && cushion !== null && (
        <ProjectionTab
          summary={summary}
          upcoming={upcoming}
          optimization={optimization}
          overrides={overrides}
          token={token}
          accountId={accountId}
          incomes={incomes}
          bills={bills}
          cushion={cushion}
          balance={balance}
          upToDate={!loading && !error}
          onBalanceSaved={onBalanceSaved}
          onRefresh={onRefresh}
          onAdd={() => openAdd("bill")}
          onEdit={setModalItem}
          onFinishSetup={onFinishSetup}
          onReview={(tab) => {
            setActiveTab(tab);
            screen.current?.scrollTo({ y: 0, animated: false });
          }}
        />
      )}
      {(activeTab === "income" || activeTab === "bills") && cushion !== null && (
        <ItemsTab
          kind={activeTab === "income" ? "income" : "bill"}
          items={selectedItems}
          token={token}
          accountId={accountId}
          onEdit={setModalItem}
          onRefresh={onRefresh}
          onDeleted={onDeleted}
          onAdd={() => openAdd(activeTab === "income" ? "income" : "bill")}
        />
      )}
      {activeTab === "assumptions" && <AssumptionsTab />}
      <AddModal
        key={modalItem ? `${modalItem.kind}-${modalItem.item_id}` : "new"}
        visible={showAdd || Boolean(modalItem)}
        editingItem={modalItem}
        newKind={addKind}
        knownIds={[...incomes, ...bills].map((item) => item.item_id)}
        token={token}
        accountId={accountId}
        paidMarks={
          modalItem?.kind === "bill"
            ? marksOn(modalItem.item_id, overrides, projection[0]?.date ?? "")
            : 0
        }
        onClose={() => {
          setShowAdd(false);
          setModalItem(null);
        }}
        onSaved={() => {
          setShowAdd(false);
          setModalItem(null);
          onRefresh();
        }}
      />
      <MobileSettings
        visible={showSettings}
        onClose={() => setShowSettings(false)}
        onExport={handleExport}
        onDelete={() => confirmDeleteAccount(token, onLogout)}
        onSignOutEverywhere={() => confirmSignOutEverywhere(token, onSignedOutEverywhere)}
        onLogout={onLogout}
      />
    </Screen>
  );
}

function ThemePicker() {
  const styles = useStyles();
  const accountActionStyles = useAccountActionStyles();
  const { choice, choose, color } = useTheme();
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel="Appearance" style={styles.themes}>
      <Text style={accountActionStyles.settingsTitle}>Appearance</Text>
      <View style={styles.themeChoices}>
        {themeChoices.map(({ key, label }) => {
          const selected = key === choice;
          return (
            <Pressable
              key={key}
              accessibilityRole="radio"
              accessibilityState={{ checked: selected, selected }}
              accessibilityLabel={label}
              testID={`theme-${key}`}
              onPress={() => choose(key)}
              style={[styles.choice, styles.themeChoice, selected && styles.choiceSelected]}
            >
              {selected ? <Ionicons name="checkmark" size={16} color={color.onAccent} /> : null}
              <Text style={[styles.choiceText, selected && styles.choiceTextSelected]}>
                {label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

function MobileSettings({
  visible,
  onClose,
  onExport,
  onDelete,
  onSignOutEverywhere,
  onLogout,
}: {
  visible: boolean;
  onClose: () => void;
  /** Rejects when the file could not be made. */
  onExport: (key: ExportKey) => Promise<void>;
  onDelete: () => void;
  onSignOutEverywhere: () => void;
  onLogout: () => void;
}) {
  const { color } = useTheme();
  const styles = useStyles();
  const itemStyles = useItemStyles();
  const accountActionStyles = useAccountActionStyles();
  const [making, setMaking] = useState<ExportKey | null>(null);
  const [fileError, setFileError] = useState("");
  // Reading a file is not a save, so the slow-save notice below does not count it.
  async function exportFile(key: ExportKey) {
    setMaking(key);
    setFileError("");
    try {
      await onExport(key);
    } catch (caught) {
      const text = caught instanceof ShareError ? caught.message : COULD_NOT_MAKE_FILE;
      setFileError(text);
      AccessibilityInfo.announceForAccessibility(text); // Once, and the focus stays on the button.
    } finally {
      setMaking(null);
    }
  }
  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <View style={styles.modalBackdrop}>
        <Sheet>
          <View style={styles.sheetHeader}>
            <View>
              <Text style={styles.kicker}>YOUR ACCOUNT</Text>
              <Text style={styles.sectionTitle}>Settings</Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close settings"
              onPress={onClose}
            >
              <Ionicons name="close" size={26} color={color.muted} />
            </Pressable>
          </View>
          <Text style={styles.intro}>Manage your saved cash-flow plan and account data.</Text>
          <ThemePicker />
          {EXPORTS.map(({ key, title, note }) => {
            const label = making === key ? MAKING_FILE : title;
            return (
              <Pressable
                key={key}
                accessibilityRole="button"
                accessibilityLabel={label} // The note is read after it, as the hint.
                accessibilityHint={note}
                accessibilityState={{ disabled: making !== null, busy: making === key }}
                testID={`export-${key}`}
                onPress={() => void exportFile(key)}
                disabled={making !== null}
                style={[accountActionStyles.settingsAction, making !== null && styles.disabled]}
              >
                <Ionicons name="download-outline" size={20} color={color.accent} />
                <View style={accountActionStyles.settingsCopy}>
                  <Text style={accountActionStyles.settingsTitle}>{label}</Text>
                  <Text style={styles.muted}>{note}</Text>
                </View>
              </Pressable>
            );
          })}
          {fileError ? (
            <Text style={[styles.error, { marginTop: spacing.md }]}>{fileError}</Text>
          ) : null}
          <View style={accountActionStyles.everywhereZone}>
            <Text style={accountActionStyles.settingsTitle}>Sign out everywhere</Text>
            <Text style={[styles.muted, { marginTop: 6 }]}>
              Ends every sign-in to this account, on every phone and computer, including this one.
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityHint="Asks first. You will need to sign in again on every device."
              testID="sign-out-everywhere"
              onPress={onSignOutEverywhere}
              style={accountActionStyles.everywhereAction}
            >
              <Text style={itemStyles.actionText}>Sign out everywhere</Text>
            </Pressable>
          </View>
          <View style={accountActionStyles.dangerZone}>
            <Text style={styles.kicker}>CANNOT BE UNDONE</Text>
            <Text style={accountActionStyles.settingsTitle}>Delete account</Text>
            <Text style={[styles.muted, { marginTop: 6 }]}>
              Permanently delete this account, saved items, and changes to your plan.
            </Text>
            <SlowSaveNotice style={{ marginTop: 14, marginBottom: 0 }} />
            <Pressable
              accessibilityRole="button"
              testID="delete-account"
              onPress={onDelete}
              style={accountActionStyles.deleteAction}
            >
              <Text style={itemStyles.deleteText}>Delete account</Text>
            </Pressable>
          </View>
          <Pressable
            accessibilityRole="button"
            onPress={onLogout}
            style={accountActionStyles.signOutAction}
          >
            <Text style={itemStyles.actionText}>Sign out</Text>
          </Pressable>
        </Sheet>
      </View>
    </Modal>
  );
}

function ProjectionTab({
  summary,
  upcoming,
  optimization,
  overrides,
  token,
  accountId,
  incomes,
  bills,
  cushion,
  balance,
  onRefresh,
  onBalanceSaved,
  onAdd,
  onEdit,
  onFinishSetup,
  onReview,
  upToDate,
}: {
  summary: { current: string; lowest: number; negatives: number };
  upcoming: ProjectedDay[];
  optimization: Optimization | null;
  overrides: Override[];
  token: string;
  accountId: number;
  incomes: SavedItem[];
  bills: Bill[];
  cushion: string;
  balance: Balance | null;
  onRefresh: () => Promise<void>;
  onBalanceSaved: (isRead: boolean) => void;
  onAdd: () => void;
  onEdit: (item: SavedItem) => void;
  onFinishSetup: () => void;
  onReview: (tab: "income" | "bills") => void;
  /** False while the plan loads again, and after that fails. An old suggestion must not be applied then. */
  upToDate: boolean;
}) {
  const { color } = useTheme();
  const styles = useStyles();
  const itemStyles = useItemStyles();
  const [showAll, setShowAll] = useState(false);
  const [openQuiet, setOpenQuiet] = useState<string[]>([]); // The first date of each quiet run that is open.
  const [selectedDay, setSelectedDay] = useState<ProjectedDay | null>(null);
  // The open day, as the plan shows it now.
  const shownDay =
    selectedDay && (upcoming.find((day) => day.date === selectedDay.date) ?? selectedDay);
  const [daysView, setDaysView] = useDaysView();
  const [showBalance, setShowBalance] = useState(false);
  const [changed, setChanged] = useState<Changed | null>(null);
  // Stays after the plan has loaded again, until the next change here.
  const [notice, setNotice] = useState<Notice | null>(null);
  const refreshAfter = (by: Changed["by"], about: Pick<Notice, "refusal" | "undone"> = {}) => {
    setChanged({ by, before: optimization });
    setNotice({ ...about, before: optimization });
    onRefresh();
  };
  // Decided once the plan has loaded again, because the balance may have been changed on another device.
  const undone = notice?.undone && notice.before !== optimization ? notice.undone : undefined;
  const movedBack = undone ? undoNote(undone, { projection: upcoming, bills }, dateLabel) : "";
  // A mark is not a move, so undoing one is said in its own words.
  const undoText = undone?.paid_early
    ? unmarkedNote(undone.bill_name, undone.occurrence_date, dateLabel, Boolean(movedBack))
    : movedBack;
  const reload = () => {
    setNotice(null);
    return onRefresh();
  };
  const date = useToday();
  const answer = useRef<ComponentRef<typeof Text>>(null);
  const [setupHidden, setSetupHidden] = useState(() => isSetupHidden(accountId));
  const missing = missingParts(incomes, bills);
  const planStart = upcoming[0]?.date ?? "";
  const negativeDays = upcoming.filter((day) => Number(day.closing_balance) < 0);
  const prioritizedDays = [
    ...negativeDays,
    ...upcoming.filter(
      (day) =>
        Number(day.closing_balance) >= 0 &&
        !negativeDays.some((negativeDay) => negativeDay.date === day.date),
    ),
  ];
  const days = showAll ? upcoming : prioritizedDays.slice(0, 5);
  return (
    <>
      <Text ref={answer} style={styles.answerText}>
        {answerText(upcoming, date, { incomes, bills }, dateLabel, shortMoney)}
      </Text>
      {missing.length && !setupHidden ? (
        <View style={[styles.safePanel, { marginTop: 18, marginBottom: 0 }]}>
          <Text accessibilityRole="header" style={styles.sectionTitle}>
            Finish setting up
          </Text>
          <Text style={styles.safeText}>Still to add:</Text>
          {missing.map((part) => (
            <Text
              key={part}
              style={[styles.safeText, { marginTop: spacing.xs, fontWeight: "700" }]}
            >
              {part}
            </Text>
          ))}
          <View style={styles.safeActions}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Continue setting up"
              testID="finish-setup"
              onPress={onFinishSetup}
              style={[styles.balanceButton, { borderColor: color.accent }]}
            >
              <Text style={[styles.actionText, { color: color.accent }]}>Continue</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              testID="hide-setup"
              onPress={() => {
                hideSetup(accountId);
                setSetupHidden(true);
                // The button is about to disappear, so give a screen reader the sentence above.
                if (answer.current)
                  AccessibilityInfo.sendAccessibilityEvent(answer.current, "focus");
              }}
              style={[styles.balanceButton, { borderColor: color.control }]}
            >
              <Text style={[styles.actionText, { color: color.muted }]}>Hide this</Text>
            </Pressable>
          </View>
        </View>
      ) : null}
      <View style={styles.balanceCard}>
        <Text style={[styles.cardLabel, { color: color.onCard }]}>CURRENT BALANCE</Text>
        <Text style={styles.balance}>{money(summary.current)}</Text>
        <Text style={styles.cardHint}>
          {planStart ? `As of ${dateLabel(planStart)}` : "Starting point for this projection"}
          {planStart && planStart < date ? ". Update it to keep this accurate." : ""}
        </Text>
        {planStart ? (
          <Pressable
            accessibilityRole="button"
            testID="update-balance"
            onPress={() => setShowBalance(true)}
            style={styles.balanceButton}
          >
            <Text style={[styles.actionText, { color: color.onCard }]}>Update balance</Text>
          </Pressable>
        ) : null}
      </View>
      {showBalance ? (
        <BalanceModal
          token={token}
          accountId={accountId}
          onClose={() => setShowBalance(false)}
          onReload={reload}
          onSaved={(isRead) => {
            setShowBalance(false);
            setNotice(null);
            onBalanceSaved(isRead);
          }}
        />
      ) : null}
      {[...incomes, ...bills]
        .filter((item) => item.enabled && needsDays(item.recurrence))
        .map((item) => (
          <View key={item.item_id} style={styles.safePanel}>
            <Text style={[styles.safeText, { marginTop: 0 }]}>
              Check the days for {item.name}. You have not chosen them yet, so we are using the 1st
              and 15th.
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Choose days for ${item.name}`}
              onPress={() => onEdit(item)}
              style={[styles.balanceButton, { borderColor: color.accent }]}
            >
              <Text style={[styles.actionText, { color: color.accent }]}>Choose days</Text>
            </Pressable>
          </View>
        ))}
      <SafeToSpendPanel
        token={token}
        accountId={accountId}
        projection={upcoming}
        hasBills={bills.length > 0}
        cushion={cushion}
        date={date}
        onRefresh={reload}
      />
      <View style={styles.metrics}>
        <Metric
          label="LOWEST BALANCE"
          value={Number.isFinite(summary.lowest) ? money(summary.lowest.toFixed(2)) : "$0.00"}
          red={summary.lowest < 0}
        />
        <Metric
          label="NEGATIVE DAYS"
          value={String(summary.negatives)}
          red={summary.negatives > 0}
        />
      </View>
      {optimization ? (
        <SuggestionPanel
          token={token}
          accountId={accountId}
          projection={upcoming}
          optimization={optimization}
          incomes={incomes}
          bills={bills}
          cushion={cushion}
          date={date}
          changed={changed}
          upToDate={upToDate}
          refusal={notice?.refusal ?? ""}
          undoText={undoText}
          onApplied={() => refreshAfter("apply")}
          onRefused={(refusal) => refreshAfter("refused", { refusal })}
          onAnnounced={() => setChanged(null)}
          onReview={onReview}
        />
      ) : null}
      {undoText ? (
        <View style={[styles.safePanel, { marginTop: 14, marginBottom: 0 }]}>
          <Text style={[styles.safeText, { marginTop: 0 }]}>{undoText}</Text>
        </View>
      ) : null}
      {overrides
        // A move that was over before the balance date no longer affects the projection.
        .filter(
          ({ occurrence_date, new_date }) => occurrence_date >= planStart || new_date >= planStart,
        )
        .reverse() // The newest first, because it is the first one to undo.
        .map((override) => (
          <AppliedOverride
            key={override.id}
            override={override}
            token={token}
            accountId={accountId}
            onRefresh={() => refreshAfter("undo", { undone: override })}
          />
        ))}
      <View style={styles.sectionHeading}>
        <Text style={styles.sectionTitle}>Projection days</Text>
        <Text style={styles.muted}>
          {summary.negatives ? `${summary.negatives} negative days` : "No negative days"}
        </Text>
      </View>
      {upcoming.length ? <ViewSwitch view={daysView} onChange={setDaysView} /> : null}
      {daysView !== "list" ? (
        <ProjectionCalendar
          view={daysView}
          days={upcoming}
          cushion={cushion}
          today={date}
          onOpen={setSelectedDay}
        />
      ) : (
        <>
          {listEntries(days, upcoming, date, cushion).map((entry) =>
            entry.kind === "day" ? (
              <DayRow
                day={entry.day}
                key={entry.day.date}
                isMoved={(event) => movedByRule(event, bills, overrides)}
                onPress={setSelectedDay}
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
                  <DayRow
                    day={day}
                    key={day.date}
                    isMoved={(event) => movedByRule(event, bills, overrides)}
                    onPress={setSelectedDay}
                  />
                ))}
              </QuietDays>
            ),
          )}
          {days.some((day) => day.events.some((event) => movedByRule(event, bills, overrides))) ? (
            <Text style={[styles.muted, { fontSize: fontSizes.sm, marginTop: spacing.sm }]}>
              {MOVED_RULE}
            </Text>
          ) : null}
        </>
      )}
      {daysView === "list" && upcoming.length > 5 && (
        <Pressable
          accessibilityRole="button"
          onPress={() => setShowAll(!showAll)}
          style={styles.showAll}
        >
          <Text style={itemStyles.actionText}>{showAll ? "Show fewer days" : "View all days"}</Text>
        </Pressable>
      )}
      {!upcoming.length && <Text style={styles.empty}>Add an income or bill to see it here.</Text>}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Add income or bill"
        style={styles.addButton}
        onPress={onAdd}
      >
        <Ionicons name="add" size={20} color={color.onAccent} />
        <Text style={styles.actionText}>Add income or bill</Text>
      </Pressable>
      <DayDetailsModal
        day={shownDay}
        cushion={cushion}
        balance={balance}
        token={token}
        accountId={accountId}
        bills={bills}
        overrides={overrides}
        upToDate={upToDate}
        onMarked={reload}
        onClose={() => setSelectedDay(null)}
      />
    </>
  );
}

function ItemsTab({
  kind,
  items,
  token,
  accountId,
  onEdit,
  onRefresh,
  onDeleted,
  onAdd,
}: {
  kind: "income" | "bill";
  items: SavedItem[];
  token: string;
  accountId: number;
  onEdit: (item: SavedItem) => void;
  onRefresh: () => void;
  onDeleted: (item: SavedItem) => void;
  onAdd: () => void;
}) {
  const { color } = useTheme();
  const styles = useStyles();
  const itemStyles = useItemStyles();
  return (
    <>
      <View style={itemStyles.itemsHeader}>
        <Text style={styles.sectionTitle}>{kind === "income" ? "Your income" : "Your bills"}</Text>
        <Text style={styles.muted}>
          {items.length ? `${items.length} saved` : "Nothing saved yet"}
        </Text>
      </View>
      {items.map((item) => (
        <ItemRow
          key={`${item.kind}-${item.item_id}`}
          item={item}
          token={token}
          accountId={accountId}
          onEdit={() => onEdit(item)}
          onRefresh={onRefresh}
          onDeleted={onDeleted}
        />
      ))}
      {!items.length && (
        <Text style={styles.empty}>
          Add your first {kind === "income" ? "income item" : "bill"} to see it here.
        </Text>
      )}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Add ${kind}`}
        style={styles.addButton}
        onPress={onAdd}
      >
        <Ionicons name="add" size={20} color={color.onAccent} />
        <Text style={styles.actionText}>Add {kind}</Text>
      </Pressable>
    </>
  );
}

function AssumptionsTab() {
  const styles = useStyles();
  return (
    <View style={styles.panel}>
      <Text style={styles.sectionTitle}>The rules your plan follows</Text>
      <Text style={[styles.intro, { marginTop: spacing.md }]}>Money and dates</Text>
      <Text style={[styles.muted, { lineHeight: 21, marginTop: spacing.sm }]}>
        Projections use US dollars and cents, and cover 90 days from your balance date. Bills and
        income dated that day are counted, unless you say they have already gone through. Saturdays,
        Sundays, and US federal holidays are not business days. Safe to spend looks from today to
        the end of the projection, and counts today's bills and income. What if I buy this? counts a
        purchase on the day you pick, even on a weekend, and never changes your plan.
      </Text>
      <Text style={[styles.intro, { marginTop: spacing.xxl }]}>
        When money comes in and bills are paid
      </Text>
      <Text style={[styles.muted, { lineHeight: 21, marginTop: spacing.sm }]}>
        Money due to come in on a day that is not a business day comes on the business day before. A
        fixed bill due on a day that is not a business day is paid on the next business day. A bill
        that can move is counted on its due date, and a suggestion may move it to another business
        day it allows. A bill whose amount changes is counted at its highest expected amount, to be
        safe.
      </Text>
      <Text style={[styles.intro, { marginTop: spacing.xxl }]}>Not financial advice</Text>
      <Text style={[styles.muted, { lineHeight: 21, marginTop: spacing.sm }]}>
        Projections are estimates, not financial advice. Suggested changes only change your plan
        here. They never move a payment.
      </Text>
    </View>
  );
}

function ItemRow({
  item,
  token,
  accountId,
  onEdit,
  onRefresh,
  onDeleted,
}: {
  item: SavedItem;
  token: string;
  accountId: number;
  onEdit: () => void;
  onRefresh: () => void;
  onDeleted: (item: SavedItem) => void;
}) {
  const styles = useStyles();
  const itemStyles = useItemStyles();
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState("");
  async function toggle() {
    setBusy(true);
    setActionError("");
    try {
      await setItemEnabled(token, accountId, item, !item.enabled);
      onRefresh();
    } catch (caught) {
      setActionError(
        caught instanceof Error
          ? `Could not ${item.enabled ? "pause" : "resume"} ${item.name}: ${caught.message}`
          : `Could not update ${item.name}.`,
      );
    } finally {
      setBusy(false);
    }
  }
  function remove() {
    Alert.alert(
      `Delete ${item.name}?`,
      `Deleting this ${item.kind} will affect future projections.`,
      [
        { text: "Cancel", style: "cancel" },
        { text: "Delete item", style: "destructive", onPress: () => void confirmRemove() },
      ],
    );
  }
  async function confirmRemove() {
    setBusy(true);
    setActionError("");
    try {
      await deleteItem(token, accountId, item);
      onDeleted(item);
    } catch (caught) {
      setActionError(
        caught instanceof Error
          ? `Could not delete ${item.name}: ${caught.message}`
          : `Could not delete ${item.name}.`,
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <View style={itemStyles.row}>
      <View style={itemStyles.copy}>
        <View style={itemStyles.titleLine}>
          <Text style={[itemStyles.name, !item.enabled && itemStyles.pausedText]}>{item.name}</Text>
          <Text style={[itemStyles.amount, !item.enabled && itemStyles.pausedText]}>
            {money(item.amount)}
          </Text>
        </View>
        <Text style={itemStyles.details}>
          {repeats(item.recurrence)} · {dateLabel(item.recurrence.anchor).replace(" ", "\u00a0")}
        </Text>
        {/* Only a bill that can move says so; most cannot. */}
        {item.kind === "bill" && movability(item) ? (
          <Text style={[itemStyles.details, itemStyles.moves]}>{movability(item)}</Text>
        ) : null}
        {!item.enabled ? <Text style={itemStyles.state}>Paused</Text> : null}
        {needsDays(item.recurrence) ? (
          <Text style={[itemStyles.details, itemStyles.daysMissing]}>
            Days not chosen. Using the 1st and 15th.
          </Text>
        ) : null}
        {actionError ? <Text style={styles.error}>{actionError}</Text> : null}
      </View>
      <View style={itemStyles.actions}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Edit ${item.name}`}
          onPress={onEdit}
          disabled={busy}
        >
          <Text style={itemStyles.actionText}>Edit</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${item.enabled ? "Pause" : "Resume"} ${item.name}`}
          onPress={toggle}
          disabled={busy}
        >
          <Text style={itemStyles.actionText}>{item.enabled ? "Pause" : "Resume"}</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Delete ${item.name}`}
          onPress={remove}
          disabled={busy}
        >
          <Text style={itemStyles.deleteText}>Delete</Text>
        </Pressable>
      </View>
    </View>
  );
}

/** A change to tell a screen reader about, once a newer result than this one has loaded. */
type Changed = { by: "apply" | "undo" | "refused"; before: Optimization | null };
/** What a change left to say. `before` is the suggestion from before the plan loaded again. */
type Notice = { refusal?: string; undone?: Override; before: Optimization | null };

function SuggestionPanel({
  token,
  accountId,
  projection,
  optimization,
  incomes,
  bills,
  cushion,
  date,
  changed,
  upToDate,
  refusal,
  undoText,
  onApplied,
  onRefused,
  onAnnounced,
  onReview,
}: {
  token: string;
  accountId: number;
  projection: ProjectedDay[];
  optimization: Optimization;
  incomes: SavedItem[];
  bills: Bill[];
  cushion: string;
  date: string;
  changed: Changed | null;
  upToDate: boolean;
  /** Why the last suggestion could not be applied. */
  refusal: string;
  undoText: string;
  onApplied: () => void;
  onRefused: (text: string) => void;
  onAnnounced: () => void;
  onReview: (tab: "income" | "bills") => void;
}) {
  const { color } = useTheme();
  const styles = useStyles();
  const recommendationStyles = useRecommendationStyles();
  const [busy, setBusy] = useState(false);
  // Only about the suggestion that could not be applied, so it goes away when a newer one loads.
  const [failed, setFailed] = useState<{ text: string; suggestion: Optimization } | null>(null);
  const actionError = failed?.suggestion === optimization ? failed.text : refusal;
  const title = useRef<ComponentRef<typeof Text>>(null);

  const state = suggestionState(projection, date, incomes, bills, optimization);
  const move = showsMove(state) ? optimization.moves[0] : undefined;
  const bill = bills.find(({ item_id }) => item_id === move?.item_id);
  const belowZero = firstDayBelowZero(projection, date);
  const belowCushion = (safeToSpend(projection, date, cushion)?.shortfall ?? 0) > 0;
  const { heading, text } = suggestionWords(state, {
    lastDay: projection.length ? dateLabel(projection[projection.length - 1].date) : "",
    cushion: belowCushion ? shortMoney(cushion) : undefined,
    belowZero: belowZero && dateLabel(belowZero),
    move: move && {
      bill: move.bill_name,
      from: dateLabel(move.original_date),
      to: dateLabel(move.new_date),
    },
  });

  const canApply = Boolean(bill);
  useEffect(() => {
    if (!changed || changed.before === optimization) return;
    // The button that was pressed may be gone, which would leave a screen reader with nothing selected.
    if (changed.by === "apply" && canApply) AccessibilityInfo.announceForAccessibility(heading);
    else if (changed.by !== "refused" || !canApply) {
      if (title.current) AccessibilityInfo.sendAccessibilityEvent(title.current, "focus");
      const also = changed.by === "undo" ? undoText : refusal;
      if (also) AccessibilityInfo.announceForAccessibilityWithOptions(also, { queue: true });
    }
    onAnnounced();
  }, [optimization]); // eslint-disable-line react-hooks/exhaustive-deps

  async function apply() {
    if (!move || !bill) return;
    setBusy(true);
    setFailed(null);
    try {
      await createOverride(token, accountId, {
        item_id: bill.item_id,
        occurrence_date: move.original_date,
        new_date: move.new_date,
      });
      onApplied();
    } catch (caught) {
      const refused = caught instanceof ServerError;
      // Names the move, because a different suggestion may load above this message.
      const text = refused
        ? `Could not move ${move.bill_name} to ${dateLabel(move.new_date)}. ${caught.message}`
        : "Could not apply this change. Check your connection and try again.";
      AccessibilityInfo.announceForAccessibility(text);
      if (refused) onRefused(text);
      else setFailed({ text, suggestion: optimization });
    } finally {
      setBusy(false);
    }
  }
  return (
    <View style={recommendationStyles.recommendation}>
      <Text style={styles.cardLabel}>Suggested change</Text>
      <Text ref={title} accessibilityRole="header" style={recommendationStyles.recommendationTitle}>
        {heading}
      </Text>
      <Text style={recommendationStyles.recommendationText}>{text}</Text>
      {move ? (
        <>
          <View style={{ marginTop: 14 }}>
            <Comparison
              label="Lowest balance"
              change="change"
              now={shortMoney(optimization.before_min_balance)}
              then={shortMoney(move.after_min_balance)}
            />
            <Comparison
              label="Days below $0"
              change="change"
              now={String(optimization.before_negative_days)}
              then={String(move.after_negative_days)}
            />
          </View>
          {projection[0].date < date ? (
            <Text style={styles.safeNote}>
              Based on your {dateLabel(projection[0].date)} balance.
            </Text>
          ) : null}
          {bill ? <Text style={styles.safeNote}>{movableReason(bill)}</Text> : null}
          <Text style={[styles.safeNote, { marginBottom: 14 }]}>{ONLY_HERE}</Text>
          {bill ? (
            <Action
              title={busy ? "Applying..." : "Apply this change"}
              onPress={apply}
              disabled={busy || !upToDate}
            />
          ) : (
            <Text style={recommendationStyles.recommendationText}>{BILL_GONE}</Text>
          )}
        </>
      ) : null}
      {actionError ? <Text style={styles.error}>{actionError}</Text> : null}
      {state === "partial" || state === "noneMovable" || state === "noHelp" ? (
        <View style={recommendationStyles.checks}>
          <Text style={styles.comparisonLabel}>Things to check:</Text>
          {thingsToCheck.map((question) => (
            <Text key={question} style={recommendationStyles.check}>
              {question}
            </Text>
          ))}
          <View style={styles.safeActions}>
            {(["bills", "income"] as const).map((tab) => (
              <Pressable
                key={tab}
                accessibilityRole="button"
                onPress={() => onReview(tab)}
                style={[styles.balanceButton, { borderColor: color.accent }]}
              >
                <Text style={[styles.actionText, { color: color.accent }]}>Review {tab}</Text>
              </Pressable>
            ))}
          </View>
        </View>
      ) : null}
      <Text style={styles.safeNote}>{NOT_ADVICE}</Text>
    </View>
  );
}

function AppliedOverride({
  override,
  token,
  accountId,
  onRefresh,
}: {
  override: Override;
  token: string;
  accountId: number;
  onRefresh: () => void;
}) {
  const styles = useStyles();
  const recommendationStyles = useRecommendationStyles();
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState("");
  async function undo() {
    setBusy(true);
    setActionError("");
    try {
      await deleteOverride(token, accountId, override.id);
      onRefresh();
    } catch (caught) {
      setActionError(
        caught instanceof Error
          ? `Could not undo this change: ${caught.message}`
          : "Could not undo this change.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <View style={recommendationStyles.applied}>
      <View style={recommendationStyles.appliedCopy}>
        <Text style={styles.cardLabel}>
          {override.paid_early ? "PAID EARLY" : "MOVED BY A SUGGESTION"}
        </Text>
        <Text style={recommendationStyles.recommendationTitle}>{override.bill_name}</Text>
        <Text style={recommendationStyles.recommendationText}>
          {markWords(override, dateLabel) ||
            `${dateLabel(override.occurrence_date)} to ${dateLabel(override.new_date)}`}
        </Text>
        {actionError ? <Text style={styles.error}>{actionError}</Text> : null}
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={
          override.paid_early && !busy
            ? `Undo ${override.bill_name}, ${markWords(override, dateLabel)}`
            : undefined
        }
        onPress={undo}
        disabled={busy}
        style={recommendationStyles.undo}
      >
        <Text style={recommendationStyles.undoText}>{busy ? "Undoing..." : "Undo"}</Text>
      </Pressable>
    </View>
  );
}

function AddModal({
  visible,
  editingItem,
  newKind,
  knownIds,
  token,
  accountId,
  paidMarks,
  onClose,
  onSaved,
}: {
  visible: boolean;
  editingItem: SavedItem | null;
  /** What a new item starts as, set by where it was added from. */
  newKind: "income" | "bill";
  knownIds: number[];
  token: string;
  accountId: number;
  /** How many of the bill's payments are marked paid early. New dates can remove those marks. */
  paidMarks: number;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { color } = useTheme();
  const styles = useStyles();
  const [kind, setKind] = useState<"income" | "bill">(() => editingItem?.kind ?? newKind);
  // The add form stays mounted between uses, so each opening starts on the kind it was opened for.
  const [wasVisible, setWasVisible] = useState(visible);
  if (visible !== wasVisible) {
    setWasVisible(visible);
    if (visible && !editingItem) setKind(newKind);
  }
  const [name, setName] = useState(() => editingItem?.name ?? "");
  const [amount, setAmount] = useState(() => editingItem?.amount ?? "");
  const [anchor, setAnchor] = useState(() => editingItem?.recurrence.anchor ?? today());
  const [recurrence, setRecurrence] = useState<RecurrenceKind>(
    () => editingItem?.recurrence.kind ?? "ONCE",
  );
  const [flexibility, setFlexibility] = useState<BillFlexibility>(
    () => editingItem?.flexibility ?? "FIXED",
  );
  const [windowStart, setWindowStart] = useState(() => String(editingItem?.window_start ?? ""));
  const [windowEnd, setWindowEnd] = useState(() => String(editingItem?.window_end ?? ""));
  const [firstDay, setFirstDay] = useState(() => editingItem?.recurrence.day_of_month ?? null);
  const [secondDay, setSecondDay] = useState(
    () => editingItem?.recurrence.second_day_of_month ?? null,
  );
  const saveItem = useSaveItem(token, knownIds);
  const twiceAMonth = recurrence === "SEMI_MONTHLY";
  const sheet = useRef<ComponentRef<typeof ScrollView>>(null);
  const [busy, setBusy] = useState(false);
  const close = () => !busy && onClose(); // Closing early would hide whether it was saved.
  const savedRule = editingItem?.recurrence;
  const datesChanged =
    savedRule !== undefined &&
    (anchor !== savedRule.anchor ||
      recurrence !== savedRule.kind ||
      (recurrence === "SEMI_MONTHLY" &&
        (firstDay !== savedRule.day_of_month || secondDay !== savedRule.second_day_of_month)));
  const marksNote = editingItem?.kind === "bill" && datesChanged ? marksWarning(paidMarks) : "";
  // Said once when it appears.
  useEffect(() => {
    if (marksNote) AccessibilityInfo.announceForAccessibility(marksNote);
  }, [marksNote]);
  const [problem, setProblem] = useState<{
    at: "amount" | "days" | "window" | "form";
    text: string;
  } | null>(null);
  function fail(at: "amount" | "days" | "window" | "form", text: string) {
    setProblem({ at, text });
    AccessibilityInfo.announceForAccessibility(text);
  }
  const problemAt = (at: "amount" | "days" | "window" | "form") =>
    problem?.at === at ? (
      <Text
        onLayout={({ nativeEvent }) =>
          sheet.current?.scrollTo({ y: nativeEvent.layout.y - 260, animated: true })
        }
        style={[styles.error, { marginTop: 0, marginBottom: spacing.lg }]}
      >
        {problem.text}
      </Text>
    ) : null;
  async function submit() {
    Keyboard.dismiss();
    setProblem(null);
    if (!isAmount(amount) || Number(plainAmount(amount)) <= 0)
      return fail("amount", "Enter an amount above $0, such as 49.99.");
    const days = twiceAMonth ? daysProblem(firstDay, secondDay) : null;
    if (days) return fail("days", days);
    const window = kind === "bill" && flexibility === "WINDOW";
    const windowDays = window ? windowProblem(windowStart, windowEnd) : null;
    if (windowDays) return fail("window", windowDays);
    const start = Number(windowStart);
    const end = Number(windowEnd);
    const repeat = { kind: recurrence, anchor, ...daysToSave(recurrence, firstDay, secondDay) };
    setBusy(true);
    try {
      const fields = {
        flexibility,
        windowStart: flexibility === "WINDOW" ? start : undefined,
        windowEnd: flexibility === "WINDOW" ? end : undefined,
      };
      if (editingItem) {
        const nextItem = {
          ...editingItem,
          name,
          amount: plainAmount(amount),
          flexibility: kind === "bill" ? flexibility : undefined,
          window_start: kind === "bill" && flexibility === "WINDOW" ? start : undefined,
          window_end: kind === "bill" && flexibility === "WINDOW" ? end : undefined,
          recurrence: repeat,
        };
        if (kind === "income") await updateIncome(token, accountId, nextItem);
        else await updateBill(token, accountId, nextItem as Bill);
      } else
        await saveItem(accountId, {
          kind,
          name,
          amount: plainAmount(amount),
          recurrence: repeat,
          ...fields,
        });
      setName("");
      setAmount("");
      setFirstDay(null);
      setSecondDay(null);
      onSaved();
    } catch (caught) {
      fail("form", couldNotSave(caught));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={close}>
      <KeyboardAvoidingView behavior="padding" style={styles.modalBackdrop}>
        <Sheet scrollRef={sheet}>
          <View style={styles.sheetHeader}>
            <Text style={styles.sectionTitle}>
              {editingItem ? `Edit ${kind}` : "Add to your plan"}
            </Text>
            <Pressable accessibilityLabel="Close" onPress={close}>
              <Ionicons name="close" size={26} color={color.muted} />
            </Pressable>
          </View>
          <View accessibilityRole={editingItem ? undefined : "tablist"} style={styles.segmented}>
            {editingItem ? (
              <Text style={styles.muted}>{kind === "income" ? "Income" : "Bill"}</Text>
            ) : (
              <>
                <Tab
                  label="Income"
                  selected={kind === "income"}
                  onPress={() => setKind("income")}
                />
                <Tab label="Bill" selected={kind === "bill"} onPress={() => setKind("bill")} />
              </>
            )}
          </View>
          <Field
            label="Name"
            value={name}
            onChangeText={setName}
            placeholder={kind === "income" ? "Paycheck" : "Rent"}
          />
          <Field
            label="Amount"
            value={amount}
            onChangeText={(value) => {
              setAmount(value);
              setProblem(null);
            }}
            keyboardType="decimal-pad"
            placeholder="0.00"
          />
          {problemAt("amount")}
          <DateField
            label={twiceAMonth ? "Start counting from" : "First date"}
            value={anchor}
            onChange={setAnchor}
            earliest={editingItem ? undefined : today()} // A saved item can have started already.
          />
          <RepeatChoices
            value={recurrence}
            onChange={(option) => {
              setRecurrence(option);
              setProblem(null);
            }}
          />
          {twiceAMonth && (
            <>
              <TwoDays
                first={firstDay}
                second={secondDay}
                onFirst={setFirstDay}
                onSecond={setSecondDay}
                onChange={() => setProblem(null)}
              />
              {problemAt("days")}
            </>
          )}
          {kind === "bill" && (
            <>
              <Text style={styles.question}>{MOVABILITY_QUESTION}</Text>
              <View accessibilityRole="radiogroup" accessibilityLabel={MOVABILITY_QUESTION}>
                {movabilityChoices.map(({ value, label }) => (
                  <RadioRow
                    key={value}
                    label={label}
                    testID={`can-move-${value.toLowerCase()}`}
                    selected={flexibility === value}
                    onPress={() => {
                      setFlexibility(value);
                      setProblem(null);
                    }}
                  />
                ))}
              </View>
              <Text style={[styles.muted, styles.formHint, { marginTop: 10 }]}>
                {MOVABILITY_HINT}
              </Text>
              {flexibility === "WINDOW" && (
                <View style={styles.windowFields}>
                  <View style={{ flex: 1 }}>
                    <Field
                      label="Earliest day"
                      value={windowStart}
                      onChangeText={setWindowStart}
                      keyboardType="number-pad"
                      placeholder="1-31"
                    />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Field
                      label="Latest day"
                      value={windowEnd}
                      onChangeText={setWindowEnd}
                      keyboardType="number-pad"
                      placeholder="1-31"
                    />
                  </View>
                </View>
              )}
              {problemAt("window")}
            </>
          )}
          {problemAt("form")}
          {marksNote ? (
            <Text accessibilityLiveRegion="polite" testID="marks-warning" style={styles.safeNote}>
              {marksNote}
            </Text>
          ) : null}
          <SlowSaveNotice />
          <Action
            title={busy ? "Saving..." : `Save ${kind}`}
            onPress={submit}
            disabled={busy || !name || !amount || !anchor}
          />
        </Sheet>
      </KeyboardAvoidingView>
    </Modal>
  );
}

/** A run of days with no money in or out, as one row that opens to show those days under it. */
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
  const { color } = useTheme();
  const styles = useStyles();
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={quietLabel(group, longDate, money)}
        accessibilityHint={open ? "Hides these days." : "Shows these days."}
        accessibilityState={{ expanded: open }}
        testID={`quiet-${group.key}`}
        onPress={onToggle}
        style={[styles.dayRow, { minHeight: 44 }]}
      >
        <View style={[styles.dayTop, { flexWrap: "wrap", columnGap: spacing.md }]}>
          <Text style={[styles.dayDate, { flexShrink: 1 }]}>{quietDates(group, dateLabel)}</Text>
          <Text style={styles.dayBalance}>{money(group.balance)}</Text>
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.sm }}>
          <Text style={[styles.muted, { flex: 1 }]}>{quietWords(group)}</Text>
          <Ionicons name={open ? "chevron-up" : "chevron-down"} size={20} color={color.accent} />
        </View>
      </Pressable>
      {open ? (
        <View
          style={{
            borderLeftWidth: 3,
            borderLeftColor: color.line,
            paddingLeft: spacing.md,
            marginLeft: spacing.xs,
          }}
        >
          {children}
        </View>
      ) : null}
    </>
  );
}

function DayRow({
  day,
  isMoved,
  onPress,
}: {
  day: ProjectedDay;
  /** Whether the weekend and holiday rule moved a payment off its own date. */
  isMoved: (event: ProjectedDay["events"][number]) => boolean;
  onPress: (day: ProjectedDay) => void;
}) {
  const { color } = useTheme();
  const styles = useStyles();
  const negative = Number(day.closing_balance) < 0;
  const content = (
    <>
      <View style={styles.dayTop}>
        <View>
          <Text style={styles.dayDate}>{dateLabel(day.date)}</Text>
          {negative ? <Text style={styles.belowZero}>Below zero</Text> : null}
        </View>
        <Text style={[styles.dayBalance, negative && styles.red]}>
          {money(day.closing_balance)}
        </Text>
      </View>
      {day.events.map((event, index) => (
        <View key={`${event.name}-${index}`}>
          <View style={styles.event}>
            <View
              style={[styles.dot, event.kind === "bill" && { backgroundColor: color.danger }]}
            />
            <Text style={styles.eventName}>{event.name}</Text>
            <Text style={[styles.eventAmount, event.kind === "bill" && styles.red]}>
              {event.kind === "income" ? "+" : "-"}
              {money(event.amount).replace("-", "")}
            </Text>
          </View>
          {event.paid_early || isMoved(event) ? (
            <Text style={[styles.muted, { fontSize: fontSizes.sm, marginLeft: 15 }]}>
              {paidTag(event, dateLabel) || movedTag(event, dateLabel)}
            </Text>
          ) : null}
        </View>
      ))}
    </>
  );
  // Any day opens its details, as in the calendar.
  const events = day.events.map((event) => {
    const tag = paidTag(event, dateLabel) || (isMoved(event) ? movedTag(event, dateLabel) : "");
    return `${event.name} ${money(event.amount)}${tag ? `, ${tag}` : ""}`;
  });
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${longDate(day.date)}: ${events.join(", ") || "No payments"}. Balance ${money(day.closing_balance)}${negative ? ", below zero" : ""}`}
      accessibilityHint="Opens the day's details."
      onPress={() => onPress(day)}
      style={[styles.dayRow, negative && styles.dayDanger, { minHeight: 44 }]}
    >
      {content}
    </Pressable>
  );
}
/** Any projected day: a negative one from the list, or any day from the calendar. */
function DayDetailsModal({
  day,
  cushion,
  balance,
  token,
  accountId,
  bills,
  overrides,
  upToDate,
  onMarked,
  onClose,
}: {
  day: ProjectedDay | null;
  cushion: string;
  balance: Balance | null;
  token: string;
  accountId: number;
  bills: Bill[];
  /** Saved moves and paid-early marks, so a suggested move is not explained as the weekend rule. */
  overrides: Override[];
  /** False while the plan loads again, and after that fails. The day shown may be out of date then. */
  upToDate: boolean;
  /** A payment was marked paid early, so the plan loads again. Done once it has. */
  onMarked: () => Promise<void>;
  onClose: () => void;
}) {
  const { color } = useTheme();
  const styles = useStyles();
  const status = day ? dayStatus(day.closing_balance, cushion) : "ok";
  const [saving, setSaving] = useState(false);
  // Closing early would hide whether the change was saved.
  const close = () => {
    if (!saving) onClose();
  };
  async function markPaid(event: Event, paidDate: string, inBalance: boolean) {
    const bill = billOf(event, bills);
    if (!bill) throw new ServerError(`${event.name} is no longer in your plan.`);
    await markPaidEarly(token, accountId, bill.item_id, event.source_date, paidDate, inBalance);
    await onMarked();
  }
  return (
    <Modal visible={Boolean(day)} animationType="slide" transparent onRequestClose={close}>
      <View style={styles.modalBackdrop}>
        <Sheet>
          <View style={styles.sheetHeader}>
            <View>
              <Text style={styles.kicker}>
                {status === "short" ? "NEGATIVE DAY" : "PROJECTED DAY"}
              </Text>
              <Text style={styles.sectionTitle}>{day ? longDate(day.date) : ""}</Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close day details"
              testID="close-day-details"
              onPress={close}
              disabled={saving}
              accessibilityState={{ disabled: saving }}
              style={{ minWidth: 44, minHeight: 44, alignItems: "flex-end" }}
            >
              <Ionicons name="close" size={26} color={color.muted} />
            </Pressable>
          </View>
          <SlowSaveNotice />
          {day && (
            <>
              <Text style={styles.muted}>
                Opening balance:{" "}
                <Text style={styles.sectionTitle}>{money(day.opening_balance)}</Text>
              </Text>
              <Text style={[styles.label, { marginTop: 18 }]}>EVENTS</Text>
              {day.events.length ? null : (
                <Text style={styles.muted}>{itemCount(day).replace(/^n/, "N")}.</Text>
              )}
              <DayEvents
                key={day.date}
                events={day.events}
                isMoved={(event) => movedByRule(event, bills, overrides)}
                balance={balance}
                disabled={!upToDate}
                onSave={markPaid}
                onSaving={setSaving}
              />
              <Text style={[styles.muted, { marginTop: 18 }]}>
                Closing balance:{" "}
                <Text style={[styles.sectionTitle, status === "short" && styles.red]}>
                  {money(day.closing_balance)}
                </Text>
              </Text>
              <Text style={[styles.belowZero, status === "ok" && { color: color.accent }]}>
                {STATUS[status].mark} {STATUS[status].words}
              </Text>
            </>
          )}
        </Sheet>
      </View>
    </Modal>
  );
}
function Metric({ label, value, red }: { label: string; value: string; red: boolean }) {
  const styles = useStyles();
  return (
    <View style={styles.metric}>
      <Text style={styles.cardLabel}>{label}</Text>
      <Text style={[styles.metricValue, red && styles.red]}>{value}</Text>
      <View style={[styles.metricRule, red && styles.metricRuleRed]} />
    </View>
  );
}
function Tab({
  label,
  selected,
  onPress,
}: {
  label: string;
  selected: boolean;
  onPress: () => void;
}) {
  const styles = useStyles();
  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityState={{ selected }}
      onPress={onPress}
      style={[styles.tab, selected && styles.tabSelected]}
    >
      <Text style={[styles.tabText, selected && styles.tabTextSelected]}>{label}</Text>
    </Pressable>
  );
}
const useNavigationStyles = themed((color) =>
  StyleSheet.create({
    navigationTabs: {
      flexDirection: "row",
      backgroundColor: color.panel,
      borderWidth: 1,
      borderColor: color.line,
      borderRadius: 14,
      padding: spacing.xs,
      marginTop: -28,
      marginBottom: spacing.xxl,
      shadowColor: color.scrim,
      shadowOffset: { width: 0, height: 2 },
      shadowOpacity: 0.25,
      shadowRadius: 5,
      elevation: 3,
    },
    navigationTab: {
      flex: 1,
      minHeight: 60,
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: spacing.xxs,
      borderRadius: radii.md,
    },
    navigationTabSelected: { backgroundColor: color.accent },
    navigationTabText: {
      color: color.muted,
      fontSize: fontSizes.sm,
      fontWeight: "800",
      marginTop: 5,
      textAlign: "center",
      flexShrink: 1,
    },
    navigationTabTextSelected: { color: color.onAccent },
  }),
);
function NavigationTabs({
  tabs,
  activeTab,
  onSelect,
}: {
  tabs: { key: MobileTab; label: string; icon: keyof typeof Ionicons.glyphMap }[];
  activeTab: MobileTab;
  onSelect: (tab: MobileTab) => void;
}) {
  const { color } = useTheme();
  const navigationStyles = useNavigationStyles();
  // At a large text size a long name shrinks to fit its tab, but never below 12 points.
  const { fontScale } = useWindowDimensions();
  const fit = {
    numberOfLines: 1,
    adjustsFontSizeToFit: true,
    minimumFontScale: Math.min(1, 1 / fontScale),
  } as const;
  return (
    <View accessibilityRole="tablist" style={navigationStyles.navigationTabs}>
      {tabs.map((tab) => {
        const selected = activeTab === tab.key;
        return (
          <Pressable
            key={tab.key}
            accessibilityRole="tab"
            accessibilityState={{ selected }}
            accessibilityLabel={`${tab.label} tab`}
            onPress={() => onSelect(tab.key)}
            style={[
              navigationStyles.navigationTab,
              selected && navigationStyles.navigationTabSelected,
            ]}
          >
            <Ionicons name={tab.icon} size={20} color={selected ? color.onAccent : color.muted} />
            <Text
              {...fit}
              style={[
                navigationStyles.navigationTabText,
                selected && navigationStyles.navigationTabTextSelected,
              ]}
            >
              {tab.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}
/** The panel that slides up from the bottom, clear of the phone's own buttons. */
function Sheet({
  children,
  scrollRef,
}: {
  children: React.ReactNode;
  scrollRef?: Ref<ComponentRef<typeof ScrollView>>;
}) {
  const styles = useStyles();
  const { bottom } = useSafeAreaInsets();
  return (
    <View style={styles.sheet}>
      <ScrollView
        ref={scrollRef}
        contentContainerStyle={{ padding: spacing.xxl, paddingBottom: spacing.xxl + bottom }}
        keyboardShouldPersistTaps="handled"
      >
        {children}
      </ScrollView>
    </View>
  );
}

const useAccountActionStyles = themed((color) =>
  StyleSheet.create({
    errorBlock: {
      backgroundColor: color.dangerTint,
      borderWidth: 1,
      borderColor: color.danger,
      padding: 14,
      marginTop: spacing.lg,
    },
    retryButton: {
      minHeight: 44,
      backgroundColor: color.accent,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: spacing.sm,
      paddingHorizontal: 14,
      marginTop: 10,
    },
    retryText: { color: color.onAccent, fontSize: fontSizes.md, fontWeight: "800" },
    settingsAction: {
      minHeight: 64,
      flexDirection: "row",
      alignItems: "center",
      gap: 14,
      borderWidth: 1,
      borderColor: color.line,
      padding: 14,
      marginTop: spacing.xl,
    },
    settingsCopy: { flex: 1 },
    settingsTitle: { color: color.ink, fontSize: fontSizes.lg, fontWeight: "700" },
    everywhereZone: { borderWidth: 1, borderColor: color.line, padding: spacing.lg, marginTop: 18 },
    everywhereAction: {
      minHeight: 44,
      alignItems: "center",
      justifyContent: "center",
      borderWidth: 1,
      borderColor: color.line,
      marginTop: 14,
      paddingHorizontal: 14,
    },
    dangerZone: {
      borderWidth: 1,
      borderColor: color.danger,
      backgroundColor: color.dangerTint,
      padding: spacing.lg,
      marginTop: 18,
    },
    deleteAction: {
      minHeight: 44,
      alignItems: "center",
      justifyContent: "center",
      borderWidth: 1,
      borderColor: color.danger,
      marginTop: 14,
      paddingHorizontal: 14,
    },
    signOutAction: { minHeight: 44, alignItems: "center", justifyContent: "center", marginTop: 18 },
  }),
);
