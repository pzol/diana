import { useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Keyboard, Platform, ScrollView, View } from "react-native";
import {
  computeEntryNutrition,
  computeTotalGrams,
  formatAmountLabel,
  formatGrams,
  formatHour,
  formatKcal,
  mergeCuratedWithStaples,
  POLISH_FOOD_STAPLES,
  resolveServing,
  sumMacros,
  type FoodEntry,
  type FoodItem,
  type Hour,
  type RecentFood,
  type SavedMeal,
  type SavedMealItem,
} from "@diana/contracts";
import {
  buildServingOptions,
  DAYTIME_HOURS,
  formatOnlineFoodSources,
  sourceBadgeLabel,
  useAutoCenterHourStrip,
} from "@/features/shared/mealFormHelpers";
import {
  bundleItemsToSavedMealItems,
  cycleSavedMealItemUnit,
  foodToSavedMealItem,
  stepSavedMealItem,
} from "./planHelpers";
import { useCuratedFoodsOverlay } from "@/lib/curatedFoodsCache";
import { lookupBarcodePolish, searchLocalPolishCatalog, searchRemotePolishFoods } from "@/lib/foodSearch";
import { buildLoggedFoodCatalog, searchLoggedFoods, type LoggedFoodOrigin } from "@/lib/historicFoods";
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
  entries: readonly FoodEntry[];
  recents: readonly RecentFood[];
  customFoods: readonly FoodItem[];
  onlineFoodDbEnabled: boolean;
  usOnlineFoodDbEnabled?: boolean;
  fatSecretOnlineFoodDbEnabled?: boolean;
  showGlycemicIndex?: boolean;
  onClose: () => void;
  onSave: (meal: SavedMeal) => void;
  onDelete?: (mealId: string) => void;
};

export function EditMealSheet(props: EditMealSheetProps) {
  if (!props.draft) return null;
  const key = props.draft.kind === "new" ? "new-meal" : `edit-${props.draft.bundle.id}`;
  return <EditMealSheetContent key={key} {...props} draft={props.draft} />;
}

