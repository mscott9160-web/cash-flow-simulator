// Explains a save that is taking long. Nothing is cancelled, because a save that is sent again can add an item twice.
import { useSyncExternalStore } from "react";
import type { StyleProp, ViewStyle } from "react-native";

import { onSavesChange, waitingSaves } from "./api";
import { isSlow, msUntilSlow } from "./slowSave";
import { AccessibilityInfo, StyleSheet, Text, View } from "./ui";
import { themed } from "./useTheme";
import { fontSizes, spacing } from "./theme";

export const SLOW_SAVE =
  "This is taking longer than usual. Keep the app open and do not press again.";

// One state for the whole app, so the message is said once however many copies are drawn.
let shown = false;
let timer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();
function update() {
  clearTimeout(timer);
  const now = performance.now();
  const next = isSlow(waitingSaves(), now, shown);
  const wait = next ? null : msUntilSlow(waitingSaves(), now);
  if (wait !== null) timer = setTimeout(update, wait);
  if (next === shown) return;
  shown = next;
  // Said here only, so both phones hear it once each time it appears. Nothing is said when it hides.
  if (shown) AccessibilityInfo.announceForAccessibility(SLOW_SAVE);
  listeners.forEach((listener) => listener());
}
onSavesChange(update);

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
/** Whether a save has been waiting 10 seconds. It stays true until no save is waiting. */
export function useSlowSave() {
  return useSyncExternalStore(subscribe, () => shown);
}

const useNoticeStyles = themed((color) =>
  StyleSheet.create({
    notice: {
      backgroundColor: color.tint,
      borderWidth: 1,
      borderColor: color.line,
      borderLeftWidth: 4,
      borderLeftColor: color.accent,
      padding: 14,
      marginBottom: spacing.md,
    },
    text: { color: color.ink, fontSize: fontSizes.base, lineHeight: 21 },
  }),
);

/** Put one in each open form, above its save button, and one on the main screen. */
export function SlowSaveNotice({ style }: { style?: StyleProp<ViewStyle> }) {
  const styles = useNoticeStyles();
  const slow = useSlowSave();
  if (!slow) return null;
  return (
    // No live region: several copies can be drawn at once, and the announcement above is said once.
    <View style={[styles.notice, style]}>
      <Text style={styles.text}>{SLOW_SAVE}</Text>
    </View>
  );
}
