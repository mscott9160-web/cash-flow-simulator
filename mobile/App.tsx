import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type ComponentRef,
  type Ref,
} from "react";
import ReactNative from "react-native";
// React Native 0.86.3's strict export map omits these runtime barrel exports.
const {
  AccessibilityInfo,
  ActivityIndicator,
  Alert,
  AppState,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
} = ReactNative as unknown as typeof import("react-native");

import { Ionicons } from "@expo/vector-icons";
import { SafeAreaProvider, SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import {
  addItem,
  createAccount,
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
  getAccount,
  getAuthOptions,
  getBills,
  getIncomes,
  getOptimization,
  getOverrides,
  getProjection,
  restoreSession,
  setCushion,
  setItemEnabled,
  signIn,
  signOut,
  updateBill,
  updateIncome,
  type Bill,
  type BillFlexibility,
  type Optimization,
  type Override,
  type ProjectedDay,
  type RecurrenceKind,
  type SavedItem,
} from "./api";
import { safeToSpend } from "./safeToSpend";
import {
  BILL_GONE,
  firstDayBelowZero,
  movability,
  MOVABILITY_HINT,
  MOVABILITY_QUESTION,
  movabilityChoices,
  movableReason,
  ONLY_HERE,
  showsMove,
  suggestionState,
  suggestionWords,
  thingsToCheck,
  windowProblem,
} from "./suggestion";
import { dayChoices, daysProblem, daysToSave, needsDays, repeats } from "./twiceAMonth";
import { purchaseProblem, whatIf } from "./whatIf";
import { themed, themeChoices, ThemeProvider, useTheme } from "./useTheme";

const useRecommendationStyles = themed((color) =>
  StyleSheet.create({
    recommendation: {
      backgroundColor: color.tint,
      borderWidth: 1,
      borderColor: color.line,
      padding: 18,
      marginTop: 24,
    },
    recommendationTitle: { color: color.ink, fontFamily: "Georgia", fontSize: 22, marginBottom: 7 },
    recommendationText: { color: color.ink, fontSize: 14, lineHeight: 21 },
    checks: { borderTopWidth: 1, borderTopColor: color.line, paddingTop: 14, marginTop: 16 },
    check: { color: color.ink, fontSize: 14, lineHeight: 21, marginTop: 6 },
    applied: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      backgroundColor: color.panel,
      borderWidth: 1,
      borderColor: color.line,
      padding: 16,
      marginTop: 14,
    },
    appliedCopy: { flex: 1, paddingRight: 12 },
    undo: { borderWidth: 1, borderColor: color.accent, paddingHorizontal: 14, paddingVertical: 10 },
    undoText: { color: color.accent, fontSize: 13, fontWeight: "700" },
  }),
);
const useItemStyles = themed((color) =>
  StyleSheet.create({
    itemsHeader: {
      flexDirection: "row",
      alignItems: "baseline",
      justifyContent: "space-between",
      marginTop: 34,
      marginBottom: 12,
    },
    row: {
      backgroundColor: color.panel,
      borderWidth: 1,
      borderColor: color.line,
      padding: 16,
      marginBottom: 10,
    },
    copy: { marginBottom: 14 },
    titleLine: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 8,
    },
    name: { color: color.ink, fontSize: 16, fontWeight: "700", flex: 1 },
    state: { color: color.accent, fontSize: 11, fontWeight: "800" },
    pausedText: { color: color.muted },
    details: { color: color.muted, fontSize: 12, lineHeight: 19, marginTop: 4 },
    daysMissing: { color: color.ink, fontWeight: "700" },
    actions: { flexDirection: "row", justifyContent: "flex-end", gap: 18 },
    actionText: { color: color.accent, fontSize: 12, fontWeight: "800" },
    deleteText: { color: color.danger, fontSize: 12, fontWeight: "800" },
  }),
);
/** The phone's own date. In the evening, UTC is already tomorrow. */
const today = () => {
  const now = new Date();
  return [now.getFullYear(), now.getMonth() + 1, now.getDate()]
    .map((part) => String(part).padStart(2, "0"))
    .join("-");
};
/** Today's date, kept right when the app is opened again on a later day. */
function useToday() {
  const [, setDate] = useState(today); // Draws the page again when the day changes.
  useEffect(() => {
    const subscription = AppState.addEventListener("change", () => setDate(today()));
    return () => subscription.remove();
  }, []);
  return today();
}
/** Accepts an amount as people type it, such as $1,200.50. Anything unclear, such as 1200,50, stays as it is. */
const plainAmount = (value: string) => {
  const typed = value.replace(/[$\s]/g, "").replace(/[−–]/g, "-");
  return /^-?\d{1,3}(,\d{3})+(\.\d*)?$/.test(typed) ? typed.replaceAll(",", "") : typed;
};
/** Whether an amount is clear enough to send. */
const isAmount = (value: string) => /^-?(\d+(\.\d{0,2})?|\.\d{1,2})$/.test(plainAmount(value));
function balanceProblem(balance: string, date: string) {
  return isAmount(balance) ? balanceDateProblem(date) : "Enter a balance, such as 1200.50.";
}
function balanceDateProblem(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return "Enter the date as YYYY-MM-DD.";
  return value > today() ? "The balance date cannot be in the future." : "";
}
const money = (value: string) =>
  `${Number(value) < 0 ? "-" : ""}$${Math.abs(Number(value)).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
/** Leaves out the cents of a whole amount, for use in a sentence. */
const shortMoney = (value: string | number) => money(String(value)).replace(/\D00$/, "");
const dateLabel = (value: string) =>
  new Date(`${value}T12:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric" });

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
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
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
  async function refresh(token = session?.token, accountId = session?.accountId) {
    if (!token || !accountId || token !== activeToken.current) return;
    const turn = ++latestRefresh.current;
    const isCurrent = async () => (await isActiveSession(token)) && turn === latestRefresh.current;
    setLoading(true);
    setError("");
    try {
      const [
        nextProjection,
        nextOptimization,
        nextOverrides,
        nextIncomes,
        nextBills,
        { cushion: nextCushion },
      ] = await Promise.all([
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
      setSavedCushion(nextCushion);
    } catch (caught) {
      if (!(await isCurrent())) return;
      setError(caught instanceof Error ? caught.message : "Could not load your plan");
    } finally {
      if (turn === latestRefresh.current) setLoading(false);
    }
  }
  function logout() {
    signOut();
    activeToken.current = undefined;
    latestRefresh.current += 1; // Ignores a refresh that is still running.
    setLoading(false);
    setSession(null);
    setProjection([]);
    setOptimization(null);
    setOverrides([]);
    setIncomes([]);
    setBills([]);
    setSavedCushion(null);
  }
  if (loading && !session) return <Loading />;
  if (!session) return <AuthScreen onAuthenticated={() => restoreSession().then(setSession)} />;
  if (!session.accountId)
    return (
      <AccountSetup
        token={session.token}
        onCreated={(id) =>
          setSession((current) =>
            current?.token === session.token ? { ...current, accountId: id } : current,
          )
        }
        onLogout={logout}
      />
    );
  return (
    <TabbedDashboard
      token={session.token}
      accountId={session.accountId}
      projection={projection}
      optimization={optimization}
      overrides={overrides}
      incomes={incomes}
      bills={bills}
      cushion={cushion}
      error={error}
      onRefresh={() => refresh()}
      onDeleted={(deleted) => {
        // Gone at once, even if the plan cannot load again.
        if (deleted.kind === "income")
          setIncomes((all) => all.filter(({ item_id }) => item_id !== deleted.item_id));
        else setBills((all) => all.filter(({ item_id }) => item_id !== deleted.item_id));
        refresh();
      }}
      onLogout={logout}
    />
  );
}

function Loading() {
  const { color } = useTheme();
  const styles = useStyles();
  return (
    <View style={styles.loading}>
      <ActivityIndicator color={color.accent} />
      <Text style={styles.muted}>Opening your plan...</Text>
    </View>
  );
}

function AuthScreen({ onAuthenticated }: { onAuthenticated: () => void }) {
  const styles = useStyles();
  const itemStyles = useItemStyles();
  const [mode, setMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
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
      <View style={styles.authMark}>
        <Text style={styles.markText}>$</Text>
      </View>
      <Text style={styles.kicker}>CASHFLOW SIMULATOR</Text>
      <Text style={styles.hero}>Know your next safe day.</Text>
      <Text style={styles.intro}>A calm, clear view of what your balance is about to do.</Text>
      <View style={styles.panel}>
        <View style={styles.tabs}>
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

function AccountSetup({
  token,
  onCreated,
  onLogout,
}: {
  token: string;
  onCreated: (id: number) => void;
  onLogout: () => void;
}) {
  const styles = useStyles();
  const itemStyles = useItemStyles();
  const accountActionStyles = useAccountActionStyles();
  const [balance, setBalance] = useState("0");
  const [asOf, setAsOf] = useState(today());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit() {
    const date = asOf.trim();
    const problem = balanceProblem(balance, date);
    setError(problem);
    if (problem) return;
    setBusy(true);
    try {
      onCreated(await createAccount(token, plainAmount(balance), date));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not create account");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Screen hasFields>
      <Header onLogout={onLogout} />
      <Text style={styles.kicker}>FIRST STEP</Text>
      <Text style={styles.title}>Start with today.</Text>
      <Text style={styles.intro}>Your starting balance anchors every day in the projection.</Text>
      <View style={styles.panel}>
        <BalanceFields balance={balance} onBalance={setBalance} asOf={asOf} onAsOf={setAsOf} />
        {error ? <Text style={styles.error}>{error}</Text> : null}
        <Action
          title={busy ? "Saving..." : "Save starting point"}
          onPress={submit}
          disabled={busy || !balance || !asOf}
        />
      </View>
      <Pressable
        accessibilityRole="button"
        onPress={() => confirmDeleteAccount(token, onLogout)}
        disabled={busy}
        style={accountActionStyles.deleteAction}
      >
        <Text style={itemStyles.deleteText}>Delete account</Text>
      </Pressable>
    </Screen>
  );
}

function BalanceFields({
  balance,
  onBalance,
  asOf,
  onAsOf,
}: {
  balance: string;
  onBalance: (value: string) => void;
  asOf: string;
  onAsOf: (value: string) => void;
}) {
  const styles = useStyles();
  return (
    <>
      <Field
        label="Current balance"
        value={balance}
        onChangeText={onBalance}
        // The decimal pad has no minus sign, which an overdrawn balance needs.
        keyboardType={Platform.OS === "ios" ? "numbers-and-punctuation" : "default"}
        placeholder="1000.00"
      />
      <Field label="Balance as of" value={asOf} onChangeText={onAsOf} placeholder="YYYY-MM-DD" />
      <Text style={styles.muted}>
        Use your balance from before that day's bills and income. The projection still counts them.
      </Text>
    </>
  );
}

function BalanceModal({
  token,
  accountId,
  onClose,
  onSaved,
}: {
  token: string;
  accountId: number;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { color } = useTheme();
  const styles = useStyles();
  const [balance, setBalance] = useState("");
  const [asOf, setAsOf] = useState(today);
  const [busy, setBusy] = useState(false);
  const close = () => !busy && onClose(); // Closing early would hide whether it was saved.
  const [error, setError] = useState("");
  async function submit() {
    const date = asOf.trim();
    const problem = balanceProblem(balance, date);
    setError(problem);
    if (problem) return;
    setBusy(true);
    try {
      await updateAccount(token, accountId, plainAmount(balance), date);
      onSaved();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not update your balance.");
      setBusy(false);
    }
  }
  return (
    <Modal visible animationType="slide" transparent onRequestClose={close}>
      <KeyboardAvoidingView behavior="padding" style={styles.modalBackdrop}>
        <Sheet>
          <View style={styles.sheetHeader}>
            <Text style={styles.sectionTitle}>Update balance</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={close}>
              <Ionicons name="close" size={26} color={color.muted} />
            </Pressable>
          </View>
          <BalanceFields balance={balance} onBalance={setBalance} asOf={asOf} onAsOf={setAsOf} />
          <Text style={[styles.muted, { marginTop: 8 }]}>
            Your income, bills, and moved dates stay as they are.
          </Text>
          <Action
            title={busy ? "Saving..." : "Save balance"}
            onPress={submit}
            disabled={busy || !balance.trim() || !asOf}
          />
          {error ? <Text style={styles.error}>{error}</Text> : null}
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
          <Text style={[styles.muted, { marginBottom: 12 }]}>
            The least you want left in your account on any day. It applies on the web and your
            phone.
          </Text>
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
              <Field
                label="Payment date"
                value={payment}
                onChangeText={(value) => {
                  setPayment(value);
                  setTried(null);
                }}
                placeholder="YYYY-MM-DD"
              />
              <Text style={[styles.muted, { marginBottom: 12 }]}>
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

function TabbedDashboard({
  token,
  accountId,
  projection,
  optimization,
  overrides,
  incomes,
  bills,
  cushion,
  error,
  onRefresh,
  onDeleted,
  onLogout,
}: {
  token: string;
  accountId: number;
  projection: ProjectedDay[];
  optimization: Optimization | null;
  overrides: Override[];
  incomes: SavedItem[];
  bills: Bill[];
  cushion: string | null;
  error: string;
  onRefresh: () => void;
  onDeleted: (item: SavedItem) => void;
  onLogout: () => void;
}) {
  const { color } = useTheme();
  const styles = useStyles();
  const accountActionStyles = useAccountActionStyles();
  const [activeTab, setActiveTab] = useState<MobileTab>("projection");
  const [modalItem, setModalItem] = useState<SavedItem | null>(null);
  const [showAdd, setShowAdd] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const screen = useRef<ComponentRef<typeof ScrollView>>(null);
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
    { key: "assumptions", label: "Assumptions", icon: "information-circle-outline" },
  ];
  const openAdd = () => {
    setModalItem(null);
    setShowAdd(true);
  };
  async function handleExport() {
    try {
      const data = await exportAccount(token, accountId);
      await Share.share({
        title: "Cashflow account export",
        message: JSON.stringify(data, null, 2),
      });
    } catch (caught) {
      Alert.alert(
        "Export failed",
        caught instanceof Error ? caught.message : "Could not export your account.",
      );
    }
  }
  return (
    <Screen scrollRef={screen}>
      <Header onLogout={onLogout} onSettings={() => setShowSettings(true)} />
      <NavigationTabs tabs={tabs} activeTab={activeTab} onSelect={setActiveTab} />
      <View style={styles.heading}>
        <View style={{ flex: 1 }}>
          <Text style={styles.kicker}>YOUR NEXT 90 DAYS</Text>
          <Text style={styles.title}>
            {activeTab === "projection"
              ? "Cash, in focus."
              : tabs.find((tab) => tab.key === activeTab)?.label}
          </Text>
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
      {activeTab === "projection" && (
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
          onRefresh={onRefresh}
          onAdd={openAdd}
          onEdit={setModalItem}
          onReview={(tab) => {
            setActiveTab(tab);
            screen.current?.scrollTo({ y: 0, animated: false });
          }}
        />
      )}
      {(activeTab === "income" || activeTab === "bills") && (
        <ItemsTab
          kind={activeTab === "income" ? "income" : "bill"}
          items={selectedItems}
          token={token}
          accountId={accountId}
          onEdit={setModalItem}
          onRefresh={onRefresh}
          onDeleted={onDeleted}
          onAdd={openAdd}
        />
      )}
      {activeTab === "assumptions" && <AssumptionsTab />}
      <AddModal
        key={modalItem ? `${modalItem.kind}-${modalItem.item_id}` : "new"}
        visible={showAdd || Boolean(modalItem)}
        editingItem={modalItem}
        token={token}
        accountId={accountId}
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
  onLogout,
}: {
  visible: boolean;
  onClose: () => void;
  onExport: () => void;
  onDelete: () => void;
  onLogout: () => void;
}) {
  const { color } = useTheme();
  const styles = useStyles();
  const itemStyles = useItemStyles();
  const accountActionStyles = useAccountActionStyles();
  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <View style={styles.modalBackdrop}>
        <Sheet>
          <View style={styles.sheetHeader}>
            <View>
              <Text style={styles.kicker}>ACCOUNT</Text>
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
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Export account data"
            onPress={onExport}
            style={accountActionStyles.settingsAction}
          >
            <Ionicons name="download-outline" size={20} color={color.accent} />
            <View style={accountActionStyles.settingsCopy}>
              <Text style={accountActionStyles.settingsTitle}>Export account data</Text>
              <Text style={styles.muted}>Share a JSON copy of this account.</Text>
            </View>
          </Pressable>
          <View style={accountActionStyles.dangerZone}>
            <Text style={styles.kicker}>DANGER ZONE</Text>
            <Text style={accountActionStyles.settingsTitle}>Delete account</Text>
            <Text style={[styles.muted, { marginTop: 6 }]}>
              Permanently delete this account, saved items, and changes to your plan.
            </Text>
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
  onRefresh,
  onAdd,
  onEdit,
  onReview,
}: {
  summary: { current: string; lowest: number; negatives: number };
  upcoming: ProjectedDay[];
  optimization: Optimization | null;
  overrides: Override[];
  token: string;
  accountId: number;
  incomes: SavedItem[];
  bills: Bill[];
  cushion: string | null;
  onRefresh: () => void;
  onAdd: () => void;
  onEdit: (item: SavedItem) => void;
  onReview: (tab: "income" | "bills") => void;
}) {
  const { color } = useTheme();
  const styles = useStyles();
  const itemStyles = useItemStyles();
  const [showAll, setShowAll] = useState(false);
  const [selectedNegative, setSelectedNegative] = useState<ProjectedDay | null>(null);
  const [showBalance, setShowBalance] = useState(false);
  const [changed, setChanged] = useState<Changed | null>(null);
  const refreshAfter = (by: Changed["by"]) => {
    setChanged({ by, before: optimization });
    onRefresh();
  };
  const date = useToday();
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
          onSaved={() => {
            setShowBalance(false);
            onRefresh();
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
      {cushion !== null ? (
        <SafeToSpendPanel
          token={token}
          accountId={accountId}
          projection={upcoming}
          hasBills={bills.length > 0}
          cushion={cushion}
          date={date}
          onRefresh={onRefresh}
        />
      ) : null}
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
      {optimization && cushion !== null ? (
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
          onApplied={() => refreshAfter("apply")}
          onAnnounced={() => setChanged(null)}
          onReview={onReview}
        />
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
            onRefresh={() => refreshAfter("undo")}
          />
        ))}
      <View style={styles.sectionHeading}>
        <Text style={styles.sectionTitle}>Projection days</Text>
        <Text style={styles.muted}>
          {summary.negatives ? `${summary.negatives} negative days` : "No negative days"}
        </Text>
      </View>
      {days.map((day) => (
        <DayRow day={day} key={day.date} onPress={(day) => setSelectedNegative(day)} />
      ))}
      {upcoming.length > 5 && (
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
      <NegativeDayModal day={selectedNegative} onClose={() => setSelectedNegative(null)} />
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
        <Text style={styles.sectionTitle}>
          {kind === "income" ? "Saved income" : "Saved bills"}
        </Text>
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
      <Text style={styles.sectionTitle}>Planning assumptions</Text>
      <Text style={[styles.intro, { marginTop: 12 }]}>USD and 90-day horizon</Text>
      <Text style={[styles.muted, { lineHeight: 21, marginTop: 8 }]}>
        Projections use US dollars and cents, and cover 90 days from your balance date. Bills and
        income dated that day are counted. US federal holidays and weekends are non-business days.
        Safe to spend looks from today to the end of the projection, and counts today's bills and
        income. What if I buy this? counts a purchase on the day you pick, even on a weekend, and
        never changes your plan.
      </Text>
      <Text style={[styles.intro, { marginTop: 24 }]}>Posting and scheduling rules</Text>
      <Text style={[styles.muted, { lineHeight: 21, marginTop: 8 }]}>
        Income shifts to the prior business day. Fixed bills shift to the next business day when
        needed. Window and flexible bills use their scheduled date in the baseline, with eligible
        business-day dates available for recommendations. Variable bills use the high end of their
        variance as a stress amount.
      </Text>
      <Text style={[styles.intro, { marginTop: 24 }]}>Advisory only</Text>
      <Text style={[styles.muted, { lineHeight: 21, marginTop: 8 }]}>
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
          <Text style={[itemStyles.state, !item.enabled && itemStyles.pausedText]}>
            {item.enabled ? "Active" : "Paused"}
          </Text>
        </View>
        <Text style={itemStyles.details}>
          {item.kind === "income" ? "Income" : "Bill"} | {money(item.amount)} |{" "}
          {repeats(item.recurrence)}
        </Text>
        {item.kind === "bill" && <Text style={itemStyles.details}>{movability(item)}</Text>}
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
type Changed = { by: "apply" | "undo"; before: Optimization | null };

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
  onApplied,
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
  onApplied: () => void;
  onAnnounced: () => void;
  onReview: (tab: "income" | "bills") => void;
}) {
  const { color } = useTheme();
  const styles = useStyles();
  const recommendationStyles = useRecommendationStyles();
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState("");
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
    else if (title.current) AccessibilityInfo.sendAccessibilityEvent(title.current, "focus");
    onAnnounced();
  }, [optimization]); // eslint-disable-line react-hooks/exhaustive-deps

  async function apply() {
    if (!move || !bill) return;
    setBusy(true);
    setActionError("");
    try {
      await createOverride(token, accountId, {
        item_id: bill.item_id,
        occurrence_date: move.original_date,
        new_date: move.new_date,
      });
      onApplied();
    } catch (caught) {
      setActionError(
        caught instanceof Error
          ? `Could not apply this change: ${caught.message}`
          : "Could not apply this change.",
      );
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
              disabled={busy}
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
        <Text style={styles.cardLabel}>CHANGE IN YOUR PLAN</Text>
        <Text style={recommendationStyles.recommendationTitle}>{override.bill_name}</Text>
        <Text style={recommendationStyles.recommendationText}>
          {dateLabel(override.occurrence_date)} to {dateLabel(override.new_date)}
        </Text>
        {actionError ? <Text style={styles.error}>{actionError}</Text> : null}
      </View>
      <Pressable
        accessibilityRole="button"
        onPress={undo}
        disabled={busy}
        style={recommendationStyles.undo}
      >
        <Text style={recommendationStyles.undoText}>{busy ? "Undoing..." : "Undo"}</Text>
      </Pressable>
    </View>
  );
}

function RadioRow({
  label,
  testID,
  selected,
  onPress,
  onLayout,
}: {
  label: string;
  testID: string;
  selected: boolean;
  onPress: () => void;
  onLayout?: ComponentProps<typeof View>["onLayout"];
}) {
  const { color } = useTheme();
  const styles = useStyles();
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ checked: selected, selected }}
      accessibilityLabel={label}
      testID={testID}
      onPress={onPress}
      onLayout={onLayout}
      style={styles.radioRow}
    >
      <Ionicons
        name={selected ? "radio-button-on" : "radio-button-off"}
        size={20}
        color={selected ? color.accent : color.control}
      />
      <Text style={styles.radioText}>{label}</Text>
    </Pressable>
  );
}

/** A button that opens a list of the days of the month. */
function DayPicker({
  label,
  day,
  open,
  onToggle,
  onChoose,
}: {
  label: string;
  day: number | null;
  open: boolean;
  onToggle: () => void;
  onChoose: (day: number) => void;
}) {
  const { color } = useTheme();
  const styles = useStyles();
  const button = useRef<ComponentRef<typeof View>>(null);
  const list = useRef<ComponentRef<typeof ScrollView>>(null);
  const value = dayChoices.find((choice) => choice.day === day)?.label ?? "Choose a day";
  const id = label.toLowerCase().replace(" ", "-");
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <Pressable
        ref={button}
        accessibilityRole="button"
        accessibilityLabel={`${label}, ${value}`}
        accessibilityState={{ expanded: open }}
        testID={id}
        onPress={onToggle}
        style={styles.dayButton}
      >
        <Text style={styles.radioText}>{value}</Text>
        <Ionicons name={open ? "chevron-up" : "chevron-down"} size={18} color={color.muted} />
      </Pressable>
      {open ? (
        <ScrollView
          ref={list}
          accessibilityRole="radiogroup"
          accessibilityLabel={label}
          nestedScrollEnabled
          keyboardShouldPersistTaps="handled"
          style={styles.dayList}
        >
          {dayChoices.map((choice) => (
            <RadioRow
              key={choice.day}
              label={choice.label}
              testID={`${id}-${choice.day}`}
              selected={choice.day === day}
              onLayout={
                // Open the list at the day already chosen.
                choice.day === day
                  ? ({ nativeEvent }) =>
                      list.current?.scrollTo({ y: nativeEvent.layout.y - 88, animated: false })
                  : undefined
              }
              onPress={() => {
                onChoose(choice.day);
                // The row is about to disappear, so give a screen reader the button again.
                if (button.current)
                  AccessibilityInfo.sendAccessibilityEvent(button.current, "focus");
              }}
            />
          ))}
        </ScrollView>
      ) : null}
    </View>
  );
}

function AddModal({
  visible,
  editingItem,
  token,
  accountId,
  onClose,
  onSaved,
}: {
  visible: boolean;
  editingItem: SavedItem | null;
  token: string;
  accountId: number;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { color } = useTheme();
  const styles = useStyles();
  const [kind, setKind] = useState<"income" | "bill">(() => editingItem?.kind ?? "income");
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
  const [openDays, setOpenDays] = useState<"first" | "second" | null>(null);
  const twiceAMonth = recurrence === "SEMI_MONTHLY";
  const sheet = useRef<ComponentRef<typeof ScrollView>>(null);
  const [busy, setBusy] = useState(false);
  const close = () => !busy && onClose(); // Closing early would hide whether it was saved.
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
        style={[styles.error, { marginTop: 0, marginBottom: 16 }]}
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
        await addItem(token, accountId, {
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
      fail("form", caught instanceof Error ? caught.message : "Could not save item");
    } finally {
      setBusy(false);
    }
  }
  const choices: RecurrenceKind[] = ["ONCE", "WEEKLY", "BIWEEKLY", "SEMI_MONTHLY", "MONTHLY"];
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
          <View style={styles.segmented}>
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
          <Field
            label={twiceAMonth ? "Start counting from" : "First date"}
            value={anchor}
            onChangeText={setAnchor}
            placeholder="YYYY-MM-DD"
          />
          <Text style={styles.label}>REPEATS</Text>
          <View
            accessibilityRole="radiogroup"
            accessibilityLabel="Repeats"
            style={[styles.themeChoices, styles.repeatChoices]}
          >
            {choices.map((option) => {
              const selected = recurrence === option;
              return (
                <Pressable
                  key={option}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: selected, selected }}
                  style={[styles.choice, styles.themeChoice, selected && styles.choiceSelected]}
                  onPress={() => {
                    setRecurrence(option);
                    setProblem(null);
                  }}
                >
                  <Text style={[styles.choiceText, selected && styles.choiceTextSelected]}>
                    {repeats({ kind: option })}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          {twiceAMonth && (
            <>
              {(["first", "second"] as const).map((which) => (
                <DayPicker
                  key={which}
                  label={which === "first" ? "First day" : "Second day"}
                  day={which === "first" ? firstDay : secondDay}
                  open={openDays === which}
                  onToggle={() => {
                    Keyboard.dismiss();
                    setOpenDays(openDays === which ? null : which);
                    setProblem(null);
                  }}
                  onChoose={(day) => {
                    (which === "first" ? setFirstDay : setSecondDay)(day);
                    setOpenDays(null);
                  }}
                />
              ))}
              <Text style={[styles.muted, styles.formHint]}>
                In a shorter month, we use the last day.
              </Text>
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

function DayRow({ day, onPress }: { day: ProjectedDay; onPress: (day: ProjectedDay) => void }) {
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
        <View style={styles.event} key={`${event.name}-${index}`}>
          <View style={[styles.dot, event.kind === "bill" && { backgroundColor: color.danger }]} />
          <Text style={styles.eventName}>{event.name}</Text>
          <Text style={[styles.eventAmount, event.kind === "bill" && styles.red]}>
            {event.kind === "income" ? "+" : "-"}
            {money(event.amount).replace("-", "")}
          </Text>
        </View>
      ))}
    </>
  );
  return negative ? (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`View details for ${dateLabel(day.date)}, below zero`}
      onPress={() => onPress(day)}
      style={[styles.dayRow, styles.dayDanger]}
    >
      {content}
    </Pressable>
  ) : (
    <View style={styles.dayRow}>{content}</View>
  );
}
function NegativeDayModal({ day, onClose }: { day: ProjectedDay | null; onClose: () => void }) {
  const { color } = useTheme();
  const styles = useStyles();
  return (
    <Modal visible={Boolean(day)} animationType="slide" transparent onRequestClose={onClose}>
      <View style={styles.modalBackdrop}>
        <Sheet>
          <View style={styles.sheetHeader}>
            <View>
              <Text style={styles.kicker}>NEGATIVE DAY</Text>
              <Text style={styles.sectionTitle}>{day ? dateLabel(day.date) : ""}</Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close negative day details"
              onPress={onClose}
            >
              <Ionicons name="close" size={26} color={color.muted} />
            </Pressable>
          </View>
          {day && (
            <>
              <Text style={styles.muted}>
                Opening balance:{" "}
                <Text style={styles.sectionTitle}>{money(day.opening_balance)}</Text>
              </Text>
              <Text style={[styles.label, { marginTop: 18 }]}>EVENTS</Text>
              {day.events.map((event, index) => (
                <View style={styles.event} key={`${event.name}-${index}`}>
                  <Text style={styles.eventName}>{event.name}</Text>
                  <Text style={[styles.eventAmount, event.kind === "bill" && styles.red]}>
                    {money(event.amount)}
                  </Text>
                </View>
              ))}
              <Text style={[styles.muted, { marginTop: 18 }]}>
                Closing balance:{" "}
                <Text style={[styles.sectionTitle, styles.red]}>{money(day.closing_balance)}</Text>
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
function Header({ onLogout, onSettings }: { onLogout?: () => void; onSettings?: () => void }) {
  const { color } = useTheme();
  const styles = useStyles();
  return (
    <View style={styles.header}>
      <View style={styles.brand}>
        <View style={styles.brandMark}>
          <Text style={styles.markText}>$</Text>
        </View>
        <Text style={styles.brandName}>cashflow</Text>
      </View>
      <Pressable
        onPress={onSettings ?? onLogout}
        accessibilityRole="button"
        accessibilityLabel={onSettings ? "Settings" : "Sign out"}
      >
        {onSettings ? (
          <Ionicons name="settings-outline" size={22} color={color.accent} />
        ) : (
          <Text style={styles.logout}>Sign out</Text>
        )}
      </Pressable>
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
    <Pressable onPress={onPress} style={[styles.tab, selected && styles.tabSelected]}>
      <Text style={[styles.tabText, selected && styles.tabTextSelected]}>{label}</Text>
    </Pressable>
  );
}
function Field({ label, ...props }: { label: string } & ComponentProps<typeof TextInput>) {
  const { color, isDark } = useTheme();
  const styles = useStyles();
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        {...props}
        accessibilityLabel={label}
        testID={`field-${label.toLowerCase().replaceAll(" ", "-")}`}
        placeholderTextColor={color.muted}
        keyboardAppearance={isDark ? "dark" : "light"}
        style={styles.input}
      />
    </View>
  );
}
function Action({
  title,
  onPress,
  disabled,
}: {
  title: string;
  onPress: () => void;
  disabled?: boolean;
}) {
  const { color } = useTheme();
  const styles = useStyles();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title} // Without it, screen readers also read the arrow.
      onPress={onPress}
      disabled={disabled}
      style={[styles.action, disabled && styles.disabled]}
    >
      <Text style={styles.actionText}>{title}</Text>
      <Ionicons name="arrow-forward" size={18} color={color.onAccent} />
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
      padding: 4,
      marginTop: -28,
      marginBottom: 24,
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
      paddingHorizontal: 2,
      borderRadius: 10,
    },
    navigationTabSelected: { backgroundColor: color.accent },
    navigationTabText: {
      color: color.muted,
      fontSize: 10,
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
              numberOfLines={1}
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
        contentContainerStyle={{ padding: 24, paddingBottom: 24 + bottom }}
        keyboardShouldPersistTaps="handled"
      >
        {children}
      </ScrollView>
    </View>
  );
}
function Screen({
  children,
  hasFields = false,
  scrollRef,
}: {
  children: React.ReactNode;
  /** Keeps the box being typed in above the keyboard. */
  hasFields?: boolean;
  scrollRef?: Ref<ComponentRef<typeof ScrollView>>;
}) {
  const styles = useStyles();
  return (
    <SafeAreaView style={styles.safe}>
      <KeyboardAvoidingView
        behavior="padding"
        enabled={hasFields && Platform.OS === "android"}
        style={{ flex: 1 }}
      >
        <ScrollView
          ref={scrollRef}
          automaticallyAdjustKeyboardInsets={hasFields} // Only iPhones have this.
          contentContainerStyle={styles.screen}
          keyboardShouldPersistTaps="handled"
        >
          {children}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const useAccountActionStyles = themed((color) =>
  StyleSheet.create({
    errorBlock: {
      backgroundColor: color.dangerTint,
      borderWidth: 1,
      borderColor: color.danger,
      padding: 14,
      marginTop: 16,
    },
    retryButton: {
      minHeight: 44,
      backgroundColor: color.accent,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      paddingHorizontal: 14,
      marginTop: 10,
    },
    retryText: { color: color.onAccent, fontSize: 13, fontWeight: "800" },
    settingsAction: {
      minHeight: 64,
      flexDirection: "row",
      alignItems: "center",
      gap: 14,
      borderWidth: 1,
      borderColor: color.line,
      padding: 14,
      marginTop: 20,
    },
    settingsCopy: { flex: 1 },
    settingsTitle: { color: color.ink, fontSize: 16, fontWeight: "700" },
    dangerZone: {
      borderWidth: 1,
      borderColor: color.danger,
      backgroundColor: color.dangerTint,
      padding: 16,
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

const useStyles = themed((color) =>
  StyleSheet.create({
    safe: { flex: 1, backgroundColor: color.page },
    screen: { flexGrow: 1, padding: 24, paddingBottom: 42 },
    loading: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      gap: 12,
      backgroundColor: color.page,
    },
    muted: { color: color.muted, fontSize: 13 },
    header: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      marginBottom: 48,
    },
    brand: { flexDirection: "row", alignItems: "center", gap: 9 },
    brandMark: {
      width: 30,
      height: 30,
      borderRadius: 15,
      backgroundColor: color.accent,
      alignItems: "center",
      justifyContent: "center",
    },
    markText: { color: color.onAccent, fontFamily: "Georgia", fontSize: 17 },
    brandName: { color: color.ink, fontSize: 18, fontWeight: "700" },
    logout: { color: color.accent, fontSize: 13, fontWeight: "700" },
    forgot: { minHeight: 44, alignItems: "center", justifyContent: "center" },
    authMark: {
      width: 46,
      height: 46,
      borderRadius: 23,
      backgroundColor: color.accent,
      alignItems: "center",
      justifyContent: "center",
      marginTop: 30,
      marginBottom: 28,
    },
    kicker: {
      color: color.accent,
      fontSize: 10,
      fontWeight: "800",
      letterSpacing: 1.5,
      marginBottom: 10,
    },
    hero: {
      color: color.ink,
      fontFamily: "Georgia",
      fontSize: 47,
      lineHeight: 48,
      marginBottom: 20,
    },
    title: {
      color: color.ink,
      fontFamily: "Georgia",
      fontSize: 38,
      lineHeight: 42,
      marginBottom: 12,
    },
    intro: { color: color.muted, fontSize: 15, lineHeight: 23, maxWidth: 350 },
    panel: {
      backgroundColor: color.panel,
      borderWidth: 1,
      borderColor: color.line,
      padding: 20,
      marginTop: 34,
    },
    tabs: {
      flexDirection: "row",
      gap: 23,
      borderBottomWidth: 1,
      borderBottomColor: color.line,
      marginBottom: 24,
    },
    tab: { paddingBottom: 12, flex: 1 },
    tabSelected: { borderBottomWidth: 2, borderBottomColor: color.accent },
    tabText: { color: color.muted, fontSize: 12, fontWeight: "700", textAlign: "center" },
    tabTextSelected: { color: color.ink },
    field: { marginBottom: 16 },
    label: {
      color: color.muted,
      fontSize: 10,
      fontWeight: "800",
      letterSpacing: 0.7,
      marginBottom: 8,
    },
    input: {
      backgroundColor: color.panel,
      borderWidth: 1,
      borderColor: color.control,
      color: color.ink,
      paddingHorizontal: 12,
      paddingVertical: 12,
      fontFamily: "Georgia",
      fontSize: 16,
    },
    action: {
      backgroundColor: color.accent,
      paddingHorizontal: 16,
      paddingVertical: 15,
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "center",
      marginTop: 5,
    },
    actionText: { color: color.onAccent, fontSize: 13, fontWeight: "800" },
    showAll: { minHeight: 44, justifyContent: "center" },
    disabled: { opacity: 0.55 },
    error: {
      color: color.danger,
      backgroundColor: color.dangerTint,
      borderWidth: 1,
      borderColor: color.danger,
      padding: 10,
      marginTop: 14,
      fontSize: 12,
      lineHeight: 17,
    },
    heading: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start" },
    iconButton: {
      width: 42,
      height: 42,
      borderWidth: 1,
      borderColor: color.control,
      alignItems: "center",
      justifyContent: "center",
    },
    balanceCard: { backgroundColor: color.card, padding: 22, marginTop: 28, marginBottom: 12 },
    cardLabel: { color: color.muted, fontSize: 10, fontWeight: "800", letterSpacing: 0.5 },
    balance: { color: color.onCard, fontFamily: "Georgia", fontSize: 38, marginTop: 14 },
    cardHint: { color: color.onCard, fontSize: 11, marginTop: 6 },
    balanceButton: {
      maxWidth: "100%",
      alignSelf: "flex-start",
      minHeight: 44,
      justifyContent: "center",
      marginTop: 12,
      paddingHorizontal: 16,
      borderWidth: 1,
      borderColor: color.onCard,
    },
    safePanel: {
      backgroundColor: color.panel,
      borderWidth: 1,
      borderColor: color.line,
      padding: 22,
      marginBottom: 12,
    },
    safeActions: { flexDirection: "row", flexWrap: "wrap", columnGap: 12 },
    answer: { marginTop: 24 },
    comparison: { borderTopWidth: 1, borderTopColor: color.line, paddingVertical: 12 },
    comparisonLabel: { color: color.muted, fontSize: 13, fontWeight: "700", marginBottom: 4 },
    comparisonLine: { color: color.muted, fontSize: 14, lineHeight: 21 },
    comparisonValue: { color: color.ink, fontWeight: "700" },
    safeText: { color: color.ink, fontSize: 14, lineHeight: 21, marginTop: 10 },
    safeNote: { color: color.muted, fontSize: 13, lineHeight: 19, marginTop: 8 },
    metrics: { flexDirection: "row", gap: 12 },
    metric: {
      flex: 1,
      backgroundColor: color.panel,
      borderWidth: 1,
      borderColor: color.line,
      padding: 17,
      minHeight: 116,
    },
    metricValue: { color: color.ink, fontFamily: "Georgia", fontSize: 25, marginTop: 14 },
    metricRule: { height: 3, marginTop: 18, width: "72%", backgroundColor: color.accent },
    metricRuleRed: { backgroundColor: color.danger },
    red: { color: color.danger },
    sectionHeading: {
      flexDirection: "row",
      flexWrap: "wrap",
      justifyContent: "space-between",
      alignItems: "baseline",
      marginTop: 32,
      marginBottom: 14,
    },
    sectionTitle: { color: color.ink, fontFamily: "Georgia", fontSize: 23 },
    dayRow: { borderTopWidth: 1, borderTopColor: color.line, paddingVertical: 14 },
    dayDanger: {
      backgroundColor: color.dangerTint,
      borderTopColor: color.danger,
      paddingHorizontal: 12,
    },
    dayTop: { flexDirection: "row", justifyContent: "space-between", marginBottom: 9 },
    dayDate: { color: color.ink, fontFamily: "Georgia", fontSize: 19 },
    belowZero: { color: color.danger, fontSize: 12, fontWeight: "800", marginTop: 2 },
    dayBalance: { color: color.accent, fontFamily: "Georgia", fontSize: 17 },
    event: { flexDirection: "row", alignItems: "center", paddingTop: 5, gap: 8 },
    dot: { width: 7, height: 7, borderRadius: 4, backgroundColor: color.accent },
    eventName: { color: color.ink, flex: 1, fontSize: 12 },
    eventAmount: { color: color.accent, fontSize: 12, fontWeight: "700" },
    empty: { color: color.muted, fontSize: 13, paddingVertical: 20 },
    addButton: {
      backgroundColor: color.accent,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      paddingVertical: 15,
      marginTop: 24,
    },
    addButtonText: { color: color.onAccent, fontSize: 13, fontWeight: "800" },
    modalBackdrop: { flex: 1, justifyContent: "flex-end", backgroundColor: color.scrim },
    sheet: {
      maxHeight: "90%", // Taller panels scroll.
      overflow: "hidden",
      backgroundColor: color.page,
      borderTopLeftRadius: 18,
      borderTopRightRadius: 18,
    },
    sheetHeader: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "center",
      marginBottom: 20,
    },
    segmented: {
      flexDirection: "row",
      borderWidth: 1,
      borderColor: color.control,
      marginBottom: 20,
    },
    repeatChoices: { marginTop: 0, marginBottom: 19 },
    question: { color: color.ink, fontSize: 14, fontWeight: "700", marginTop: 4, marginBottom: 4 },
    formHint: { lineHeight: 19, marginBottom: 16 },
    radioRow: {
      minHeight: 44,
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderBottomWidth: 1,
      borderBottomColor: color.line,
    },
    radioText: { color: color.ink, fontSize: 14, flex: 1 },
    dayButton: {
      minHeight: 48,
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      backgroundColor: color.panel,
      borderWidth: 1,
      borderColor: color.control,
      paddingHorizontal: 12,
      paddingVertical: 8,
    },
    dayList: {
      maxHeight: 242, // Half a row shows that the list goes on.
      backgroundColor: color.panel,
      borderWidth: 1,
      borderTopWidth: 0,
      borderColor: color.control,
    },
    windowFields: { flexDirection: "row", gap: 12 },
    choice: {
      borderWidth: 1,
      borderColor: color.control,
      paddingHorizontal: 12,
      paddingVertical: 10,
    },
    themes: { marginTop: 20 },
    themeChoices: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 10 },
    themeChoice: { minHeight: 44, flexDirection: "row", alignItems: "center", gap: 6 },
    choiceSelected: { backgroundColor: color.accent, borderColor: color.accent },
    choiceText: { color: color.muted, fontSize: 11, fontWeight: "700" },
    choiceTextSelected: { color: color.onAccent },
  }),
);
