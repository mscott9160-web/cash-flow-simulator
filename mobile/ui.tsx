// Parts that more than one screen uses.
import { useRef, useState, type ComponentProps, type ComponentRef, type Ref } from "react";
import ReactNative from "react-native";
// React Native 0.86.3's strict export map omits these runtime barrel exports.
export const {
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
  useWindowDimensions,
} = ReactNative as unknown as typeof import("react-native");

import { Ionicons } from "@expo/vector-icons";
import DateTimePicker, { DateTimePickerAndroid } from "@react-native-community/datetimepicker";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import type { RecurrenceKind } from "./api";
import { asDay, asText, dayLimits, today } from "./days";
import { dayChoices, repeats } from "./twiceAMonth";
import { themed, useTheme } from "./useTheme";
import { fontSizes, fonts, radii, spacing } from "./theme";

export { today };

/** Accepts an amount as people type it, such as $1,200.50. Anything unclear, such as 1200,50, stays as it is. */
export const plainAmount = (value: string) => {
  const typed = value.replace(/[$\s]/g, "").replace(/[−–]/g, "-");
  return /^-?\d{1,3}(,\d{3})+(\.\d*)?$/.test(typed) ? typed.replaceAll(",", "") : typed;
};

/** Whether an amount is clear enough to send. */
export const isAmount = (value: string) =>
  /^-?(\d+(\.\d{0,2})?|\.\d{1,2})$/.test(plainAmount(value));

export const money = (value: string) =>
  `${Number(value) < 0 ? "-" : ""}$${Math.abs(Number(value)).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Leaves out the cents of a whole amount, for use in a sentence. */
export const shortMoney = (value: string | number) => money(String(value)).replace(/\D00$/, "");

export const dateLabel = (value: string) =>
  new Date(`${value}T12:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric" });

