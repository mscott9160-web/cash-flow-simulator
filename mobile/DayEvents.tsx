// The payments on one day in its details, each bill with "I paid this early".
import { useEffect, useRef, useState, type ComponentRef } from "react";

import type { Event } from "./api";
import {
  answerAfterDateChange,
  asksInBalance,
  canMarkPaid,
  earliestPaidDate,
  IN_BALANCE_UNANSWERED,
  inBalanceNote,
  inBalanceQuestion,
  inBalanceToSend,
  latestPaidDate,
  markButtonName,
  movedNote,
  paidHelp,
  paidNotice,
  paidQuestion,
  paidTag,
  paymentKey,
  startingPaidDate,
  type Balance,
} from "./paidEarly";
import { couldNotSave } from "./saveItem";
import {
  AccessibilityInfo,
  DateField,
  Pressable,
  RadioRow,
  StyleSheet,
  Text,
  View,
  dateLabel,
  money,
  today,
  useStyles,
} from "./ui";
import { themed, useTheme } from "./useTheme";
import { fontSizes, fonts, spacing } from "./theme";

/** For tests: "Car repair" becomes "car-repair". */
const slugOf = (name: string) => name.toLowerCase().trim().replace(/\W+/g, "-");

const usePaidStyles = themed((color) =>
  StyleSheet.create({
    tag: {
      alignSelf: "flex-start",
      borderWidth: 1,
      borderColor: color.line,
      color: color.ink,
      fontSize: fontSizes.sm,
      fontWeight: "700",
      paddingHorizontal: 6,
      paddingVertical: spacing.xxs,
      marginTop: spacing.xs,
    },
    moved: { color: color.muted, fontSize: fontSizes.sm, lineHeight: 19, marginTop: spacing.xs },
    form: {
      backgroundColor: color.tint,
      borderWidth: 1,
      borderColor: color.line,
      padding: 14,
      marginTop: 10,
    },
    question: {
      color: color.ink,
      fontFamily: fonts.serif,
      fontSize: fontSizes.xl,
      marginBottom: spacing.md,
    },
    inBalance: { color: color.ink, fontSize: 15, fontWeight: "700", marginTop: spacing.md },
    notice: {
      color: color.accent,
      backgroundColor: color.tint,
      borderWidth: 1,
      borderColor: color.line,
      padding: 10,
      marginTop: 14,
    },
  }),
);

/**
 * `onSave` marks the payment. It throws when the server refuses, and the form says why.
 * `onSaving` locks the day details while a save is on its way.
 */
export function DayEvents({
  events,
  isMoved,
  balance,
  disabled,
  onSave,
  onSaving,
}: {
  events: Event[];
  /** Whether the weekend and holiday rule moved a payment, so its details say why. */
  isMoved: (event: Event) => boolean;
  /** The plan's starting balance, so a payment on its date can be asked about. */
  balance: Balance | null;
  disabled: boolean;
  /** `inBalance`: paid on the balance date, and the balance already includes it. */
  onSave: (event: Event, paidDate: string, inBalance: boolean) => Promise<void>;
  onSaving: (saving: boolean) => void;
}) {
  const { color } = useTheme();
  const styles = useStyles();
  const paidStyles = usePaidStyles();
  const [open, setOpen] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  // The button to give a screen reader again once its form has closed.
  const returnTo = useRef<string | null>(null);
  const buttons = useRef(new Map<string, ComponentRef<typeof Pressable>>());
  useEffect(() => {
    const button = open === null && returnTo.current && buttons.current.get(returnTo.current);
    returnTo.current = null;
    if (button) AccessibilityInfo.sendAccessibilityEvent(button, "focus");
  }, [open]);

  return (
    <>
      {notice ? (
        <Text accessibilityLiveRegion="polite" testID="paid-early-notice" style={paidStyles.notice}>
          {notice}
        </Text>
      ) : null}
      {events.map((event, index) => {
        const key = paymentKey(event);
        // Two bills with one name on a day get the bill's id in their test name.
        const twin = events.some(
          (other) => other !== event && other.kind === "bill" && other.name === event.name,
        );
        const tag = paidTag(event, dateLabel);
        return (
          <View key={`${key}-${index}`}>
            <View style={styles.event}>
              <Text style={styles.eventName}>{event.name}</Text>
              <Text style={[styles.eventAmount, event.kind === "bill" && styles.red]}>
                {money(event.amount)}
              </Text>
            </View>
            {tag ? <Text style={paidStyles.tag}>{tag}</Text> : null}
            {isMoved(event) ? (
              <Text style={paidStyles.moved}>{movedNote(event, dateLabel)}</Text>
            ) : null}
            {canMarkPaid(event) && open !== key ? (
              <Pressable
                ref={(button) => {
                  if (button) buttons.current.set(key, button);
                  else buttons.current.delete(key);
                }}
                accessibilityRole="button"
                accessibilityLabel={markButtonName(event, events, money(event.amount))}
                accessibilityState={{ disabled: disabled || open !== null }}
                testID={`paid-early-${slugOf(event.name)}${twin ? `-${event.item_id ?? index}` : ""}`}
                disabled={disabled || open !== null}
                onPress={() => {
                  setNotice("");
                  setOpen(key);
                }}
                style={[
                  styles.balanceButton,
                  { borderColor: color.accent, marginTop: spacing.sm },
                  (disabled || open !== null) && styles.disabled,
                ]}
              >
                <Text style={[styles.actionText, { color: color.accent }]}>I paid this early</Text>
              </Pressable>
            ) : null}
            {open === key ? (
              <PaidEarlyForm
                event={event}
                balance={balance}
                onCancel={() => {
                  returnTo.current = key;
                  setOpen(null);
                }}
                onSave={async (paidDate, inBalance) => {
                  onSaving(true);
                  try {
                    await onSave(event, paidDate, inBalance);
                  } finally {
                    onSaving(false);
                  }
                  const text = paidNotice(
                    event.name,
                    event.source_date,
                    paidDate,
                    dateLabel,
                    inBalance,
                  );
                  setOpen(null);
                  setNotice(text);
                  AccessibilityInfo.announceForAccessibility(text);
                }}
              />
            ) : null}
          </View>
        );
      })}
    </>
  );
}

