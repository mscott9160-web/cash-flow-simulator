// The projection days as a week or a month, a second view of the same days as the list.
import { useState } from "react";
import { Ionicons } from "@expo/vector-icons";

import type { ProjectedDay } from "./api";
import {
  calendarMonths,
  calendarWeeks,
  dayLabel,
  eventAmount,
  eventTag,
  fitsInCell,
  monthDayLabel,
  numberShrink,
  monthGrid,
  monthOf,
  monthSummary,
  monthTitle,
  movedSuffix,
  openingMonth,
  openingWeek,
  cellAmount,
  rowDate,
  STATUS,
  WEEKDAY_HEADERS,
  weekGrid,
  weekOf,
  weekRowLabel,
  weekSummary,
  weekTitle,
  type CalendarCell,
  type IsMoved,
} from "./calendar";
import { DAYS_VIEWS, type DaysView } from "./daysView";
import ReactNative from "react-native";
import { Pressable, StyleSheet, Text, View, dateLabel, useStyles } from "./ui";
import { themed, useTheme } from "./useTheme";
import { fontSizes, fonts, radii, spacing } from "./theme";

// As in ui.tsx, the strict export map omits this.
const { useWindowDimensions } = ReactNative as unknown as typeof import("react-native");

/** Month keeps the id it had as Calendar, so the phone tests still find it. */
const switchIds: Record<DaysView, string> = {
  list: "view-list",
  week: "view-week",
  month: "view-calendar",
};

