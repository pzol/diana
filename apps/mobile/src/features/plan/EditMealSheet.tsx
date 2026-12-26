import { useEffect, useMemo, useRef, useState, type ComponentRef } from "react";
import { ActivityIndicator, Keyboard, Platform, ScrollView, View } from "react-native";
import {
  computeEntryNutrition,
  computeTotalGrams,
  formatAmountLabel,
  formatGrams,
  formatHour,
  formatKcal,
  POLISH_FOOD_STAPLES,
  resolveServing,
  roundKcal,
  roundMacro,
  scoreFoodMatch,
  sumMacros,
  type FoodItem,
  type FoodSource,
  type Hour,
  type RecentFood,
  type SavedMeal,
  type SavedMealItem,
} from "@diana/contracts";
import { lookupBarcodePolish, searchLocalPolishCatalog, searchRemotePolishFoods } from "@/lib/foodSearch";
import { BarcodeScannerSheet } from "@/features/entry/BarcodeScannerSheet";
import { generateId, type FrequentMealBundle } from "@/store/foodLogEngine";
import {
  Badge,
  Button,
  Card,
  Icon,
  IconButton,
  Sheet,
  Tappable,
  Text,
  TextField,
  themedStyles,
  useColors,
  radius,
  space,
} from "@/ui";

const MEAL_HOURS: readonly Hour[] = Array.from({ length: 18 }, (_, i) => (i + 6) as Hour);

const useSt = themedStyles((c) => ({
  content: {
    padding: space.lg,
    gap: space.md,
    paddingBottom: space.xxxl,
  },
  hourStrip: {
    flexDirection: "row",
    gap: space.xs,
  },
  hourChip: {
    paddingHorizontal: space.md,
    paddingVertical: 6,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.surface,
  },
  hourChipActive: {
    borderColor: c.primary,
    backgroundColor: c.primarySoft,
  },
  itemRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    paddingVertical: space.sm,
    borderTopWidth: 1,
    borderTopColor: c.border,
  },
  searchHitRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
    paddingVertical: space.xs,
    borderTopWidth: 1,
    borderTopColor: c.border,
  },
  addMiniBtn: {
    minWidth: 36,
    minHeight: 36,
    borderRadius: radius.pill,
    backgroundColor: c.primarySoft,
    borderWidth: 1,
    borderColor: c.primaryTint,
    alignItems: "center",
    justifyContent: "center",
  },
}));

export type EditMealDraft = { kind: "new" } | { kind: "bundle"; bundle: FrequentMealBundle };

type EditMealSheetProps = {
  draft: EditMealDraft | null;
  recents: readonly RecentFood[];
  customFoods: readonly FoodItem[];
  onlineFoodDbEnabled: boolean;
  onClose: () => void;
  onSave: (meal: SavedMeal) => void;
  onDelete?: (mealId: string) => void;
};

function sourceBadge(source: FoodSource): { label: string; tone: "primary" | "carbs" | "warning" | "neutral" } {
  switch (source) {
    case "polish-staples":
      return { label: "PL", tone: "primary" };
    case "openfoodfacts-pl":
      return { label: "OFF PL", tone: "carbs" };
    case "custom":
      return { label: "Custom", tone: "warning" };
    case "quick-add":
      return { label: "Quick", tone: "neutral" };
  }
}

export function EditMealSheet(props: EditMealSheetProps) {
  if (!props.draft) return null;
  const key = props.draft.kind === "new" ? "new-meal" : `edit-${props.draft.bundle.id}`;
  return <EditMealSheetContent key={key} {...props} draft={props.draft} />;
}

function foodToSavedMealItem(food: FoodItem): SavedMealItem {
  const serving = resolveServing(food, food.defaultServingId);
  const amount = food.defaultAmount;
  const totalGrams = computeTotalGrams(serving.grams, amount);
  const macros = computeEntryNutrition(food.per100g, totalGrams);
  return {
    id: generateId("smi"),
    foodId: food.id,
    name: food.name,
    ...(food.brand ? { brand: food.brand } : {}),
    source: food.source,
    servingId: serving.id,
    servingLabel: serving.label,
    servingGrams: serving.grams,
    amount,
    totalGrams,
    kcal: macros.kcal,
    protein: macros.protein,
    fat: macros.fat,
    carbs: macros.carbs,
  };
}

