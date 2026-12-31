import { useState } from "react";
import { ScrollView, View } from "react-native";
import { router } from "expo-router";
import {
  explainMealInsights,
  formatGrams,
  formatHour,
  formatKcal,
  getNutriScorePillarHint,
  type DailyGlycemicSummary,
  type Hour,
  type MealGlycemicSummary,
  type MealHealthSummary,
  type MealNutriScoreResult,
  type NutriScorePillar,
  type OptionalNutriScoreNutrient,
} from "@diana/contracts";
import { Badge, Button, Card, Sheet, Text, radius, space, themedStyles, useColors } from "@/ui";
import { CompactHealthStrip, HealthSegmentedTabs, type HealthTabKey } from "./CompactHealthTabs";
import { formatGlycemicLoad } from "./glycemicHelpers";
import { GlycemicPill } from "./GlycemicPill";
import { buildCompactHealthSignals } from "./healthHelpers";
import { HealthInsightsSection } from "./HealthInsightsSection";
import { MealHealthPill } from "./MealHealthPill";
import { resolveMealInsightsViewState } from "./mealInsightsHelpers";
import { NutriScoreBadge } from "./NutriScoreBadge";

export type DailyGlycemicMealRow = {
  key: string;
  title: string;
  hour: Hour;
  availableCarbs: number;
  summary: MealGlycemicSummary | null;
};

export type MealInsightsMacroSummary = {
  kcal: number;
  protein: number;
  fat: number;
  carbs: number;
  fiber?: number;
};

export type MealInsightsData =
  | {
      mode: "meal";
      title: string;
      macros?: MealInsightsMacroSummary;
      nutriScore?: MealNutriScoreResult | null;
      glycemic?: MealGlycemicSummary | null;
      healthSummary?: MealHealthSummary | null;
      initialTab?: HealthTabKey;
    }
  | {
      mode: "daily";
      title: string;
      macros?: MealInsightsMacroSummary;
      nutriScore?: MealNutriScoreResult | null;
      glycemic?: DailyGlycemicSummary | null;
      meals?: readonly DailyGlycemicMealRow[];
    };

export type MealInsightsSheetProps = {
  visible: boolean;
  data: MealInsightsData | null;
  onClose: () => void;
  onBeforeNavigate?: () => void;
};

const NUTRIENT_LABELS: Record<OptionalNutriScoreNutrient, string> = {
  fiber: "fiber",
  sugars: "sugars",
  saturatedFat: "saturated fat",
  salt: "salt",
};

function systemDisplayLabel(system: MealNutriScoreResult["system"]): string {
  switch (system) {
    case "satiety":
      return "Satiety / Macro-NRF";
    case "nutriscore-2023":
      return "Nutri-Score 2023 (EU)";
  }
}

function formatScoreSummary(result: MealNutriScoreResult): string {
  switch (result.system) {
    case "satiety":
      return `${result.score} / ${result.maxScore}`;
    case "nutriscore-2023":
      return `Score ${result.score}`;
  }
}

function formatEstimatedNote(result: MealNutriScoreResult): string {
  const missing = result.missingNutrients.map((n) => NUTRIENT_LABELS[n]);
  const list = missing.length > 0 ? missing.join(", ") : "optional nutrients";
  const fiberUnknown = result.pillars.some((pillar) => pillar.key === "fiber" && pillar.valueLabel === "Unknown");
  if (result.system === "satiety" && fiberUnknown) {
    return `Nutrition score estimated — missing ${list} on logged items (grade capped at B).`;
  }
  return `Nutrition score estimated — missing ${list} on logged items.`;
}

function formatPillarPoints(pillar: NutriScorePillar, system: MealNutriScoreResult["system"]): string {
  if (system === "nutriscore-2023") {
    const sign = pillar.polarity === "negative" ? "+" : "-";
    return pillar.points === 0 ? `0 / ${pillar.maxPoints}` : `${sign}${pillar.points} / ${pillar.maxPoints}`;
  }
  return `${pillar.points} / ${pillar.maxPoints}`;
}

