import { View } from "react-native";
import {
  ALCOHOL_KCAL_PER_GRAM,
  alcoholGramsToStandardDrinks,
  formatGrams,
  formatKcal,
  resolveFiberTarget,
  roundKcal,
  roundMacro,
  type DailyGlycemicSummary,
  type DailyTargets,
  type Macros,
  type MealNutriScoreResult,
} from "@diana/contracts";
import { GlycemicPill } from "@/features/shared/GlycemicPill";
import { NutriScoreBadge } from "@/features/shared/NutriScoreBadge";
import { useFoodLog } from "@/store/foodLogStore";
import { Card, Tappable, Text, themedStyles, useColors, radius, space, type ColorToken } from "@/ui";

const useSt = themedStyles((c) => ({
  card: {
    paddingVertical: space.sm + 2,
    paddingHorizontal: space.lg,
  },
  compactCard: {
    gap: 6,
    paddingVertical: space.xs + 2,
    paddingHorizontal: space.md,
    overflow: "hidden",
  },
  compactRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  compactTapRow: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
    minWidth: 0,
  },
  compactTapInteractive: {
    paddingTop: space.xs + 2,
    paddingBottom: space.xs + 2 + 10,
    paddingRight: space.md,
    marginTop: -(space.xs + 2),
    marginBottom: -(space.xs + 2 + 10),
    marginRight: -space.md,
  },
  compactBadge: {
    zIndex: 1,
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
  headerRow: {
    flexDirection: "row",
    alignItems: "flex-end",
    justifyContent: "space-between",
    gap: space.md,
  },
  overLabel: {
    marginBottom: -4,
  },
  topRow: {
    flexDirection: "row",
    alignItems: "flex-end",
    justifyContent: "space-between",
    gap: space.md,
  },
  consumedHeaderRow: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
    flexWrap: "wrap",
  },
  kcalBlock: {
    flex: 1,
    flexDirection: "row",
    alignItems: "baseline",
    gap: space.xs,
    flexWrap: "wrap",
  },
  expandedTapBody: {
    gap: space.sm,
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
  alcoholStrip: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
    paddingHorizontal: space.sm + 2,
    paddingVertical: space.xs + 2,
    borderRadius: radius.md,
    backgroundColor: c.alcoholSoft,
  },
  alcoholLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    flexShrink: 1,
  },
  alcoholDot: {
    width: 7,
    height: 7,
    borderRadius: radius.pill,
    backgroundColor: c.alcohol,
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
  const { state: foodLogState } = useFoodLog();
  const totalAlcohol = roundMacro((totals.alcohol ?? 0) + (planned?.alcohol ?? 0));
  const showAlcoholStrip = foodLogState.showAlcohol && totalAlcohol > 0;
  const standardDrinks = alcoholGramsToStandardDrinks(totalAlcohol, foodLogState.standardDrinkGrams);
  const alcoholKcal = roundKcal(totalAlcohol * ALCOHOL_KCAL_PER_GRAM);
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
    const compactTapContent = (
      <>
        <View style={st.compactLeft}>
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
          {showAlcoholStrip ? (
            <Text variant="caption" color="alcohol" numberOfLines={1} tabular>
              Alc {totalAlcohol}g
            </Text>
          ) : null}
        </View>

        <Text variant="smallStrong" color={overTone} numberOfLines={1} tabular>
          {over ? `+${formatKcal(Math.abs(diff))}` : `${formatKcal(diff)} left`}
        </Text>
      </>
    );

    return (
      <Card style={st.compactCard}>
        <View style={st.compactRow}>
          {nutriScore ? (
            <NutriScoreBadge
              grade={nutriScore.grade}
              isEstimated={nutriScore.isEstimated}
              size="sm"
              onPress={onNutriScorePress}
              accessibilityLabel={`Day Nutri-Score ${nutriScore.grade}${nutriScore.isEstimated ? " (estimated)" : ""}, tap for breakdown`}
              style={st.compactBadge}
            />
          ) : null}

          {onPress ? (
            <Tappable
              label="Expand daily calories and macros summary"
              onPress={onPress}
              style={[st.compactTapRow, st.compactTapInteractive]}
            >
              {compactTapContent}
            </Tappable>
          ) : (
            <View style={st.compactTapRow}>{compactTapContent}</View>
          )}
        </View>

        <View pointerEvents="none">{calorieBar}</View>
      </Card>
    );
  }

  const expandedContent = (
    <>
      <View style={st.topRow}>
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

        <Text variant="metricSmall" color={overTone} numberOfLines={1} tabular>
          {over ? `+${formatKcal(Math.abs(diff))}` : formatKcal(diff)} kcal
        </Text>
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

      {showAlcoholStrip ? (
        <View style={st.alcoholStrip}>
          <View style={st.alcoholLeft}>
            <View style={st.alcoholDot} />
            <Text variant="caption" color="alcohol" numberOfLines={1} tabular>
              Alcohol {totalAlcohol} g · {standardDrinks} {standardDrinks === 1 ? "drink" : "drinks"}
            </Text>
          </View>
          <Text variant="caption" color="alcohol" numberOfLines={1} tabular>
            {formatKcal(alcoholKcal)} kcal
          </Text>
        </View>
      ) : null}
    </>
  );

  return (
    <Card style={st.card}>
      <View style={st.headerRow}>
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

        <Text variant="caption" color="textMuted" numberOfLines={1} style={st.overLabel}>
          {overLabel}
        </Text>
      </View>

      {onPress ? (
        <Tappable label="Collapse daily calories and macros summary" onPress={onPress} style={st.expandedTapBody}>
          {expandedContent}
        </Tappable>
      ) : (
        <View style={st.expandedTapBody}>{expandedContent}</View>
      )}
    </Card>
  );
}
