export type Scheme = "light" | "dark";
export type AppearancePref = "system" | "light" | "dark";
export type ColorThemeId = "default" | "indigo-blaze" | "koiai-ake" | "wreath-wood" | "fir-bonfire" | "obsidian-koi";

export const DEFAULT_COLOR_THEME: ColorThemeId = "default";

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

const lightMacrosAndSemantics = {
  protein: "#BA2A45",
  proteinSoft: "#FDECEF",
  fat: "#8F5600",
  fatSoft: "#FEF5E4",
  carbs: "#155BB5",
  carbsSoft: "#EBF3FE",
  fiber: "#236B27",
  fiberSoft: "#EBF6EC",
  alcohol: "#6D28D9",
  alcoholSoft: "#F3EEFF",
  success: "#0E7A45",
  successBg: "#E6F6ED",
  warning: "#9A5B00",
  warningBg: "#FFF5E0",
  danger: "#B42318",
  dangerBg: "#FEECEB",
} as const;

const darkMacrosAndSemantics = {
  protein: "#F7778A",
  proteinSoft: "#361820",
  fat: "#F2BC4B",
  fatSoft: "#332811",
  carbs: "#63B0FF",
  carbsSoft: "#132942",
  fiber: "#68CF70",
  fiberSoft: "#143018",
  alcohol: "#BE8CFF",
  alcoholSoft: "#2B1C42",
  success: "#3ED98F",
  successBg: "#102E20",
  warning: "#F5BC47",
  warningBg: "#33260F",
  danger: "#FB7A70",
  dangerBg: "#381816",
} as const;

const indigoBlazeLight: Palette = {
  page: "#F0FDFF",
  surface: "#FFFFFF",
  surfaceElevated: "#FFFFFF",
  surfaceMuted: "#E2F7FB",
  border: "#C8ECF3",
  borderStrong: "#99D4E0",
  text: "#001D29",
  textBody: "#003740",
  textMuted: "#16616E",
  textSubtle: "#3E7E8A",
  primary: "#C83300",
  primaryText: "#C83300",
  primarySoft: "#FFF2E6",
  primaryTint: "#FFD3B3",
  onPrimary: "#FFFFFF",
  ...lightMacrosAndSemantics,
  danger: "#9E1266",
  dangerBg: "#FDE8F3",
  overlay: "rgba(0, 15, 27, 0.52)",
};

const indigoBlazeDark: Palette = {
  page: "#000F1B",
  surface: "#001D29",
  surfaceElevated: "#002934",
  surfaceMuted: "#003641",
  border: "#0C4754",
  borderStrong: "#1C5F6D",
  text: "#F0FDFF",
  textBody: "#D2F3F8",
  textMuted: "#91CED9",
  textSubtle: "#66A5B2",
  primary: "#FE6700",
  primaryText: "#FF8D43",
  primarySoft: "#331600",
  primaryTint: "#5C2900",
  onPrimary: "#000F1B",
  ...darkMacrosAndSemantics,
  danger: "#FF5CA8",
  dangerBg: "#3D122A",
  overlay: "rgba(0, 10, 18, 0.72)",
};

const koiaiAkeLight: Palette = {
  page: "#F5FBFF",
  surface: "#FFFFFF",
  surfaceElevated: "#FFFFFF",
  surfaceMuted: "#EBF5FF",
  border: "#DAEAFF",
  borderStrong: "#ABC5F7",
  text: "#051642",
  textBody: "#0F224F",
  textMuted: "#2D4474",
  textSubtle: "#40598A",
  primary: "#C8331D",
  primaryText: "#C8331D",
  primarySoft: "#FFF1E6",
  primaryTint: "#FFCEB8",
  onPrimary: "#FFFFFF",
  ...lightMacrosAndSemantics,
  danger: "#9E1266",
  dangerBg: "#FDE8F3",
  overlay: "rgba(5, 22, 66, 0.52)",
};