function EditMealSheetContent({
  draft,
  recents,
  customFoods,
  onlineFoodDbEnabled,
  onClose,
  onSave,
  onDelete,
}: Omit<EditMealSheetProps, "draft"> & { draft: EditMealDraft }) {
  const st = useSt();
  const c = useColors();
  const initialBundle = draft.kind === "bundle" ? draft.bundle : null;

  const [title, setTitle] = useState(initialBundle?.title ?? "");
  const initialHour: Hour = initialBundle?.typicalHour ?? 8;
  const [hour, setHour] = useState<Hour>(initialHour);
  const hourScrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const hourStripWidthRef = useRef(0);
  const hourContentWidthRef = useRef(0);
  const activeHourLayoutRef = useRef<{ x: number; width: number } | null>(null);
  const didScrollToHourRef = useRef(false);

  const visibleHours = initialHour < 6 ? [initialHour, ...MEAL_HOURS] : MEAL_HOURS;

  const tryScrollToActiveHour = () => {
    if (didScrollToHourRef.current) return;
    const layout = activeHourLayoutRef.current;
    const viewportW = hourStripWidthRef.current;
    const contentW = hourContentWidthRef.current;
    if (!layout || viewportW <= 0 || contentW < layout.x + layout.width) return;
    didScrollToHourRef.current = true;
    const targetX = Math.max(0, layout.x - viewportW / 2 + layout.width / 2);
    requestAnimationFrame(() => {
      hourScrollRef.current?.scrollTo({ x: targetX, animated: false });
    });
  };
  const [items, setItems] = useState<SavedMealItem[]>(() =>
    initialBundle
      ? initialBundle.items.map((item) => ({
          id: generateId("smi"),
          foodId: item.foodId,
          name: item.name,
          ...(item.brand ? { brand: item.brand } : {}),
          source: item.source,
          servingId: item.servingId,
          servingLabel: item.servingLabel,
          servingGrams: item.servingGrams,
          amount: item.amount,
          totalGrams: item.totalGrams,
          kcal: item.kcal,
          protein: item.protein,
          fat: item.fat,
          carbs: item.carbs,
        }))
      : [],
  );
  const [searchQuery, setSearchQuery] = useState("");
  const [remoteState, setRemoteState] = useState<{
    forQuery: string;
    items: FoodItem[];
  }>({ forQuery: "", items: [] });
  const [barcodeLoading, setBarcodeLoading] = useState(false);
  const [barcodeError, setBarcodeError] = useState<string | null>(null);
  const [scannerOpen, setScannerOpen] = useState(false);
  const searchSeqRef = useRef(0);

  const trimmedQuery = searchQuery.trim();
  const looksLikeBarcode = /^\d{6,14}$/.test(trimmedQuery);
  const canQueryCatalog = Platform.OS !== "web" || onlineFoodDbEnabled;
  const shouldFetchRemote = canQueryCatalog && trimmedQuery.length >= 2 && !looksLikeBarcode;

  useEffect(() => {
    if (!shouldFetchRemote) return;
    const seq = ++searchSeqRef.current;
    const activeQuery = trimmedQuery;
    const timer = setTimeout(() => {
      void searchRemotePolishFoods(activeQuery, { enabled: onlineFoodDbEnabled, limit: 12 }).then((res) => {
        if (searchSeqRef.current !== seq) return;
        setRemoteState({ forQuery: activeQuery, items: res.items });
      });
    }, 220);
    return () => clearTimeout(timer);
  }, [shouldFetchRemote, trimmedQuery, onlineFoodDbEnabled]);

  const remoteLoading = shouldFetchRemote && remoteState.forQuery !== trimmedQuery;

  const totals = useMemo(() => sumMacros(items), [items]);

  const localHits = useMemo(() => {
    if (!trimmedQuery) {
      const seen = new Set<string>();
      const out: { food: FoodItem; isRecent: boolean }[] = [];
      for (const r of recents) {
        if (seen.has(r.food.id)) continue;
        seen.add(r.food.id);
        out.push({ food: r.food, isRecent: true });
        if (out.length >= 5) break;
      }
      for (const f of [...customFoods, ...POLISH_FOOD_STAPLES]) {
        if (seen.has(f.id)) continue;
        seen.add(f.id);
        out.push({ food: f, isRecent: false });
        if (out.length >= 10) break;
      }
      return out;
    }

    const recentMatches = recents
      .map((r) => ({ food: r.food, score: scoreFoodMatch(r.food, trimmedQuery) }))
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .map((x) => ({ food: x.food, isRecent: true }));

    const seen = new Set(recentMatches.map((m) => m.food.id));
    const catalogMatches = searchLocalPolishCatalog(trimmedQuery, customFoods, 10)
      .filter((f) => !seen.has(f.id))
      .map((food) => ({ food, isRecent: false }));

    return [...recentMatches, ...catalogMatches].slice(0, 12);
  }, [trimmedQuery, recents, customFoods]);

  const autocompleteHits = useMemo(() => {
    const remoteHits = shouldFetchRemote && remoteState.forQuery === trimmedQuery ? remoteState.items : [];
    const seenIds = new Set(localHits.map((h) => h.food.id));
    const remoteDeduped = remoteHits.filter((f) => !seenIds.has(f.id)).map((food) => ({ food, isRecent: false }));
    return [...localHits, ...remoteDeduped];
  }, [localHits, shouldFetchRemote, remoteState, trimmedQuery]);

  const handleBarcodeLookup = async () => {
    if (!looksLikeBarcode) return;
    setBarcodeLoading(true);
    setBarcodeError(null);
    const res = await lookupBarcodePolish(trimmedQuery, { customFoods });
    setBarcodeLoading(false);
    if (res.item) {
      addFood(res.item);
    } else {
      setBarcodeError(`No Polish product found for barcode ${trimmedQuery}.`);
    }
  };

  const stepItem = (itemId: string, direction: -1 | 1) => {
    setItems((prev) =>
      prev.map((item) => {
        if (item.id !== itemId) return item;
        const step = item.servingId === "g" ? 25 : 0.5;
        const minAmount = item.servingId === "g" ? 1 : 0.1;
        const rawNext = Math.round((item.amount + direction * step) * 10) / 10;
        const nextAmount =
          direction < 0 ? Math.min(item.amount, Math.max(minAmount, rawNext)) : Math.max(minAmount, rawNext);
        const ratio = item.amount > 0 ? nextAmount / item.amount : 1;
        return {
          ...item,
          amount: nextAmount,
          totalGrams: Math.max(0.1, computeTotalGrams(item.servingGrams, nextAmount)),
          kcal: roundKcal(item.kcal * ratio),
          protein: roundMacro(item.protein * ratio),
          fat: roundMacro(item.fat * ratio),
          carbs: roundMacro(item.carbs * ratio),
        };
      }),
    );
  };

  const cycleItemUnit = (itemId: string) => {
    setItems((prev) =>
      prev.map((item) => {
        if (item.id !== itemId || item.source === "quick-add") return item;
        const matchedFood =
          customFoods.find((f) => f.id === item.foodId) ??
          recents.find((r) => r.food.id === item.foodId)?.food ??
          POLISH_FOOD_STAPLES.find((f) => f.id === item.foodId);

        const options: { id: string; label: string; grams: number }[] = [];
        const seen = new Set<string>();
        const pushOpt = (opt: { id: string; label: string; grams: number }) => {
          if (seen.has(opt.id)) return;
          seen.add(opt.id);
          options.push(opt);
        };
        if (matchedFood) {
          for (const s of matchedFood.servings) pushOpt(s);
        }
        pushOpt({ id: "g", label: "g", grams: 1 });
        pushOpt({ id: item.servingId, label: item.servingLabel, grams: item.servingGrams });
        if (options.length <= 1) return item;

        const currentIdx = options.findIndex((o) => o.id === item.servingId);
        const nextOpt = options[(currentIdx + 1) % options.length];
        if (!nextOpt) return item;
        const converted = nextOpt.grams > 0 ? item.totalGrams / nextOpt.grams : item.amount;
        const nextAmount =
          nextOpt.id === "g" || nextOpt.label === "g"
            ? Math.max(1, Math.round(converted))
            : Math.max(0.1, Math.round(converted * 10) / 10);
        const nextTotalGrams = Math.max(0.1, computeTotalGrams(nextOpt.grams, nextAmount));
        const ratio = item.totalGrams > 0 ? nextTotalGrams / item.totalGrams : 1;

        return {
          ...item,
          servingId: nextOpt.id,
          servingLabel: nextOpt.label,
          servingGrams: nextOpt.grams,
          amount: nextAmount,
          totalGrams: nextTotalGrams,
          kcal: roundKcal(item.kcal * ratio),
          protein: roundMacro(item.protein * ratio),
          fat: roundMacro(item.fat * ratio),
          carbs: roundMacro(item.carbs * ratio),
        };
      }),
    );
  };

  const removeItem = (itemId: string) => {
    setItems((prev) => prev.filter((item) => item.id !== itemId));
  };

  const addFood = (food: FoodItem) => {
    setItems((prev) => [...prev, foodToSavedMealItem(food)]);
    setSearchQuery("");
  };

  const canSave = title.trim().length > 0 && items.length > 0;

  const handleSave = () => {
    if (!canSave) return;
    const savedMeal: SavedMeal = {
      id: initialBundle?.savedMealId ?? generateId("saved-meal"),
      title: title.trim(),
      typicalHour: hour,
      items,
      ...(initialBundle?.signature ? { sourceSignature: initialBundle.signature } : {}),
      updatedAt: new Date().toISOString(),
    };
    onSave(savedMeal);
    onClose();
  };

  if (scannerOpen) {
    return (
      <BarcodeScannerSheet
        visible
        customFoods={customFoods}
        onClose={() => {
          didScrollToHourRef.current = false;
          setScannerOpen(false);
        }}
        onFoodFound={(food) => {
          didScrollToHourRef.current = false;
          addFood(food);
        }}
      />
    );
  }

  return (
    <Sheet
      visible
      variant="full"
      onClose={onClose}
      title={initialBundle ? (initialBundle.saved ? "Edit Saved Meal" : "Save & Edit Meal") : "New Saved Meal"}
      subtitle={`${items.length} ${items.length === 1 ? "item" : "items"} · ${formatKcal(totals.kcal)} kcal`}
      footer={
        <View style={{ gap: space.sm }}>
          <Button title="Save Meal" icon="check" fullWidth disabled={!canSave} onPress={handleSave} />
          {initialBundle?.saved && initialBundle.savedMealId && onDelete ? (
            <Button
              title="Delete Saved Meal"
              icon="trash"
              variant="danger"
              size="sm"
              fullWidth
              onPress={() => {
                onDelete(initialBundle.savedMealId!);
                onClose();
              }}
            />
          ) : null}
        </View>
      }
    >
      <ScrollView contentContainerStyle={st.content} keyboardShouldPersistTaps="handled">
        <Card tone="brand" style={{ gap: space.xs }}>
          <Text variant="metric" tabular>
            {formatKcal(totals.kcal)} kcal
          </Text>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.xs }}>
            <Badge label={`P ${formatGrams(totals.protein)}g`} tone="protein" />
            <Badge label={`F ${formatGrams(totals.fat)}g`} tone="fat" />
            <Badge label={`C ${formatGrams(totals.carbs)}g`} tone="carbs" />
          </View>
        </Card>

        <Card style={{ gap: space.md }}>
          <TextField
            label="Meal Name"
            value={title}
            onChangeText={setTitle}
            placeholder="e.g. Protein Breakfast, Obiad kurczak"
            clearable
          />

          <View style={{ gap: space.xs }}>
            <Text variant="smallStrong" color="textMuted">
              DEFAULT HOUR
            </Text>
            <ScrollView
              ref={hourScrollRef}
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={st.hourStrip}
              onLayout={(e) => {
                hourStripWidthRef.current = e.nativeEvent.layout.width;
                tryScrollToActiveHour();
              }}
              onContentSizeChange={(w) => {
                hourContentWidthRef.current = w;
                tryScrollToActiveHour();
              }}
            >
              {visibleHours.map((h) => {
                const active = hour === h;
                return (
                  <View
                    key={h}
                    onLayout={
                      active
                        ? (e) => {
                            activeHourLayoutRef.current = {
                              x: e.nativeEvent.layout.x,
                              width: e.nativeEvent.layout.width,
                            };
                            tryScrollToActiveHour();
                          }
                        : undefined
                    }
                  >
                    <Tappable
                      label={`Set meal hour to ${formatHour(h)}`}
                      selected={active}
                      onPress={() => setHour(h)}
                      style={[st.hourChip, active ? st.hourChipActive : null]}
                    >
                      <Text variant="caption" color={active ? "primary" : "textBody"} tabular>
                        {formatHour(h)}
                      </Text>
                    </Tappable>
                  </View>
                );
              })}
            </ScrollView>
          </View>
        </Card>

        <Card style={{ gap: space.xs }}>
          <Text variant="smallStrong" color="textMuted">
            MEAL INGREDIENTS ({items.length})
          </Text>
          {items.length === 0 ? (
            <Text variant="small" color="textSubtle">
              Add at least one food below to build this meal.
            </Text>
          ) : (
            items.map((item) => (
              <View key={item.id} style={st.itemRow}>
                <View style={{ flex: 1, gap: 2 }}>
                  <Text variant="bodyStrong" numberOfLines={1}>
                    {item.name}
                  </Text>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: space.xs, flexWrap: "wrap" }}>
                    <Text variant="caption" color="textMuted" tabular>
                      {formatAmountLabel(item.amount, item.servingLabel, item.totalGrams)} · {formatKcal(item.kcal)}{" "}
                      kcal
                    </Text>
                    {item.source !== "quick-add" ? (
                      <Tappable
                        label={`Switch unit for ${item.name}`}
                        onPress={() => cycleItemUnit(item.id)}
                        style={st.hourChip}
                      >
                        <Text variant="caption" color="primary">
                          {item.servingId === "g" ? "g ⇄" : `${item.servingLabel} ⇄`}
                        </Text>
                      </Tappable>
                    ) : null}
                  </View>
                </View>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 2 }}>
                  <IconButton
                    icon="minus"
                    label={`Decrease ${item.name}`}
                    size={16}
                    onPress={() => stepItem(item.id, -1)}
                  />
                  <IconButton
                    icon="plus"
                    label={`Increase ${item.name}`}
                    size={16}
                    onPress={() => stepItem(item.id, 1)}
                  />
                  <IconButton
                    icon="close"
                    label={`Remove ${item.name}`}
                    size={16}
                    color="danger"
                    onPress={() => removeItem(item.id)}
                  />
                </View>
              </View>
            ))
          )}
        </Card>

        <Card style={{ gap: space.sm }}>
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
            <Text variant="smallStrong" color="textMuted">
              ADD INGREDIENT (AUTOCOMPLETE)
            </Text>
            {remoteLoading ? (
              <ActivityIndicator size="small" color={c.primary} />
            ) : (
              <Badge label="Recents + PL + OFF" tone="primary" />
            )}
          </View>
          <View style={{ flexDirection: "row", alignItems: "center", gap: space.xs }}>
            <TextField
              value={searchQuery}
              onChangeText={(text) => {
                setSearchQuery(text);
                setBarcodeError(null);
              }}
              placeholder="Szukaj: skyr, banan, kurczak, chleb, EAN…"
              leadingIcon="search"
              clearable
              returnKeyType="search"
              style={{ flex: 1 }}
              onSubmitEditing={() => {
                if (looksLikeBarcode) {
                  void handleBarcodeLookup();
                  return;
                }
                Keyboard.dismiss();
              }}
            />
            <IconButton
              icon="barcode"
              label="Scan ingredient barcode with camera"
              variant="surface"
              size={22}
              color="primary"
              onPress={() => setScannerOpen(true)}
            />
          </View>
          {looksLikeBarcode ? (
            <View style={{ gap: space.xs }}>
              <Button
                title={`Add barcode ${trimmedQuery} from Polish DB`}
                icon="barcode"
                variant="secondary"
                size="sm"
                loading={barcodeLoading}
                onPress={() => void handleBarcodeLookup()}
              />
              {barcodeError ? (
                <Text variant="caption" color="danger">
                  {barcodeError}
                </Text>
              ) : null}
            </View>
          ) : null}
          {autocompleteHits.length === 0 && !remoteLoading ? (
            <Text variant="small" color="textMuted">
              No matching Polish products for &ldquo;{trimmedQuery}&rdquo;.
            </Text>
          ) : (
            autocompleteHits.map(({ food, isRecent }) => {
              const serving = resolveServing(food, food.defaultServingId);
              const grams = computeTotalGrams(serving.grams, food.defaultAmount);
              const kcal = computeEntryNutrition(food.per100g, grams).kcal;
              const badge = isRecent ? { label: "Recent", tone: "success" as const } : sourceBadge(food.source);
              return (
                <View key={food.id} style={st.searchHitRow}>
                  <View style={{ flex: 1, gap: 2 }}>
                    <View style={{ flexDirection: "row", alignItems: "center", gap: space.xs, flexWrap: "wrap" }}>
                      <Text variant="smallStrong" numberOfLines={1} style={{ flexShrink: 1 }}>
                        {food.name}
                      </Text>
                      <Badge label={badge.label} tone={badge.tone} />
                    </View>
                    <Text variant="caption" color="textMuted" numberOfLines={1} tabular>
                      {food.brand ? `${food.brand} · ` : ""}
                      {formatAmountLabel(food.defaultAmount, serving.label, grams)} · {formatKcal(kcal)} kcal
                    </Text>
                  </View>
                  <Tappable label={`Add ${food.name} to meal`} onPress={() => addFood(food)} style={st.addMiniBtn}>
                    <Icon name="plus" size={18} color="primary" />
                  </Tappable>
                </View>
              );
            })
          )}
        </Card>
      </ScrollView>
    </Sheet>
  );
}
