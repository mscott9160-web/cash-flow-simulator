import type { MouseEvent } from "react";

/** The second press of a double-click belongs to what was there before, not to the button that is there now. */
function ignoreSecondPress(event: MouseEvent) {
  if (event.detail < 2 || !(event.target as Element).closest("button")) return;
  event.preventDefault(); // Also keeps the keyboard where the first press put it.
  event.stopPropagation();
}

export const onePress = {
  onMouseDownCapture: ignoreSecondPress,
  onClickCapture: ignoreSecondPress,
};