function PaidEarlyForm({
  event,
  balance,
  onSave,
  onCancel,
}: {
  event: Event;
  balance: Balance | null;
  onSave: (paidDate: string, inBalance: boolean) => Promise<void>;
  onCancel: () => void;
}) {
  const { color } = useTheme();
  const styles = useStyles();
  const paidStyles = usePaidStyles();
  const due = event.source_date;
  const latest = latestPaidDate(event);
  const [date, setDate] = useState(() => startingPaidDate(today(), due, latest));
  const [inBalance, setInBalance] = useState<boolean | null>(null);
  const [unanswered, setUnanswered] = useState(false); // Apart from `error`, which is about the date.
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const question = useRef<ComponentRef<typeof Text>>(null);
  const help = paidHelp(due, dateLabel, latest);
  const asks = asksInBalance(date.trim(), balance);
  const inBalanceText = balance ? inBalanceQuestion(balance.amount) : "";
  // Moves a screen reader into the form.
  useEffect(() => {
    if (question.current) AccessibilityInfo.sendAccessibilityEvent(question.current, "focus");
  }, []);

  async function save() {
    if (busy) return;
    if (!date.trim()) {
      setError("Pick the day you paid it.");
      AccessibilityInfo.announceForAccessibility("Pick the day you paid it.");
      return;
    }
    const send = inBalanceToSend(date.trim(), balance, inBalance);
    if (send === null) {
      setError("");
      setUnanswered(true);
      AccessibilityInfo.announceForAccessibility(`${IN_BALANCE_UNANSWERED} ${inBalanceText}`);
      return;
    }
    setBusy(true);
    setError("");
    try {
      await onSave(date.trim(), send);
      // Gone once it is saved, so it stays locked until then.
    } catch (caught) {
      const text = couldNotSave(caught);
      setError(text);
      AccessibilityInfo.announceForAccessibility(text);
      setBusy(false);
    }
  }

  return (
    <View style={paidStyles.form}>
      <Text ref={question} accessibilityRole="header" style={paidStyles.question}>
        {paidQuestion(event.name)}
      </Text>
      <DateField
        label="Date paid"
        value={date}
        onChange={(value) => {
          setDate(value);
          setInBalance((answer) => answerAfterDateChange(date.trim(), value.trim(), answer));
          setUnanswered(false);
        }}
        earliest={earliestPaidDate(due)}
        latest={latest}
        accessibilityHint={error ? `${error} ${help}` : help}
      />
      <Text style={styles.safeNote}>{help}</Text>
      {asks ? (
        <>
          {/* Read once, as the group's name, rather than again before it. */}
          <Text
            style={paidStyles.inBalance}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
          >
            {inBalanceText}
          </Text>
          <View accessibilityRole="radiogroup" accessibilityLabel={inBalanceText}>
            <RadioRow
              label="Yes"
              testID="in-balance-yes"
              selected={inBalance === true}
              onPress={() => {
                setInBalance(true);
                setUnanswered(false);
              }}
            />
            <RadioRow
              label="No"
              testID="in-balance-no"
              selected={inBalance === false}
              onPress={() => {
                setInBalance(false);
                setUnanswered(false);
              }}
            />
          </View>
          {inBalance !== null ? (
            <Text accessibilityLiveRegion="polite" style={styles.safeNote}>
              {inBalanceNote(inBalance, date.trim(), dateLabel)}
            </Text>
          ) : null}
          {unanswered ? (
            <Text testID="in-balance-unanswered" style={styles.error}>
              {IN_BALANCE_UNANSWERED}
            </Text>
          ) : null}
        </>
      ) : null}
      {error ? (
        <Text testID="paid-early-error" style={styles.error}>
          {error}
        </Text>
      ) : null}
      <View style={styles.safeActions}>
        <Pressable
          accessibilityRole="button"
          testID="paid-early-cancel"
          disabled={busy}
          accessibilityState={{ disabled: busy }}
          onPress={onCancel}
          style={[styles.balanceButton, { borderColor: color.control }, busy && styles.disabled]}
        >
          <Text style={[styles.actionText, { color: color.muted }]}>Cancel</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={busy ? "Saving" : "Save"}
          accessibilityState={{ disabled: busy, busy }}
          testID="paid-early-save"
          disabled={busy}
          onPress={save}
          style={[
            styles.balanceButton,
            { backgroundColor: color.accent, borderColor: color.accent },
            busy && styles.disabled,
          ]}
        >
          <Text style={styles.actionText}>{busy ? "Saving..." : "Save"}</Text>
        </Pressable>
      </View>
    </View>
  );
}
