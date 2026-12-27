import { useMemo, useState } from "react";
import { ScrollView, View } from "react-native";
import { clampHour, formatGrams, formatHour, formatKcal, type DateKey, type Hour } from "@diana/contracts";
import { findMacroGapSuggestions, type MacroGapFilter, type MacroGapSuggestion } from "@/store/macroGapFinder";
import { foodLogActions, useFoodLog } from "@/store/foodLogStore";
import { Badge, Button, Icon, Sheet, Tappable, Text, themedStyles, radius, space } from "@/ui";

const useSt = themedStyles((c) => ({
  content: {
    padding: space.lg,
    gap: space.md,
    paddingBottom: space.xl,
  },
  budgetBox: {
    borderRadius: radius.md,
    padding: space.md,
    backgroundColor: c.surfaceMuted,
    borderWidth: 1,
    borderColor: c.border,
    gap: space.xs,
  },
  budgetRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
  },
  macroChipRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.xs,
  },
  filterRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.xs,
  },
  filterChip: {
    paddingHorizontal: space.md,
    paddingVertical: 6,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.surfaceMuted,
  },
  filterChipActive: {
    borderColor: c.primary,
    backgroundColor: c.primarySoft,
  },
  hourRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
  },
  hourChip: {
    paddingHorizontal: space.sm,
    paddingVertical: 5,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.surface,
  },
  hourChipActive: {
    borderColor: c.primary,
    backgroundColor: c.primarySoft,
  },
  itemCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.border,
    borderRadius: radius.lg,
    padding: space.md,
  },
  itemMain: {
    flex: 1,
    gap: 3,
  },
  titleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
    flexWrap: "wrap",
  },
  logBtn: {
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
  emptyBox: {
    padding: space.lg,
    borderRadius: radius.md,
    backgroundColor: c.surfaceMuted,
    alignItems: "center",
    gap: space.xs,
  },
  toastBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
    paddingHorizontal: space.md,
    paddingVertical: space.xs,
    borderRadius: radius.md,
    backgroundColor: c.successBg,
    borderWidth: 1,
    borderColor: c.success,
  },
}));

const FILTERS: readonly { id: MacroGapFilter; label: string }[] = [
  { id: "all", label: "Best Fit" },
  { id: "high-protein", label: "High Protein" },
  { id: "fiber", label: "High Fiber" },
  { id: "meals", label: "Saved Meals" },
  { id: "foods", label: "Foods" },
];

const QUICK_HOURS: readonly Hour[] = [8, 12, 15, 18, 20, 21];

