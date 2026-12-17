import { createContext, useContext, useLayoutEffect, useState, type ReactNode } from "react";
import * as SecureStore from "expo-secure-store";
import ReactNative from "react-native";
// As in App.tsx, the strict export map omits these.
const { Appearance, StatusBar, useColorScheme } =
  ReactNative as unknown as typeof import("react-native");

import { palettes, type Palette, type ThemeName } from "./theme";

export type ThemeChoice = "device" | ThemeName;
export const themeChoices: { key: ThemeChoice; label: string }[] = [
  { key: "device", label: "Match device" },
  { key: "light", label: "Light" },
  { key: "dark", label: "Dark" },
  { key: "ocean", label: "Ocean" },
  { key: "dusk", label: "Dusk" },
];

const THEME_KEY = "cashflow-theme";
/** Read without waiting, so the first screen already has the right colors. */
function savedChoice(): ThemeChoice {
  try {
    const saved = SecureStore.getItem(THEME_KEY);
    return themeChoices.find(({ key }) => key === saved)?.key ?? "device";
  } catch {
    return "device";
  }
}

type Theme = {
  choice: ThemeChoice;
  choose: (choice: ThemeChoice) => void;
  name: ThemeName;
  color: Palette;
  isDark: boolean;
};
const ThemeContext = createContext<Theme | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [choice, setChoice] = useState(savedChoice);
  const device = useColorScheme() === "dark" ? "dark" : "light";
  const name = choice === "device" ? device : choice;
  const isDark = name === "dark" || name === "dusk";
  // Alerts and other parts the phone draws itself follow this.
  const scheme = choice === "device" ? "unspecified" : isDark ? "dark" : "light";
  useLayoutEffect(() => Appearance.setColorScheme(scheme), [scheme]);
  function choose(next: ThemeChoice) {
    setChoice(next);
    try {
      SecureStore.setItem(THEME_KEY, next);
    } catch {
      /* The choice still applies until the app closes. */
    }
  }
  return (
    <ThemeContext.Provider value={{ choice, choose, name, color: palettes[name], isDark }}>
      <StatusBar barStyle={isDark ? "light-content" : "dark-content"} />
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  const theme = useContext(ThemeContext);
  if (!theme) throw new Error("useTheme needs a ThemeProvider");
  return theme;
}

/** Builds a style sheet once for each theme, and returns a hook that picks the current one. */
export function themed<Styles>(build: (color: Palette) => Styles) {
  const sheets: Record<ThemeName, Styles> = {
    light: build(palettes.light),
    dark: build(palettes.dark),
    ocean: build(palettes.ocean),
    dusk: build(palettes.dusk),
  };
  return () => sheets[useTheme().name];
}
