import { useId } from "react";
import { View } from "react-native";
import Svg, { Circle, Defs, G, LinearGradient, Path, Polygon, Stop } from "react-native-svg";
import type { MedalShape, MedalTier, SeasonPatinaId } from "@diana/contracts";
import { medalColors, Text } from "@/ui";
import { getMedalTierPalette } from "./medalDisplayHelpers";

export type MedalArtworkShape = MedalShape | "league-crest";

export type MedalArtworkProps = {
  shape: MedalArtworkShape;
  tier?: MedalTier | null;
  patina?: SeasonPatinaId | null;
  locked?: boolean;
  icon?: string;
  size?: number;
  isRare?: boolean;
};

// 12-lobe scalloped crest centered at (50, 50), radius ~45
const SCALLOPED_CREST_PATH =
  "M50 5 C56 5 59 10 64 11 C70 12 75 9 79 13 C84 18 82 23 85 28 C88 33 94 35 95 41 C96 47 91 51 91 57 C91 63 95 67 93 73 C91 79 85 80 81 84 C77 88 76 94 70 95 C64 96 60 92 54 93 C48 94 44 96 38 95 C32 94 31 88 27 84 C23 80 17 79 15 73 C13 67 17 63 17 57 C17 51 12 47 13 41 C14 35 20 33 23 28 C26 23 24 18 29 13 C33 9 38 12 44 11 C47 10 47 5 50 5 Z";

// Heraldic league shield crest centered at (50, 50)
const LEAGUE_CREST_PATH =
  "M50 6 L84 18 C86 19 88 21 88 24 L88 49 C88 71 71 86 52 94 C51 94.5 49 94.5 48 94 C29 86 12 71 12 49 L12 24 C12 21 14 19 16 18 L50 6 Z";

const LEAGUE_INNER_PATH = "M50 15 L77 24.5 L77 48.5 C77 65.5 64 77.5 50 84 C36 77.5 23 65.5 23 48.5 L23 24.5 L50 15 Z";

// Rounded-feel hexagon enamel pin
const HEXAGON_POINTS = "50,6 88,28 88,72 50,94 12,72 12,28";
const HEXAGON_INNER_POINTS = "50,15 80,32.5 80,67.5 50,85 20,67.5 20,32.5";

// 12-point starburst badge
const STARBURST_POINTS =
  "50,4 58,18 73,10 74,26 90,27 82,42 96,50 82,58 90,73 74,74 73,90 58,82 50,96 42,82 27,90 26,74 10,73 18,58 4,50 18,42 10,27 26,26 27,10 42,18";