function formatCoverageNote(carbCoveragePct: number, isEstimated: boolean, hasUnknownItem: boolean): string {
  if (carbCoveragePct < 100 && isEstimated) {
    return `${carbCoveragePct}% carb coverage — some foods lacked GI data. Values prefixed with ~ are estimated from food category & macros.`;
  }
  if (carbCoveragePct < 100) {
    return `${carbCoveragePct}% carb coverage — some carb-containing foods lacked GI data.`;
  }
  if (hasUnknownItem) {
    return "Some calorie-only or unannotated items had unknown GI · Values prefixed with ~ are estimated.";
  }
  if (isEstimated) {
    return "100% carb coverage · Values prefixed with ~ are estimated from food category & macros.";
  }
  return "100% carb coverage from curated or custom GI values.";
}

function buildSubtitle(data: MealInsightsData, showGlycemic: boolean): string | undefined {
  const parts: string[] = [];
  if (data.macros) {
    const fiberSuffix =
      data.macros.fiber !== undefined && data.macros.fiber > 0 ? ` · Fi ${formatGrams(data.macros.fiber)}g` : "";
    parts.push(
      `${formatKcal(data.macros.kcal)} kcal · P ${formatGrams(data.macros.protein)}g · F ${formatGrams(data.macros.fat)}g · C ${formatGrams(data.macros.carbs)}g${fiberSuffix}`,
    );
  }
  if (showGlycemic && data.glycemic) {
    parts.push(`${formatGrams(data.glycemic.totalAvailableCarbs)}g avail. carbs`);
  }
  return parts.length > 0 ? parts.join(" · ") : undefined;
}

const useSt = themedStyles((c) => ({
  pinnedTop: {
    paddingHorizontal: space.lg,
    paddingTop: space.md,
    paddingBottom: space.sm,
    gap: space.sm,
    flexShrink: 0,
  },
  scroll: {
    flexShrink: 1,
    minHeight: 0,
  },
  scrollContent: {
    paddingHorizontal: space.lg,
    paddingTop: space.xs,
    paddingBottom: space.lg,
    gap: space.md,
  },
  heroCard: {
    gap: space.xs,
  },
  heroTopRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
  },
  heroNutriRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    flex: 1,
    minWidth: 0,
  },
  heroNutriText: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  heroGlycemicPills: {
    alignItems: "flex-end",
    gap: 4,
    flexShrink: 0,
  },
  heroGlycemicInlineRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    flexWrap: "wrap",
    gap: space.xs,
  },
  heroGlycemicInlinePills: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: space.xs,
  },
  heroDailyRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.md,
  },
  heroDailyLeft: {
    gap: 2,
  },
  heroHealthOnlyRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
  },
  section: {
    gap: space.sm,
  },
  whyCard: {
    gap: space.sm,
  },
  driverGroup: {
    gap: 6,
    paddingTop: space.xs,
    borderTopWidth: 1,
    borderTopColor: c.border,
  },
  driverRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: space.xs,
  },
  driverText: {
    flex: 1,
  },
  pillarsList: {
    gap: space.sm,
  },
  pillarCard: {
    gap: 6,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.md,
    backgroundColor: c.surfaceMuted,
    borderWidth: 1,
    borderColor: c.border,
  },
  pillarTop: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: space.sm,
  },
  pillarInfo: {
    flex: 1,
    gap: 2,
  },
  pointsPill: {
    paddingHorizontal: space.sm,
    paddingVertical: 2,
    borderRadius: radius.pill,
  },
  barTrack: {
    height: 6,
    borderRadius: radius.pill,
    backgroundColor: c.border,
    overflow: "hidden",
  },
  barFill: {
    height: "100%",
    borderRadius: radius.pill,
  },
  glInfoCard: {
    gap: space.xs,
  },
  subListSection: {
    gap: space.xs,
  },
  itemCard: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.md,
    backgroundColor: c.surfaceMuted,
    borderWidth: 1,
    borderColor: c.border,
  },
  itemInfo: {
    flex: 1,
    gap: 2,
  },
  itemPills: {
    alignItems: "flex-end",
    gap: 4,
  },
  noteBoxWarning: {
    gap: 4,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.md,
    backgroundColor: c.warningBg,
    borderWidth: 1,
    borderColor: c.warning,
  },
  noteBoxMuted: {
    gap: 4,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.md,
    backgroundColor: c.surfaceMuted,
    borderWidth: 1,
    borderColor: c.border,
  },
}));

