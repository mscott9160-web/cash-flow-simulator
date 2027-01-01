/** Every color the app uses, by what it is for. The web app has the same values, and a test compares them. */
export const palettes = {
  light: {
    page: "#F4F1E8",
    panel: "#FBFAF5",
    tint: "#E5EDE0",
    dangerTint: "#F7E5DF",
    ink: "#20251F",
    muted: "#606050",
    accent: "#38654C",
    danger: "#A04030",
    onAccent: "#FFFFFF",
    card: "#38654C",
    onCard: "#FFFFFF",
    control: "#808070",
    line: "#DEDDD3",
    scrim: "#20251F55",
  },
  dark: {
    page: "#101810",
    panel: "#202820",
    tint: "#203020",
    dangerTint: "#402020",
    ink: "#F0F0E0",
    muted: "#B0B0A0",
    accent: "#90D0A0",
    danger: "#F0A090",
    onAccent: "#101810",
    card: "#305040",
    onCard: "#F0F0E0",
    control: "#809080",
    line: "#405040",
    scrim: "#000000AA",
  },
  ocean: {
    page: "#E0F0F0",
    panel: "#F0F8FF",
    tint: "#D0E0F0",
    dangerTint: "#F0E0E0",
    ink: "#102030",
    muted: "#405060",
    accent: "#005090",
    danger: "#A03030",
    onAccent: "#FFFFFF",
    card: "#104070",
    onCard: "#FFFFFF",
    control: "#608090",
    line: "#B0C0D0",
    scrim: "#10203066",
  },
  dusk: {
    page: "#181020",
    panel: "#282038",
    tint: "#302848",
    dangerTint: "#402030",
    ink: "#F0E8F8",
    muted: "#C0B0D0",
    accent: "#D0B0FF",
    danger: "#FFA0A0",
    onAccent: "#181020",
    card: "#503080",
    onCard: "#FFFFFF",
    control: "#9080B0",
    line: "#504068",
    scrim: "#000000AA",
  },
};
export type ThemeName = keyof typeof palettes;

/*
 * Every text size, space and corner, in points. The web app has the same names and values in
 * src/index.css (--text-sm, --space-md, --radius-lg and so on), and a test compares them; the web
 * writes its text sizes in rem, 16px to 1rem. Text grows with the phone's text size, because no
 * Text turns off allowFontScaling or caps it with maxFontSizeMultiplier; keep it that way. The
 * smallest size is 12. A size that is not on these scales is still written out where it is used,
 * for the polish step that redoes that part.
 */
export const fontSizes = {
  sm: 12,
  md: 13,
  base: 14,
  lg: 16,
  xl: 18,
  xxl: 24,
  display: 30,
} as const;
export const spacing = {
  xxs: 2,
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 24,
  xxxl: 32,
} as const;
export const radii = { sm: 4, md: 10, lg: 12, xl: 22, pill: 999 } as const;
/** The web app's --serif. Other text uses the phone's own font, where the web uses --sans. */
export const fonts = { serif: "Georgia" } as const;
export type Palette = (typeof palettes)[ThemeName];
