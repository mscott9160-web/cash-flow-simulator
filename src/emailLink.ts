export type EmailLink = { kind: "reset" | "signup"; token: string };

/** The token stays in the address bar until the form is finished, so a page reload cannot lose it. */
export function readEmailLink(): EmailLink | null {
  const [, kind, token] = window.location.hash.match(/^#(reset|signup)=(.+)$/) ?? [];
  return token ? { kind: kind as EmailLink["kind"], token } : null;
}

/** Removes the link from the address bar and history. */
export function clearEmailLink() {
  window.history.replaceState(null, "", window.location.pathname + window.location.search);
}
