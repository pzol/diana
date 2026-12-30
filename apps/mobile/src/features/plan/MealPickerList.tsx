import { useMemo } from "react";
import { View } from "react-native";
import {
  formatGrams,
  formatKcal,
  type NutriScoreSystem,
  type Recipe,
  type WeekPlanMealSnapshot,
} from "@diana/contracts";
import { NutriScoreBadge } from "@/features/shared/NutriScoreBadge";
import type { FrequentMealBundle } from "@/store/foodLogEngine";
import { Badge, Tappable, Text, TextField, themedStyles, radius, space } from "@/ui";
import {
  bundleToWeekPlanMealSnapshot,
  computeMealSnapshotNutriScore,
  formatMealItemsPreview,
  matchesMealPickerQuery,
  recipeToWeekPlanMealSnapshot,
  STARTER_BREAKFAST_MEALS,
} from "./weekPlanUiHelpers";

export type MealPickerListProps = {
  frequentBundles: readonly FrequentMealBundle[];
  recipes: readonly Recipe[];
  nutriScoreSystem: NutriScoreSystem;
  query: string;
  onChangeQuery: (query: string) => void;
  onSelectMeal: (meal: WeekPlanMealSnapshot) => void;
  maxPerSection?: number;
  actionLabelPrefix?: string;
};

const useSt = themedStyles((c) => ({
  root: {
    gap: space.sm,
  },
  section: {
    gap: 6,
  },
  row: {
    gap: 6,
    paddingVertical: space.sm,
    paddingHorizontal: space.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.surface,
  },
  rowTop: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.xs,
  },
  rowTitleGroup: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  macroRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 5,
  },
}));

export function MealPickerList({
  frequentBundles,
  recipes,
  nutriScoreSystem,
  query,
  onChangeQuery,
  onSelectMeal,
  maxPerSection = 10,
  actionLabelPrefix = "Select",
}: MealPickerListProps) {
  const st = useSt();

  const frequentSnapshots = useMemo(
    () => frequentBundles.filter((b) => b.items.length > 0).map(bundleToWeekPlanMealSnapshot),
    [frequentBundles],
  );
  const recipeSnapshots = useMemo(() => recipes.map((r) => recipeToWeekPlanMealSnapshot(r, 1)), [recipes]);

  const filteredFrequent = useMemo(
    () => frequentSnapshots.filter((m) => matchesMealPickerQuery(m, query)),
    [frequentSnapshots, query],
  );
  const filteredRecipes = useMemo(
    () => recipeSnapshots.filter((m) => matchesMealPickerQuery(m, query)),
    [recipeSnapshots, query],
  );
  const filteredStarters = useMemo(
    () => STARTER_BREAKFAST_MEALS.filter((m) => matchesMealPickerQuery(m, query)),
    [query],
  );

  const hasAny = filteredFrequent.length > 0 || filteredRecipes.length > 0 || filteredStarters.length > 0;

  const renderMealRow = (
    key: string,
    meal: WeekPlanMealSnapshot,
    sourceLabel: string,
    sourceTone: "primary" | "warning" | "success",
  ) => {
    const nutriScore = computeMealSnapshotNutriScore(meal.items, nutriScoreSystem);
    const itemsPreview = formatMealItemsPreview(meal.items);
    return (
      <Tappable
        key={key}
        label={`${actionLabelPrefix} ${meal.title}`}
        onPress={() => onSelectMeal(meal)}
        style={st.row}
      >
        <View style={st.rowTop}>
          <View style={st.rowTitleGroup}>
            {nutriScore ? (
              <NutriScoreBadge grade={nutriScore.grade} isEstimated={nutriScore.isEstimated} size="sm" />
            ) : null}
            <Text variant="smallStrong" numberOfLines={2} style={{ flexShrink: 1 }}>
              {meal.title}
            </Text>
          </View>
          <Text variant="smallStrong" color="primary" tabular>
            {formatKcal(meal.baseKcal)} kcal
          </Text>
        </View>
        {itemsPreview ? (
          <Text variant="caption" color="textMuted" numberOfLines={2}>
            {itemsPreview}
          </Text>
        ) : null}
        <View style={st.macroRow}>
          <Badge label={`P ${formatGrams(meal.baseProtein)}g`} tone="protein" />
          <Badge label={`F ${formatGrams(meal.baseFat)}g`} tone="fat" />
          <Badge label={`C ${formatGrams(meal.baseCarbs)}g`} tone="carbs" />
          <Badge label={sourceLabel} tone={sourceTone} />
        </View>
      </Tappable>
    );
  };

  return (
    <View style={st.root}>
      <TextField
        value={query}
        onChangeText={onChangeQuery}
        placeholder="Search saved meals, recipes, or starters…"
        leadingIcon="search"
        clearable
      />

      {filteredFrequent.length > 0 ? (
        <View style={st.section}>
          <Text variant="caption" color="textMuted">
            FREQUENT &amp; SAVED MEALS
          </Text>
          {filteredFrequent
            .slice(0, maxPerSection)
            .map((meal) =>
              renderMealRow(
                `freq-${meal.id}`,
                meal,
                meal.sourceKind === "saved-meal" ? "Saved" : "Frequent",
                "primary",
              ),
            )}
        </View>
      ) : null}

      {filteredRecipes.length > 0 ? (
        <View style={st.section}>
          <Text variant="caption" color="textMuted">
            RECIPES
          </Text>
          {filteredRecipes
            .slice(0, maxPerSection)
            .map((meal) => renderMealRow(`rec-${meal.id}`, meal, "Recipe", "warning"))}
        </View>
      ) : null}

      {filteredStarters.length > 0 ? (
        <View style={st.section}>
          <Text variant="caption" color="textMuted">
            STARTER MEALS
          </Text>
          {filteredStarters.map((meal) => renderMealRow(`starter-${meal.id}`, meal, "Starter", "success"))}
        </View>
      ) : null}

      {!hasAny ? (
        <Text variant="small" color="textMuted">
          No meals match &ldquo;{query}&rdquo;.
        </Text>
      ) : null}
    </View>
  );
}