/** List, Week or Month. The list stays the first choice on a new phone. At large text the buttons wrap. */
export function ViewSwitch({
  view,
  onChange,
}: {
  view: DaysView;
  onChange: (view: DaysView) => void;
}) {
  const styles = useStyles();
  const calendarStyles = useCalendarStyles();
  return (
    <View style={calendarStyles.switch}>
      {DAYS_VIEWS.map(({ key, label }) => {
        const selected = view === key;
        return (
          <Pressable
            key={key}
            accessibilityRole="button"
            accessibilityState={{ selected }}
            testID={switchIds[key]}
            onPress={() => onChange(key)}
            style={[styles.choice, calendarStyles.switchChoice, selected && styles.choiceSelected]}
          >
            <Text style={[styles.choiceText, selected && styles.choiceTextSelected]}>{label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

type CalendarProps = {
  days: ProjectedDay[];
  cushion: string;
  /** The phone's own date, as YYYY-MM-DD. */
  today: string;
  /** Whether the weekend and holiday rule moved a payment, as the list decides it. */
  isMoved: IsMoved;
  onOpen: (day: ProjectedDay) => void;
};

/** The projection days a week or a month at a time, a second view of the same days as the list. */
export function ProjectionCalendar({
  view,
  ...props
}: CalendarProps & { view: Exclude<DaysView, "list"> }) {
  return view === "week" ? <WeekCalendar {...props} /> : <MonthCalendar {...props} />;
}

/** The title, the Today button and the arrows. The arrows stop at the projection's first and last period. */
function Heading({
  title,
  unit,
  periods,
  shown,
  current,
  onChoose,
}: {
  title: string;
  unit: "week" | "month";
  periods: string[];
  shown: string;
  /** The period with today in it, or "" when the projection does not cover today. */
  current: string;
  onChoose: (period: string) => void;
}) {
  const { color } = useTheme();
  const calendarStyles = useCalendarStyles();
  const index = periods.indexOf(shown);
  const arrow = (by: -1 | 1) => {
    const disabled = !periods[index + by];
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={by < 0 ? `Previous ${unit}` : `Next ${unit}`}
        accessibilityState={{ disabled }}
        disabled={disabled}
        testID={by < 0 ? `previous-${unit}` : `next-${unit}`}
        onPress={() => onChoose(periods[index + by])}
        style={({ pressed }) => [calendarStyles.arrow, pressed && calendarStyles.arrowPressed]}
      >
        <Ionicons
          name={by < 0 ? "chevron-back" : "chevron-forward"}
          size={22}
          color={disabled ? color.muted : color.accent}
        />
      </Pressable>
    );
  };
  return (
    <View style={calendarStyles.monthRow}>
      <Text
        accessibilityRole="header"
        accessibilityLiveRegion="polite"
        style={calendarStyles.monthTitle}
      >
        {title}
      </Text>
      <View style={calendarStyles.arrows}>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ disabled: !current }}
          disabled={!current}
          testID="calendar-today"
          onPress={() => onChoose(current)}
          style={({ pressed }) => [
            calendarStyles.todayButton,
            pressed && calendarStyles.arrowPressed,
          ]}
        >
          <Text style={[calendarStyles.todayText, !current && calendarStyles.disabledText]}>
            Today
          </Text>
        </Pressable>
        {arrow(-1)}
        {arrow(1)}
      </View>
    </View>
  );
}

/** The three states with their marks. The month also explains its dot. */
function Legend({ dot }: { dot: boolean }) {
  const calendarStyles = useCalendarStyles();
  return (
    <View style={calendarStyles.legend}>
      {(["short", "tight", "ok"] as const).map((status) => (
        <View key={status} style={[calendarStyles.chip, calendarStyles[status]]}>
          <Text style={[calendarStyles.chipText, calendarStyles[`${status}Mark`]]}>
            {STATUS[status].mark}
          </Text>
          <Text style={calendarStyles.chipText}>{STATUS[status].words}</Text>
        </View>
      ))}
      {dot ? (
        <View style={calendarStyles.legendItem}>
          <View style={calendarStyles.dot} />
          <Text style={calendarStyles.chipText}>Has income or bills</Text>
        </View>
      ) : null}
    </View>
  );
}

function MonthCalendar({ days, cushion, today, isMoved, onOpen }: CalendarProps) {
  const calendarStyles = useCalendarStyles();
  // Large text leaves no room for amounts. A cell also leaves out an amount that would not fit its width,
  // rather than shrink it below 12 points or cut it short. The mark, colour and spoken label still tell the day.
  const { fontScale } = useWindowDimensions();
  const showAmounts = fontScale <= 1.3;
  const months = calendarMonths(days);
  const [chosen, setChosen] = useState<string | null>(null);
  // Opens on the plan's first month, or the next when the first has only a few days, as on the website.
  // Goes back there when a new plan no longer has the chosen one.
  const month = chosen && months.includes(chosen) ? chosen : openingMonth(days, cushion);
  if (!month) return null;
  const covered = days.some((day) => day.date === today);
  return (
    <View testID="projection-calendar" style={calendarStyles.card}>
      <Heading
        title={monthTitle(month)}
        unit="month"
        periods={months}
        shown={month}
        current={covered ? monthOf(today) : ""}
        onChoose={setChosen}
      />
      <Text testID="calendar-summary" style={calendarStyles.summary}>
        {monthSummary(month, days, cushion)}
      </Text>
      {/* Each day already says its weekday, so a screen reader skips these. */}
      <View
        style={calendarStyles.week}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        {WEEKDAY_HEADERS.map(({ short, name }) => (
          <Text key={name} style={calendarStyles.weekday}>
            {short}
          </Text>
        ))}
      </View>
      {monthGrid(month, days, cushion, today).map((week) => (
        <View key={week.find(Boolean)?.date} style={calendarStyles.week}>
          {week.map((cell, column) =>
            cell ? (
              <DayCell
                key={cell.date}
                cell={cell}
                showAmount={showAmounts}
                isMoved={isMoved}
                onOpen={onOpen}
              />
            ) : (
              <View
                key={`empty-${column}`}
                style={calendarStyles.empty}
                importantForAccessibility="no"
              />
            ),
          )}
        </View>
      ))}
      <Legend dot />
    </View>
  );
}

/** Seven rows from Sunday, each with its full balance and every bill and pay by name. */
function WeekCalendar({ days, cushion, today, isMoved, onOpen }: CalendarProps) {
  const calendarStyles = useCalendarStyles();
  const weeks = calendarWeeks(days);
  const [chosen, setChosen] = useState<string | null>(null);
  // Opens on the plan's first week, or the next when the first has only a few days, as on the website.
  // Goes back there when a new plan no longer has the chosen one.
  const week = chosen && weeks.includes(chosen) ? chosen : openingWeek(days, cushion);
  if (!week) return null;
  const covered = days.some((day) => day.date === today);
  return (
    <View testID="projection-week" style={calendarStyles.card}>
      <Heading
        title={weekTitle(week)}
        unit="week"
        periods={weeks}
        shown={week}
        current={covered ? weekOf(today) : ""}
        onChoose={setChosen}
      />
      <Text testID="week-summary" style={calendarStyles.summary}>
        {weekSummary(week, days, cushion)}
      </Text>
      {weekGrid(week, days, cushion, today).map((cell) => (
        <WeekRow key={cell.date} cell={cell} isMoved={isMoved} onOpen={onOpen} />
      ))}
      <Legend dot={false} />
    </View>
  );
}

function WeekRow({
  cell,
  isMoved,
  onOpen,
}: {
  cell: CalendarCell;
  isMoved: IsMoved;
  onOpen: (day: ProjectedDay) => void;
}) {
  const calendarStyles = useCalendarStyles();
  const { projected, status } = cell;
  if (!projected || status === "outside")
    return (
      <View
        accessible
        accessibilityLabel={dayLabel(cell)}
        style={[calendarStyles.weekRow, calendarStyles.weekOutside]}
      >
        <View style={calendarStyles.weekTop}>
          <Text
            style={[
              calendarStyles.weekDate,
              calendarStyles.outsideNumber,
              calendarStyles.weekIndent,
            ]}
          >
            {rowDate(cell.date)}
          </Text>
          <Text style={calendarStyles.weekMuted}>Not in this projection</Text>
        </View>
      </View>
    );
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={weekRowLabel(cell, dateLabel, isMoved)}
      testID={`day-${cell.date}`}
      onPress={() => onOpen(projected)}
      style={({ pressed }) => [
        calendarStyles.weekRow,
        calendarStyles[status],
        pressed && calendarStyles.pressed,
      ]}
    >
      <View style={calendarStyles.weekTop}>
        <View style={calendarStyles.weekDateGroup}>
          {/* Its own column, so a minus mark never runs into a minus amount. */}
          <Text style={[calendarStyles.weekMark, calendarStyles[`${status}Mark`]]}>
            {STATUS[status].mark}
          </Text>
          <Text style={calendarStyles.weekDate}>{rowDate(cell.date)}</Text>
          {cell.today ? <Text style={calendarStyles.todayBadge}>Today</Text> : null}
        </View>
        <Text style={[calendarStyles.weekBalance, status === "short" && calendarStyles.shortMark]}>
          {eventAmount(projected.closing_balance)}
        </Text>
      </View>
      {projected.events.length ? (
        <View style={[calendarStyles.weekItems, calendarStyles.weekIndent]}>
          {projected.events.map((event, index) => {
            const tag = eventTag(event, dateLabel, isMoved); // Paid early, or moved, as in the list.
            return (
              <Text key={`${event.name}-${index}`} style={calendarStyles.weekItem}>
                {event.name} {eventAmount(event.amount)}
                {/* Nested, so it wraps with the bill at large text sizes, as in the list. */}
                {tag ? <Text style={calendarStyles.weekPaid}>{` · ${tag}`}</Text> : null}
              </Text>
            );
          })}
        </View>
      ) : null}
    </Pressable>
  );
}

/**
 * A two-digit day in a narrow cell shrinks at large text sizes instead of wrapping or being cut off, but
 * never below 12 points at any text size (numberShrink).
 */
const fits = (fontScale: number) =>
  ({
    numberOfLines: 1,
    adjustsFontSizeToFit: true,
    minimumFontScale: numberShrink(fontScale),
  }) as const;

function DayCell({
  cell,
  showAmount,
  isMoved,
  onOpen,
}: {
  cell: CalendarCell;
  showAmount: boolean;
  isMoved: IsMoved;
  onOpen: (day: ProjectedDay) => void;
}) {
  const calendarStyles = useCalendarStyles();
  const { fontScale } = useWindowDimensions();
  // The room inside the cell, less its padding and border, once it is laid out.
  const [room, setRoom] = useState(0);
  const { projected, status } = cell;
  if (!projected || status === "outside")
    return (
      <View
        accessible
        accessibilityLabel={dayLabel(cell)}
        style={[calendarStyles.cell, calendarStyles.outside]}
      >
        <Text {...fits(fontScale)} style={[calendarStyles.number, calendarStyles.outsideNumber]}>
          {cell.day}
        </Text>
      </View>
    );
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={monthDayLabel(cell, dateLabel, isMoved)}
      testID={`day-${cell.date}`}
      onLayout={(event) =>
        setRoom(event.nativeEvent.layout.width - 2 * (CELL_PADDING + CELL_BORDER))
      }
      onPress={() => onOpen(projected)}
      style={({ pressed }) => [
        calendarStyles.cell,
        calendarStyles[status],
        pressed && calendarStyles.pressed,
      ]}
    >
      <View style={cell.today && calendarStyles.today}>
        <Text
          {...fits(fontScale)}
          style={[calendarStyles.number, cell.today && calendarStyles.todayNumber]}
        >
          {cell.day}
        </Text>
      </View>
      {showAmount && fitsInCell(cellAmount(projected.closing_balance), room, fontScale) ? (
        <Text
          numberOfLines={1}
          style={[calendarStyles.amount, status === "short" && calendarStyles.shortMark]}
        >
          {cellAmount(projected.closing_balance)}
        </Text>
      ) : null}
      {showAmount &&
      movedSuffix(cell, dateLabel, isMoved) &&
      fitsInCell("Moved", room, fontScale) ? (
        <Text numberOfLines={1} style={calendarStyles.moved}>
          Moved
        </Text>
      ) : null}
      <View style={calendarStyles.signs}>
        <Text style={[calendarStyles.mark, calendarStyles[`${status}Mark`]]}>
          {STATUS[status].mark}
        </Text>
        {projected.events.length ? <View style={calendarStyles.dot} /> : null}
      </View>
    </Pressable>
  );
}

/** A month cell's side padding and border, which its amount's room leaves out. */
const CELL_PADDING = 1;
const CELL_BORDER = 2;

const useCalendarStyles = themed((color) =>
  StyleSheet.create({
    // Wraps at large text instead of cutting a label off.
    switch: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm, marginBottom: 14 },
    switchChoice: { minHeight: 44, minWidth: 88, alignItems: "center", justifyContent: "center" },
    // Part of the page under the switch, as the list of days is, not a card of its own. As on the website.
    card: {
      borderTopWidth: 1,
      borderTopColor: color.line,
      paddingTop: spacing.md,
    },
    monthRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: spacing.sm },
    // Georgia, as the list's heading.
    monthTitle: {
      color: color.ink,
      flexGrow: 1,
      flexShrink: 1,
      fontFamily: fonts.serif,
      fontSize: fontSizes.xl,
    },
    arrows: { flexDirection: "row", alignItems: "center" },
    todayButton: {
      minWidth: 44,
      minHeight: 44,
      paddingHorizontal: spacing.md,
      marginRight: spacing.xs,
      borderWidth: 1, // Square corners, as the List, Week and Month buttons.
      borderColor: color.control,
      alignItems: "center",
      justifyContent: "center",
    },
    todayText: { color: color.accent, fontSize: fontSizes.base, fontWeight: "700" },
    disabledText: { color: color.muted },
    arrow: {
      width: 44,
      height: 44,
      borderRadius: radii.xl,
      alignItems: "center",
      justifyContent: "center",
    },
    arrowPressed: { backgroundColor: color.tint },
    summary: {
      color: color.muted,
      fontSize: fontSizes.md,
      marginTop: spacing.xxs,
      marginBottom: spacing.md,
    },
    week: { flexDirection: "row" },
    weekday: {
      flex: 1,
      color: color.ink,
      fontSize: fontSizes.sm,
      fontWeight: "700",
      textAlign: "center",
      paddingBottom: 6,
    },
    // About square, and no fixed height, so a cell grows with large text.
    // Stretched, so a day number can use the full width.
    cell: {
      flex: 1,
      minHeight: 52,
      margin: 3,
      paddingVertical: spacing.xs,
      paddingHorizontal: CELL_PADDING,
      alignItems: "stretch",
      justifyContent: "center",
      borderRadius: radii.lg,
      borderWidth: CELL_BORDER,
      borderColor: "transparent",
    },
    empty: { flex: 1, margin: 3 },
    pressed: { opacity: 0.7 },
    number: { color: color.ink, fontSize: 15, fontWeight: "700", textAlign: "center" },
    today: {
      alignSelf: "center",
      minWidth: 26,
      minHeight: 26,
      borderRadius: 13,
      paddingHorizontal: spacing.xxs,
      justifyContent: "center",
      backgroundColor: color.accent,
    },
    todayNumber: { color: color.onAccent },
    // Money in Georgia, as in the list. 12 points, never smaller.
    amount: {
      color: color.ink,
      fontFamily: fonts.serif,
      fontSize: fontSizes.sm,
      textAlign: "center",
    },
    moved: { color: color.muted, fontSize: fontSizes.sm, textAlign: "center" },
    signs: {
      flexDirection: "row",
      flexWrap: "wrap",
      alignItems: "center",
      justifyContent: "center",
      gap: 3,
    },
    mark: { fontSize: fontSizes.md, fontWeight: "800", textAlign: "center" },
    // Income or bills only add the dot. They never change the fill.
    dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: color.ink },
    ok: { backgroundColor: color.tint, borderColor: color.tint },
    okMark: { color: color.accent },
    // Dashed, so an amber-free palette still tells "under the cushion" from "below zero" without colour.
    tight: { backgroundColor: color.panel, borderColor: color.danger, borderStyle: "dashed" },
    tightMark: { color: color.danger },
    short: { backgroundColor: color.dangerTint, borderColor: color.danger },
    shortMark: { color: color.danger },
    outside: { backgroundColor: "transparent" },
    outsideMark: { color: color.muted },
    outsideNumber: { color: color.muted, fontWeight: "400" },
    legend: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm, marginTop: spacing.md },
    chip: {
      flexDirection: "row",
      alignItems: "center",
      gap: spacing.xs,
      borderRadius: radii.pill,
      borderWidth: 2,
      paddingVertical: spacing.xxs,
      paddingHorizontal: spacing.sm,
    },
    chipText: { color: color.ink, fontSize: fontSizes.sm },
    legendItem: { flexDirection: "row", alignItems: "center", gap: 6, paddingVertical: spacing.xs },
    // A week row has no fixed height, so it grows with its bills and with large text.
    weekRow: {
      minHeight: 44,
      marginVertical: 3,
      paddingVertical: spacing.sm,
      paddingHorizontal: spacing.md,
      justifyContent: "center",
      borderRadius: radii.lg,
      borderWidth: 2,
      borderColor: "transparent",
    },
    weekOutside: { borderWidth: 1, borderColor: color.line, borderStyle: "dashed" },
    weekTop: {
      flexDirection: "row",
      flexWrap: "wrap",
      alignItems: "center",
      justifyContent: "space-between",
      gap: spacing.sm,
    },
    weekDateGroup: {
      flexDirection: "row",
      flexWrap: "wrap",
      alignItems: "center",
      gap: spacing.sm,
    },
    weekDate: { color: color.ink, fontFamily: fonts.serif, fontSize: fontSizes.lg },
    weekMark: { minWidth: 16, fontSize: 15, fontWeight: "800", textAlign: "center" },
    // Past the mark's column and the gap after it.
    weekIndent: { paddingLeft: spacing.xxl },
    todayBadge: {
      color: color.onAccent,
      backgroundColor: color.accent,
      borderRadius: radii.pill,
      overflow: "hidden",
      paddingHorizontal: spacing.sm,
      fontSize: fontSizes.sm,
      fontWeight: "700",
    },
    weekBalance: { color: color.ink, fontFamily: fonts.serif, fontSize: fontSizes.lg },
    weekMuted: { color: color.muted, fontSize: fontSizes.base },
    weekItems: {
      flexDirection: "row",
      flexWrap: "wrap",
      columnGap: spacing.lg,
      rowGap: spacing.xxs,
      marginTop: spacing.xs,
    },
    weekItem: { flexShrink: 1, color: color.ink, fontSize: fontSizes.md },
    weekPaid: { fontWeight: "700" },
  }),
);
