// The four steps that start a plan. Each one is saved at once, so stopping loses only the current step.
import { useEffect, useRef, useState, type ComponentRef, type ReactNode } from "react";

import { EVERYDAY_SPENDING, missingParts } from "./answer";
import {
  createAccount,
  findPlan,
  isActiveSession,
  type Bill,
  type NewItem,
  type RecurrenceKind,
  type SavedItem,
} from "./api";
import { startPlan } from "./planChanges";
import { couldNotSave, useSaveItem } from "./saveItem";
import { SlowSaveNotice } from "./SlowSaveNotice";
import { daysProblem, daysToSave } from "./twiceAMonth";
import {
  AccessibilityInfo,
  Action,
  DateField,
  Field,
  Header,
  isAmount,
  Keyboard,
  Loading,
  plainAmount,
  Platform,
  Pressable,
  RepeatChoices,
  Screen,
  ScrollView,
  shortMoney,
  Text,
  TextInput,
  today,
  TwoDays,
  useStyles,
  View,
} from "./ui";
import { spacing } from "./theme";

const CANNOT_CHECK = "Could not check for a saved plan. Check your connection and try again.";

type Problem = { at: string; text: string };

function dateProblem(value: string) {
  const day = new Date(`${value}T12:00:00Z`);
  const real = !Number.isNaN(day.getTime()) && day.toISOString().startsWith(value);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !real) return "Enter the date as YYYY-MM-DD.";
  return value < today() ? "Pick today or a later day." : "";
}

/** The frame around each step. */
function Step({
  step,
  heading,
  hint,
  problem,
  onLogout,
  children,
  after,
}: {
  step: number;
  heading: string;
  hint: string;
  problem: Problem | null;
  onLogout: () => void;
  children: (problemAt: (at: string) => ReactNode) => ReactNode;
  after?: ReactNode;
}) {
  const styles = useStyles();
  const title = useRef<ComponentRef<typeof View>>(null);
  const screen = useRef<ComponentRef<typeof ScrollView>>(null);
  const content = useRef<ComponentRef<typeof View>>(null);
  const message = useRef<ComponentRef<typeof View>>(null);
  useEffect(() => {
    if (title.current) AccessibilityInfo.sendAccessibilityEvent(title.current, "focus");
  }, []);
  const problemAt = (at: string) =>
    problem?.at === at ? (
      <View
        ref={message}
        onLayout={() => {
          if (content.current)
            message.current?.measureLayout(content.current, (_, y) =>
              screen.current?.scrollTo({ y: Math.max(0, y - 160), animated: true }),
            );
        }}
      >
        <Text style={[styles.error, { marginTop: 0, marginBottom: spacing.lg }]}>
          {problem.text}
        </Text>
      </View>
    ) : null;
  return (
    <Screen hasFields scrollRef={screen}>
      <View ref={content}>
        <Header onLogout={onLogout} />
        <View
          ref={title}
          accessible
          accessibilityRole="header"
          accessibilityLabel={`Step ${step} of 4. ${heading}`}
        >
          <Text style={styles.kicker}>Step {step} of 4</Text>
          <Text style={[styles.title, styles.setupTitle]}>{heading}</Text>
        </View>
        <Text style={styles.intro}>{hint}</Text>
        <View style={[styles.panel, { marginTop: spacing.xl }]}>{children(problemAt)}</View>
        {after}
      </View>
    </Screen>
  );
}

function SecondButton({
  title,
  onPress,
  disabled,
}: {
  title: string;
  onPress: () => void;
  disabled: boolean;
}) {
  const styles = useStyles();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[styles.secondButton, disabled && styles.disabled]}
    >
      <Text style={styles.secondButtonText}>{title}</Text>
    </Pressable>
  );
}

/** Says what is wrong, and lets the same message be shown again on the next press. */
function useProblem() {
  const [problem, setProblem] = useState<Problem | null>(null);
  function fail(at: string, text: string) {
    setProblem({ at, text });
    AccessibilityInfo.announceForAccessibility(text);
  }
  return { problem, fail, clear: () => setProblem(null) };
}

