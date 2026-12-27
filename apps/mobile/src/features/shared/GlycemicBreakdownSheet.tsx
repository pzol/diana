import { ScrollView, View } from "react-native";
import { router } from "expo-router";
import {
  formatGrams,
  formatHour,
  type DailyGlycemicSummary,
  type Hour,
  type MealGlycemicSummary,
} from "@diana/contracts";
import { Badge, Button, Card, Sheet, Text, radius, space, themedStyles } from "@/ui";
import { formatGlycemicLoad } from "./glycemicHelpers";
import { GlycemicPill } from "./GlycemicPill";

export type DailyGlycemicMealRow = {
  key: string;
  title: string;
  hour: Hour;
  availableCarbs: number;
  summary: MealGlycemicSummary | null;
};

export type GlycemicBreakdownData =
  | {
      mode: "meal";
      title: string;
      subtitle?: string;
      summary: MealGlycemicSummary;
    }
  | {
      mode: "daily";
      title: string;
      subtitle?: string;
      summary: DailyGlycemicSummary;
      meals: readonly DailyGlycemicMealRow[];
    };

const useSt = themedStyles((c) => ({
  scrollContent: {
    padding: space.lg,
    gap: space.md,
  },
  statRow: {
    flexDirection: "row",
    gap: space.sm,
  },
  statBox: {
    flex: 1,
    gap: space.xs,
  },
  dailySummaryHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.md,
  },
  listSection: {
    gap: space.sm,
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
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.md,
    backgroundColor: c.warningBg,
    borderWidth: 1,
    borderColor: c.warning,
  },
  noteBoxMuted: {
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.md,
    backgroundColor: c.surfaceMuted,
    borderWidth: 1,
    borderColor: c.border,
  },
}));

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

export type GlycemicBreakdownSheetProps = {
  visible: boolean;
  data: GlycemicBreakdownData | null;
  onClose: () => void;
};

export function GlycemicBreakdownSheet({ visible, data, onClose }: GlycemicBreakdownSheetProps) {
  const st = useSt();

  if (!visible || !data) return null;

  const handleOpenSettings = () => {
    onClose();
    router.push("/settings/food-database");
  };

  const defaultSubtitle = `${formatGrams(data.summary.totalAvailableCarbs)}g available carbs`;
  const hasUnknownItem =
    data.mode === "meal"
      ? data.summary.items.some((item) => item.gi === null)
      : data.meals.some((meal) => meal.summary === null);
  const hasEstimatedOrPartial = data.summary.isEstimated || data.summary.carbCoveragePct < 100 || hasUnknownItem;
  const coverageNote = formatCoverageNote(data.summary.carbCoveragePct, data.summary.isEstimated, hasUnknownItem);

  return (
    <Sheet
      visible={visible}
      variant="bottom"
      onClose={onClose}
      title={data.title}
      subtitle={data.subtitle ?? defaultSubtitle}
      footer={
        <Button
          title="Glycemic index settings"
          icon="settings"
          variant="secondary"
          fullWidth
          onPress={handleOpenSettings}
        />
      }
    >
      <ScrollView contentContainerStyle={st.scrollContent}>
        {data.mode === "meal" ? (
          <>
            <View style={st.statRow}>
              <Card tone="muted" style={st.statBox}>
                <Text variant="caption" color="textMuted">
                  MEAL GI
                </Text>
                <Text variant="metric" tabular>
                  {data.summary.isEstimated ? `~${data.summary.mealGI}` : `${data.summary.mealGI}`}
                </Text>
                <GlycemicPill
                  kind="gi"
                  value={data.summary.mealGI}
                  band={data.summary.giBand}
                  isEstimated={data.summary.isEstimated}
                  showBandLabel
                  size="sm"
                />
              </Card>
              <Card tone="muted" style={st.statBox}>
                <Text variant="caption" color="textMuted">
                  MEAL GL
                </Text>
                <Text variant="metric" tabular>
                  {formatGlycemicLoad(data.summary.mealGL)}
                </Text>
                <GlycemicPill
                  kind="gl"
                  value={data.summary.mealGL}
                  band={data.summary.glBand}
                  isEstimated={data.summary.isEstimated}
                  showBandLabel
                  size="sm"
                />
              </Card>
            </View>

            <View style={st.listSection}>
              <Text variant="smallStrong" color="textMuted">
                ITEM CONTRIBUTIONS
              </Text>
              {[...data.summary.items]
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
          </>
        ) : (
          <>
            <Card tone="muted" style={{ gap: space.xs }}>
              <View style={st.dailySummaryHeader}>
                <View style={{ gap: 2 }}>
                  <Text variant="caption" color="textMuted">
                    DAILY GLYCEMIC LOAD
                  </Text>
                  <Text variant="metric" tabular>
                    {data.summary.isEstimated ? "~" : ""}
                    {formatGlycemicLoad(data.summary.dailyGL)}
                  </Text>
                </View>
                <GlycemicPill
                  kind="gl"
                  value={data.summary.dailyGL}
                  band={data.summary.glBand}
                  isEstimated={data.summary.isEstimated}
                  showBandLabel
                  size="md"
                />
              </View>
              <Text variant="caption" color="textMuted" tabular>
                {formatGrams(data.summary.totalAvailableCarbs)}g available carbs · Daily GL: Low &lt; 80 · Med 80–119 ·
                High ≥ 120
              </Text>
            </Card>

            {data.meals.length > 0 ? (
              <View style={st.listSection}>
                <Text variant="smallStrong" color="textMuted">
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
          </>
        )}

        <View style={hasEstimatedOrPartial ? st.noteBoxWarning : st.noteBoxMuted}>
          <Text variant="small" color={hasEstimatedOrPartial ? "warning" : "textMuted"}>
            {coverageNote}
          </Text>
        </View>
      </ScrollView>
    </Sheet>
  );
}