function MacroGapSheetBody({ date }: { date: DateKey }) {
  const st = useSt();
  const { state, todayDate } = useFoodLog();
  const defaultHour = clampHour(date === todayDate ? new Date().getHours() : 18);
  const [selectedHour, setSelectedHour] = useState<Hour>(defaultHour);
  const [filter, setFilter] = useState<MacroGapFilter>("all");
  const [lastLoggedText, setLastLoggedText] = useState<string | null>(null);

  const hourChoices = useMemo<Hour[]>(() => {
    const set = new Set<Hour>([defaultHour, ...QUICK_HOURS]);
    return Array.from(set).sort((a, b) => a - b);
  }, [defaultHour]);

  const result = useMemo(() => findMacroGapSuggestions({ state, date, filter, limit: 12 }), [state, date, filter]);

  const handleLogSuggestion = (item: MacroGapSuggestion) => {
    if (item.kind === "meal") {
      const createdIds = foodLogActions.planMealBundle({ date, bundle: item.bundle, hour: selectedHour });
      if (date <= todayDate && createdIds.length > 0) {
        foodLogActions.confirmEntriesEaten(createdIds);
      }
      setLastLoggedText(`Added ${item.title} (${formatKcal(item.macros.kcal)} kcal) at ${formatHour(selectedHour)}`);
      return;
    }
    foodLogActions.logFoodItem({
      food: item.food,
      date,
      hour: selectedHour,
      servingId: item.serving.id,
      amount: item.amount,
    });
    setLastLoggedText(`Logged ${item.title} (${formatKcal(item.macros.kcal)} kcal) at ${formatHour(selectedHour)}`);
  };

  return (
    <ScrollView contentContainerStyle={st.content} showsVerticalScrollIndicator={false}>
      <View style={st.budgetBox}>
        <View style={st.budgetRow}>
          <Text variant="caption" color="textMuted">
            REMAINING FOR {date === todayDate ? "TODAY" : date}
          </Text>
          <Badge
            label={result.overKcal ? "Calorie target met" : `${formatKcal(result.remaining.kcal)} kcal left`}
            tone={result.overKcal ? "warning" : "primary"}
          />
        </View>
        <View style={st.macroChipRow}>
          <Badge label={`P ${formatGrams(result.remaining.protein)}g left`} tone="protein" />
          <Badge label={`F ${formatGrams(result.remaining.fat)}g left`} tone="fat" />
          <Badge label={`C ${formatGrams(result.remaining.carbs)}g left`} tone="carbs" />
          <Badge label={`Fi ${formatGrams(result.remaining.fiber)}g left`} tone="fiber" />
        </View>
      </View>

      {lastLoggedText ? (
        <View style={st.toastBanner}>
          <Icon name="check" size={16} color="success" />
          <Text variant="caption" color="success" style={{ flex: 1 }}>
            {lastLoggedText}
          </Text>
        </View>
      ) : null}

      <View style={st.filterRow}>
        {FILTERS.map((f) => {
          const active = filter === f.id;
          return (
            <Tappable
              key={f.id}
              label={`Filter suggestions by ${f.label}`}
              selected={active}
              onPress={() => setFilter(f.id)}
              style={[st.filterChip, active ? st.filterChipActive : null]}
            >
              <Text variant="caption" color={active ? "primary" : "textMuted"}>
                {f.label}
              </Text>
            </Tappable>
          );
        })}
      </View>

      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={st.hourRow}>
        <Text variant="caption" color="textMuted">
          Log at:
        </Text>
        {hourChoices.map((h) => {
          const active = h === selectedHour;
          return (
            <Tappable
              key={h}
              label={`Log suggestions at ${formatHour(h)}`}
              selected={active}
              onPress={() => setSelectedHour(h)}
              style={[st.hourChip, active ? st.hourChipActive : null]}
            >
              <Text variant="caption" color={active ? "primary" : "textMuted"} tabular>
                {formatHour(h)}
              </Text>
            </Tappable>
          );
        })}
      </ScrollView>

      {result.suggestions.length === 0 ? (
        <View style={st.emptyBox}>
          <Text variant="bodyStrong">No matching items in this filter</Text>
          <Text variant="small" color="textMuted">
            Try switching to Best Fit or Foods to see scaled portions that fit your remaining budget.
          </Text>
          <Button title="Show Best Fit" variant="secondary" size="sm" onPress={() => setFilter("all")} />
        </View>
      ) : (
        result.suggestions.map((item) => (
          <View key={item.id} style={st.itemCard}>
            <View style={st.itemMain}>
              <View style={st.titleRow}>
                <Text variant="bodyStrong" numberOfLines={1} style={{ flexShrink: 1 }}>
                  {item.title}
                </Text>
                <Badge label={item.sourceLabel} tone={item.kind === "meal" ? "primary" : "neutral"} />
              </View>
              <Text variant="caption" color="textMuted" numberOfLines={1}>
                {item.subtitle}
              </Text>
              <Text variant="caption" color="textSubtle" tabular>
                {formatKcal(item.macros.kcal)} kcal · P {formatGrams(item.macros.protein)}g · F{" "}
                {formatGrams(item.macros.fat)}g · C {formatGrams(item.macros.carbs)}g
                {(item.macros.fiber ?? 0) > 0 ? ` · Fi ${formatGrams(item.macros.fiber ?? 0)}g` : ""}
              </Text>
              <Text variant="caption" color="primary">
                {item.reason}
              </Text>
            </View>

            <Tappable
              label={`Log ${item.title} (${formatKcal(item.macros.kcal)} kcal)`}
              onPress={() => handleLogSuggestion(item)}
              style={st.logBtn}
            >
              <Icon name="plus" size={16} color="primary" />
              <Text variant="smallStrong" color="primary">
                Log
              </Text>
            </Tappable>
          </View>
        ))
      )}
    </ScrollView>
  );
}

export function MacroGapSheet({ visible, date, onClose }: { visible: boolean; date: DateKey; onClose: () => void }) {
  return (
    <Sheet visible={visible} title="What Should I Eat?" onClose={onClose} variant="bottom">
      {visible ? <MacroGapSheetBody key={date} date={date} /> : null}
    </Sheet>
  );
}
