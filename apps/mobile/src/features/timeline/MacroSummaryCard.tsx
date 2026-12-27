import { View } from "react-native";
import {
  formatGrams,
  formatKcal,
  resolveFiberTarget,
  type DailyGlycemicSummary,
  type DailyTargets,
  type Macros,
  type MealNutriScoreResult,
} from "@diana/contracts";
import { GlycemicPill } from "@/features/shared/GlycemicPill";
import { NutriScoreBadge } from "@/features/shared/NutriScoreBadge";
import { Card, Tappable, Text, themedStyles, useColors, radius, space, type ColorToken } from "@/ui";

const useSt = themedStyles((c) => ({
  card: {
    gap: space.sm,
    paddingVertical: space.sm + 2,
    paddingHorizontal: space.lg,
  },
  compactCard: {
    gap: 6,
    paddingVertical: space.xs + 2,
    paddingHorizontal: space.md,
  },
  compactRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
  },
  compactLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    flexShrink: 1,
  },
  compactMacros: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
  },
  trackBase: {
    borderRadius: radius.pill,
    backgroundColor: c.surfaceMuted,
    overflow: "hidden",
    position: "relative",
  },
  compactTrack: {
    height: 4,
  },
  topRow: {
    flexDirection: "row",
    alignItems: "flex-end",
    justifyContent: "space-between",
    gap: space.md,
  },
  consumedHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
    flexWrap: "wrap",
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
    gap: space.sm,
  },
  macroCol: {
    flex: 1,
    gap: 4,
  },
  macroHeader: {
    gap: 1,
  },
  miniTrack: {
    height: 5,
  },
}));

function clampRatio(value: number, target: number): number {
  if (target <= 0) return 0;
  return Math.max(0, Math.min(1, value / target));
}

function MacroColumn({
  label,
  value,
  plannedValue = 0,
  target,
  colorToken,
}: {
  label: string;
  value: number;
  plannedValue?: number;
  target: number;
  colorToken: ColorToken;
}) {
  const st = useSt();
  const c = useColors();
  const pct = clampRatio(value, target) * 100;
  const combinedPct = clampRatio(value + plannedValue, target) * 100;

  return (
    <View style={st.macroCol}>
      <View style={st.macroHeader}>
        <Text variant="caption" color={colorToken} numberOfLines={1}>
          {label}
        </Text>
        <Text variant="caption" color="textMuted" numberOfLines={1} tabular>
          {formatGrams(value)}/{target}g
        </Text>
      </View>
      <View style={[st.trackBase, st.miniTrack]}>
        {plannedValue > 0 ? (
          <View style={[st.plannedFill, { width: `${combinedPct}%`, backgroundColor: c[colorToken] }]} />
        ) : null}
        <View style={[st.fill, { width: `${pct}%`, backgroundColor: c[colorToken] }]} />
      </View>
    </View>
  );
}

