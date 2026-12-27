import { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, ScrollView, View } from "react-native";
import { router } from "expo-router";
import {
  formatGrams,
  formatHour,
  formatKcal,
  parseDateKey,
  shiftDateKey,
  sumMacros,
  type DateKey,
  type Hour,
  type SharedMealPayload,
} from "@diana/contracts";
import { track } from "@/features/analytics";
import { DAYTIME_HOURS } from "@/features/timeline/CopyMoveSheet";
import { fetchSharedMeal } from "@/lib/mealShare";
import { foodLogActions, useFoodLog } from "@/store/foodLogStore";
import {
  Badge,
  Button,
  Card,
  Heading,
  Icon,
  IconButton,
  Screen,
  Tappable,
  Text,
  themedStyles,
  useColors,
  radius,
  space,
} from "@/ui";

const useSt = themedStyles((c) => ({
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: space.lg,
    paddingTop: space.sm,
    paddingBottom: space.xs,
    gap: space.sm,
  },
  content: {
    paddingHorizontal: space.lg,
    paddingTop: space.sm,
    paddingBottom: space.xxxl,
    gap: space.md,
  },
  centerCard: {
    alignItems: "center",
    gap: space.md,
    paddingVertical: space.xl,
  },
  mealHeader: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: space.sm,
  },
  macroRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.xs,
  },
  itemRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
    paddingTop: space.xs,
    borderTopWidth: 1,
    borderTopColor: c.border,
  },
  section: {
    gap: space.sm,
  },
  segmented: {
    flexDirection: "row",
    backgroundColor: c.surfaceMuted,
    borderRadius: radius.md,
    padding: 3,
    gap: 4,
  },
  segmentBtn: {
    flex: 1,
    minHeight: 38,
    borderRadius: radius.sm,
    alignItems: "center",
    justifyContent: "center",
  },
  segmentBtnActive: {
    backgroundColor: c.surface,
  },
  quickDates: {
    flexDirection: "row",
    gap: space.sm,
  },
  chip: {
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: c.borderStrong,
    backgroundColor: c.surface,
  },
  chipActive: {
    borderColor: c.primary,
    backgroundColor: c.primarySoft,
  },
  dateStepper: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: c.surfaceMuted,
    borderRadius: radius.md,
    paddingHorizontal: space.xs,
    paddingVertical: 2,
  },
  hourGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.xs,
  },
  hourPill: {
    width: "23.5%",
    minHeight: 38,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.surface,
    alignItems: "center",
    justifyContent: "center",
  },
  hourPillActive: {
    borderColor: c.primary,
    backgroundColor: c.primarySoft,
  },
  saveToggle: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    paddingVertical: space.xs,
  },
  actions: {
    gap: space.sm,
    marginTop: space.xs,
  },
}));

function formatDateHeading(key: DateKey): string {
  const d = parseDateKey(key);
  return d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
}