const koiaiAkeDark: Palette = {
  page: "#00042D",
  surface: "#051642",
  surfaceElevated: "#0F224F",
  surfaceMuted: "#1A2F5D",
  border: "#2D4474",
  borderStrong: "#40598A",
  text: "#F5FBFF",
  textBody: "#DAEAFF",
  textMuted: "#90ACE2",
  textSubtle: "#708BBF",
  primary: "#EA5942",
  primaryText: "#FF8A6F",
  primarySoft: "#340000",
  primaryTint: "#5F0000",
  onPrimary: "#00042D",
  ...darkMacrosAndSemantics,
  danger: "#FF5CA8",
  dangerBg: "#3D122A",
  overlay: "rgba(0, 4, 30, 0.72)",
};

const wreathWoodLight: Palette = {
  page: "#FAF6F0",
  surface: "#FFFFFF",
  surfaceElevated: "#FFFFFF",
  surfaceMuted: "#F1E8DC",
  border: "#E5D8C6",
  borderStrong: "#CBB99F",
  text: "#162B25",
  textBody: "#223F37",
  textMuted: "#3B584F",
  textSubtle: "#5E7A71",
  primary: "#223F37",
  primaryText: "#223F37",
  primarySoft: "#F3E7D7",
  primaryTint: "#E4CFAF",
  onPrimary: "#FAF6F0",
  ...lightMacrosAndSemantics,
  overlay: "rgba(22, 43, 37, 0.52)",
};

const wreathWoodDark: Palette = {
  page: "#10211C",
  surface: "#1A312B",
  surfaceElevated: "#223F37",
  surfaceMuted: "#2B4E44",
  border: "#375F54",
  borderStrong: "#4B786B",
  text: "#FAF6F0",
  textBody: "#E5DDD2",
  textMuted: "#B5C7BF",
  textSubtle: "#89A398",
  primary: "#D4B28B",
  primaryText: "#E2C6A4",
  primarySoft: "#342C22",
  primaryTint: "#524432",
  onPrimary: "#10211C",
  ...darkMacrosAndSemantics,
  fat: "#38D9D9",
  fatSoft: "#0E3233",
  warning: "#FF8547",
  warningBg: "#3D1E10",
  overlay: "rgba(10, 22, 18, 0.72)",
};

const firBonfireLight: Palette = {
  page: "#F4FCF6",
  surface: "#FFFFFF",
  surfaceElevated: "#FFFFFF",
  surfaceMuted: "#EBF7EE",
  border: "#DAEDDF",
  borderStrong: "#ACCCB5",
  text: "#001F0D",
  textBody: "#183724",
  textMuted: "#40604B",
  textSubtle: "#54765F",
  primary: "#193925",
  primaryText: "#193925",
  primarySoft: "#FFF3D4",
  primaryTint: "#FFD18C",
  onPrimary: "#F4FCF6",
  ...lightMacrosAndSemantics,
  overlay: "rgba(0, 24, 10, 0.52)",
};

const firBonfireDark: Palette = {
  page: "#001103",
  surface: "#001F0D",
  surfaceElevated: "#0B2B19",
  surfaceMuted: "#183724",
  border: "#2C4C37",
  borderStrong: "#40604B",
  text: "#F4FCF6",
  textBody: "#DAEDDF",
  textMuted: "#90B49B",
  textSubtle: "#71937B",
  primary: "#DD9922",
  primaryText: "#F6B95E",
  primarySoft: "#3D1B12",
  primaryTint: "#613B31",
  onPrimary: "#001103",
  ...darkMacrosAndSemantics,
  fat: "#38D9D9",
  fatSoft: "#0E3233",
  warning: "#FF7849",
  warningBg: "#3D1B10",
  danger: "#FF5C8D",
  dangerBg: "#3D1224",
  overlay: "rgba(0, 14, 4, 0.72)",
};