export function MacroSummaryCard({
  totals,
  planned,
  targets,
  dynamicTargetKcal,
  nutriScore,
  onNutriScorePress,
  dailyGlycemic,
  onPressDailyGlycemic,
  compact = false,
  onPress,
}: {
  totals: Macros;
  planned?: Macros;
  targets: DailyTargets;
  dynamicTargetKcal?: number | null;
  nutriScore?: MealNutriScoreResult | null;
  onNutriScorePress?: () => void;
  dailyGlycemic?: DailyGlycemicSummary | null;
  onPressDailyGlycemic?: () => void;
  compact?: boolean;
  onPress?: () => void;
}) {
  const st = useSt();
  const c = useColors();
  const fiberTarget = resolveFiberTarget(targets);
  const safeTargetKcal = Number.isFinite(targets.kcal) && targets.kcal > 0 ? targets.kcal : 0;
  const safeDynamicTarget =
    typeof dynamicTargetKcal === "number" && Number.isFinite(dynamicTargetKcal) && dynamicTargetKcal > 0
      ? dynamicTargetKcal
      : 0;
  const plannedKcal = planned?.kcal ?? 0;
  const committedKcal = totals.kcal + plannedKcal;
  const diff = safeTargetKcal - committedKcal;
  const over = safeTargetKcal > 0 && diff < 0;
  const calmThresholdKcal = Math.max(safeTargetKcal * 1.05, safeDynamicTarget);
  const committedHardOver = over && committedKcal > calmThresholdKcal;
  const eatenOver = safeTargetKcal > 0 && totals.kcal > safeTargetKcal;
  const eatenHardOver = eatenOver && totals.kcal > calmThresholdKcal;
  const pct = clampRatio(totals.kcal, safeTargetKcal) * 100;
  const combinedPct = clampRatio(committedKcal, safeTargetKcal) * 100;
  const barColor =
    eatenHardOver || (pct >= 100 && committedHardOver)
      ? c.danger
      : eatenOver || (pct >= 100 && over)
        ? c.warning
        : c.primary;
  const overTone: ColorToken = committedHardOver ? "danger" : over ? "warning" : "primary";
  const overLabel = !over
    ? "REMAINING"
    : committedHardOver
      ? "OVER TARGET"
      : safeDynamicTarget > 0 && committedKcal > safeTargetKcal * 1.05 && committedKcal <= safeDynamicTarget
        ? "UNDER DYN. TARGET"
        : "NEAR TARGET";

  const calorieBar = (
    <View style={[st.trackBase, compact ? st.compactTrack : st.track]}>
      {plannedKcal > 0 ? (
        <View
          style={[
            st.plannedFill,
            { width: `${combinedPct}%`, backgroundColor: committedHardOver ? c.danger : c.warning },
          ]}
        />
      ) : null}
      <View style={[st.fill, { width: `${pct}%`, backgroundColor: barColor }]} />
    </View>
  );

  if (compact) {
    const compactBody = (
      <Card style={st.compactCard}>
        <View style={st.compactRow}>
          <View style={st.compactLeft}>
            {nutriScore ? (
              <NutriScoreBadge
                grade={nutriScore.grade}
                isEstimated={nutriScore.isEstimated}
                size="sm"
                onPress={onNutriScorePress}
                accessibilityLabel={`Day Nutri-Score ${nutriScore.grade}${nutriScore.isEstimated ? " (estimated)" : ""}, tap for breakdown`}
              />
            ) : null}
            <Text variant="bodyStrong" numberOfLines={1} tabular>
              {formatKcal(totals.kcal)}
            </Text>
            {plannedKcal > 0 ? (
              <Text variant="bodyStrong" color="warning" numberOfLines={1} tabular>
                +{formatKcal(plannedKcal)}
              </Text>
            ) : null}
            <Text variant="caption" color="textMuted" numberOfLines={1} tabular>
              / {formatKcal(targets.kcal)}
            </Text>
          </View>

          <View style={st.compactMacros}>
            <Text variant="caption" color="protein" numberOfLines={1} tabular>
              P{formatGrams(totals.protein)}
            </Text>
            <Text variant="caption" color="fat" numberOfLines={1} tabular>
              F{formatGrams(totals.fat)}
            </Text>
            <Text variant="caption" color="carbs" numberOfLines={1} tabular>
              C{formatGrams(totals.carbs)}
            </Text>
            <Text variant="caption" color="fiber" numberOfLines={1} tabular>
              Fi{formatGrams(totals.fiber ?? 0)}
            </Text>
          </View>

          <Text variant="smallStrong" color={overTone} numberOfLines={1} tabular>
            {over ? `+${formatKcal(Math.abs(diff))}` : `${formatKcal(diff)} left`}
          </Text>
        </View>

        {calorieBar}
      </Card>
    );

    return onPress ? (
      <Tappable label="Expand daily calories and macros summary" onPress={onPress}>
        {compactBody}
      </Tappable>
    ) : (
      compactBody
    );
  }

  const expandedBody = (
    <Card style={st.card}>
      <View style={st.topRow}>
        <View style={{ flex: 1 }}>
          <View style={st.consumedHeaderRow}>
            <Text variant="caption" color="textMuted">
              CONSUMED
            </Text>
            {nutriScore ? (
              <NutriScoreBadge
                grade={nutriScore.grade}
                isEstimated={nutriScore.isEstimated}
                size="sm"
                onPress={onNutriScorePress}
                accessibilityLabel={`Day Nutri-Score ${nutriScore.grade}${nutriScore.isEstimated ? " (estimated)" : ""}, tap for breakdown`}
              />
            ) : null}
            {dailyGlycemic ? (
              <GlycemicPill
                kind="gl"
                value={dailyGlycemic.dailyGL}
                band={dailyGlycemic.glBand}
                isEstimated={dailyGlycemic.isEstimated}
                showBandLabel
                size="sm"
                onPress={onPressDailyGlycemic}
                accessibilityLabel={`Daily Glycemic Load ${dailyGlycemic.dailyGL}${dailyGlycemic.isEstimated ? " (estimated)" : ""}, tap for breakdown`}
              />
            ) : null}
          </View>
          <View style={st.kcalBlock}>
            <Text variant="metric" tabular>
              {formatKcal(totals.kcal)}
            </Text>
            {plannedKcal > 0 ? (
              <Text variant="metric" color="warning" tabular>
                +{formatKcal(plannedKcal)}
              </Text>
            ) : null}
            <Text variant="small" color="textMuted" tabular>
              / {formatKcal(targets.kcal)} kcal
            </Text>
          </View>
        </View>

        <View style={st.remainingBlock}>
          <Text variant="caption" color="textMuted">
            {overLabel}
          </Text>
          <Text variant="metricSmall" color={overTone} numberOfLines={1} tabular>
            {over ? `+${formatKcal(Math.abs(diff))}` : formatKcal(diff)} kcal
          </Text>
        </View>
      </View>

      {calorieBar}

      <View style={st.macroRow}>
        <MacroColumn
          label="Protein"
          value={totals.protein}
          plannedValue={planned?.protein}
          target={targets.protein}
          colorToken="protein"
        />
        <MacroColumn label="Fat" value={totals.fat} plannedValue={planned?.fat} target={targets.fat} colorToken="fat" />
        <MacroColumn
          label="Carbs"
          value={totals.carbs}
          plannedValue={planned?.carbs}
          target={targets.carbs}
          colorToken="carbs"
        />
        <MacroColumn
          label="Fiber"
          value={totals.fiber ?? 0}
          plannedValue={planned?.fiber ?? 0}
          target={fiberTarget}
          colorToken="fiber"
        />
      </View>
    </Card>
  );

  return onPress ? (
    <Tappable label="Collapse daily calories and macros summary" onPress={onPress}>
      {expandedBody}
    </Tappable>
  ) : (
    expandedBody
  );
}