export function SharedMealImportScreen({ shareId }: { shareId: string }) {
  const st = useSt();
  const c = useColors();
  const { todayDate: todayKey } = useFoodLog();
  const tomorrowKey = shiftDateKey(todayKey, 1);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [meal, setMeal] = useState<SharedMealPayload | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  const [importMode, setImportMode] = useState<"eaten" | "planned">("planned");
  const [targetDate, setTargetDate] = useState<DateKey>(todayKey);
  const [targetHour, setTargetHour] = useState<Hour>(12);
  const [alsoSave, setAlsoSave] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void fetchSharedMeal(shareId)
      .then((res) => {
        if (cancelled) return;
        setMeal(res.meal);
        setTargetHour(res.meal.typicalHour);
        setError(null);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : "Could not load shared meal.");
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [shareId, reloadTick]);

  const handleRetry = () => {
    setLoading(true);
    setError(null);
    setReloadTick((n) => n + 1);
  };

  const hours = useMemo<readonly Hour[]>(() => {
    if (DAYTIME_HOURS.includes(targetHour)) return DAYTIME_HOURS;
    return [targetHour, ...DAYTIME_HOURS];
  }, [targetHour]);

  const totals = useMemo(() => (meal ? sumMacros(meal.items) : null), [meal]);

  const closeScreen = () => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace("/food-log");
    }
  };

  const handleImport = (mode: "eaten" | "planned" | "save-only") => {
    if (!meal) return;
    foodLogActions.importSharedMeal({
      meal,
      mode,
      date: targetDate,
      hour: targetHour,
      alsoSave: mode === "save-only" ? true : alsoSave,
    });
    if (mode !== "save-only") {
      track("food_entry_add", {
        source: "shared_meal",
        item_count: Math.max(1, Math.min(100, meal.items.length)),
      });
    }
    if (mode === "save-only") {
      router.replace("/plan");
    } else {
      foodLogActions.setSelectedDate(targetDate);
      router.replace("/food-log");
    }
  };

  return (
    <Screen>
      <View style={st.header}>
        <View style={{ flex: 1 }}>
          <Heading level={1}>Shared Meal</Heading>
          <Text variant="small" color="textMuted">
            Choose when to add this meal to your log
          </Text>
        </View>
        <IconButton icon="close" label="Close shared meal" variant="surface" onPress={closeScreen} />
      </View>

      <ScrollView contentContainerStyle={st.content}>
        {loading ? (
          <Card style={st.centerCard}>
            <ActivityIndicator size="large" color={c.primary} />
            <Text variant="body" color="textMuted">
              Loading shared meal...
            </Text>
          </Card>
        ) : error || !meal || !totals ? (
          <Card style={st.centerCard}>
            <Text variant="bodyStrong" color="danger">
              {error ?? "Shared meal not found."}
            </Text>
            <View style={{ flexDirection: "row", gap: space.sm }}>
              <Button title="Retry" variant="secondary" size="sm" onPress={handleRetry} />
              <Button title="Close" variant="outline" size="sm" onPress={closeScreen} />
            </View>
          </Card>
        ) : (
          <>
            <Card style={{ gap: space.sm }}>
              <View style={st.mealHeader}>
                <View style={{ flex: 1, gap: 4 }}>
                  <Heading level={2}>{meal.title}</Heading>
                  <Text variant="caption" color="textMuted">
                    Suggested time · {formatHour(meal.typicalHour)}
                  </Text>
                </View>
                <Text variant="h2" color="primary" tabular>
                  {formatKcal(totals.kcal)} kcal
                </Text>
              </View>

              <View style={st.macroRow}>
                <Badge label={`P ${formatGrams(totals.protein)}g`} tone="protein" />
                <Badge label={`F ${formatGrams(totals.fat)}g`} tone="fat" />
                <Badge label={`C ${formatGrams(totals.carbs)}g`} tone="carbs" />
                <Badge label={`${meal.items.length} ${meal.items.length === 1 ? "item" : "items"}`} tone="neutral" />
              </View>

              {meal.items.map((item, idx) => (
                <View key={`${item.foodId}-${idx}`} style={st.itemRow}>
                  <View style={{ flex: 1 }}>
                    <Text variant="smallStrong">{item.name}</Text>
                    <Text variant="caption" color="textMuted">
                      {item.amount === 1 ? item.servingLabel : `${item.amount} × ${item.servingLabel}`} · P{" "}
                      {formatGrams(item.protein)} · F {formatGrams(item.fat)} · C {formatGrams(item.carbs)}
                    </Text>
                  </View>
                  <Text variant="smallStrong" color="primary" tabular>
                    {formatKcal(item.kcal)} kcal
                  </Text>
                </View>
              ))}
            </Card>

            <Card style={{ gap: space.md }}>
              <View style={st.section}>
                <Text variant="smallStrong" color="textMuted">
                  Import as
                </Text>
                <View style={st.segmented}>
                  <Tappable
                    label="Import as planned meal"
                    selected={importMode === "planned"}
                    onPress={() => setImportMode("planned")}
                    style={[st.segmentBtn, importMode === "planned" ? st.segmentBtnActive : null]}
                  >
                    <Text variant="smallStrong" color={importMode === "planned" ? "primary" : "textMuted"}>
                      Plan for Later
                    </Text>
                  </Tappable>
                  <Tappable
                    label="Log immediately as eaten"
                    selected={importMode === "eaten"}
                    onPress={() => setImportMode("eaten")}
                    style={[st.segmentBtn, importMode === "eaten" ? st.segmentBtnActive : null]}
                  >
                    <Text variant="smallStrong" color={importMode === "eaten" ? "primary" : "textMuted"}>
                      Log as Eaten
                    </Text>
                  </Tappable>
                </View>
              </View>

              <View style={st.section}>
                <Text variant="smallStrong" color="textMuted">
                  Day
                </Text>
                <View style={st.quickDates}>
                  <Tappable
                    label="Import for Today"
                    selected={targetDate === todayKey}
                    onPress={() => setTargetDate(todayKey)}
                    style={[st.chip, targetDate === todayKey ? st.chipActive : null]}
                  >
                    <Text variant="smallStrong" color={targetDate === todayKey ? "primary" : "text"}>
                      Today
                    </Text>
                  </Tappable>
                  <Tappable
                    label="Import for Tomorrow"
                    selected={targetDate === tomorrowKey}
                    onPress={() => setTargetDate(tomorrowKey)}
                    style={[st.chip, targetDate === tomorrowKey ? st.chipActive : null]}
                  >
                    <Text variant="smallStrong" color={targetDate === tomorrowKey ? "primary" : "text"}>
                      Tomorrow
                    </Text>
                  </Tappable>
                </View>
                <View style={st.dateStepper}>
                  <IconButton
                    icon="chevronLeft"
                    label="Previous day"
                    onPress={() => setTargetDate((d) => shiftDateKey(d, -1))}
                  />
                  <Text variant="smallStrong" tabular>
                    {formatDateHeading(targetDate)}
                  </Text>
                  <IconButton
                    icon="chevronRight"
                    label="Next day"
                    onPress={() => setTargetDate((d) => shiftDateKey(d, 1))}
                  />
                </View>
              </View>

              <View style={st.section}>
                <Text variant="smallStrong" color="textMuted">
                  Time ({formatHour(targetHour)})
                </Text>
                <View style={st.hourGrid}>
                  {hours.map((h) => {
                    const active = h === targetHour;
                    return (
                      <Tappable
                        key={h}
                        label={`Select ${formatHour(h)}`}
                        selected={active}
                        onPress={() => setTargetHour(h)}
                        style={[st.hourPill, active ? st.hourPillActive : null]}
                      >
                        <Text variant="caption" color={active ? "primary" : "text"} tabular>
                          {formatHour(h)}
                        </Text>
                      </Tappable>
                    );
                  })}
                </View>
              </View>

              <Tappable
                label="Also save this meal to My Meals"
                selected={alsoSave}
                onPress={() => setAlsoSave((prev) => !prev)}
                style={st.saveToggle}
              >
                <Icon
                  name={alsoSave ? "checkCircle" : "circleOutline"}
                  size={20}
                  color={alsoSave ? "primary" : "textSubtle"}
                />
                <Text variant="smallStrong">Also save to My Meals (Plan tab)</Text>
              </Tappable>

              <View style={st.actions}>
                <Button
                  title={
                    importMode === "planned"
                      ? `Plan for ${formatHour(targetHour)}`
                      : `Log Eaten at ${formatHour(targetHour)}`
                  }
                  icon={importMode === "planned" ? "plan" : "check"}
                  variant="primary"
                  fullWidth
                  onPress={() => handleImport(importMode)}
                />
                <Button
                  title="Save to My Meals Only"
                  icon="bookmark"
                  variant="outline"
                  fullWidth
                  onPress={() => handleImport("save-only")}
                />
              </View>
            </Card>
          </>
        )}
      </ScrollView>
    </Screen>
  );
}
