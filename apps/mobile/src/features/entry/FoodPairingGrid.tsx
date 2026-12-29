import { Image, View, useWindowDimensions } from "react-native";
import { formatAmountLabel, formatKcal, resolveServing, type FoodPairingSuggestion } from "@diana/contracts";
import {
  getFoodConceptFallbackVisual,
  getFoodConceptImage,
  type FoodConceptFallbackTone,
} from "@/lib/foodConceptAssets";
import { Badge, Icon, Tappable, Text, radius, space, themedStyles, type Palette } from "@/ui";

export type FoodPairingGridProps = {
  title: string;
  subtitle?: string;
  suggestions: readonly FoodPairingSuggestion[];
  stagedCountsByFoodId: ReadonlyMap<string, number>;
  onQuickAdd: (suggestion: FoodPairingSuggestion) => void;
  onInspectFood: (suggestion: FoodPairingSuggestion) => void;
};

const TWO_COLUMN_MIN_WIDTH = 560;

const useSt = themedStyles((c) => ({
  section: {
    gap: space.sm,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
  },
  grid: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "space-between",
    rowGap: space.sm,
  },
  card: {
    width: "100%",
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    padding: 6,
    paddingRight: space.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.surface,
  },
  cardTwoCol: {
    width: "48.8%",
  },
  cardStaged: {
    borderColor: c.primary,
    backgroundColor: c.primarySoft,
  },
  cardMainTap: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
  },
  tileWrap: {
    width: 68,
    height: 68,
    borderRadius: radius.sm,
    overflow: "hidden",
    backgroundColor: c.surfaceMuted,
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  tileImage: {
    width: "100%",
    height: "100%",
  },
  tileEmoji: {
    fontSize: 28,
    lineHeight: 34,
  },
  cardBody: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  reasonBadge: {
    alignSelf: "flex-start",
    marginTop: 1,
  },
  quickAddBtn: {
    minWidth: 36,
    height: 36,
    paddingHorizontal: 8,
    borderRadius: radius.pill,
    backgroundColor: c.surfaceMuted,
    borderWidth: 1,
    borderColor: c.borderStrong,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 3,
    flexShrink: 0,
  },
  quickAddBtnStaged: {
    backgroundColor: c.primary,
    borderColor: c.primary,
  },
  toneProtein: { backgroundColor: c.proteinSoft },
  toneFat: { backgroundColor: c.fatSoft },
  toneCarbs: { backgroundColor: c.carbsSoft },
  toneFiber: { backgroundColor: c.fiberSoft },
  tonePrimary: { backgroundColor: c.primarySoft },
  toneMuted: { backgroundColor: c.surfaceMuted },
}));

function fallbackToneStyle(
  tone: FoodConceptFallbackTone,
  st: ReturnType<typeof useSt>,
): { backgroundColor: Palette[keyof Palette] } {
  switch (tone) {
    case "protein":
      return st.toneProtein;
    case "fat":
      return st.toneFat;
    case "carbs":
      return st.toneCarbs;
    case "fiber":
      return st.toneFiber;
    case "primary":
      return st.tonePrimary;
    case "muted":
      return st.toneMuted;
  }
}

export function FoodPairingGrid({
  title,
  subtitle,
  suggestions,
  stagedCountsByFoodId,
  onQuickAdd,
  onInspectFood,
}: FoodPairingGridProps) {
  const st = useSt();
  const { width } = useWindowDimensions();
  const isTwoCol = width >= TWO_COLUMN_MIN_WIDTH;

  if (suggestions.length === 0) {
    return null;
  }

  return (
    <View style={st.section}>
      <View style={st.header}>
        <Text variant="smallStrong" color="textMuted" numberOfLines={1} style={{ flexShrink: 1 }}>
          {title}
        </Text>
        {subtitle ? (
          <Text variant="caption" color="textSubtle" numberOfLines={1}>
            {subtitle}
          </Text>
        ) : null}
      </View>

      <View style={st.grid}>
        {suggestions.map((suggestion) => {
          const stagedCount = stagedCountsByFoodId.get(suggestion.food.id) ?? 0;
          const img = getFoodConceptImage(suggestion.imageKey, suggestion.food.category);
          const fallback = getFoodConceptFallbackVisual(suggestion.imageKey, suggestion.food.category);
          const serving = resolveServing(suggestion.food, suggestion.servingId);
          const portionLabel = formatAmountLabel(suggestion.amount, serving.label, suggestion.totalGrams);

          return (
            <View
              key={`${suggestion.kind}-${suggestion.food.id}`}
              style={[st.card, isTwoCol ? st.cardTwoCol : null, stagedCount > 0 ? st.cardStaged : null]}
            >
              <Tappable
                label={`Configure portion for ${suggestion.food.name}, ${suggestion.kcal} calories`}
                onPress={() => onInspectFood(suggestion)}
                style={st.cardMainTap}
              >
                <View style={[st.tileWrap, !img ? fallbackToneStyle(fallback.tone, st) : null]}>
                  {img ? (
                    <Image source={img} resizeMode="cover" style={st.tileImage} />
                  ) : (
                    <Text variant="display" style={st.tileEmoji}>
                      {fallback.emoji}
                    </Text>
                  )}
                </View>

                <View style={st.cardBody}>
                  <Text variant="smallStrong" numberOfLines={1}>
                    {suggestion.food.name}
                  </Text>
                  <Text variant="caption" color="textMuted" numberOfLines={1} tabular>
                    {portionLabel} · {formatKcal(suggestion.kcal)} kcal
                  </Text>
                  <Badge
                    label={suggestion.reasonLabel}
                    tone={suggestion.kind === "nutri_booster" ? "success" : "neutral"}
                    style={st.reasonBadge}
                  />
                </View>
              </Tappable>

              <Tappable
                label={`Add ${suggestion.food.name} to meal plate`}
                onPress={() => onQuickAdd(suggestion)}
                style={[st.quickAddBtn, stagedCount > 0 ? st.quickAddBtnStaged : null]}
              >
                {stagedCount > 0 ? (
                  <>
                    <Icon name="check" size={14} color="onPrimary" />
                    <Text variant="caption" color="onPrimary" tabular>
                      {stagedCount}
                    </Text>
                  </>
                ) : (
                  <Icon name="plus" size={16} color="primary" />
                )}
              </Tappable>
            </View>
          );
        })}
      </View>
    </View>
  );
}