function BalanceStep({
  token,
  onSaved,
  onFound,
  onLogout,
  onDelete,
}: {
  token: string;
  onSaved: (accountId: number) => void;
  onFound: (accountId: number) => void;
  onLogout: () => void;
  onDelete: () => void;
}) {
  const styles = useStyles();
  const [balance, setBalance] = useState("");
  const [saving, setSaving] = useState(false);
  const { problem, fail, clear } = useProblem();
  async function save() {
    Keyboard.dismiss();
    if (!isAmount(balance)) return fail("balance", "Enter a balance, such as 1200.50.");
    clear();
    setSaving(true);
    try {
      const plan = await startPlan({
        findPlan: () => findPlan(token),
        isSignedIn: () => isActiveSession(token),
        // Today's everyday spending still has to be counted, so this does not say that today is complete.
        createPlan: () => createAccount(token, plainAmount(balance), today()),
      });
      if (plan.result === "found") onFound(plan.id);
      else if (plan.result === "made") onSaved(plan.id);
      else if (plan.result === "cannotCheck") {
        fail("form", CANNOT_CHECK);
        setSaving(false);
      }
    } catch (caught) {
      fail("form", couldNotSave(caught));
      setSaving(false);
    }
  }
  return (
    <Step
      step={1}
      heading="What is in your account now?"
      hint="Use the number your bank app shows. If you are overdrawn, start with a minus sign."
      problem={problem}
      onLogout={onLogout}
      after={
        <Pressable
          accessibilityRole="button"
          onPress={onDelete}
          disabled={saving}
          style={styles.deleteAccount}
        >
          <Text style={styles.deleteAccountText}>Delete account</Text>
        </Pressable>
      }
    >
      {(problemAt) => (
        <>
          <Field
            label="Balance"
            value={balance}
            onChangeText={(value) => {
              setBalance(value);
              clear();
            }}
            accessibilityHint={problem?.at === "balance" ? problem.text : undefined}
            // The decimal pad has no minus sign, which an overdrawn balance needs.
            keyboardType={Platform.OS === "ios" ? "numbers-and-punctuation" : "default"}
          />
          {problemAt("balance")}
          {problemAt("form")}
          <SlowSaveNotice />
          <Action
            title={saving ? "Saving…" : "Save and continue"}
            onPress={save}
            disabled={saving}
          />
        </>
      )}
    </Step>
  );
}

const itemSteps = {
  income: {
    step: 2,
    heading: "When do you get paid next?",
    hint: "If it already arrived today, enter the payday after this one. If the amount changes, use a usual amount.",
    name: "Paycheck",
    repeats: "BIWEEKLY",
    amountLabel: "Amount you take home",
    dateLabel: "Next payday",
  },
  bill: {
    step: 3,
    heading: "What bills are coming up?",
    hint: "Think of rent, power, phone, internet, insurance, loans, and subscriptions. If a bill already came out today, enter its next date.",
    name: "",
    repeats: "MONTHLY",
    amountLabel: "Amount",
    dateLabel: "Next due date",
  },
} as const;

