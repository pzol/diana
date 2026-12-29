import { Image, View } from "react-native";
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
    width: "48.5%",
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.surface,
    overflow: "hidden",
  },
  cardStaged: {
    borderColor: c.primary,
  },
  tileWrap: {
    height: 82,
    position: "relative",
    overflow: "hidden",
    backgroundColor: c.surfaceMuted,
  },
  tileTap: {
    width: "100%",
    height: "100%",
    alignItems: "center",
    justifyContent: "center",
  },
  tileImage: {
    width: "100%",
    height: "100%",
  },
  tileEmoji: {
    fontSize: 32,
    lineHeight: 38,
  },
  quickAddBtn: {
    position: "absolute",
    top: 6,
    right: 6,
    minWidth: 32,
    height: 32,
    paddingHorizontal: 8,
    borderRadius: radius.pill,
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.borderStrong,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 3,
  },
  quickAddBtnStaged: {
    backgroundColor: c.primary,
    borderColor: c.primary,
  },
  cardBody: {
    padding: space.sm,
    gap: 4,
  },
  reasonBadge: {
    marginTop: 2,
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
              style={[st.card, stagedCount > 0 ? st.cardStaged : null]}
            >
              <View style={[st.tileWrap, !img ? fallbackToneStyle(fallback.tone, st) : null]}>
                <Tappable
                  label={`Inspect ${suggestion.food.name}`}
                  onPress={() => onInspectFood(suggestion)}
                  style={st.tileTap}
                >
                  {img ? (
                    <Image source={img} resizeMode="cover" style={st.tileImage} />
                  ) : (
                    <Text variant="display" style={st.tileEmoji}>
                      {fallback.emoji}
                    </Text>
                  )}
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

              <Tappable
                label={`Configure portion for ${suggestion.food.name}, ${suggestion.kcal} calories`}
                onPress={() => onInspectFood(suggestion)}
                style={st.cardBody}
              >
                <Text variant="smallStrong" numberOfLines={2}>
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
              </Tappable>
            </View>
          );
        })}
      </View>
    </View>
  );
}
