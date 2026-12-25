const THEME_KEY = "cashflow-theme"; // public/theme.js reads this too.

export const themes = [
  ["device", "Match device"],
  ["light", "Light"],
  ["dark", "Dark"],
  ["ocean", "Ocean"],
  ["dusk", "Dusk"],
] as const;
export type Theme = (typeof themes)[number][0];

/** Kept on this device and not cleared on sign-out. A missing or unknown value means Match device. */
export function savedTheme(): Theme {
  const saved = localStorage.getItem(THEME_KEY);
  return themes.find(([theme]) => theme === saved)?.[0] ?? "device";
}

export function saveTheme(theme: Theme) {
  document.documentElement.dataset.theme = theme;
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    /* Storage is full. The choice still applies until the page is closed. */
  }
}
