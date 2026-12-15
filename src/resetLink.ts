const PREFIX = "#reset=";

/** The token stays in the address bar until the reset is finished, so a page reload cannot lose it. */
export function readResetToken() {
  const { hash } = window.location;
  return hash.startsWith(PREFIX) ? hash.slice(PREFIX.length) : "";
}

/** Removes the link from the address bar and history. */
export function clearResetToken() {
  window.history.replaceState(null, "", window.location.pathname + window.location.search);
}
