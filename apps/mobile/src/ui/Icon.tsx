import MaterialCommunityIcons from "@expo/vector-icons/MaterialCommunityIcons";
import type { ComponentProps } from "react";
import type { StyleProp, TextStyle } from "react-native";
import { useColors } from "./theme";
import type { ColorToken } from "./tokens";

type Glyph = ComponentProps<typeof MaterialCommunityIcons>["name"];

const ICONS = {
  dashboard: "view-dashboard-outline",
  timeline: "clock-outline",
  plan: "calendar-check-outline",
  calendar: "calendar-month-outline",
  settings: "tune-variant",
  plus: "plus",
  minus: "minus",
  close: "close",
  check: "check",
  checkCircle: "check-circle",
  circleOutline: "checkbox-blank-circle-outline",
  chevronLeft: "chevron-left",
  chevronRight: "chevron-right",
  chevronUp: "chevron-up",
  chevronDown: "chevron-down",
  drag: "drag-vertical",
  search: "magnify",
  barcode: "barcode-scan",
  camera: "camera-outline",
  image: "image-outline",
  bolt: "lightning-bolt",
  fire: "fire",
  history: "history",
  copy: "content-copy",
  move: "arrow-right-bold-box-outline",
  bookmark: "bookmark-plus-outline",
  bookmarkCheck: "bookmark-check-outline",
  trash: "trash-can-outline",
  eyeOff: "eye-off-outline",
  dots: "dots-horizontal",
  pencil: "pencil-outline",
  sun: "white-balance-sunny",
  moon: "weather-night",
  phone: "cellphone",
  download: "download-outline",
  upload: "upload-outline",
  refresh: "refresh",
  share: "share-variant-outline",
  sparkle: "creation-outline",
  cloud: "cloud-outline",
  scale: "scale-bathroom",
  swapVertical: "swap-vertical",
  bell: "bell-outline",
  users: "account-multiple-outline",
  microphone: "microphone-outline",
  stop: "stop",
  wifiOff: "wifi-off",
  location: "map-marker-outline",
  locationOff: "map-marker-off-outline",
  externalLink: "open-in-new",
} as const satisfies Record<string, Glyph>;

export type IconName = keyof typeof ICONS;

export type IconProps = {
  name: IconName;
  size?: number;
  color?: ColorToken;
  label?: string;
  style?: StyleProp<TextStyle>;
};

export function Icon({ name, size = 20, color = "text", label, style }: IconProps) {
  const palette = useColors();
  const resolved = color === "primary" ? palette.primaryText : palette[color];
  return (
    <MaterialCommunityIcons
      name={ICONS[name]}
      size={size}
      color={resolved}
      style={style}
      allowFontScaling={false}
      accessible={!!label}
      accessibilityLabel={label}
      accessibilityRole={label ? "image" : undefined}
    />
  );
}