export function MedalArtwork({
  shape,
  tier = "bronze",
  patina,
  locked = false,
  icon,
  size = 72,
  isRare = false,
}: MedalArtworkProps) {
  const rawId = useId();
  const uid = rawId.replace(/[^a-zA-Z0-9_-]/g, "");
  const fillGradId = `mf-${uid}`;
  const rimGradId = `mr-${uid}`;
  const sheenGradId = `ms-${uid}`;

  const palette = getMedalTierPalette(tier, patina, locked);
  const glyph = locked ? "?" : (icon ?? "✦");
  const fontSize = Math.max(10, Math.round(size * (locked ? 0.34 : 0.36)));

  return (
    <View
      style={{
        width: size,
        height: size,
        alignItems: "center",
        justifyContent: "center",
        position: "relative",
      }}
    >
      <Svg width={size} height={size} viewBox="0 0 100 100">
        <Defs>
          <LinearGradient id={fillGradId} x1="0%" y1="0%" x2="100%" y2="100%">
            <Stop offset="0%" stopColor={palette.fillStart} />
            <Stop offset="52%" stopColor={palette.fillMid} />
            <Stop offset="100%" stopColor={palette.fillEnd} />
          </LinearGradient>
          <LinearGradient id={rimGradId} x1="0%" y1="0%" x2="100%" y2="100%">
            <Stop offset="0%" stopColor={palette.rimStart} />
            <Stop offset="55%" stopColor={palette.patinaAccent} />
            <Stop offset="100%" stopColor={palette.rimEnd} />
          </LinearGradient>
          <LinearGradient id={sheenGradId} x1="0%" y1="0%" x2="100%" y2="100%">
            <Stop offset="0%" stopColor={medalColors.sheenWhite} stopOpacity={locked ? "0.1" : "0.42"} />
            <Stop offset="48%" stopColor={medalColors.sheenWhite} stopOpacity="0.06" />
            <Stop offset="100%" stopColor={medalColors.sheenWhite} stopOpacity="0" />
          </LinearGradient>
        </Defs>

        {shape === "scalloped-crest" ? (
          <G>
            <Path d={SCALLOPED_CREST_PATH} fill={`url(#${fillGradId})`} stroke={`url(#${rimGradId})`} strokeWidth={4} />
            <Circle
              cx={50}
              cy={51}
              r={31}
              fill="none"
              stroke={palette.innerStroke}
              strokeOpacity={locked ? 0.35 : 0.72}
              strokeWidth={2}
              strokeDasharray={locked ? "4 4" : undefined}
            />
            <Path d="M26 24 C40 12 64 12 76 24 C60 32 38 36 22 46 C20 38 22 29 26 24 Z" fill={`url(#${sheenGradId})`} />
          </G>
        ) : shape === "hexagon-pin" ? (
          <G>
            <Polygon
              points={HEXAGON_POINTS}
              fill={`url(#${fillGradId})`}
              stroke={`url(#${rimGradId})`}
              strokeWidth={4}
              strokeLinejoin="round"
            />
            <Polygon
              points={HEXAGON_INNER_POINTS}
              fill="none"
              stroke={palette.innerStroke}
              strokeOpacity={locked ? 0.35 : 0.78}
              strokeWidth={2}
              strokeLinejoin="round"
              strokeDasharray={locked ? "4 4" : undefined}
            />
            <Polygon points="50,10 83,29 83,44 17,56 17,29" fill={`url(#${sheenGradId})`} />
          </G>
        ) : shape === "starburst" ? (
          <G>
            <Polygon
              points={STARBURST_POINTS}
              fill={`url(#${fillGradId})`}
              stroke={`url(#${rimGradId})`}
              strokeWidth={3.2}
              strokeLinejoin="round"
            />
            <Circle
              cx={50}
              cy={50}
              r={27}
              fill={`url(#${fillGradId})`}
              stroke={palette.innerStroke}
              strokeOpacity={locked ? 0.35 : 0.85}
              strokeWidth={2.2}
            />
            <Path d="M28 36 C36 24 62 22 72 34 C58 40 40 45 26 52 Z" fill={`url(#${sheenGradId})`} />
          </G>
        ) : shape === "league-crest" ? (
          <G>
            <Path
              d={LEAGUE_CREST_PATH}
              fill={`url(#${fillGradId})`}
              stroke={`url(#${rimGradId})`}
              strokeWidth={4.5}
              strokeLinejoin="round"
            />
            <Path
              d={LEAGUE_INNER_PATH}
              fill="none"
              stroke={palette.innerStroke}
              strokeOpacity={locked ? 0.35 : 0.82}
              strokeWidth={2.2}
              strokeLinejoin="round"
            />
            <Path d="M50 10 L82 21 L82 40 L18 52 L18 21 Z" fill={`url(#${sheenGradId})`} />
          </G>
        ) : (
          // classic-coin & coin
          <G>
            <Circle
              cx={50}
              cy={50}
              r={44}
              fill={`url(#${fillGradId})`}
              stroke={`url(#${rimGradId})`}
              strokeWidth={4.5}
            />
            <Circle
              cx={50}
              cy={50}
              r={35}
              fill="none"
              stroke={palette.innerStroke}
              strokeOpacity={locked ? 0.35 : 0.78}
              strokeWidth={2}
              strokeDasharray={locked ? "4 4" : "2 3"}
            />
            <Path d="M20 34 C30 14 68 12 80 30 C64 40 38 46 18 54 C17 47 18 40 20 34 Z" fill={`url(#${sheenGradId})`} />
          </G>
        )}

        {isRare && !locked ? (
          <G>
            <Circle cx={79} cy={20} r={4} fill={medalColors.sheenWhite} fillOpacity={0.92} />
            <Circle cx={22} cy={78} r={2.8} fill={medalColors.sheenWhite} fillOpacity={0.85} />
          </G>
        ) : null}
      </Svg>

      <View
        pointerEvents="none"
        style={{
          position: "absolute",
          top: 0,
          right: 0,
          bottom: 0,
          left: 0,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <Text
          variant={locked ? "h2" : "bodyStrong"}
          allowFontScaling={false}
          style={{
            fontSize,
            lineHeight: Math.round(fontSize * 1.18),
            color: palette.textColor,
            textAlign: "center",
          }}
        >
          {glyph}
        </Text>
      </View>
    </View>
  );
}
