import { ScrollView, View } from "react-native";
import { formatGrams, formatHour, formatKcal } from "@diana/contracts";
import type { InferredMealCopySuggestion, PreviousDayMealOption } from "@/store/foodLogEngine";
import { Badge, Icon, Sheet, Tappable, Text, layout, radius, space, themedStyles } from "@/ui";

const useSt = themedStyles((c) => ({
  content: {
    padding: space.lg,
    gap: space.sm,
  },
  mealRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.surface,
  },
  mealRowMatched: {
    borderColor: c.primaryTint,
    backgroundColor: c.primarySoft,
  },
  mealInfo: {
    flex: 1,
    gap: 4,
  },
  mealMetaRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
    flexWrap: "wrap",
  },
  hourChip: {
    paddingHorizontal: space.sm,
    paddingVertical: 2,
    borderRadius: radius.sm,
    backgroundColor: c.surfaceMuted,
  },
  hourChipMatched: {
    backgroundColor: c.surface,
  },
  actionPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: space.sm,
    paddingVertical: 6,
    borderRadius: radius.pill,
    backgroundColor: c.primarySoft,
    borderWidth: 1,
    borderColor: c.primaryTint,
  },
  actionPillMatched: {
    backgroundColor: c.surface,
  },
  promptRow: {
    borderTopWidth: 1,
    borderTopColor: c.border,
    minHeight: layout.touch,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
  },
  promptStack: {
    borderTopWidth: 1,
    borderTopColor: c.border,
  },
  promptTopTouchRow: {
    minHeight: layout.touch,
    paddingHorizontal: space.md,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
  },
  promptOtherCue: {
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
  },
  promptBottomTouchRow: {
    minHeight: layout.touch,
    paddingHorizontal: space.md,
    paddingBottom: space.xs,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
  },
  promptTextCol: {
    flex: 1,
    gap: 2,
  },
}));

function ActionPill({
  label,
  icon,
  matched = false,
}: {
  label: string;
  icon: "copy" | "chevronDown";
  matched?: boolean;
}) {
  const st = useSt();
  return (
    <View style={[st.actionPill, matched ? st.actionPillMatched : null]}>
      {icon === "copy" ? <Icon name="copy" size={14} color="primary" /> : null}
      <Text variant="caption" color="primary">
        {label}
      </Text>
      {icon === "chevronDown" ? <Icon name="chevronDown" size={14} color="primary" /> : null}
    </View>
  );
}

export function InferredMealCopyPrompt({
  suggestion,
  onCopyMeal,
  onOpenPicker,
}: {
  suggestion: InferredMealCopySuggestion;
  onCopyMeal: (suggestion: InferredMealCopySuggestion, meal: PreviousDayMealOption) => void;
  onOpenPicker: (suggestion: InferredMealCopySuggestion) => void;
}) {
  const st = useSt();
  const directMeal =
    suggestion.matchedMeal ?? (suggestion.availableMeals.length === 1 ? (suggestion.availableMeals[0] ?? null) : null);
  const hasMultipleMeals = suggestion.availableMeals.length > 1;

  if (directMeal !== null && hasMultipleMeals) {
    return (
      <View style={st.promptStack}>
        <Tappable
          label={`Pick another meal from ${suggestion.shortSourceLabel}`}
          onPress={() => onOpenPicker(suggestion)}
          style={st.promptTopTouchRow}
        >
          <Text variant="smallStrong" color="primary" numberOfLines={1} style={{ flexShrink: 1 }}>
            {suggestion.questionLabel}
          </Text>
          <View style={st.promptOtherCue}>
            <Text variant="caption" color="textMuted">
              Other meal
            </Text>
            <Icon name="chevronDown" size={14} color="textMuted" />
          </View>
        </Tappable>
        <Tappable
          label={`${suggestion.questionLabel} ${directMeal.mealSummary}, ${formatKcal(directMeal.totals.kcal)} kcal`}
          onPress={() => onCopyMeal(suggestion, directMeal)}
          style={st.promptBottomTouchRow}
        >
          <Text variant="caption" color="textMuted" numberOfLines={1} tabular style={{ flex: 1 }}>
            {directMeal.mealSummary} · {formatKcal(directMeal.totals.kcal)} kcal
          </Text>
          <ActionPill label="Copy" icon="copy" />
        </Tappable>
      </View>
    );
  }

  if (directMeal !== null) {
    return (
      <Tappable
        label={`${suggestion.questionLabel} ${directMeal.mealSummary}, ${formatKcal(directMeal.totals.kcal)} kcal`}
        onPress={() => onCopyMeal(suggestion, directMeal)}
        style={st.promptRow}
      >
        <View style={st.promptTextCol}>
          <Text variant="smallStrong" color="primary" numberOfLines={1}>
            {suggestion.questionLabel}
          </Text>
          <Text variant="caption" color="textMuted" numberOfLines={1} tabular>
            {directMeal.mealSummary} · {formatKcal(directMeal.totals.kcal)} kcal
          </Text>
        </View>
        <ActionPill label="Copy" icon="copy" />
      </Tappable>
    );
  }

  return (
    <Tappable
      label={`${suggestion.questionLabel} Pick from ${suggestion.availableMeals.length} meals`}
      onPress={() => onOpenPicker(suggestion)}
      style={st.promptRow}
    >
      <View style={st.promptTextCol}>
        <Text variant="smallStrong" color="primary" numberOfLines={1}>
          {suggestion.questionLabel}
        </Text>
        <Text variant="caption" color="textMuted" numberOfLines={1} tabular>
          Pick from {suggestion.availableMeals.length} meals
        </Text>
      </View>
      <ActionPill label="Pick" icon="chevronDown" />
    </Tappable>
  );
}

