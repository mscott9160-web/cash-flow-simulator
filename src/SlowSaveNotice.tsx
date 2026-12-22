import { useLayoutEffect, useState, useSyncExternalStore } from "react";
import { oldestWaitingChange, onWaitingChanges } from "./api";

const SLOW_SAVE_TEXT =
  "This is taking longer than usual. Keep this page open and do not press again.";
const SLOW_AFTER = 10_000;

// Nothing is cancelled: a change sent again could be saved twice.
let slow = false;
let timer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();
/** The places that can show the message. Only one shows it, so a screen reader hears it once. */
const places: { onPage: boolean }[] = [];

function tell() {
  listeners.forEach((listener) => listener());
}

function check() {
  clearTimeout(timer);
  const since = oldestWaitingChange();
  // Once shown, it stays until nothing is waiting, so it does not flicker between changes.
  if (since === null) slow = false;
  else if (!slow) {
    const left = since + SLOW_AFTER - Date.now();
    if (left <= 0) slow = true;
    else timer = setTimeout(check, left);
  }
  tell();
}
onWaitingChanges(check);

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** The form opened last shows it. The page shows it only when no form is open. */
function showingPlace() {
  return places.findLast((place) => !place.onPage) ?? places.at(-1);
}

/**
 * Explains a change that is taking a long time. Put it just above the save button,
 * or once with onPage for changes made outside a form. It never moves the keyboard.
 */
export function SlowSaveNotice({ onPage = false, active = true }) {
  const [place] = useState(() => ({ onPage }));

  useLayoutEffect(() => {
    if (!active) return;
    places.push(place);
    tell();
    return () => {
      places.splice(places.indexOf(place), 1);
      tell();
    };
  }, [active, place]);

  const shown = useSyncExternalStore(subscribe, () => slow && showingPlace() === place);
  // Stays in the page while empty, so the message is read out when it appears.
  return (
    <div className={onPage ? "slow-save on-page" : "slow-save"} role="status">
      {shown && <p className="auth-notice">{SLOW_SAVE_TEXT}</p>}
    </div>
  );
}
