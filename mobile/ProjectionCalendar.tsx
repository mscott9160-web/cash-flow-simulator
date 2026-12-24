// The projection days as a month calendar, a second view of the same days as the list.
import { useState } from "react";
import { Ionicons } from "@expo/vector-icons";

import type { ProjectedDay } from "./api";
import {
  calendarMonths,
  dayLabel,
  monthGrid,
  monthSummary,
  monthTitle,
  cellAmount,
  STATUS,
  WEEKDAY_HEADERS,
  type CalendarCell,
} from "./calendar";
import ReactNative from "react-native";
import { Pressable, StyleSheet, Text, View, useStyles } from "./ui";
import { themed, useTheme } from "./useTheme";

// As in ui.tsx, the strict export map omits this.
const { useWindowDimensions } = ReactNative as unknown as typeof import("react-native");

export type DaysView = "list" | "calendar";

/** List or Calendar. The list stays the first choice. */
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
      {(["list", "calendar"] as const).map((key) => {
        const selected = view === key;
        return (
          <Pressable
            key={key}
            accessibilityRole="button"
            accessibilityState={{ selected }}
            testID={`view-${key}`}
            onPress={() => onChange(key)}
            style={[styles.choice, calendarStyles.switchChoice, selected && styles.choiceSelected]}
          >
            <Text style={[styles.choiceText, selected && styles.choiceTextSelected]}>
              {key === "list" ? "List" : "Calendar"}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function ProjectionCalendar({
  days,
  cushion,
  today,
  onOpen,
}: {
  days: ProjectedDay[];
  cushion: string;
  /** The phone's own date, as YYYY-MM-DD. */
  today: string;
  onOpen: (day: ProjectedDay) => void;
}) {
  const { color } = useTheme();
  const calendarStyles = useCalendarStyles();
  // Large text leaves no room for the amount. The mark, colour and spoken label still tell the day.
  const showAmounts = useWindowDimensions().fontScale <= 1.3;
  const months = calendarMonths(days);
  const [chosen, setChosen] = useState<string | null>(null);
  // Opens on the plan's first month, and goes back there when a new plan no longer has the chosen one.
  const month = chosen && months.includes(chosen) ? chosen : (months[0] ?? "");
  const index = months.indexOf(month);
  if (!month) return null;
  const move = (by: number) => setChosen(months[index + by] ?? month);
  const arrow = (by: -1 | 1) => {
    const disabled = !months[index + by];
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={by < 0 ? "Previous month" : "Next month"}
        accessibilityState={{ disabled }}
        disabled={disabled}
        testID={by < 0 ? "previous-month" : "next-month"}
        onPress={() => move(by)}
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
    <View testID="projection-calendar" style={calendarStyles.card}>
      <View style={calendarStyles.monthRow}>
        <Text
          accessibilityRole="header"
          accessibilityLiveRegion="polite"
          style={calendarStyles.monthTitle}
        >
          {monthTitle(month)}
        </Text>
        <View style={calendarStyles.arrows}>
          {arrow(-1)}
          {arrow(1)}
        </View>
      </View>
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
              <DayCell key={cell.date} cell={cell} showAmount={showAmounts} onOpen={onOpen} />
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
      <View style={calendarStyles.legend}>
        {(["short", "tight", "ok"] as const).map((status) => (
          <View key={status} style={[calendarStyles.chip, calendarStyles[status]]}>
            <Text style={[calendarStyles.chipText, calendarStyles[`${status}Mark`]]}>
              {STATUS[status].mark}
            </Text>
            <Text style={calendarStyles.chipText}>{STATUS[status].words}</Text>
          </View>
        ))}
        <View style={calendarStyles.legendItem}>
          <View style={calendarStyles.dot} />
          <Text style={calendarStyles.chipText}>Has income or bills</Text>
        </View>
      </View>
    </View>
  );
}

/** A two-digit day in a narrow cell shrinks at large text sizes instead of wrapping or being cut off. */
const fits = { numberOfLines: 1, adjustsFontSizeToFit: true, minimumFontScale: 0.5 } as const;

function DayCell({
  cell,
  showAmount,
  onOpen,
}: {
  cell: CalendarCell;
  showAmount: boolean;
  onOpen: (day: ProjectedDay) => void;
}) {
  const calendarStyles = useCalendarStyles();
  const { projected, status } = cell;
  if (!projected || status === "outside")
    return (
      <View
        accessible
        accessibilityLabel={dayLabel(cell)}
        style={[calendarStyles.cell, calendarStyles.outside]}
      >
        <Text {...fits} style={[calendarStyles.number, calendarStyles.outsideNumber]}>
          {cell.day}
        </Text>
      </View>
    );
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={dayLabel(cell)}
      testID={`day-${cell.date}`}
      onPress={() => onOpen(projected)}
      style={({ pressed }) => [
        calendarStyles.cell,
        calendarStyles[status],
        pressed && calendarStyles.pressed,
      ]}
    >
      <View style={cell.today && calendarStyles.today}>
        <Text {...fits} style={[calendarStyles.number, cell.today && calendarStyles.todayNumber]}>
          {cell.day}
        </Text>
      </View>
      {showAmount ? (
        <Text
          {...fits}
          style={[calendarStyles.amount, status === "short" && calendarStyles.shortMark]}
        >
          {cellAmount(projected.closing_balance)}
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

const useCalendarStyles = themed((color) =>
  StyleSheet.create({
    switch: { flexDirection: "row", gap: 8, marginBottom: 14 },
    switchChoice: { minHeight: 44, minWidth: 88, alignItems: "center", justifyContent: "center" },
    card: {
      backgroundColor: color.panel,
      borderWidth: 1,
      borderColor: color.line,
      borderRadius: 12,
      padding: 12,
    },
    monthRow: { flexDirection: "row", alignItems: "center", gap: 8 },
    monthTitle: { color: color.ink, flex: 1, fontSize: 17, fontWeight: "600" },
    arrows: { flexDirection: "row" },
    arrow: {
      width: 44,
      height: 44,
      borderRadius: 22,
      alignItems: "center",
      justifyContent: "center",
    },
    arrowPressed: { backgroundColor: color.tint },
    summary: { color: color.ink, fontSize: 13, marginTop: 2, marginBottom: 12 },
    week: { flexDirection: "row" },
    weekday: {
      flex: 1,
      color: color.ink,
      fontSize: 12,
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
      paddingVertical: 4,
      paddingHorizontal: 1,
      alignItems: "stretch",
      justifyContent: "center",
      borderRadius: 12,
      borderWidth: 2,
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
      paddingHorizontal: 2,
      justifyContent: "center",
      backgroundColor: color.accent,
    },
    todayNumber: { color: color.onAccent },
    amount: { color: color.ink, fontSize: 10, textAlign: "center" },
    signs: {
      flexDirection: "row",
      flexWrap: "wrap",
      alignItems: "center",
      justifyContent: "center",
      gap: 3,
    },
    mark: { fontSize: 13, fontWeight: "800", textAlign: "center" },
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
    legend: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 12 },
    chip: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      borderRadius: 999,
      borderWidth: 2,
      paddingVertical: 2,
      paddingHorizontal: 8,
    },
    chipText: { color: color.ink, fontSize: 12 },
    legendItem: { flexDirection: "row", alignItems: "center", gap: 6, paddingVertical: 4 },
  }),
);