/** Steps 2 and 3. */
function ItemStep({
  kind,
  token,
  accountId,
  knownIds,
  onNext,
  onSkip,
  onLogout,
}: {
  kind: "income" | "bill";
  token: string;
  accountId: number;
  knownIds: number[];
  onNext: () => void;
  onSkip: () => void;
  onLogout: () => void;
}) {
  const words = itemSteps[kind];
  const styles = useStyles();
  const saveItem = useSaveItem(token, knownIds);
  const nameInput = useRef<ComponentRef<typeof TextInput>>(null);
  const [added, setAdded] = useState<NewItem[]>([]);
  const [name, setName] = useState<string>(words.name);
  const [amount, setAmount] = useState("");
  const [repeats, setRepeats] = useState<RecurrenceKind>(words.repeats);
  const [firstDay, setFirstDay] = useState<number | null>(null);
  const [secondDay, setSecondDay] = useState<number | null>(null);
  const [date, setDate] = useState("");
  const [saving, setSaving] = useState<"another" | "next" | null>(null);
  const { problem, fail, clear } = useProblem();
  const twiceAMonth = repeats === "SEMI_MONTHLY";
  const suggestedName = added.length ? "" : words.name;
  const typed = Boolean(
    amount.trim() ||
    date.trim() ||
    name.trim() !== suggestedName ||
    (twiceAMonth && (firstDay || secondDay)),
  );
  const addToList = (item: NewItem) => setAdded((all) => [...all, item]);
  const change =
    <Value,>(set: (value: Value) => void) =>
    (value: Value) => {
      set(value);
      clear();
    };
  const hintFor = (at: string) => (problem?.at === at ? problem.text : undefined);

  async function save(then: "another" | "next") {
    Keyboard.dismiss();
    if (then === "next" && !typed) return onSkip();
    if (!name.trim()) return fail("name", "Enter a name.");
    if (!isAmount(amount) || Number(plainAmount(amount)) <= 0)
      return fail("amount", "Enter an amount above $0.");
    const badDays = twiceAMonth ? daysProblem(firstDay, secondDay) : null;
    if (badDays) return fail("days", badDays);
    const badDate = dateProblem(date.trim());
    if (badDate) return fail("date", badDate);
    const item: NewItem = {
      kind,
      name: name.trim(),
      amount: plainAmount(amount),
      recurrence: {
        kind: repeats,
        anchor: date.trim(),
        ...daysToSave(repeats, firstDay, secondDay),
      },
      flexibility: "FIXED",
    };
    clear();
    setSaving(then);
    try {
      await saveItem(accountId, item, addToList);
    } catch (caught) {
      fail("form", couldNotSave(caught));
      setSaving(null);
      return;
    }
    if (then === "next") return onNext();
    addToList(item);
    setName("");
    setAmount("");
    setFirstDay(null);
    setSecondDay(null);
    setDate("");
    setSaving(null);
    nameInput.current?.focus();
    // After what is being read now, because moving to the first box is read too.
    AccessibilityInfo.announceForAccessibilityWithOptions(`${item.name} added.`, { queue: true });
  }

  return (
    <Step {...words} problem={problem} onLogout={onLogout}>
      {(problemAt) => (
        <>
          {added.length ? (
            <View style={styles.added}>
              {added.map((item, index) => (
                <Text key={index} style={styles.addedItem}>
                  Added: {item.name}, {shortMoney(item.amount)}
                </Text>
              ))}
              <Text style={styles.muted}>You can change these later.</Text>
            </View>
          ) : null}
          <Field
            label="Name"
            inputRef={nameInput}
            value={name}
            onChangeText={change(setName)}
            accessibilityHint={hintFor("name")}
          />
          {problemAt("name")}
          <Field
            label={words.amountLabel}
            value={amount}
            onChangeText={change(setAmount)}
            accessibilityHint={hintFor("amount")}
            keyboardType="decimal-pad"
            placeholder="0.00"
          />
          {problemAt("amount")}
          <RepeatChoices label="How often" value={repeats} onChange={change(setRepeats)} />
          {twiceAMonth ? (
            <>
              <TwoDays
                first={firstDay}
                second={secondDay}
                onFirst={setFirstDay}
                onSecond={setSecondDay}
                onChange={clear}
              />
              {problemAt("days")}
            </>
          ) : null}
          <DateField
            label={words.dateLabel}
            value={date}
            onChange={change(setDate)}
            accessibilityHint={hintFor("date")}
            earliest={today()}
          />
          {problemAt("date")}
          {problemAt("form")}
          <SlowSaveNotice />
          <SecondButton
            title={saving === "another" ? "Saving…" : "Save and add another"}
            onPress={() => save("another")}
            disabled={Boolean(saving)}
          />
          <Action
            title={
              saving === "next" ? "Saving…" : typed || added.length ? "Continue" : "Skip for now"
            }
            onPress={() => save("next")}
            disabled={Boolean(saving)}
          />
        </>
      )}
    </Step>
  );
}

function SpendingStep({
  token,
  accountId,
  knownIds,
  onNext,
  onSkip,
  onLogout,
}: {
  token: string;
  accountId: number;
  knownIds: number[];
  onNext: () => void;
  onSkip: () => void;
  onLogout: () => void;
}) {
  const styles = useStyles();
  const saveItem = useSaveItem(token, knownIds);
  const [amount, setAmount] = useState("");
  const [saving, setSaving] = useState(false);
  const { problem, fail, clear } = useProblem();
  async function save() {
    Keyboard.dismiss();
    if (!isAmount(amount) || Number(plainAmount(amount)) <= 0)
      return fail("amount", "Enter an amount above $0.");
    clear();
    setSaving(true);
    const recurrence = { kind: "WEEKLY", anchor: today(), ...daysToSave("WEEKLY", null, null) };
    const item = { kind: "bill", name: EVERYDAY_SPENDING, flexibility: "FIXED" } as const;
    try {
      await saveItem(
        accountId,
        { ...item, amount: plainAmount(amount), recurrence } as NewItem,
        () => {},
      );
      onNext();
    } catch (caught) {
      fail("form", couldNotSave(caught));
      setSaving(false);
    }
  }
  return (
    <Step
      step={4}
      heading="What do you spend in a usual week?"
      hint="Groceries, gas, eating out, and other things you pay for as you go. Leave out bills you already added. A rough number is fine."
      problem={problem}
      onLogout={onLogout}
    >
      {(problemAt) => (
        <>
          <Field
            label="Everyday spending each week"
            value={amount}
            onChangeText={(value) => {
              setAmount(value);
              clear();
            }}
            accessibilityHint={problem?.at === "amount" ? problem.text : undefined}
            keyboardType="decimal-pad"
            placeholder="0.00"
          />
          {problemAt("amount")}
          <Text style={[styles.muted, styles.formHint]}>
            We count this once a week, starting today. You can change it later under Bills.
          </Text>
          {problemAt("form")}
          <SlowSaveNotice />
          <Action
            title={saving ? "Saving…" : "Save and see my plan"}
            onPress={save}
            disabled={saving}
          />
          <SecondButton title="Skip for now" onPress={onSkip} disabled={saving} />
        </>
      )}
    </Step>
  );
}

