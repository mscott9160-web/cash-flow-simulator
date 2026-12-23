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
  STATUS,
  WEEKDAY_HEADERS,
  type CalendarCell,
} from "./calendar";
import { Pressable, StyleSheet, Text, View, shortMoney, useStyles } from "./ui";
import { themed, useTheme } from "./useTheme";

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
  onOpen,
}: {
  days: ProjectedDay[];
  cushion: string;
  onOpen: (day: ProjectedDay) => void;
}) {
  const { color } = useTheme();
  const styles = useStyles();
  const calendarStyles = useCalendarStyles();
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
        style={calendarStyles.arrow}
      >
        <Ionicons
          name={by < 0 ? "chevron-back" : "chevron-forward"}
          size={24}
          color={disabled ? color.line : color.accent}
        />
      </Pressable>
    );
  };
  return (
    <View testID="projection-calendar">
      <View style={calendarStyles.monthRow}>
        {arrow(-1)}
        <Text
          accessibilityRole="header"
          accessibilityLiveRegion="polite"
          style={calendarStyles.monthTitle}
        >
          {monthTitle(month)}
        </Text>
        {arrow(1)}
      </View>
      <Text testID="calendar-summary" style={[styles.muted, calendarStyles.summary]}>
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
      {monthGrid(month, days, cushion).map((week) => (
        <View key={week.find(Boolean)?.date} style={calendarStyles.week}>
          {week.map((cell, column) =>
            cell ? (
              <DayCell key={cell.date} cell={cell} onOpen={onOpen} />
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
        {(["ok", "tight", "short"] as const).map((status) => (
          <View key={status} style={calendarStyles.legendItem}>
            <View style={[calendarStyles.legendSwatch, swatch(calendarStyles, status, true)]}>
              <Text style={[calendarStyles.mark, markColor(calendarStyles, status, true)]}>
                {STATUS[status].mark}
              </Text>
            </View>
            <Text style={calendarStyles.legendText}>{STATUS[status].words}</Text>
          </View>
        ))}
        <View style={calendarStyles.legendItem}>
          <View style={calendarStyles.legendDot} />
          <Text style={calendarStyles.legendText}>Has income or bills</Text>
        </View>
        <View style={calendarStyles.legendItem}>
          <View
            style={[
              calendarStyles.legendSwatch,
              calendarStyles.outside,
              calendarStyles.legendOutside,
            ]}
          >
            <Text style={[calendarStyles.mark, calendarStyles.outsideMark]}>1</Text>
          </View>
          <Text style={calendarStyles.legendText}>Not in this projection</Text>
        </View>
      </View>
    </View>
  );
}

type CalendarStyles = ReturnType<typeof useCalendarStyles>;
/** Days with income or bills are shaded more strongly than quiet days. */
function swatch(styles: CalendarStyles, status: CalendarCell["status"], busy: boolean) {
  if (status === "outside") return styles.outside;
  return busy ? styles[status] : styles[`${status}Quiet` as const];
}
function markColor(styles: CalendarStyles, status: CalendarCell["status"], busy: boolean) {
  return status === "short" && busy ? styles.onShort : styles[`${status}Mark` as const];
}

/** A two-digit day in a narrow cell shrinks at large text sizes instead of wrapping or being cut off. */
const fits = { numberOfLines: 1, adjustsFontSizeToFit: true, minimumFontScale: 0.5 } as const;

function DayCell({ cell, onOpen }: { cell: CalendarCell; onOpen: (day: ProjectedDay) => void }) {
  const calendarStyles = useCalendarStyles();
  const { projected, status } = cell;
  if (!projected || status === "outside")
    return (
      <View
        accessible
        accessibilityLabel={dayLabel(cell, shortMoney)}
        style={[calendarStyles.cell, calendarStyles.outside]}
      >
        <Text {...fits} style={[calendarStyles.number, calendarStyles.outsideNumber]}>
          {cell.day}
        </Text>
      </View>
    );
  const busy = projected.events.length > 0;
  const onShort = status === "short" && busy;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={dayLabel(cell, shortMoney)}
      testID={`day-${cell.date}`}
      onPress={() => onOpen(projected)}
      style={({ pressed }) => [
        calendarStyles.cell,
        swatch(calendarStyles, status, busy),
        pressed && calendarStyles.pressed,
      ]}
    >
      <Text {...fits} style={[calendarStyles.number, onShort && calendarStyles.onShort]}>
        {cell.day}
      </Text>
      <View style={calendarStyles.signs}>
        <Text style={[calendarStyles.mark, markColor(calendarStyles, status, busy)]}>
          {STATUS[status].mark}
        </Text>
        {busy ? <View style={[calendarStyles.dot, onShort && calendarStyles.dotOnShort]} /> : null}
      </View>
    </Pressable>
  );
}

const useCalendarStyles = themed((color) =>
  StyleSheet.create({
    switch: { flexDirection: "row", gap: 8, marginBottom: 14 },
    switchChoice: { minHeight: 44, minWidth: 88, alignItems: "center", justifyContent: "center" },
    monthRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
    monthTitle: {
      color: color.ink,
      flex: 1,
      fontFamily: "Georgia",
      fontSize: 19,
      textAlign: "center",
    },
    arrow: { minWidth: 44, minHeight: 44, alignItems: "center", justifyContent: "center" },
    summary: { marginTop: 4, marginBottom: 12, textAlign: "center" },
    week: { flexDirection: "row" },
    weekday: {
      flex: 1,
      color: color.muted,
      fontSize: 12,
      fontWeight: "700",
      textAlign: "center",
      paddingBottom: 6,
    },
    // No fixed height, so a cell grows with large text. Stretched, so a day number can use the full width.
    cell: {
      flex: 1,
      minHeight: 48,
      margin: 2,
      paddingVertical: 4,
      paddingHorizontal: 1,
      alignItems: "stretch",
      justifyContent: "center",
      borderWidth: 2,
    },
    empty: { flex: 1, margin: 2 },
    pressed: { opacity: 0.7 },
    number: { color: color.ink, fontSize: 15, fontWeight: "700", textAlign: "center" },
    signs: {
      flexDirection: "row",
      flexWrap: "wrap",
      alignItems: "center",
      justifyContent: "center",
      gap: 3,
    },
    mark: { fontSize: 13, fontWeight: "800", textAlign: "center" },
    dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: color.ink },
    dotOnShort: { backgroundColor: color.onAccent },
    ok: { backgroundColor: color.tint, borderColor: color.accent },
    okQuiet: { backgroundColor: color.panel, borderColor: color.line },
    okMark: { color: color.accent },
    // Dashed, so an amber-free palette still tells "under the cushion" from "below zero" without colour.
    tight: { backgroundColor: color.dangerTint, borderColor: color.danger, borderStyle: "dashed" },
    tightQuiet: { backgroundColor: color.panel, borderColor: color.danger, borderStyle: "dashed" },
    tightMark: { color: color.danger },
    short: { backgroundColor: color.danger, borderColor: color.danger },
    shortQuiet: { backgroundColor: color.dangerTint, borderColor: color.danger },
    shortMark: { color: color.danger },
    onShort: { color: color.onAccent },
    outside: { backgroundColor: color.page, borderColor: color.page },
    outsideMark: { color: color.muted },
    outsideNumber: { color: color.muted, fontWeight: "400" },
    legend: { flexDirection: "row", flexWrap: "wrap", gap: 12, marginTop: 12 },
    legendItem: { flexDirection: "row", alignItems: "center", gap: 6 },
    legendSwatch: {
      minWidth: 24,
      minHeight: 24,
      alignItems: "center",
      justifyContent: "center",
      borderWidth: 2,
    },
    legendDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: color.ink, margin: 9 },
    legendOutside: { borderColor: color.line },
    legendText: { color: color.ink, fontSize: 12 },
  }),
);
