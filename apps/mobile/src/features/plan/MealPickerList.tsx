import { useMemo } from "react";
import { View } from "react-native";
import { formatGrams, formatKcal, type Recipe, type WeekPlanMealSnapshot } from "@diana/contracts";
import type { FrequentMealBundle } from "@/store/foodLogEngine";
import { Badge, Tappable, Text, TextField, themedStyles, radius, space } from "@/ui";
import {
  bundleToWeekPlanMealSnapshot,
  matchesMealPickerQuery,
  recipeToWeekPlanMealSnapshot,
  STARTER_BREAKFAST_MEALS,
} from "./weekPlanUiHelpers";

export type MealPickerListProps = {
  frequentBundles: readonly FrequentMealBundle[];
  recipes: readonly Recipe[];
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
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
    paddingVertical: space.xs,
    paddingHorizontal: space.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.surface,
  },
  rowInfo: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
}));

export function MealPickerList({
  frequentBundles,
  recipes,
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
          {filteredFrequent.slice(0, maxPerSection).map((meal) => (
            <Tappable
              key={`freq-${meal.id}`}
              label={`${actionLabelPrefix} ${meal.title}`}
              onPress={() => onSelectMeal(meal)}
              style={st.row}
            >
              <View style={st.rowInfo}>
                <Text variant="smallStrong" numberOfLines={2}>
                  {meal.title}
                </Text>
                <Text variant="caption" color="textMuted" tabular>
                  {formatKcal(meal.baseKcal)} kcal · P {formatGrams(meal.baseProtein)}g
                </Text>
              </View>
              <Badge label={meal.sourceKind === "saved-meal" ? "Saved" : "Frequent"} tone="primary" />
            </Tappable>
          ))}
        </View>
      ) : null}

      {filteredRecipes.length > 0 ? (
        <View style={st.section}>
          <Text variant="caption" color="textMuted">
            RECIPES
          </Text>
          {filteredRecipes.slice(0, maxPerSection).map((meal) => (
            <Tappable
              key={`rec-${meal.id}`}
              label={`${actionLabelPrefix} recipe ${meal.title}`}
              onPress={() => onSelectMeal(meal)}
              style={st.row}
            >
              <View style={st.rowInfo}>
                <Text variant="smallStrong" numberOfLines={2}>
                  {meal.title}
                </Text>
                <Text variant="caption" color="textMuted" tabular>
                  {formatKcal(meal.baseKcal)} kcal · P {formatGrams(meal.baseProtein)}g
                </Text>
              </View>
              <Badge label="Recipe" tone="warning" />
            </Tappable>
          ))}
        </View>
      ) : null}

      {filteredStarters.length > 0 ? (
        <View style={st.section}>
          <Text variant="caption" color="textMuted">
            STARTER MEALS
          </Text>
          {filteredStarters.map((meal) => (
            <Tappable
              key={`starter-${meal.id}`}
              label={`${actionLabelPrefix} starter ${meal.title}`}
              onPress={() => onSelectMeal(meal)}
              style={st.row}
            >
              <View style={st.rowInfo}>
                <Text variant="smallStrong" numberOfLines={2}>
                  {meal.title}
                </Text>
                <Text variant="caption" color="textMuted" tabular>
                  {formatKcal(meal.baseKcal)} kcal · P {formatGrams(meal.baseProtein)}g
                </Text>
              </View>
              <Badge label="Starter" tone="success" />
            </Tappable>
          ))}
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