const obsidianKoiLight: Palette = {
  page: "#FCFAF7",
  surface: "#FFFFFF",
  surfaceElevated: "#FFFFFF",
  surfaceMuted: "#F7F3EF",
  border: "#EDE8E1",
  borderStrong: "#CDC3B8",
  text: "#150D06",
  textBody: "#2D241B",
  textMuted: "#62584E",
  textSubtle: "#776C62",
  primary: "#AD2B10",
  primaryText: "#A52306",
  primarySoft: "#FFF2D8",
  primaryTint: "#FFD197",
  onPrimary: "#FFFFFF",
  ...lightMacrosAndSemantics,
  danger: "#9E1266",
  dangerBg: "#FDE8F3",
  overlay: "rgba(14, 7, 2, 0.52)",
};

const obsidianKoiDark: Palette = {
  page: "#0E0702",
  surface: "#150D06",
  surfaceElevated: "#221A11",
  surfaceMuted: "#2D241B",
  border: "#393027",
  borderStrong: "#4D443A",
  text: "#FCFAF7",
  textBody: "#EDE8E1",
  textMuted: "#B5AA9E",
  textSubtle: "#948A7F",
  primary: "#EAA34B",
  primaryText: "#F7B86E",
  primarySoft: "#340000",
  primaryTint: "#5F0000",
  onPrimary: "#0E0702",
  ...darkMacrosAndSemantics,
  fat: "#38D9D9",
  fatSoft: "#0E3233",
  warning: "#FF7849",
  warningBg: "#3D1B10",
  danger: "#FF5C8D",
  dangerBg: "#3D1224",
  overlay: "rgba(10, 5, 1, 0.74)",
};

export type ColorThemeDefinition = {
  id: ColorThemeId;
  label: string;
  subtitle: string;
  swatches: {
    light: readonly [string, string];
    dark: readonly [string, string];
  };
  light: Palette;
  dark: Palette;
};

const COLOR_THEME_MAP: Record<ColorThemeId, ColorThemeDefinition> = {
  "default": {
    id: "default",
    label: "Emerald",
    subtitle: "Default",
    swatches: {
      light: [lightColors.surfaceMuted, lightColors.primary],
      dark: [darkColors.surfaceElevated, darkColors.primary],
    },
    light: lightColors,
    dark: darkColors,
  },
  "indigo-blaze": {
    id: "indigo-blaze",
    label: "Indigo & Blaze",
    subtitle: "Teal & Orange",
    swatches: {
      light: [indigoBlazeLight.surfaceMuted, indigoBlazeLight.primary],
      dark: [indigoBlazeDark.surfaceElevated, indigoBlazeDark.primary],
    },
    light: indigoBlazeLight,
    dark: indigoBlazeDark,
  },
  "koiai-ake": {
    id: "koiai-ake",
    label: "Koiai & Ake",
    subtitle: "Navy & Vermilion",
    swatches: {
      light: [koiaiAkeLight.surfaceMuted, koiaiAkeLight.primary],
      dark: [koiaiAkeDark.surfaceElevated, koiaiAkeDark.primary],
    },
    light: koiaiAkeLight,
    dark: koiaiAkeDark,
  },
  "wreath-wood": {
    id: "wreath-wood",
    label: "Wreath & Wood",
    subtitle: "Pine & Sand",
    swatches: {
      light: [wreathWoodLight.surfaceMuted, wreathWoodLight.primary],
      dark: [wreathWoodDark.surfaceElevated, wreathWoodDark.primary],
    },
    light: wreathWoodLight,
    dark: wreathWoodDark,
  },
  "fir-bonfire": {
    id: "fir-bonfire",
    label: "Fir & Bonfire",
    subtitle: "Fir & Gold",
    swatches: {
      light: [firBonfireLight.surfaceMuted, firBonfireLight.primary],
      dark: [firBonfireDark.surfaceElevated, firBonfireDark.primary],
    },
    light: firBonfireLight,
    dark: firBonfireDark,
  },
  "obsidian-koi": {
    id: "obsidian-koi",
    label: "Obsidian & Koi",
    subtitle: "Onyx & Gold",
    swatches: {
      light: [obsidianKoiLight.surfaceMuted, obsidianKoiLight.primary],
      dark: [obsidianKoiDark.surfaceElevated, obsidianKoiDark.primary],
    },
    light: obsidianKoiLight,
    dark: obsidianKoiDark,
  },
};

