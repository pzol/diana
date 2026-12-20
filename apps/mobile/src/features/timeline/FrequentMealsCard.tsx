import { View } from "react-native";
import { formatGrams, formatHour, formatKcal } from "@diana/contracts";
import type { FrequentMealBundle } from "@/store/foodLogEngine";
import { Badge, Button, Card, Heading, Icon, Tappable, Text, themedStyles, radius, space } from "@/ui";

const useSt = themedStyles((c) => ({
  wrap: {
    gap: space.sm,
    marginBottom: space.md,
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
  },
  bundleCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.border,
    borderRadius: radius.lg,
    padding: space.md,
  },
  bundleMain: {
    flex: 1,
    gap: 3,
  },
  titleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
    flexWrap: "wrap",
  },
  planBtn: {
    paddingHorizontal: space.md,
    minHeight: 38,
    borderRadius: radius.pill,
    backgroundColor: c.primarySoft,
    borderWidth: 1,
    borderColor: c.primaryTint,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
  },
  compactRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.xs,
  },
  compactChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: space.md,
    paddingVertical: 6,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: c.borderStrong,
    backgroundColor: c.surface,
  },
}));

export function FrequentMealsCard({
  bundles,
  compact = false,
  onPlanBundle,
  onPlanAll,
}: {
  bundles: readonly FrequentMealBundle[];
  compact?: boolean;
  onPlanBundle: (bundle: FrequentMealBundle) => void;
  onPlanAll?: () => void;
}) {
  const st = useSt();
  if (bundles.length === 0) return null;

  if (compact) {
    return (
      <View style={st.wrap}>
        <Text variant="caption" color="textMuted">
          QUICK PLAN ANOTHER FREQUENT MEAL
        </Text>
        <View style={st.compactRow}>
          {bundles.slice(0, 4).map((bundle) => (
            <Tappable
              key={bundle.id}
              label={`Plan ${bundle.title} at ${formatHour(bundle.typicalHour)}`}
              onPress={() => onPlanBundle(bundle)}
              style={st.compactChip}
            >
              <Icon name="plus" size={14} color="primary" />
              <Text variant="caption" color="textBody">
                {bundle.title} · {formatHour(bundle.typicalHour)}
              </Text>
              <Text variant="caption" color="primary" tabular>
                {formatKcal(bundle.totals.kcal)}
              </Text>
            </Tappable>
          ))}
        </View>
      </View>
    );
  }

  return (
    <Card style={st.wrap}>
      <View style={st.headerRow}>
        <View style={{ flex: 1 }}>
          <Heading level={3}>Quick Plan Frequent Meals</Heading>
          <Text variant="caption" color="textMuted">
            1-tap to add as planned, then 1-tap ✓ to confirm eaten
          </Text>
        </View>
        {onPlanAll && bundles.length >= 2 ? (
          <Button title="Plan Day" icon="sparkle" variant="secondary" size="sm" onPress={onPlanAll} />
        ) : null}
      </View>

      {bundles.map((bundle) => {
        const ingredients = bundle.items.map((item) => item.name).join(" · ");
        return (
          <View key={bundle.id} style={st.bundleCard}>
            <View style={st.bundleMain}>
              <View style={st.titleRow}>
                <Text variant="bodyStrong">
                  {bundle.title} · {formatHour(bundle.typicalHour)}
                </Text>
                <Badge label={`${bundle.timesLogged}×`} tone="primary" />
              </View>
              <Text variant="small" color="textMuted" numberOfLines={2}>
                {ingredients}
              </Text>
              <Text variant="caption" color="textSubtle" tabular>
                {formatKcal(bundle.totals.kcal)} kcal · P {formatGrams(bundle.totals.protein)}g · F{" "}
                {formatGrams(bundle.totals.fat)}g · C {formatGrams(bundle.totals.carbs)}g
              </Text>
            </View>

            <Tappable
              label={`Plan ${bundle.title} (${bundle.totals.kcal} kcal) at ${formatHour(bundle.typicalHour)}`}
              onPress={() => onPlanBundle(bundle)}
              style={st.planBtn}
            >
              <Icon name="plus" size={16} color="primary" />
              <Text variant="smallStrong" color="primary">
                Plan
              </Text>
            </Tappable>
          </View>
        );
      })}
    </Card>
  );
}
