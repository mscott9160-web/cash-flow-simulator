const PREFIX = "#reset=";

/** Reads the token from a password reset link and removes it from the address bar and history. */
export function takeResetToken() {
  const { hash, pathname, search } = window.location;
  if (!hash.startsWith(PREFIX)) return "";
  window.history.replaceState(null, "", pathname + search);
  return hash.slice(PREFIX.length);
}

/** Set when the page was opened from a reset link. */
export const initialResetToken = takeResetToken();