export function MealInsightsSheet({ visible, data, onClose, onBeforeNavigate }: MealInsightsSheetProps) {
  if (!visible || !data) return null;
  return <MealInsightsSheetContent data={data} onClose={onClose} onBeforeNavigate={onBeforeNavigate} />;
}

function MealInsightsSheetContent({
  data,
  onClose,
  onBeforeNavigate,
}: {
  data: MealInsightsData;
  onClose: () => void;
  onBeforeNavigate?: () => void;
}) {
  const st = useSt();
  const c = useColors();

  const nutriScore = data.nutriScore ?? null;
  const rawGlycemic = data.glycemic ?? null;
  const healthSummary = data.mode === "meal" ? (data.healthSummary ?? null) : null;
  // Hide glycemic section on 0-carb meals/days when Nutri-Score is present
  const hideZeroCarbGlycemic = nutriScore !== null && rawGlycemic !== null && rawGlycemic.totalAvailableCarbs <= 0;
  const activeGlycemic = hideZeroCarbGlycemic ? null : rawGlycemic;
  const mealGlycemic = data.mode === "meal" && !hideZeroCarbGlycemic ? (data.glycemic ?? null) : null;
  const dailyGlycemic = data.mode === "daily" && !hideZeroCarbGlycemic ? (data.glycemic ?? null) : null;
  const hasNutritionOrGlycemic = nutriScore !== null || activeGlycemic !== null;
  const requestedTab = data.mode === "meal" ? data.initialTab : undefined;

  const [tabOverride, setTabOverride] = useState<{ data: MealInsightsData; tab: HealthTabKey } | null>(null);
  const activeTab = tabOverride !== null && tabOverride.data === data ? tabOverride.tab : (requestedTab ?? "primary");
  const handleSelectTab = (tab: HealthTabKey) => {
    setTabOverride({ data, tab });
  };

  const viewState = resolveMealInsightsViewState({
    hasNutritionOrGlycemic,
    hasHealthSummary: healthSummary !== null,
    activeTab,
  });
  const compactHealth = healthSummary !== null ? buildCompactHealthSignals(healthSummary) : null;

  const mealGlycemicPills = mealGlycemic ? (
    <>
      <GlycemicPill
        kind="gi"
        value={mealGlycemic.mealGI}
        band={mealGlycemic.giBand}
        isEstimated={mealGlycemic.isEstimated}
        showBandLabel
        size="sm"
      />
      <GlycemicPill
        kind="gl"
        value={mealGlycemic.mealGL}
        band={mealGlycemic.glBand}
        isEstimated={mealGlycemic.isEstimated}
        showBandLabel
        size="sm"
      />
    </>
  ) : null;

  const explanation = hasNutritionOrGlycemic
    ? explainMealInsights({
        mode: data.mode,
        nutriScore,
        mealGlycemic,
        dailyGlycemic,
      })
    : null;

  const handleOpenSettings = () => {
    onClose();
    onBeforeNavigate?.();
    router.push("/settings/food-database");
  };

  const handleOpenHealthSettings = () => {
    onClose();
    onBeforeNavigate?.();
    router.push("/settings/health-profiles");
  };

  const isHighGradeWatchOuts = nutriScore !== null && (nutriScore.grade === "A" || nutriScore.grade === "B");
  const negativesHeading = isHighGradeWatchOuts ? "↓ WATCH-OUTS" : "↓ WHAT PULLS IT DOWN";

  const hasUnknownItem =
    data.mode === "meal"
      ? (mealGlycemic?.items.some((item) => item.gi === null) ?? false)
      : (data.meals?.some((meal) => meal.summary === null) ?? false);

  const dataNotes: string[] = [];
  if (nutriScore?.isEstimated) {
    dataNotes.push(formatEstimatedNote(nutriScore));
  }
  if (activeGlycemic) {
    dataNotes.push(formatCoverageNote(activeGlycemic.carbCoveragePct, activeGlycemic.isEstimated, hasUnknownItem));
  }

  const hasWarningNote =
    Boolean(nutriScore?.isEstimated) ||
    Boolean(activeGlycemic && (activeGlycemic.isEstimated || activeGlycemic.carbCoveragePct < 100 || hasUnknownItem));

  return (
    <Sheet
      visible
      variant="bottom"
      onClose={onClose}
      title={data.title}
      subtitle={buildSubtitle(data, activeGlycemic !== null)}
      footer={
        viewState.effectiveTab === "health" ? (
          <Button
            title="Health & Allergies settings"
            icon="checkCircle"
            variant="secondary"
            fullWidth
            onPress={handleOpenHealthSettings}
          />
        ) : (
          <Button
            title="Nutrition & GI settings"
            icon="settings"
            variant="secondary"
            fullWidth
            onPress={handleOpenSettings}
          />
        )
      }
    >
      <View style={st.pinnedTop}>
        <Card tone="muted" style={st.heroCard}>
          {nutriScore ? (
            <View style={st.heroTopRow}>
              <View style={st.heroNutriRow}>
                <NutriScoreBadge grade={nutriScore.grade} isEstimated={nutriScore.isEstimated} size="md" />
                <View style={st.heroNutriText}>
                  <Text variant="caption" color="textMuted" numberOfLines={1}>
                    {systemDisplayLabel(nutriScore.system)}
                  </Text>
                  <Text variant="h3" tabular numberOfLines={1}>
                    {formatScoreSummary(nutriScore)}
                  </Text>
                  {nutriScore.system === "nutriscore-2023" ? (
                    <Text variant="caption" color="textMuted" numberOfLines={1}>
                      Lower is better
                    </Text>
                  ) : null}
                </View>
              </View>

              {mealGlycemicPills ? (
                <View style={st.heroGlycemicPills}>{mealGlycemicPills}</View>
              ) : dailyGlycemic ? (
                <View style={st.heroGlycemicPills}>
                  <Text variant="caption" color="textMuted">
                    DAILY GL
                  </Text>
                  <GlycemicPill
                    kind="gl"
                    value={dailyGlycemic.dailyGL}
                    band={dailyGlycemic.glBand}
                    isEstimated={dailyGlycemic.isEstimated}
                    showBandLabel
                    size="sm"
                  />
                </View>
              ) : null}
            </View>
          ) : mealGlycemicPills ? (
            <View style={st.heroGlycemicInlineRow}>
              <Text variant="caption" color="textMuted">
                MEAL GI &amp; GL
              </Text>
              <View style={st.heroGlycemicInlinePills}>{mealGlycemicPills}</View>
            </View>
          ) : dailyGlycemic ? (
            <View style={st.heroDailyRow}>
              <View style={st.heroDailyLeft}>
                <Text variant="caption" color="textMuted">
                  DAILY GL
                </Text>
                <Text variant="h3" tabular>
                  {dailyGlycemic.isEstimated ? "~" : ""}
                  {formatGlycemicLoad(dailyGlycemic.dailyGL)}
                </Text>
              </View>
              <GlycemicPill
                kind="gl"
                value={dailyGlycemic.dailyGL}
                band={dailyGlycemic.glBand}
                isEstimated={dailyGlycemic.isEstimated}
                showBandLabel
                size="md"
              />
            </View>
          ) : healthSummary ? (
            <View style={st.heroHealthOnlyRow}>
              <Text variant="smallStrong" color="textMuted">
                Health &amp; Allergies
              </Text>
              <MealHealthPill badge={healthSummary.badge} />
            </View>
          ) : null}

          {compactHealth !== null ? (
            <CompactHealthStrip
              chips={compactHealth.chips}
              onPressHealth={viewState.showTabs ? () => handleSelectTab("health") : undefined}
            />
          ) : null}
        </Card>

        {viewState.showTabs ? (
          <HealthSegmentedTabs
            primaryLabel="Nutrition & GI"
            activeTab={viewState.effectiveTab}
            onSelectTab={handleSelectTab}
            attentionCount={compactHealth?.attentionCount ?? 0}
            hasDanger={compactHealth?.hasDanger ?? false}
          />
        ) : null}
      </View>

      <ScrollView key={viewState.effectiveTab} style={st.scroll} contentContainerStyle={st.scrollContent}>
        {viewState.effectiveTab === "health" && healthSummary ? (
          <HealthInsightsSection summary={healthSummary} hideHeader />
        ) : (
          <>
            {explanation ? (
              <View style={st.section}>
                <Text variant="smallStrong" color="textMuted">
                  WHY THIS SCORE
                </Text>
                <Card style={st.whyCard}>
                  <Text variant="body">{explanation.headline}</Text>

                  {explanation.positives.length > 0 ? (
                    <View style={st.driverGroup}>
                      <Text variant="caption" color="success">
                        ↑ WHAT HELPS
                      </Text>
                      {explanation.positives.map((driver) => (
                        <View key={driver.key} style={st.driverRow}>
                          <Text variant="smallStrong" color="success">
                            •
                          </Text>
                          <Text variant="small" color="textMuted" style={st.driverText}>
                            <Text variant="smallStrong" color="text">
                              {driver.title}
                            </Text>
                            {" — "}
                            {driver.detail}
                          </Text>
                        </View>
                      ))}
                    </View>
                  ) : null}

                  {explanation.negatives.length > 0 ? (
                    <View style={st.driverGroup}>
                      <Text variant="caption" color={isHighGradeWatchOuts ? "warning" : "danger"}>
                        {negativesHeading}
                      </Text>
                      {explanation.negatives.map((driver) => (
                        <View key={driver.key} style={st.driverRow}>
                          <Text variant="smallStrong" color={isHighGradeWatchOuts ? "warning" : "danger"}>
                            •
                          </Text>
                          <Text variant="small" color="textMuted" style={st.driverText}>
                            <Text variant="smallStrong" color="text">
                              {driver.title}
                            </Text>
                            {" — "}
                            {driver.detail}
                          </Text>
                        </View>
                      ))}
                    </View>
                  ) : null}
                </Card>
              </View>
            ) : null}

            {nutriScore ? (
              <View style={st.section}>
                <Text variant="smallStrong" color="textMuted">
                  NUTRITION SCORE BREAKDOWN
                </Text>
                <View style={st.pillarsList}>
                  {nutriScore.pillars.map((pillar) => {
                    const ratio =
                      pillar.maxPoints > 0
                        ? Math.max(0, Math.min(1, Math.max(0, pillar.points) / pillar.maxPoints))
                        : 0;
                    const isNegative = pillar.polarity === "negative" || pillar.points < 0;
                    const fillColor = isNegative ? (pillar.points !== 0 ? c.danger : c.borderStrong) : c.primary;
                    const pillBg =
                      pillar.points === 0
                        ? c.surface
                        : isNegative
                          ? c.dangerBg
                          : pillar.polarity === "positive"
                            ? c.successBg
                            : c.primarySoft;
                    const pillTextColor =
                      pillar.points === 0
                        ? "textMuted"
                        : isNegative
                          ? "danger"
                          : pillar.polarity === "positive"
                            ? "success"
                            : "primary";

                    return (
                      <View key={pillar.key} style={st.pillarCard}>
                        <View style={st.pillarTop}>
                          <View style={st.pillarInfo}>
                            <Text variant="bodyStrong">{pillar.label}</Text>
                            <Text variant="caption" color="textMuted" tabular>
                              {pillar.valueLabel} · {getNutriScorePillarHint(pillar, nutriScore.system)}
                            </Text>
                          </View>
                          <View style={[st.pointsPill, { backgroundColor: pillBg }]}>
                            <Text variant="caption" color={pillTextColor} tabular>
                              {formatPillarPoints(pillar, nutriScore.system)}
                            </Text>
                          </View>
                        </View>
                        <View style={st.barTrack}>
                          <View
                            style={[st.barFill, { width: `${Math.round(ratio * 100)}%`, backgroundColor: fillColor }]}
                          />
                        </View>
                      </View>
                    );
                  })}
                </View>
              </View>
            ) : null}

            {activeGlycemic ? (
              <View style={st.section}>
                <Text variant="smallStrong" color="textMuted">
                  GLYCEMIC IMPACT
                </Text>

                {explanation?.glImpactNote ? (
                  <Card tone="muted" style={st.glInfoCard}>
                    <Text variant="small">{explanation.glImpactNote}</Text>
                    {explanation.giGlPrimer ? (
                      <Text variant="caption" color="textMuted">
                        {explanation.giGlPrimer}
                      </Text>
                    ) : null}
                    {explanation.glScaleLabel ? (
                      <Text variant="caption" color="textMuted" tabular>
                        {explanation.glScaleLabel}
                      </Text>
                    ) : null}
                  </Card>
                ) : null}

                {mealGlycemic ? (
                  <View style={st.subListSection}>
                    <Text variant="caption" color="textMuted">
                      ITEM CONTRIBUTIONS
                    </Text>
                    {[...mealGlycemic.items]
                      .sort((a, b) => b.carbSharePct - a.carbSharePct || b.availableCarbs - a.availableCarbs)
                      .map((item, index) => (
                        <View key={`${item.name}-${index}`} style={st.itemCard}>
                          <View style={st.itemInfo}>
                            <Text variant="bodyStrong" numberOfLines={1}>
                              {item.name}
                            </Text>
                            <Text variant="caption" color="textMuted" tabular>
                              {formatGrams(item.totalGrams)}g · {formatGrams(item.availableCarbs)}g avail. carbs ·{" "}
                              {item.carbSharePct}% share
                            </Text>
                          </View>
                          <View style={st.itemPills}>
                            {item.gi !== null && item.giBand !== null ? (
                              <GlycemicPill
                                kind="gi"
                                value={item.gi}
                                band={item.giBand}
                                isEstimated={item.isEstimated}
                                size="sm"
                              />
                            ) : (
                              <Badge label="GI unknown" tone="neutral" />
                            )}
                            {item.gl !== null ? (
                              <Text variant="caption" color="textMuted" tabular>
                                GL {formatGlycemicLoad(item.gl)}
                              </Text>
                            ) : null}
                          </View>
                        </View>
                      ))}
                  </View>
                ) : data.mode === "daily" && data.meals && data.meals.length > 0 ? (
                  <View style={st.subListSection}>
                    <Text variant="caption" color="textMuted">
                      MEAL BREAKDOWN
                    </Text>
                    {data.meals.map((meal) => (
                      <View key={meal.key} style={st.itemCard}>
                        <View style={st.itemInfo}>
                          <Text variant="bodyStrong" numberOfLines={1}>
                            {meal.title}
                          </Text>
                          <Text variant="caption" color="textMuted" tabular>
                            {formatHour(meal.hour)} ·{" "}
                            {formatGrams(meal.summary ? meal.summary.totalAvailableCarbs : meal.availableCarbs)}g avail.
                            carbs
                          </Text>
                        </View>
                        <View style={st.itemPills}>
                          {meal.summary ? (
                            <>
                              <GlycemicPill
                                kind="gl"
                                value={meal.summary.mealGL}
                                band={meal.summary.glBand}
                                isEstimated={meal.summary.isEstimated}
                                showBandLabel
                                size="sm"
                              />
                              <Text variant="caption" color="textMuted" tabular>
                                {meal.summary.isEstimated ? "~" : ""}GI {meal.summary.mealGI}
                              </Text>
                            </>
                          ) : (
                            <Badge label="GI unknown" tone="neutral" />
                          )}
                        </View>
                      </View>
                    ))}
                  </View>
                ) : null}
              </View>
            ) : null}

            {dataNotes.length > 0 ? (
              <View style={st.section}>
                <Text variant="smallStrong" color="textMuted">
                  DATA NOTES
                </Text>
                <View style={hasWarningNote ? st.noteBoxWarning : st.noteBoxMuted}>
                  {dataNotes.map((note, idx) => (
                    <Text key={idx} variant="small" color={hasWarningNote ? "warning" : "textMuted"}>
                      • {note}
                    </Text>
                  ))}
                </View>
              </View>
            ) : null}
          </>
        )}
      </ScrollView>
    </Sheet>
  );
}
