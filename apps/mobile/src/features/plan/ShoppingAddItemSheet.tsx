import { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, ScrollView, View } from "react-native";
import {
  buildShoppingItemKey,
  formatGramsWithUnit,
  inferShoppingAisle,
  searchFoodsLocally,
  SHOPPING_AISLE_LABELS,
  SHOPPING_AISLE_ORDER,
  type FoodItem,
  type ShoppingAisle,
  type ShoppingListViewItem,
} from "@diana/contracts";
import { BarcodeScannerSheet } from "@/features/entry/BarcodeScannerSheet";
import { searchLocalPolishCatalog, searchRemotePolishFoods } from "@/lib/foodSearch";
import { searchLoggedFoods, type LoggedFoodRecord } from "@/lib/historicFoods";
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
  layout,
  radius,
  space,
  useColors,
} from "@/ui";
import {
  buildDuplicateOrReopenWarning,
  formatPackQuantityLabel,
  resolveFoodDefaultPack,
  type ResolvedFoodPack,
} from "./shoppingSheetHelpers";

type SourceFilter = "all" | "recents" | "staples" | "online";

const SOURCE_FILTERS: readonly { id: SourceFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "recents", label: "Recents" },
  { id: "staples", label: "Staples" },
  { id: "online", label: "Online" },
];

export type ShoppingAddItemSheetProps = {
  visible: boolean;
  onClose: () => void;
  targetListLabel: string;
  existingItems: readonly ShoppingListViewItem[];
  aisleOverridesByKey: Readonly<Record<string, ShoppingAisle>>;
  recentFoods: readonly FoodItem[];
  customFoods: readonly FoodItem[];
  curatedStaples: readonly FoodItem[];
  onlineSourcesEnabled: boolean;
  onAddFoodItem: (input: {
    foodId?: string;
    name: string;
    grams?: number;
    count?: number;
    unitLabel?: string;
    quantityLabel?: string;
    aisle: ShoppingAisle;
  }) => Promise<string | null>;
  onUndoAddItem: (itemId: string) => Promise<void>;
};

const useSt = themedStyles((c) => ({
  root: {
    flex: 1,
    minHeight: 0,
  },
  topArea: {
    paddingHorizontal: space.lg,
    paddingTop: space.md,
    paddingBottom: space.sm,
    gap: space.sm,
    borderBottomWidth: 1,
    borderBottomColor: c.border,
    backgroundColor: c.surface,
  },
  searchRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
  },
  filterRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.xs,
  },
  filterChip: {
    minHeight: layout.touch,
    paddingHorizontal: space.md,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.surfaceMuted,
    alignItems: "center",
    justifyContent: "center",
  },
  filterChipActive: {
    borderColor: c.primary,
    backgroundColor: c.primarySoft,
  },
  undoBanner: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
    paddingHorizontal: space.md,
    paddingVertical: space.xs,
    borderRadius: radius.md,
    backgroundColor: c.successBg,
    borderWidth: 1,
    borderColor: c.success,
  },
  scrollContent: {
    padding: space.lg,
    gap: space.md,
    paddingBottom: space.xl,
  },
  selectedCard: {
    gap: space.md,
  },
  selectedHeader: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: space.sm,
  },
  selectedTitleCol: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  warningBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.md,
    borderWidth: 1,
  },
  warningBoxReopen: {
    backgroundColor: c.warningBg,
    borderColor: c.warning,
  },
  warningBoxDuplicate: {
    backgroundColor: c.primarySoft,
    borderColor: c.primaryTint,
  },
  stepperRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
  },
  stepperValueBtn: {
    flex: 1,
    minHeight: layout.touch,
    paddingHorizontal: space.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: c.borderStrong,
    backgroundColor: c.surfaceMuted,
    alignItems: "center",
    justifyContent: "center",
  },
  aisleSection: {
    gap: space.xs,
  },
  aisleChips: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.xs,
  },
  aisleChip: {
    minHeight: layout.touch,
    paddingHorizontal: space.sm,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.surfaceMuted,
    alignItems: "center",
    justifyContent: "center",
  },
  aisleChipActive: {
    borderColor: c.primary,
    backgroundColor: c.primarySoft,
  },
  resultRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    minHeight: layout.touch + 10,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.surface,
    gap: space.sm,
  },
  resultTextCol: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  resultMetaRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: space.xs,
  },
  loadingRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    paddingVertical: space.xs,
  },
  customFooterRow: {
    minHeight: layout.touch,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: c.primaryTint,
    backgroundColor: c.primarySoft,
  },
  customFooterText: {
    flex: 1,
    minWidth: 0,
  },
  inlineActions: {
    flexDirection: "row",
    gap: space.sm,
  },
}));

