import { View } from "react-native";
import { formatGrams, formatKcal, type DailyTargets, type Macros } from "@diana/contracts";
import { Badge, Card, Text, themedStyles, useColors, radius, space, type ColorToken } from "@/ui";

const useSt = themedStyles((c) => ({
  card: {
    gap: space.md,
    paddingVertical: space.md,
    paddingHorizontal: space.lg,
  },
  topRow: {
    flexDirection: "row",
    alignItems: "flex-end",
    justifyContent: "space-between",
    gap: space.md,
  },
  kcalBlock: {
    flexDirection: "row",
    alignItems: "baseline",
    gap: space.xs,
    flexWrap: "wrap",
  },
  remainingBlock: {
    alignItems: "flex-end",
    gap: 2,
  },
  track: {
    height: 8,
    borderRadius: radius.pill,
    backgroundColor: c.surfaceMuted,
    overflow: "hidden",
    position: "relative",
  },
  fill: {
    height: "100%",
    borderRadius: radius.pill,
  },
  plannedFill: {
    position: "absolute",
    top: 0,
    bottom: 0,
    left: 0,
    borderRadius: radius.pill,
    opacity: 0.32,
  },
  macroRow: {
    flexDirection: "row",
    gap: space.md,
  },
  macroCol: {
    flex: 1,
    gap: 4,
  },
  macroHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "baseline",
  },
  miniTrack: {
    height: 5,
    borderRadius: radius.pill,
    backgroundColor: c.surfaceMuted,
    overflow: "hidden",
  },
}));

function clampRatio(value: number, target: number): number {
  if (target <= 0) return 0;
  return Math.max(0, Math.min(1, value / target));
}

function MacroColumn({
  label,
  value,
  target,
  colorToken,
}: {
  label: string;
  value: number;
  target: number;
  colorToken: ColorToken;
}) {
  const st = useSt();
  const c = useColors();
  const pct = clampRatio(value, target) * 100;

  return (
    <View style={st.macroCol}>
      <View style={st.macroHeader}>
        <Text variant="caption" color={colorToken}>
          {label}
        </Text>
        <Text variant="caption" color="textMuted" tabular>
          {formatGrams(value)}/{target}g
        </Text>
      </View>
      <View style={st.miniTrack}>
        <View style={[st.fill, { width: `${pct}%`, backgroundColor: c[colorToken] }]} />
      </View>
    </View>
  );
}

export function MacroSummaryCard({
  totals,
  planned,
  targets,
}: {
  totals: Macros;
  planned?: Macros;
  targets: DailyTargets;
}) {
  const st = useSt();
  const c = useColors();
  const plannedKcal = planned?.kcal ?? 0;
  const diff = targets.kcal - totals.kcal;
  const over = diff < 0;
  const pct = clampRatio(totals.kcal, targets.kcal) * 100;
  const combinedPct = clampRatio(totals.kcal + plannedKcal, targets.kcal) * 100;
  const barColor = over ? c.danger : c.primary;

  return (
    <Card style={st.card}>
      <View style={st.topRow}>
        <View style={{ flex: 1 }}>
          <Text variant="caption" color="textMuted">
            CONSUMED
          </Text>
          <View style={st.kcalBlock}>
            <Text variant="metric" tabular>
              {formatKcal(totals.kcal)}
            </Text>
            <Text variant="small" color="textMuted" tabular>
              / {formatKcal(targets.kcal)} kcal
            </Text>
          </View>
        </View>

        <View style={st.remainingBlock}>
          {plannedKcal > 0 ? <Badge label={`+${formatKcal(plannedKcal)} planned`} tone="warning" /> : null}
          <Text variant="caption" color="textMuted">
            {over ? "OVER TARGET" : "REMAINING"}
          </Text>
          <Text variant="metricSmall" color={over ? "danger" : "primary"} tabular>
            {over ? `+${formatKcal(Math.abs(diff))}` : formatKcal(diff)} kcal
          </Text>
        </View>
      </View>

      <View style={st.track}>
        {plannedKcal > 0 ? (
          <View style={[st.plannedFill, { width: `${combinedPct}%`, backgroundColor: c.warning }]} />
        ) : null}
        <View style={[st.fill, { width: `${pct}%`, backgroundColor: barColor }]} />
      </View>

      <View style={st.macroRow}>
        <MacroColumn label="Protein" value={totals.protein} target={targets.protein} colorToken="protein" />
        <MacroColumn label="Fat" value={totals.fat} target={targets.fat} colorToken="fat" />
        <MacroColumn label="Carbs" value={totals.carbs} target={targets.carbs} colorToken="carbs" />
      </View>
    </Card>
  );
}