export function Loading() {
  const { color } = useTheme();
  const styles = useStyles();
  return (
    <View style={styles.loading}>
      <ActivityIndicator color={color.accent} />
      <Text style={styles.muted}>Opening your plan...</Text>
    </View>
  );
}
export function Screen({
  children,
  hasFields = false,
  scrollRef,
  footer,
}: {
  children: React.ReactNode;
  /** Keeps the box being typed in above the keyboard. */
  hasFields?: boolean;
  scrollRef?: Ref<ComponentRef<typeof ScrollView>>;
  /** Stays at the bottom of the screen, outside the part that scrolls. */
  footer?: React.ReactNode;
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
        {footer}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

export function Header({
  onLogout,
  onSettings,
}: {
  onLogout?: () => void;
  onSettings?: () => void;
}) {
  const { color } = useTheme();
  const styles = useStyles();
  return (
    <View style={styles.header}>
      {/* One element named "Cashflow", so a screen reader does not read the mark as "dollar". */}
      <View style={styles.brand} accessible accessibilityLabel="Cashflow">
        <View style={styles.brandMark}>
          <Text style={styles.markText}>$</Text>
        </View>
        <Text style={styles.brandName}>cashflow</Text>
      </View>
      <Pressable
        onPress={onSettings ?? onLogout}
        accessibilityRole="button"
        accessibilityLabel={onSettings ? "Settings" : "Sign out"}
        style={styles.headerButton}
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

export function Field({
  label,
  inputRef,
  ...props
}: {
  label: string;
  inputRef?: Ref<ComponentRef<typeof TextInput>>;
} & ComponentProps<typeof TextInput>) {
  const { color, isDark } = useTheme();
  const styles = useStyles();
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        {...props}
        ref={inputRef}
        accessibilityLabel={label}
        testID={`field-${label.toLowerCase().replaceAll(" ", "-")}`}
        placeholderTextColor={color.muted}
        keyboardAppearance={isDark ? "dark" : "light"}
        style={styles.input}
      />
    </View>
  );
}

export function Action({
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

/**
 * A date chosen on a calendar, kept as YYYY-MM-DD. Android shows its own calendar window, and an
 * iPhone shows one at the bottom of the screen. A link shows a box to type the date in instead.
 */
export function DateField({
  label,
  value,
  onChange,
  earliest,
  latest,
  accessibilityHint,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  /** The first day the calendar offers, as YYYY-MM-DD. */
  earliest?: string;
  /** The last day the calendar offers, as YYYY-MM-DD. */
  latest?: string;
  /** Read before "Opens a calendar.", such as what is wrong with the date. */
  accessibilityHint?: string;
}) {
  const { color, isDark } = useTheme();
  const styles = useStyles();
  const { bottom } = useSafeAreaInsets();
  const button = useRef<ComponentRef<typeof View>>(null);
  // The calendar only works on phones, so the web version starts with the box to type in.
  const [typing, setTyping] = useState(Platform.OS === "web");
  const [sheetOpen, setSheetOpen] = useState(false);
  const [draft, setDraft] = useState(() => new Date());
  const slug = label.toLowerCase().replaceAll(" ", "-");
  const day = asDay(value);
  const shown = day
    ? day.toLocaleDateString(undefined, {
        weekday: "short",
        month: "short",
        day: "numeric",
        year: "numeric",
      })
    : "Choose a date";
  const spoken = day
    ? day
        .toLocaleDateString(undefined, {
          weekday: "long",
          month: "long",
          day: "numeric",
          year: "numeric",
        })
        .replaceAll(",", "")
    : "no date chosen";
  const limits = dayLimits(earliest, latest);

  function open() {
    Keyboard.dismiss();
    // Opens on the chosen day, or today, inside the days that can be chosen.
    let start = day ?? asDay(today())!;
    if (limits.minimumDate && start < limits.minimumDate) start = asDay(earliest!)!;
    if (limits.maximumDate && start > limits.maximumDate) start = asDay(latest!)!;
    if (Platform.OS === "android") {
      DateTimePickerAndroid.open({
        value: start,
        mode: "date",
        ...limits,
        onValueChange: (_event, chosen) => onChange(asText(chosen)),
      });
      return;
    }
    setDraft(start);
    setSheetOpen(true);
  }
  function close(chosen?: Date) {
    if (chosen) onChange(asText(chosen));
    setSheetOpen(false);
  }

  return (
    <View style={styles.field}>
      <View style={styles.dateLabelRow}>
        <Text style={[styles.label, styles.dateLabel]}>{label}</Text>
        {Platform.OS === "web" ? null : (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={typing ? `Use the calendar for ${label}` : `Type ${label} instead`}
            testID={`type-date-${slug}`}
            onPress={() => setTyping(!typing)}
            hitSlop={{ top: 12, bottom: 12, left: 8, right: 8 }}
          >
            <Text style={styles.typeLink}>
              {typing ? "Use the calendar" : "Type the date instead"}
            </Text>
          </Pressable>
        )}
      </View>
      {typing ? (
        <TextInput
          value={value}
          onChangeText={onChange}
          autoFocus={Platform.OS !== "web"} // Only after the link was used.
          accessibilityLabel={label}
          accessibilityHint={accessibilityHint}
          testID={`field-${slug}`}
          placeholder="YYYY-MM-DD"
          placeholderTextColor={color.muted}
          keyboardAppearance={isDark ? "dark" : "light"}
          style={styles.input}
        />
      ) : (
        <Pressable
          ref={button}
          accessibilityRole="button"
          accessibilityLabel={`${label}, ${spoken}`}
          accessibilityHint={[accessibilityHint, "Opens a calendar."].filter(Boolean).join(" ")}
          testID={`date-${slug}`}
          onPress={open}
          style={styles.dayButton}
        >
          <Text style={[styles.radioText, styles.dateValue]}>{shown}</Text>
          <Ionicons name="calendar-outline" size={18} color={color.muted} />
        </Pressable>
      )}
      {Platform.OS === "ios" ? (
        <Modal
          visible={sheetOpen}
          animationType="slide"
          transparent
          onRequestClose={() => close()}
          onDismiss={() => {
            // Give a screen reader the date again once the calendar has gone.
            if (button.current) AccessibilityInfo.sendAccessibilityEvent(button.current, "focus");
          }}
        >
          <View style={styles.modalBackdrop}>
            <Pressable
              accessible={false} // Cancel does the same for a screen reader.
              onPress={() => close()}
              style={{ flex: 1 }}
            />
            <View style={styles.sheet}>
              <ScrollView
                contentContainerStyle={{ padding: spacing.lg, paddingBottom: spacing.lg + bottom }}
              >
                <View style={styles.dateSheetHeader}>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => close()}
                    style={styles.sheetButton}
                  >
                    <Text style={styles.sheetButtonText}>Cancel</Text>
                  </Pressable>
                  <Text accessibilityRole="header" style={styles.dateSheetTitle}>
                    {label}
                  </Text>
                  <Pressable
                    accessibilityRole="button"
                    testID={`date-${slug}-done`}
                    onPress={() => close(draft)}
                    style={styles.sheetButton}
                  >
                    <Text style={[styles.sheetButtonText, styles.sheetButtonDone]}>Done</Text>
                  </Pressable>
                </View>
                <DateTimePicker
                  value={draft}
                  mode="date"
                  display="inline"
                  {...limits}
                  themeVariant={isDark ? "dark" : "light"}
                  accentColor={color.accent}
                  onValueChange={(_event, chosen) => setDraft(chosen)}
                />
              </ScrollView>
            </View>
          </View>
        </Modal>
      ) : null}
    </View>
  );
}

export function RadioRow({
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

const repeatChoices: RecurrenceKind[] = ["ONCE", "WEEKLY", "BIWEEKLY", "SEMI_MONTHLY", "MONTHLY"];
export function RepeatChoices({
  label = "Repeats",
  value,
  onChange,
}: {
  label?: string;
  value: RecurrenceKind;
  onChange: (value: RecurrenceKind) => void;
}) {
  const styles = useStyles();
  return (
    <>
      <Text style={styles.label}>{label === "Repeats" ? "REPEATS" : label}</Text>
      <View
        accessibilityRole="radiogroup"
        accessibilityLabel={label}
        style={[styles.themeChoices, styles.repeatChoices]}
      >
        {repeatChoices.map((option) => {
          const selected = value === option;
          return (
            <Pressable
              key={option}
              accessibilityRole="radio"
              accessibilityState={{ checked: selected, selected }}
              style={[styles.choice, styles.themeChoice, selected && styles.choiceSelected]}
              onPress={() => onChange(option)}
            >
              <Text style={[styles.choiceText, selected && styles.choiceTextSelected]}>
                {repeats({ kind: option })}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </>
  );
}

/** The two days of something that happens twice a month. */
export function TwoDays({
  first,
  second,
  onFirst,
  onSecond,
  onChange,
}: {
  first: number | null;
  second: number | null;
  onFirst: (day: number) => void;
  onSecond: (day: number) => void;
  /** Also called when a list opens or closes. */
  onChange: () => void;
}) {
  const styles = useStyles();
  const [open, setOpen] = useState<"first" | "second" | null>(null);
  return (
    <>
      {(["first", "second"] as const).map((which) => (
        <DayPicker
          key={which}
          label={which === "first" ? "First day" : "Second day"}
          day={which === "first" ? first : second}
          open={open === which}
          onToggle={() => {
            Keyboard.dismiss();
            setOpen(open === which ? null : which);
            onChange();
          }}
          onChoose={(day) => {
            (which === "first" ? onFirst : onSecond)(day);
            setOpen(null);
          }}
        />
      ))}
      <Text style={[styles.muted, styles.formHint]}>In a shorter month, we use the last day.</Text>
    </>
  );
}

export const useStyles = themed((color) =>
  StyleSheet.create({
    safe: { flex: 1, backgroundColor: color.page },
    screen: { flexGrow: 1, padding: spacing.xxl, paddingBottom: 42 },
    loading: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      gap: spacing.md,
      backgroundColor: color.page,
    },
    muted: { color: color.muted, fontSize: fontSizes.md },
    headerButton: { minHeight: 44, minWidth: 44, justifyContent: "center", alignItems: "flex-end" },
    header: {
      flexDirection: "row",
      flexWrap: "wrap",
      columnGap: spacing.lg,
      alignItems: "center",
      justifyContent: "space-between",
      marginTop: -7,
      marginBottom: 41,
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
    markText: { color: color.onAccent, fontFamily: fonts.serif, fontSize: 17 },
    brandName: { color: color.ink, fontSize: fontSizes.xl, fontWeight: "700" },
    logout: { color: color.accent, fontSize: fontSizes.md, fontWeight: "700" },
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
      fontSize: fontSizes.sm,
      fontWeight: "800",
      letterSpacing: 1.5,
      marginBottom: 10,
    },
    hero: {
      color: color.ink,
      fontFamily: fonts.serif,
      fontSize: 33,
      lineHeight: 38,
      marginBottom: spacing.xl,
    },
    title: {
      color: color.ink,
      fontFamily: fonts.serif,
      fontSize: 38,
      lineHeight: 42,
      marginBottom: spacing.md,
    },
    setupTitle: { fontSize: 29, lineHeight: 34 },
    added: { marginBottom: 18, gap: spacing.xs },
    addedItem: { color: color.ink, fontSize: fontSizes.base, fontWeight: "700" },
    secondButton: {
      minHeight: 48,
      justifyContent: "center",
      borderWidth: 1,
      borderColor: color.accent,
      paddingHorizontal: spacing.lg,
      paddingVertical: spacing.md,
      marginVertical: spacing.sm,
    },
    secondButtonText: { color: color.accent, fontSize: fontSizes.base, fontWeight: "800" },
    deleteAccount: { minHeight: 44, justifyContent: "center", marginTop: spacing.lg },
    deleteAccountText: { color: color.danger, fontSize: fontSizes.sm, fontWeight: "800" },
    answerText: { color: color.ink, fontSize: 17, lineHeight: 25, marginTop: spacing.xs },
    intro: { color: color.muted, fontSize: 15, lineHeight: 23, maxWidth: 350 },
    panel: {
      backgroundColor: color.panel,
      borderWidth: 1,
      borderColor: color.line,
      padding: spacing.xl,
      marginTop: 34,
    },
    tabs: {
      flexDirection: "row",
      gap: 23,
      borderBottomWidth: 1,
      borderBottomColor: color.line,
      marginBottom: spacing.xxl,
    },
    tab: { paddingBottom: spacing.md, flex: 1 },
    tabSelected: { borderBottomWidth: 2, borderBottomColor: color.accent },
    tabText: { color: color.muted, fontSize: fontSizes.sm, fontWeight: "700", textAlign: "center" },
    tabTextSelected: { color: color.ink },
    field: { marginBottom: spacing.lg },
    label: {
      color: color.muted,
      fontSize: fontSizes.sm,
      fontWeight: "800",
      letterSpacing: 0.7,
      marginBottom: spacing.sm,
    },
    input: {
      backgroundColor: color.panel,
      borderWidth: 1,
      borderColor: color.control,
      color: color.ink,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.md,
      fontFamily: fonts.serif,
      fontSize: fontSizes.lg,
    },
    action: {
      backgroundColor: color.accent,
      paddingHorizontal: spacing.lg,
      paddingVertical: 15,
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "center",
      marginTop: 5,
    },
    actionText: { color: color.onAccent, fontSize: fontSizes.base, fontWeight: "800" },
    showAll: { minHeight: 44, justifyContent: "center" },
    disabled: { opacity: 0.55 },
    error: {
      color: color.danger,
      backgroundColor: color.dangerTint,
      borderWidth: 1,
      borderColor: color.danger,
      padding: 10,
      marginTop: 14,
      fontSize: fontSizes.sm,
      lineHeight: 17,
    },
    heading: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start" },
    iconButton: {
      width: 44,
      height: 44,
      borderWidth: 1,
      borderColor: color.control,
      alignItems: "center",
      justifyContent: "center",
    },
    balanceCard: {
      backgroundColor: color.card,
      padding: 22,
      marginTop: 28,
      marginBottom: spacing.md,
    },
    cardLabel: {
      color: color.muted,
      fontSize: fontSizes.sm,
      fontWeight: "800",
      letterSpacing: 0.5,
    },
    balance: { color: color.onCard, fontFamily: fonts.serif, fontSize: 38, marginTop: 14 },
    cardHint: { color: color.onCard, fontSize: fontSizes.sm, marginTop: 6 },
    balanceButton: {
      maxWidth: "100%",
      alignSelf: "flex-start",
      minHeight: 44,
      justifyContent: "center",
      marginTop: spacing.md,
      paddingHorizontal: spacing.lg,
      borderWidth: 1,
      borderColor: color.onCard,
    },
    safePanel: {
      backgroundColor: color.panel,
      borderWidth: 1,
      borderColor: color.line,
      padding: 22,
      marginBottom: spacing.md,
    },
    safeActions: { flexDirection: "row", flexWrap: "wrap", columnGap: spacing.md },
    answer: { marginTop: spacing.xxl },
    comparison: { borderTopWidth: 1, borderTopColor: color.line, paddingVertical: spacing.md },
    comparisonLabel: {
      color: color.muted,
      fontSize: fontSizes.md,
      fontWeight: "700",
      marginBottom: spacing.xs,
    },
    comparisonLine: { color: color.muted, fontSize: fontSizes.base, lineHeight: 21 },
    comparisonValue: { color: color.ink, fontWeight: "700" },
    safeText: { color: color.ink, fontSize: fontSizes.base, lineHeight: 21, marginTop: 10 },
    safeNote: { color: color.muted, fontSize: fontSizes.md, lineHeight: 19, marginTop: spacing.sm },
    metrics: { flexDirection: "row", gap: spacing.md },
    metric: {
      flex: 1,
      backgroundColor: color.panel,
      borderWidth: 1,
      borderColor: color.line,
      padding: 17,
      minHeight: 116,
    },
    metricValue: { color: color.ink, fontFamily: fonts.serif, fontSize: 25, marginTop: 14 },
    metricRule: { height: 3, marginTop: 18, width: "72%", backgroundColor: color.accent },
    metricRuleRed: { backgroundColor: color.danger },
    red: { color: color.danger },
    sectionHeading: {
      flexDirection: "row",
      flexWrap: "wrap",
      justifyContent: "space-between",
      alignItems: "baseline",
      marginTop: spacing.xxxl,
      marginBottom: 14,
    },
    sectionTitle: { color: color.ink, fontFamily: fonts.serif, fontSize: 23 },
    dayRow: { borderTopWidth: 1, borderTopColor: color.line, paddingVertical: 14 },
    dayDanger: {
      backgroundColor: color.dangerTint,
      borderTopColor: color.danger,
      paddingHorizontal: spacing.md,
    },
    dayTop: { flexDirection: "row", justifyContent: "space-between", marginBottom: 9 },
    dayDate: { color: color.ink, fontFamily: fonts.serif, fontSize: 19 },
    belowZero: {
      color: color.danger,
      fontSize: fontSizes.sm,
      fontWeight: "800",
      marginTop: spacing.xxs,
    },
    dayBalance: { color: color.accent, fontFamily: fonts.serif, fontSize: 17 },
    event: { flexDirection: "row", alignItems: "center", paddingTop: 5, gap: spacing.sm },
    dot: { width: 7, height: 7, borderRadius: radii.sm, backgroundColor: color.accent },
    eventName: { color: color.ink, flex: 1, fontSize: fontSizes.sm },
    eventAmount: { color: color.accent, fontSize: fontSizes.sm, fontWeight: "700" },
    empty: { color: color.muted, fontSize: fontSizes.md, paddingVertical: spacing.xl },
    addButton: {
      backgroundColor: color.accent,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: spacing.sm,
      paddingVertical: 15,
      marginTop: spacing.xxl,
    },
    addButtonText: { color: color.onAccent, fontSize: fontSizes.base, fontWeight: "800" },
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
      marginBottom: spacing.xl,
    },
    segmented: {
      flexDirection: "row",
      borderWidth: 1,
      borderColor: color.control,
      marginBottom: spacing.xl,
    },
    repeatChoices: { marginTop: 0, marginBottom: 19 },
    question: {
      color: color.ink,
      fontSize: fontSizes.base,
      fontWeight: "700",
      marginTop: spacing.xs,
      marginBottom: spacing.xs,
    },
    formHint: { lineHeight: 19, marginBottom: spacing.lg },
    radioRow: {
      minHeight: 44,
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      paddingHorizontal: spacing.md,
      paddingVertical: 6,
      borderBottomWidth: 1,
      borderBottomColor: color.line,
    },
    radioText: { color: color.ink, fontSize: fontSizes.base, flex: 1 },
    dayButton: {
      minHeight: 48,
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      backgroundColor: color.panel,
      borderWidth: 1,
      borderColor: color.control,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm,
    },
    dateLabelRow: {
      flexDirection: "row",
      flexWrap: "wrap",
      justifyContent: "space-between",
      alignItems: "baseline",
      columnGap: spacing.md,
    },
    dateLabel: { flexShrink: 1 },
    typeLink: {
      color: color.accent,
      fontSize: fontSizes.sm,
      fontWeight: "700",
      marginBottom: spacing.sm,
    },
    dateValue: { fontFamily: fonts.serif, fontSize: fontSizes.lg },
    dateSheetHeader: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: spacing.sm,
      borderBottomWidth: 1,
      borderBottomColor: color.line,
      marginBottom: spacing.sm,
    },
    dateSheetTitle: { color: color.ink, fontSize: 15, fontWeight: "700", flexShrink: 1 },
    sheetButton: { minHeight: 44, minWidth: 44, justifyContent: "center" },
    sheetButtonText: { color: color.accent, fontSize: 15 },
    sheetButtonDone: { fontWeight: "800" },
    dayList: {
      maxHeight: 242, // Half a row shows that the list goes on.
      backgroundColor: color.panel,
      borderWidth: 1,
      borderTopWidth: 0,
      borderColor: color.control,
    },
    windowFields: { flexDirection: "row", gap: spacing.md },
    choice: {
      borderWidth: 1,
      borderColor: color.control,
      paddingHorizontal: spacing.md,
      paddingVertical: 10,
    },
    themes: { marginTop: spacing.xl },
    themeChoices: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm, marginTop: 10 },
    themeChoice: { minHeight: 44, flexDirection: "row", alignItems: "center", gap: 6 },
    choiceSelected: { backgroundColor: color.accent, borderColor: color.accent },
    choiceText: { color: color.muted, fontSize: fontSizes.sm, fontWeight: "700" },
    choiceTextSelected: { color: color.onAccent },
  }),
);