export function CopyPreviousDayMealSheet({
  suggestion,
  onClose,
  onSelectMeal,
}: {
  suggestion: InferredMealCopySuggestion | null;
  onClose: () => void;
  onSelectMeal: (suggestion: InferredMealCopySuggestion, meal: PreviousDayMealOption) => void;
}) {
  const st = useSt();
  if (!suggestion) return null;

  const targetHourLabel = formatHour(suggestion.targetHour);

  return (
    <Sheet
      visible
      onClose={onClose}
      title={`Copy from ${suggestion.shortSourceLabel} → ${targetHourLabel}`}
      subtitle={`Tap a meal from ${suggestion.shortSourceLabel} (${suggestion.sourceDate}) to copy into ${targetHourLabel}.`}
    >
      <ScrollView contentContainerStyle={st.content}>
        {suggestion.availableMeals.map((meal) => {
          const isMatched = suggestion.matchedMeal?.sourceHour === meal.sourceHour;
          const sourceHourLabel = formatHour(meal.sourceHour);
          const itemsLabel = `${meal.itemCount} ${meal.itemCount === 1 ? "item" : "items"}`;
          return (
            <Tappable
              key={meal.sourceHour}
              label={`Copy ${meal.mealSummary} (${itemsLabel}) from ${sourceHourLabel}, ${formatKcal(meal.totals.kcal)} kcal, into ${targetHourLabel}`}
              onPress={() => {
                onSelectMeal(suggestion, meal);
                onClose();
              }}
              style={[st.mealRow, isMatched ? st.mealRowMatched : null]}
            >
              <View style={st.mealInfo}>
                <View style={st.mealMetaRow}>
                  <View style={[st.hourChip, isMatched ? st.hourChipMatched : null]}>
                    <Text variant="caption" color={isMatched ? "primary" : "textMuted"} tabular>
                      {sourceHourLabel}
                    </Text>
                  </View>
                  <Text variant="caption" color="textMuted" tabular>
                    {itemsLabel}
                  </Text>
                  {isMatched ? <Badge label="Usual match" tone="primary" /> : null}
                </View>
                <Text variant="bodyStrong" numberOfLines={1}>
                  {meal.mealSummary}
                </Text>
                <Text variant="caption" color="textMuted" numberOfLines={1} tabular>
                  {formatKcal(meal.totals.kcal)} kcal · P {formatGrams(meal.totals.protein)} · F{" "}
                  {formatGrams(meal.totals.fat)} · C {formatGrams(meal.totals.carbs)}
                </Text>
              </View>
              <ActionPill label="Copy" icon="copy" matched={isMatched} />
            </Tappable>
          );
        })}
      </ScrollView>
    </Sheet>
  );
}
