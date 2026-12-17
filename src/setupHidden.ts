const hiddenKey = (accountId: number) => `cashflow-setup-hidden-${accountId}`;

/** "Hide this" is remembered on this device, for this plan. */
export function isSetupHidden(accountId: number) {
  return localStorage.getItem(hiddenKey(accountId)) !== null;
}

export function hideSetup(accountId: number) {
  try {
    localStorage.setItem(hiddenKey(accountId), "1");
  } catch {
    // Without room to save it, the card comes back the next time.
  }
}