export const COLOR_THEMES: readonly ColorThemeDefinition[] = Object.values(COLOR_THEME_MAP);

export function isColorThemeId(value: unknown): value is ColorThemeId {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(COLOR_THEME_MAP, value);
}

export function getColorTheme(id: ColorThemeId): ColorThemeDefinition {
  return COLOR_THEME_MAP[id];
}

export function paletteFor(scheme: Scheme, theme: ColorThemeId = DEFAULT_COLOR_THEME): Palette {
  const def = COLOR_THEME_MAP[theme];
  return scheme === "dark" ? def.dark : def.light;
}

export function resolveScheme(pref: AppearancePref, systemScheme: "light" | "dark" | null | undefined): Scheme {
  if (pref === "light" || pref === "dark") return pref;
  return systemScheme === "light" ? "light" : "dark";
}

/** Colors that stay the same in every theme: camera overlays, chart markers and the official Nutri-Score grades. */
export const fixedColors = {
  onCamera: "#FFFFFF",
  bowelDot: "#A46B39",
  bowelDotHalo: "rgba(164, 107, 57, 0.28)",
  nutriScore: {
    A: { bg: "#038141", fg: "#FFFFFF" },
    B: { bg: "#85BB2F", fg: "#0F2900" },
    C: { bg: "#FECB02", fg: "#2B2100" },
    D: { bg: "#EE8100", fg: "#FFFFFF" },
    E: { bg: "#E63E11", fg: "#FFFFFF" },
  },
} as const;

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

export const medalColors = {
  sheenWhite: "#FFFFFF",
  shadowBlack: "#000000",
  patinaAccents: {
    frost: "#60A5FA",
    verdant: "#34D399",
    solar: "#FBBF24",
    ember: "#F97316",
  },
  locked: {
    fillStart: "#94A3B8",
    fillMid: "#64748B",
    fillEnd: "#475569",
    rimStart: "#CBD5E1",
    rimEnd: "#64748B",
    innerStroke: "#CBD5E1",
    sheen: "rgba(255, 255, 255, 0.14)",
    textColor: "#F8FAFC",
    badgeBg: "#E2E8F0",
    badgeText: "#475569",
    patinaAccent: "#94A3B8",
  },
  tiers: {
    bronze: {
      fillStart: "#E2A373",
      fillMid: "#C0713E",
      fillEnd: "#7C3F1D",
      rimStart: "#F3C7A3",
      rimEnd: "#8F4A22",
      innerStroke: "#F7D9BD",
      sheen: "rgba(255, 244, 232, 0.34)",
      textColor: "#FFF7ED",
      badgeBg: "#FDE8D7",
      badgeText: "#8A4218",
    },
    silver: {
      fillStart: "#F1F5F9",
      fillMid: "#CBD5E1",
      fillEnd: "#64748B",
      rimStart: "#FFFFFF",
      rimEnd: "#94A3B8",
      innerStroke: "#F8FAFC",
      sheen: "rgba(255, 255, 255, 0.48)",
      textColor: "#0F172A",
      badgeBg: "#E2E8F0",
      badgeText: "#334155",
    },
    gold: {
      fillStart: "#FEF08A",
      fillMid: "#EAB308",
      fillEnd: "#A16207",
      rimStart: "#FEF9C3",
      rimEnd: "#B45309",
      innerStroke: "#FEF9C3",
      sheen: "rgba(255, 251, 235, 0.46)",
      textColor: "#422006",
      badgeBg: "#FEF3C7",
      badgeText: "#92400E",
    },
    prismatic: {
      fillStart: "#67E8F9",
      fillMid: "#A78BFA",
      fillEnd: "#F472B6",
      rimStart: "#FDE047",
      rimEnd: "#38BDF8",
      innerStroke: "#FFFFFF",
      sheen: "rgba(255, 255, 255, 0.56)",
      textColor: "#FFFFFF",
      badgeBg: "#EDE9FE",
      badgeText: "#5B21B6",
    },
  },
} as const;