function EditMealSheetContent({
  draft,
  entries,
  recents,
  customFoods,
  onlineFoodDbEnabled,
  usOnlineFoodDbEnabled = false,
  fatSecretOnlineFoodDbEnabled = false,
  showGlycemicIndex = false,
  onClose,
  onSave,
  onDelete,
}: Omit<EditMealSheetProps, "draft"> & { draft: EditMealDraft }) {
  const st = useSt();
  const c = useColors();
  const curatedOverlay = useCuratedFoodsOverlay();
  const mergedPolishCatalog = useMemo(
    () => mergeCuratedWithStaples(curatedOverlay.items, POLISH_FOOD_STAPLES),
    [curatedOverlay.items],
  );
  const initialBundle = draft.kind === "bundle" ? draft.bundle : null;

  const [title, setTitle] = useState(initialBundle?.title ?? "");
  const initialHour: Hour = initialBundle?.typicalHour ?? 8;
  const [hour, setHour] = useState<Hour>(initialHour);
  const [scannerOpen, setScannerOpen] = useState(false);

  const visibleHours = initialHour < 6 ? [initialHour, ...DAYTIME_HOURS] : DAYTIME_HOURS;
  const { setScrollView, onStripLayout, onContentSizeChange, getChipOnLayout } = useAutoCenterHourStrip(
    hour,
    !scannerOpen,
  );
  const [items, setItems] = useState<SavedMealItem[]>(() =>
    initialBundle ? bundleItemsToSavedMealItems(initialBundle.items) : [],
  );
  const [searchQuery, setSearchQuery] = useState("");
  const [remoteState, setRemoteState] = useState<{
    forQuery: string;
    items: FoodItem[];
  }>({ forQuery: "", items: [] });
  const [barcodeLoading, setBarcodeLoading] = useState(false);
  const [barcodeError, setBarcodeError] = useState<string | null>(null);
  const searchSeqRef = useRef(0);

  const trimmedQuery = searchQuery.trim();
  const looksLikeBarcode = /^\d{6,14}$/.test(trimmedQuery);
  const canQueryCatalog =
    Platform.OS !== "web" || onlineFoodDbEnabled || usOnlineFoodDbEnabled || fatSecretOnlineFoodDbEnabled;
  const shouldFetchRemote = canQueryCatalog && trimmedQuery.length >= 2 && !looksLikeBarcode;
  const onlineSourcesLabel = formatOnlineFoodSources({
    onlineFoodDbEnabled,
    usOnlineFoodDbEnabled,
    fatSecretOnlineFoodDbEnabled,
  });

  useEffect(() => {
    if (!shouldFetchRemote) return;
    const seq = ++searchSeqRef.current;
    const activeQuery = trimmedQuery;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void searchRemotePolishFoods(activeQuery, {
        enabled: onlineFoodDbEnabled,
        usEnabled: usOnlineFoodDbEnabled,
        fatSecretEnabled: fatSecretOnlineFoodDbEnabled,
        limit: 12,
        signal: controller.signal,
      }).then((res) => {
        if (controller.signal.aborted || searchSeqRef.current !== seq) return;
        setRemoteState({ forQuery: activeQuery, items: res.items });
      });
    }, 220);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [shouldFetchRemote, trimmedQuery, onlineFoodDbEnabled, usOnlineFoodDbEnabled, fatSecretOnlineFoodDbEnabled]);

  const remoteLoading = shouldFetchRemote && remoteState.forQuery !== trimmedQuery;

  const totals = useMemo(() => sumMacros(items), [items]);

  const loggedFoodCatalog = useMemo(
    () => buildLoggedFoodCatalog(recents, entries, customFoods),
    [recents, entries, customFoods],
  );

  const localHits = useMemo(() => {
    type LocalHit = { food: FoodItem; origin: LoggedFoodOrigin | "catalog"; servingId: string; amount: number };
    if (!trimmedQuery) {
      const seen = new Set<string>();
      const out: LocalHit[] = [];
      for (const r of loggedFoodCatalog) {
        if (seen.has(r.food.id)) continue;
        seen.add(r.food.id);
        out.push({ food: r.food, origin: r.origin, servingId: r.lastServingId, amount: r.lastAmount });
        if (out.length >= 5) break;
      }
      for (const f of [...customFoods, ...mergedPolishCatalog]) {
        if (seen.has(f.id)) continue;
        seen.add(f.id);
        out.push({ food: f, origin: "catalog", servingId: f.defaultServingId, amount: f.defaultAmount });
        if (out.length >= 10) break;
      }
      return out;
    }

    const loggedMatches: LocalHit[] = searchLoggedFoods(loggedFoodCatalog, trimmedQuery, { searchLimit: 12 }).map(
      (r) => ({ food: r.food, origin: r.origin, servingId: r.lastServingId, amount: r.lastAmount }),
    );

    const seen = new Set(loggedMatches.map((m) => m.food.id));
    const catalogMatches: LocalHit[] = searchLocalPolishCatalog(trimmedQuery, customFoods, 10)
      .filter((f) => !seen.has(f.id))
      .map((food) => ({ food, origin: "catalog", servingId: food.defaultServingId, amount: food.defaultAmount }));

    return [...loggedMatches, ...catalogMatches].slice(0, 12);
  }, [trimmedQuery, loggedFoodCatalog, customFoods, mergedPolishCatalog]);

  const autocompleteHits = useMemo(() => {
    const remoteHits = shouldFetchRemote && remoteState.forQuery === trimmedQuery ? remoteState.items : [];
    const seenIds = new Set(localHits.map((h) => h.food.id));
    const remoteDeduped = remoteHits
      .filter((f) => !seenIds.has(f.id))
      .map((food) => ({
        food,
        origin: "catalog" as const,
        servingId: food.defaultServingId,
        amount: food.defaultAmount,
      }));
    return [...localHits, ...remoteDeduped];
  }, [localHits, shouldFetchRemote, remoteState, trimmedQuery]);

  const handleBarcodeLookup = async () => {
    if (!looksLikeBarcode) return;
    setBarcodeLoading(true);
    setBarcodeError(null);
    const res = await lookupBarcodePolish(trimmedQuery, {
      customFoods,
      onlineEnabled: onlineFoodDbEnabled,
      usEnabled: usOnlineFoodDbEnabled,
      fatSecretEnabled: fatSecretOnlineFoodDbEnabled,
    });
    setBarcodeLoading(false);
    if (res.item) {
      addFood(res.item);
    } else {
      setBarcodeError(`No product found for barcode ${trimmedQuery}.`);
    }
  };

  const stepItem = (itemId: string, direction: -1 | 1) => {
    setItems((prev) => prev.map((item) => (item.id === itemId ? stepSavedMealItem(item, direction) : item)));
  };

  const cycleItemUnit = (itemId: string) => {
    setItems((prev) =>
      prev.map((item) => {
        if (item.id !== itemId || item.source === "quick-add") return item;
        const options = buildServingOptions(item, recents, customFoods);
        return cycleSavedMealItemUnit(item, options);
      }),
    );
  };

  const removeItem = (itemId: string) => {
    setItems((prev) => prev.filter((item) => item.id !== itemId));
  };

  const addFood = (food: FoodItem, servingId?: string, amount?: number) => {
    setItems((prev) => [...prev, foodToSavedMealItem(food, servingId, amount)]);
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
        onlineFoodDbEnabled={onlineFoodDbEnabled}
        usOnlineFoodDbEnabled={usOnlineFoodDbEnabled}
        fatSecretOnlineFoodDbEnabled={fatSecretOnlineFoodDbEnabled}
        showGlycemicIndex={showGlycemicIndex}
        onClose={() => setScannerOpen(false)}
        onFoodFound={(food, servingId, amount) => addFood(food, servingId, amount)}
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
              ref={setScrollView}
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={st.hourStrip}
              onLayout={onStripLayout}
              onContentSizeChange={onContentSizeChange}
            >
              {visibleHours.map((h) => {
                const active = hour === h;
                return (
                  <View key={h} onLayout={getChipOnLayout(h)}>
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
              <Badge
                label={onlineSourcesLabel ? `Recents + ${onlineSourcesLabel}` : "Recents + Local DB"}
                tone="primary"
              />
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
                title={`Add barcode ${trimmedQuery} from Food DB`}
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
              No matching products for &ldquo;{trimmedQuery}&rdquo;.
            </Text>
          ) : (
            autocompleteHits.map(({ food, origin, servingId, amount }) => {
              const serving = resolveServing(food, servingId);
              const grams = computeTotalGrams(serving.grams, amount);
              const kcal = computeEntryNutrition(food.per100g, grams).kcal;
              const badge =
                origin === "recent"
                  ? { label: "Recent", tone: "success" as const }
                  : origin === "history"
                    ? { label: "History", tone: "success" as const }
                    : sourceBadgeLabel(food.source, food.aiRecognized);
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
                      {formatAmountLabel(amount, serving.label, grams)} · {formatKcal(kcal)} kcal
                    </Text>
                  </View>
                  <Tappable
                    label={`Add ${food.name} to meal`}
                    onPress={() => addFood(food, servingId, amount)}
                    style={st.addMiniBtn}
                  >
                    <Icon name="plus" size={18} color="primary" />
                  </Tappable>
                </View>
              );
            })
          )}
          {autocompleteHits.some((hit) => hit.food.source === "fatsecret") ? (
            <Text variant="caption" color="textSubtle">
              Powered by FatSecret
            </Text>
          ) : null}
        </Card>
      </ScrollView>
    </Sheet>
  );
}
