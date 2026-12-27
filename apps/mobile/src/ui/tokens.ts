export type Scheme = "light" | "dark";
export type AppearancePref = "system" | "light" | "dark";

export const lightColors = {
  page: "#F6F7F9",
  surface: "#FFFFFF",
  surfaceElevated: "#FFFFFF",
  surfaceMuted: "#EEF1F5",
  border: "#E2E6ED",
  borderStrong: "#C8D0DC",
  text: "#0B1220",
  textBody: "#1F2937",
  textMuted: "#556070",
  textSubtle: "#7A8699",
  primary: "#0E7C66",
  primaryText: "#0B6654",
  primarySoft: "#E6F5F1",
  primaryTint: "#C3E8DE",
  onPrimary: "#FFFFFF",
  protein: "#D9485F",
  proteinSoft: "#FDECEF",
  fat: "#C47D0E",
  fatSoft: "#FEF5E4",
  carbs: "#1D6FD8",
  carbsSoft: "#EBF3FE",
  fiber: "#2E7D32",
  fiberSoft: "#EBF6EC",
  alcohol: "#7C3AED",
  alcoholSoft: "#F3EEFF",
  success: "#0E7A45",
  successBg: "#E6F6ED",
  warning: "#9A5B00",
  warningBg: "#FFF5E0",
  danger: "#B42318",
  dangerBg: "#FEECEB",
  overlay: "rgba(11, 18, 32, 0.5)",
} as const;

export type Palette = { [K in keyof typeof lightColors]: string };
export type ColorToken = keyof Palette;

export const darkColors: Palette = {
  page: "#0D1117",
  surface: "#151B23",
  surfaceElevated: "#1C2430",
  surfaceMuted: "#212A36",
  border: "#2A3442",
  borderStrong: "#3B4758",
  text: "#F3F6FA",
  textBody: "#DCE3EC",
  textMuted: "#98A4B5",
  textSubtle: "#6E7B8D",
  primary: "#2AC49B",
  primaryText: "#45D9B1",
  primarySoft: "#132D28",
  primaryTint: "#1C473D",
  onPrimary: "#06211A",
  protein: "#F56A7E",
  proteinSoft: "#331920",
  fat: "#F0B43C",
  fatSoft: "#302612",
  carbs: "#55A6FF",
  carbsSoft: "#152840",
  fiber: "#63C76A",
  fiberSoft: "#162E19",
  alcohol: "#B47CFF",
  alcoholSoft: "#291C3D",
  success: "#39D28A",
  successBg: "#122C20",
  warning: "#F5B841",
  warningBg: "#332610",
  danger: "#F97066",
  dangerBg: "#351918",
  overlay: "rgba(0, 0, 0, 0.68)",
};

export function paletteFor(scheme: Scheme): Palette {
  return scheme === "dark" ? darkColors : lightColors;
}

export function resolveScheme(pref: AppearancePref, systemScheme: "light" | "dark" | null | undefined): Scheme {
  if (pref === "light" || pref === "dark") return pref;
  return systemScheme === "light" ? "light" : "dark";
}

export const space = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 24,
  xxxl: 32,
} as const;

export const layout = {
  touch: 44,
  button: 48,
  maxContent: 640,
} as const;

export const radius = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 22,
  pill: 999,
} as const;

export const fontFamily = {
  regular: "Poppins-Regular",
  medium: "Poppins-Medium",
  semibold: "Poppins-SemiBold",
  bold: "Poppins-Bold",
} as const;

export const fontScaleCap = {
  heading: 1.35,
  control: 1.3,
  body: 1.5,
} as const;

export const typography = {
  display: { fontFamily: fontFamily.bold, fontSize: 28, lineHeight: 34 },
  h1: { fontFamily: fontFamily.semibold, fontSize: 22, lineHeight: 28 },
  h2: { fontFamily: fontFamily.semibold, fontSize: 18, lineHeight: 24 },
  h3: { fontFamily: fontFamily.semibold, fontSize: 15, lineHeight: 22 },
  body: { fontFamily: fontFamily.regular, fontSize: 14, lineHeight: 20 },
  bodyStrong: { fontFamily: fontFamily.semibold, fontSize: 14, lineHeight: 20 },
  small: { fontFamily: fontFamily.regular, fontSize: 12, lineHeight: 17 },
  smallStrong: { fontFamily: fontFamily.semibold, fontSize: 12, lineHeight: 17 },
  caption: { fontFamily: fontFamily.medium, fontSize: 11, lineHeight: 15 },
  tab: { fontFamily: fontFamily.medium, fontSize: 11, lineHeight: 14 },
  label: { fontFamily: fontFamily.semibold, fontSize: 14, lineHeight: 19 },
  metric: { fontFamily: fontFamily.bold, fontSize: 22, lineHeight: 26 },
  metricSmall: { fontFamily: fontFamily.semibold, fontSize: 15, lineHeight: 20 },
} as const;

export type TextVariant = keyof typeof typography;