/** Shown when it is not known whether there is a plan, so that a second one is not made. */
function CannotCheck({ onRetry, onLogout }: { onRetry: () => void; onLogout: () => void }) {
  const styles = useStyles();
  useEffect(() => {
    AccessibilityInfo.announceForAccessibility(CANNOT_CHECK);
  }, []);
  return (
    <Screen>
      <Header onLogout={onLogout} />
      <Text style={[styles.error, { marginTop: spacing.xxl, marginBottom: spacing.lg }]}>
        {CANNOT_CHECK}
      </Text>
      <Action title="Try again" onPress={onRetry} />
    </Screen>
  );
}

const partSteps = { Pay: 2, Bills: 3, "Everyday spending": 4 } as const;

/** Starts a plan, or asks for the parts that a plan still needs. */
export function Setup({
  token,
  accountId,
  incomes,
  bills,
  onDone,
  onLogout,
  onDelete,
}: {
  token: string;
  /** null until there is a plan. */
  accountId: number | null;
  incomes: SavedItem[];
  bills: Bill[];
  onDone: (accountId: number) => void;
  onLogout: () => void;
  onDelete: () => void;
}) {
  const [plan, setPlan] = useState(accountId);
  const [steps, setSteps] = useState<number[]>(() => [
    ...(accountId ? [] : [1]),
    ...missingParts(incomes, bills).map((part) => partSteps[part]),
  ]);
  const step = steps[0];
  const [check, setCheck] = useState<"running" | "failed" | "done">(accountId ? "done" : "running");
  const open = useRef(true);
  function lookForPlan() {
    findPlan(token).then(
      (found) => {
        if (!open.current) return;
        if (found) onDone(found);
        else setCheck("done");
      },
      () => open.current && setCheck("failed"),
    );
  }
  useEffect(() => {
    open.current = true;
    if (!accountId) lookForPlan();
    return () => {
      open.current = false;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const stepShownAt = useRef(-Infinity);
  /** The next step has the same button in the same place, so the second tap of a double tap is ignored. */
  function skip() {
    if (performance.now() - stepShownAt.current > 700) next();
  }
  function next() {
    if (!open.current) return; // Signed out while a step was being saved.
    stepShownAt.current = performance.now();
    if (steps.length > 1) setSteps(steps.slice(1));
    else if (plan) onDone(plan);
  }
  if (check === "running")
    return (
      <Screen>
        <Header onLogout={onLogout} />
        <Loading />
      </Screen>
    );
  if (check === "failed")
    return (
      <CannotCheck
        onRetry={() => {
          setCheck("running");
          lookForPlan();
        }}
        onLogout={onLogout}
      />
    );
  if (step === 1 || !plan)
    return (
      <BalanceStep
        token={token}
        onSaved={(id) => {
          setPlan(id);
          next();
        }}
        onFound={(id) => open.current && onDone(id)}
        onLogout={onLogout}
        onDelete={onDelete}
      />
    );
  const shared = { token, accountId: plan, onNext: next, onSkip: skip, onLogout };
  const billIds = bills.map((bill) => bill.item_id);
  if (step === 4) return <SpendingStep {...shared} knownIds={billIds} />;
  return step === 2 ? (
    <ItemStep
      key="income"
      {...shared}
      kind="income"
      knownIds={incomes.map((item) => item.item_id)}
    />
  ) : (
    <ItemStep key="bill" {...shared} kind="bill" knownIds={billIds} />
  );
}