function resolveInitialAisle(food: FoodItem, overrides: Readonly<Record<string, ShoppingAisle>>): ShoppingAisle {
  const key = buildShoppingItemKey({ foodId: food.id, name: food.name });
  if (Object.hasOwn(overrides, key)) {
    const byKey = overrides[key];
    if (byKey) return byKey;
  }
  if (Object.hasOwn(overrides, food.id)) {
    const byId = overrides[food.id];
    if (byId) return byId;
  }
  return inferShoppingAisle(food.name, food.category);
}

export function ShoppingAddItemSheet(props: ShoppingAddItemSheetProps) {
  if (!props.visible) return null;
  return <ShoppingAddItemSheetContent {...props} />;
}

function ShoppingAddItemSheetContent({
  visible,
  onClose,
  targetListLabel,
  existingItems,
  aisleOverridesByKey,
  recentFoods,
  customFoods,
  curatedStaples,
  onlineSourcesEnabled,
  onAddFoodItem,
  onUndoAddItem,
}: ShoppingAddItemSheetProps) {
  const st = useSt();
  const colors = useColors();

  const [query, setQuery] = useState("");
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>("all");
  const [searchFocusKey, setSearchFocusKey] = useState(0);

  const [remoteResult, setRemoteResult] = useState<{ query: string; items: FoodItem[] }>({
    query: "",
    items: [],
  });

  const [selectedFood, setSelectedFood] = useState<FoodItem | null>(null);
  const [selectedPack, setSelectedPack] = useState<ResolvedFoodPack | null>(null);
  const [selectedGrams, setSelectedGrams] = useState(100);
  const [selectedCount, setSelectedCount] = useState<number | undefined>(undefined);
  const [directGramsText, setDirectGramsText] = useState("100");
  const [editingGramsDirect, setEditingGramsDirect] = useState(false);
  const [selectedAisle, setSelectedAisle] = useState<ShoppingAisle>("other");

  const [customMode, setCustomMode] = useState(false);
  const [customName, setCustomName] = useState("");
  const [customQtyLabel, setCustomQtyLabel] = useState("");
  const [customAisle, setCustomAisle] = useState<ShoppingAisle>("other");

  const [submitting, setSubmitting] = useState(false);
  const [lastAdded, setLastAdded] = useState<{ id: string | null; name: string } | null>(null);
  const [scannerOpen, setScannerOpen] = useState(false);

  const trimmedQuery = query.trim();
  const canQueryRemote = trimmedQuery.length >= 2 && (onlineSourcesEnabled || sourceFilter !== "online");

  useEffect(() => {
    if (!canQueryRemote) return;

    const controller = new AbortController();
    const activeQuery = trimmedQuery;
    const timer = setTimeout(() => {
      void searchRemotePolishFoods(activeQuery, {
        enabled: onlineSourcesEnabled,
        limit: 20,
        signal: controller.signal,
      }).then((res) => {
        if (!controller.signal.aborted) {
          setRemoteResult({ query: activeQuery, items: res.items });
        }
      });
    }, 250);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [canQueryRemote, trimmedQuery, onlineSourcesEnabled]);

  const remoteFoods = useMemo(
    () => (canQueryRemote && remoteResult.query === trimmedQuery ? remoteResult.items : []),
    [canQueryRemote, remoteResult, trimmedQuery],
  );
  const remoteLoading = canQueryRemote && remoteResult.query !== trimmedQuery;

  const loggedCatalog = useMemo<LoggedFoodRecord[]>(
    () =>
      recentFoods.map((food, idx) => ({
        food,
        lastServingId: food.defaultServingId,
        lastAmount: food.defaultAmount,
        lastUsedAt: new Date(1_700_000_000_000 - idx * 1000).toISOString(),
        useCount: 1,
        origin: "recent",
      })),
    [recentFoods],
  );

  const recentHits = useMemo(
    () => searchLoggedFoods(loggedCatalog, query, { emptyLimit: 12, searchLimit: 20 }).map((r) => r.food),
    [loggedCatalog, query],
  );

  const stapleHits = useMemo(() => {
    const trimmed = query.trim();
    const localCatalogHits = trimmed
      ? searchLocalPolishCatalog(trimmed, customFoods, 25)
      : [...customFoods, ...curatedStaples].slice(0, 15);
    if (!trimmed) return localCatalogHits;
    const extraCurated = curatedStaples.length > 0 ? searchFoodsLocally(curatedStaples, trimmed, 15) : [];
    const seen = new Set<string>();
    const merged: FoodItem[] = [];
    for (const item of [...localCatalogHits, ...extraCurated]) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      merged.push(item);
    }
    return merged;
  }, [query, customFoods, curatedStaples]);

  const visibleResults = useMemo(() => {
    const ordered: FoodItem[] = [];
    const seen = new Set<string>();
    const pushList = (list: readonly FoodItem[]) => {
      for (const food of list) {
        if (seen.has(food.id)) continue;
        seen.add(food.id);
        ordered.push(food);
      }
    };

    if (sourceFilter === "recents") {
      pushList(recentHits);
    } else if (sourceFilter === "staples") {
      pushList(stapleHits);
    } else if (sourceFilter === "online") {
      pushList(remoteFoods);
    } else {
      pushList(recentHits);
      pushList(stapleHits);
      pushList(remoteFoods);
    }
    return ordered.slice(0, 35);
  }, [sourceFilter, recentHits, stapleHits, remoteFoods]);

  const handleSelectFood = (food: FoodItem) => {
    const pack = resolveFoodDefaultPack(food);
    setCustomMode(false);
    setSelectedFood(food);
    setSelectedPack(pack);
    setSelectedGrams(pack.defaultGrams);
    setSelectedCount(pack.defaultCount);
    setDirectGramsText(String(Math.round(pack.defaultGrams)));
    setEditingGramsDirect(false);
    setSelectedAisle(resolveInitialAisle(food, aisleOverridesByKey));
  };

  const handleStepQuantity = (direction: -1 | 1) => {
    if (!selectedPack) return;
    if (selectedPack.isPackBased && selectedPack.unitLabel) {
      const baseCount = selectedCount ?? Math.max(1, Math.round(selectedGrams / selectedPack.stepGrams));
      const nextCount = Math.max(1, baseCount + direction);
      const nextGrams = Math.round(nextCount * selectedPack.stepGrams * 100) / 100;
      setSelectedCount(nextCount);
      setSelectedGrams(nextGrams);
      setDirectGramsText(String(Math.round(nextGrams)));
    } else {
      const nextGrams = Math.max(10, Math.round((selectedGrams + direction * selectedPack.stepGrams) * 100) / 100);
      setSelectedCount(undefined);
      setSelectedGrams(nextGrams);
      setDirectGramsText(String(Math.round(nextGrams)));
    }
  };

  const handleDirectGramsChange = (text: string) => {
    setDirectGramsText(text);
    const parsed = Number(text.replace(",", "."));
    if (Number.isFinite(parsed) && parsed > 0) {
      setSelectedGrams(Math.round(parsed * 100) / 100);
      setSelectedCount(undefined);
    }
  };

  const duplicateWarning = useMemo(() => {
    if (!selectedFood) return null;
    return buildDuplicateOrReopenWarning({
      foodId: selectedFood.id,
      name: selectedFood.name,
      addedGrams: selectedGrams,
      existingItems,
    });
  }, [selectedFood, selectedGrams, existingItems]);

  const handleConfirmAddFood = async () => {
    if (!selectedFood || submitting || selectedGrams <= 0) return;
    setSubmitting(true);
    try {
      const packUnit = selectedCount !== undefined ? selectedPack?.unitLabel : undefined;
      const qtyLabel = formatPackQuantityLabel({
        grams: selectedGrams,
        ...(selectedCount !== undefined ? { count: selectedCount } : {}),
        ...(packUnit ? { unitLabel: packUnit } : {}),
      });
      const createdId = await onAddFoodItem({
        foodId: selectedFood.id,
        name: selectedFood.name,
        grams: selectedGrams,
        ...(selectedCount !== undefined ? { count: selectedCount } : {}),
        ...(packUnit ? { unitLabel: packUnit } : {}),
        quantityLabel: qtyLabel,
        aisle: selectedAisle,
      });
      setLastAdded({ id: createdId, name: selectedFood.name });
      setSelectedFood(null);
      setSelectedPack(null);
      setEditingGramsDirect(false);
      setQuery("");
      setSearchFocusKey((k) => k + 1);
    } finally {
      setSubmitting(false);
    }
  };

  const handleOpenCustomMode = () => {
    const trimmed = query.trim();
    if (!trimmed) return;
    setSelectedFood(null);
    setSelectedPack(null);
    setCustomMode(true);
    setCustomName(trimmed);
    setCustomQtyLabel("");
    setCustomAisle(inferShoppingAisle(trimmed));
  };

  const handleConfirmAddCustom = async () => {
    const trimmedName = customName.trim();
    if (!trimmedName || submitting) return;
    setSubmitting(true);
    try {
      const trimmedQty = customQtyLabel.trim();
      const createdId = await onAddFoodItem({
        name: trimmedName,
        ...(trimmedQty ? { quantityLabel: trimmedQty } : {}),
        aisle: customAisle,
      });
      setLastAdded({ id: createdId, name: trimmedName });
      setCustomMode(false);
      setCustomName("");
      setCustomQtyLabel("");
      setQuery("");
      setSearchFocusKey((k) => k + 1);
    } finally {
      setSubmitting(false);
    }
  };

  const handleUndo = async () => {
    if (!lastAdded) return;
    const itemId = lastAdded.id;
    setLastAdded(null);
    if (itemId) {
      await onUndoAddItem(itemId);
    }
  };

  const showPinnedCustomFooter = trimmedQuery.length > 0 && !customMode;

  const footer = showPinnedCustomFooter ? (
    <Tappable label={`Add ${trimmedQuery} as custom item`} onPress={handleOpenCustomMode} style={st.customFooterRow}>
      <Icon name="plus" size={18} color="primary" />
      <Text variant="smallStrong" color="primary" numberOfLines={1} style={st.customFooterText}>
        Add &ldquo;{trimmedQuery}&rdquo; as custom item
      </Text>
      <Icon name="chevronRight" size={18} color="primary" />
    </Tappable>
  ) : undefined;

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      title="Add to shopping list"
      subtitle={targetListLabel}
      variant="full"
      footer={footer}
    >
      <View style={st.root}>
        <View style={st.topArea}>
          <View style={st.searchRow}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <TextField
                key={searchFocusKey}
                value={query}
                onChangeText={(text) => {
                  setQuery(text);
                  if (selectedFood && text.length > 0) {
                    setSelectedFood(null);
                    setSelectedPack(null);
                  }
                  if (customMode) {
                    setCustomMode(false);
                  }
                }}
                placeholder="Search foods, staples, or brands…"
                leadingIcon="search"
                autoFocus={visible}
                returnKeyType="search"
                clearable
              />
            </View>
            <Button
              title="Scan"
              icon="barcode"
              variant="outline"
              size="sm"
              onPress={() => setScannerOpen(true)}
              style={{ minHeight: layout.touch }}
            />
          </View>

          <View style={st.filterRow}>
            {SOURCE_FILTERS.map((f) => {
              const active = sourceFilter === f.id;
              return (
                <Tappable
                  key={f.id}
                  label={`Filter by ${f.label}`}
                  selected={active}
                  onPress={() => setSourceFilter(f.id)}
                  style={[st.filterChip, active ? st.filterChipActive : null]}
                >
                  <Text variant="smallStrong" color={active ? "primary" : "textMuted"}>
                    {f.label}
                  </Text>
                </Tappable>
              );
            })}
          </View>

          {lastAdded ? (
            <View style={st.undoBanner}>
              <Text variant="smallStrong" color="success" numberOfLines={1} style={{ flex: 1 }}>
                Added {lastAdded.name}
              </Text>
              {lastAdded.id ? (
                <Button
                  title="Undo"
                  variant="ghost"
                  size="sm"
                  onPress={() => {
                    void handleUndo();
                  }}
                />
              ) : null}
            </View>
          ) : null}
        </View>

        <ScrollView contentContainerStyle={st.scrollContent} keyboardShouldPersistTaps="handled">
          {selectedFood && selectedPack ? (
            <Card style={st.selectedCard}>
              <View style={st.selectedHeader}>
                <View style={st.selectedTitleCol}>
                  <Text variant="bodyStrong">{selectedFood.name}</Text>
                  {selectedFood.brand ? (
                    <Text variant="caption" color="textMuted">
                      {selectedFood.brand}
                    </Text>
                  ) : null}
                </View>
                <IconButton
                  icon="close"
                  label="Clear selected food"
                  size={18}
                  color="textMuted"
                  onPress={() => {
                    setSelectedFood(null);
                    setSelectedPack(null);
                  }}
                />
              </View>

              {duplicateWarning ? (
                <View
                  style={[
                    st.warningBox,
                    duplicateWarning.kind === "reopens-bought" ? st.warningBoxReopen : st.warningBoxDuplicate,
                  ]}
                >
                  <Icon
                    name={duplicateWarning.kind === "reopens-bought" ? "bolt" : "checkCircle"}
                    size={18}
                    color={duplicateWarning.kind === "reopens-bought" ? "warning" : "primary"}
                  />
                  <Text
                    variant="smallStrong"
                    color={duplicateWarning.kind === "reopens-bought" ? "warning" : "primary"}
                    style={{ flex: 1 }}
                  >
                    {duplicateWarning.message}
                  </Text>
                </View>
              ) : null}

              <View style={st.stepperRow}>
                <IconButton
                  icon="minus"
                  label="Decrease quantity"
                  variant="surface"
                  onPress={() => handleStepQuantity(-1)}
                />
                <Tappable
                  label="Edit grams directly"
                  onPress={() => setEditingGramsDirect((prev) => !prev)}
                  style={st.stepperValueBtn}
                >
                  <Text variant="bodyStrong" tabular>
                    {formatPackQuantityLabel({
                      grams: selectedGrams,
                      ...(selectedCount !== undefined ? { count: selectedCount } : {}),
                      ...(selectedCount !== undefined && selectedPack.unitLabel
                        ? { unitLabel: selectedPack.unitLabel }
                        : {}),
                    })}
                  </Text>
                </Tappable>
                <IconButton
                  icon="plus"
                  label="Increase quantity"
                  variant="surface"
                  onPress={() => handleStepQuantity(1)}
                />
              </View>

              {editingGramsDirect ? (
                <TextField
                  label="Exact weight"
                  value={directGramsText}
                  onChangeText={handleDirectGramsChange}
                  keyboardType="decimal-pad"
                  suffix="g"
                  placeholder="100"
                />
              ) : null}

              <View style={st.aisleSection}>
                <Text variant="caption" color="textMuted">
                  AISLE
                </Text>
                <View style={st.aisleChips}>
                  {SHOPPING_AISLE_ORDER.map((aisle) => {
                    const active = selectedAisle === aisle;
                    return (
                      <Tappable
                        key={aisle}
                        label={`Set aisle to ${SHOPPING_AISLE_LABELS[aisle]}`}
                        selected={active}
                        onPress={() => setSelectedAisle(aisle)}
                        style={[st.aisleChip, active ? st.aisleChipActive : null]}
                      >
                        <Text variant="caption" color={active ? "primary" : "textMuted"}>
                          {SHOPPING_AISLE_LABELS[aisle]}
                        </Text>
                      </Tappable>
                    );
                  })}
                </View>
              </View>

              <Button
                title="Add"
                icon="plus"
                fullWidth
                loading={submitting}
                disabled={selectedGrams <= 0}
                onPress={() => {
                  void handleConfirmAddFood();
                }}
              />
            </Card>
          ) : customMode ? (
            <Card style={st.selectedCard}>
              <View style={st.selectedHeader}>
                <View style={st.selectedTitleCol}>
                  <Text variant="bodyStrong">Custom item</Text>
                  <Text variant="caption" color="textMuted">
                    Add a household or free-text item
                  </Text>
                </View>
                <IconButton
                  icon="close"
                  label="Cancel custom item"
                  size={18}
                  color="textMuted"
                  onPress={() => setCustomMode(false)}
                />
              </View>

              <TextField
                label="Item name"
                value={customName}
                onChangeText={(text) => {
                  setCustomName(text);
                  if (text.trim().length > 0) {
                    setCustomAisle(inferShoppingAisle(text));
                  }
                }}
                placeholder="e.g. Paper towels"
              />

              <TextField
                label="Quantity (optional)"
                value={customQtyLabel}
                onChangeText={setCustomQtyLabel}
                placeholder="e.g. 2 rolls, 1 pack"
              />

              <View style={st.aisleSection}>
                <Text variant="caption" color="textMuted">
                  AISLE
                </Text>
                <View style={st.aisleChips}>
                  {SHOPPING_AISLE_ORDER.map((aisle) => {
                    const active = customAisle === aisle;
                    return (
                      <Tappable
                        key={aisle}
                        label={`Set custom item aisle to ${SHOPPING_AISLE_LABELS[aisle]}`}
                        selected={active}
                        onPress={() => setCustomAisle(aisle)}
                        style={[st.aisleChip, active ? st.aisleChipActive : null]}
                      >
                        <Text variant="caption" color={active ? "primary" : "textMuted"}>
                          {SHOPPING_AISLE_LABELS[aisle]}
                        </Text>
                      </Tappable>
                    );
                  })}
                </View>
              </View>

              <View style={st.inlineActions}>
                <Button title="Cancel" variant="outline" onPress={() => setCustomMode(false)} style={{ flex: 1 }} />
                <Button
                  title="Add custom item"
                  icon="plus"
                  loading={submitting}
                  disabled={customName.trim().length === 0}
                  onPress={() => {
                    void handleConfirmAddCustom();
                  }}
                  style={{ flex: 1 }}
                />
              </View>
            </Card>
          ) : (
            <>
              {remoteLoading ? (
                <View style={st.loadingRow}>
                  <ActivityIndicator size="small" color={colors.primary} />
                  <Text variant="caption" color="textMuted">
                    Searching online database…
                  </Text>
                </View>
              ) : null}

              {visibleResults.length > 0 ? (
                visibleResults.map((food) => {
                  const pack = resolveFoodDefaultPack(food);
                  const warning = buildDuplicateOrReopenWarning({
                    foodId: food.id,
                    name: food.name,
                    addedGrams: pack.defaultGrams,
                    existingItems,
                  });
                  return (
                    <Tappable
                      key={food.id}
                      label={`Select ${food.name}`}
                      onPress={() => handleSelectFood(food)}
                      style={st.resultRow}
                    >
                      <View style={st.resultTextCol}>
                        <Text variant="bodyStrong" numberOfLines={2}>
                          {food.name}
                        </Text>
                        <View style={st.resultMetaRow}>
                          {food.brand ? (
                            <Text variant="caption" color="textMuted" numberOfLines={1}>
                              {food.brand}
                            </Text>
                          ) : null}
                          <Text variant="caption" color="textMuted" tabular>
                            {pack.displayLabel}
                          </Text>
                          {warning ? (
                            <Badge
                              label={
                                warning.kind === "reopens-bought"
                                  ? `Bought · +${formatGramsWithUnit(pack.defaultGrams)}`
                                  : "On list"
                              }
                              tone={warning.kind === "reopens-bought" ? "warning" : "primary"}
                            />
                          ) : null}
                        </View>
                      </View>
                      <Icon name="plus" size={20} color="primary" />
                    </Tappable>
                  );
                })
              ) : (
                <Card tone="muted">
                  <Text variant="small" color="textMuted">
                    {trimmedQuery.length > 0
                      ? `No matching foods for "${trimmedQuery}". Use the button below to add it as a custom item.`
                      : "Start typing to search your recent foods, Polish staples, or online catalog."}
                  </Text>
                </Card>
              )}
            </>
          )}
        </ScrollView>
      </View>

      <BarcodeScannerSheet
        visible={scannerOpen}
        customFoods={customFoods}
        onlineFoodDbEnabled={onlineSourcesEnabled}
        onClose={() => setScannerOpen(false)}
        onFoodFound={(food) => {
          setScannerOpen(false);
          handleSelectFood(food);
        }}
      />
    </Sheet>
  );
}
