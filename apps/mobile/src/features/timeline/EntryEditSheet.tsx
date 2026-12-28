import { useEffect, useMemo, useState } from "react";
import { Keyboard, Platform, ScrollView, View } from "react-native";
import { router } from "expo-router";
import {
  classifyFoodGlBand,
  classifyGiBand,
  computeAvailableCarbs,
  computeFoodGlycemicLoad,
  computeTotalGrams,
  formatAmountLabel,
  formatGrams,
  formatHour,
  formatKcal,
  pickFoodHealthMetadata,
  roundKcal,
  roundMacro,
  type FoodEntry,
  type FoodItem,
  type Hour,
  type MealHealthBadgeTone,
  type RecentFood,
  type ServingOption,
} from "@diana/contracts";
import { track } from "@/features/analytics";
import {
  formatExtendedNutrientsSummary,
  resolveEntryExtendedNutrients,
} from "@/features/shared/extendedNutrientsHelpers";
import { parseOptionalGlycemicIndex, resolveEntryGlycemicIndex } from "@/features/shared/glycemicHelpers";
import { GlycemicPill } from "@/features/shared/GlycemicPill";
import { buildCompactHealthSignals, evaluateSingleEntryHealth } from "@/features/shared/healthHelpers";
import { HealthInsightsSection } from "@/features/shared/HealthInsightsSection";
import {
  buildServingOptions,
  DAYTIME_HOURS,
  formatServingChipLabel,
  isGramServing,
  useAutoCenterHourStrip,
} from "@/features/shared/mealFormHelpers";
import type { EntryUpdatePatch } from "@/store/foodLogEngine";
import { useFoodLog } from "@/store/foodLogStore";
import { Badge, Button, Card, Sheet, Tappable, Text, TextField, themedStyles, radius, space } from "@/ui";

const useSt = themedStyles((c) => ({
  pinnedTop: {
    paddingHorizontal: space.lg,
    paddingTop: space.md,
    paddingBottom: space.sm,
    gap: space.sm,
    flexShrink: 0,
  },
  scroll: {
    flexShrink: 1,
    minHeight: 0,
  },
  content: {
    paddingHorizontal: space.lg,
    paddingTop: space.xs,
    paddingBottom: space.lg,
    gap: space.md,
  },
  summaryCard: {
    gap: space.xs,
  },
  summaryRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.md,
  },
  summaryLeft: {
    flexShrink: 1,
    minWidth: 0,
    gap: 2,
  },
  extendedRow: {
    borderTopWidth: 1,
    borderTopColor: c.border,
    paddingTop: space.xs,
    gap: space.xs,
  },
  glycemicRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
    flexWrap: "wrap",
  },
  healthStrip: {
    borderTopWidth: 1,
    borderTopColor: c.border,
    paddingTop: space.xs,
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.xs,
  },
  healthChip: {
    maxWidth: "100%",
    flexShrink: 1,
    minHeight: 28,
    justifyContent: "center",
    paddingHorizontal: space.sm,
    paddingVertical: 4,
    borderRadius: radius.pill,
    borderWidth: 1,
  },
  healthChipDanger: {
    backgroundColor: c.dangerBg,
    borderColor: c.danger,
  },
  healthChipWarning: {
    backgroundColor: c.warningBg,
    borderColor: c.warning,
  },
  healthChipSuccess: {
    backgroundColor: c.successBg,
    borderColor: c.success,
  },
  segmentedControl: {
    flexDirection: "row",
    padding: 3,
    borderRadius: radius.md,
    backgroundColor: c.surfaceMuted,
    borderWidth: 1,
    borderColor: c.border,
    gap: space.xs,
  },
  segmentBtn: {
    flex: 1,
    minHeight: 36,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: space.xs,
    paddingVertical: space.xs,
    paddingHorizontal: space.sm,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: "transparent",
  },
  segmentBtnActive: {
    backgroundColor: c.surfaceElevated,
    borderColor: c.border,
  },
  attentionBadge: {
    minWidth: 18,
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: radius.pill,
    alignItems: "center",
    justifyContent: "center",
  },
  attentionBadgeDanger: {
    backgroundColor: c.dangerBg,
  },
  attentionBadgeWarning: {
    backgroundColor: c.warningBg,
  },
  macroBadges: {
    flexDirection: "row",
    justifyContent: "flex-end",
    flexShrink: 1,
    gap: space.xs,
    flexWrap: "wrap",
  },
  presetRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.sm,
  },
  chip: {
    paddingHorizontal: space.md,
    paddingVertical: space.xs,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: c.borderStrong,
    backgroundColor: c.surface,
  },
  chipActive: {
    borderColor: c.primary,
    backgroundColor: c.primarySoft,
  },
  actionRow: {
    flexDirection: "row",
    gap: space.sm,
  },
  hourScroll: {
    flexDirection: "row",
    gap: space.xs,
  },
}));

type EntryEditProps = {
  entry: FoodEntry;
  recents?: readonly RecentFood[];
  customFoods?: readonly FoodItem[];
  showGlycemicIndex?: boolean;
  onClose: () => void;
  onSave: (entryId: string, patch: EntryUpdatePatch) => void;
  onCopy: (entry: FoodEntry) => void;
  onMove: (entry: FoodEntry) => void;
  onDelete: (entryId: string) => void;
};

export function EntryEditSheet(props: Omit<EntryEditProps, "entry"> & { entry: FoodEntry | null }) {
  if (!props.entry) return null;
  return <EntryEditSheetContent key={props.entry.id} {...props} entry={props.entry} />;
}

function EntryEditSheetContent({
  entry,
  recents = [],
  customFoods = [],
  showGlycemicIndex = false,
  onClose,
  onSave,
  onCopy,
  onMove,
  onDelete,
}: EntryEditProps) {
  const st = useSt();
  const { state: foodLogState } = useFoodLog();
  const showAlcohol = foodLogState.showAlcohol;
  const servingOptions = useMemo(() => buildServingOptions(entry, recents, customFoods), [entry, recents, customFoods]);
  const [selectedServingId, setSelectedServingId] = useState(entry.servingId);
  const [amountText, setAmountText] = useState(String(entry.amount));
  const [hour, setHour] = useState<Hour>(entry.hour);
  const [activeTab, setActiveTab] = useState<"edit" | "health">("edit");
  const [keyboardVisible, setKeyboardVisible] = useState(false);

  useEffect(() => {
    const showEvent = Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow";
    const hideEvent = Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide";
    const showSub = Keyboard.addListener(showEvent, () => setKeyboardVisible(true));
    const hideSub = Keyboard.addListener(hideEvent, () => setKeyboardVisible(false));
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  const visibleHours = entry.hour < 6 ? [entry.hour, ...DAYTIME_HOURS] : DAYTIME_HOURS;
  const [name, setName] = useState(entry.name);
  const [kcalText, setKcalText] = useState(String(entry.kcal));
  const [proteinText, setProteinText] = useState(String(entry.protein));
  const [fatText, setFatText] = useState(String(entry.fat));
  const [carbsText, setCarbsText] = useState(String(entry.carbs));
  const [fiberText, setFiberText] = useState(entry.fiber !== undefined ? String(entry.fiber) : "");
  const [fiberTouched, setFiberTouched] = useState(false);
  const [giText, setGiText] = useState(entry.glycemicIndex !== undefined ? String(entry.glycemicIndex) : "");
  const [giTouched, setGiTouched] = useState(false);
  const [alcoholText, setAlcoholText] = useState(entry.alcohol !== undefined ? String(entry.alcohol) : "");
  const [alcoholTouched, setAlcoholTouched] = useState(false);

  const isQuickAdd = entry.source === "quick-add";
  const activeServing = servingOptions.find((s) => s.id === selectedServingId) ??
    servingOptions[0] ?? { id: entry.servingId, label: entry.servingLabel, grams: entry.servingGrams };

  const rawParsedAmount = Number(amountText.trim().replace(",", "."));
  const isAmountValid = Number.isFinite(rawParsedAmount) && rawParsedAmount > 0;
  const fallbackAmountInActiveUnit =
    activeServing.grams > 0 ? Math.max(0.1, entry.totalGrams / activeServing.grams) : entry.amount;
  const parsedAmount = isAmountValid ? Math.max(0.1, rawParsedAmount) : fallbackAmountInActiveUnit;
  const nextTotalGrams = Math.max(0.1, computeTotalGrams(activeServing.grams, parsedAmount));
  const ratio = entry.totalGrams > 0 ? nextTotalGrams / entry.totalGrams : 1;

  const previewKcal = isQuickAdd ? roundKcal(Number(kcalText.replace(",", ".")) || 0) : roundKcal(entry.kcal * ratio);
  const previewP = isQuickAdd
    ? roundMacro(Number(proteinText.replace(",", ".")) || 0)
    : roundMacro(entry.protein * ratio);
  const previewF = isQuickAdd ? roundMacro(Number(fatText.replace(",", ".")) || 0) : roundMacro(entry.fat * ratio);
  const previewC = isQuickAdd ? roundMacro(Number(carbsText.replace(",", ".")) || 0) : roundMacro(entry.carbs * ratio);
  const scaledFiber = !isQuickAdd && entry.fiber !== undefined ? roundMacro(entry.fiber * ratio) : entry.fiber;
  const displayedFiberText = fiberTouched ? fiberText : scaledFiber !== undefined ? String(scaledFiber) : "";
  const trimmedFiberText = fiberText.trim().replace(",", ".");
  const parsedEditedFiber = trimmedFiberText === "" ? null : Number(trimmedFiberText);
  const validEditedFiber =
    parsedEditedFiber !== null && Number.isFinite(parsedEditedFiber) && parsedEditedFiber >= 0
      ? roundMacro(parsedEditedFiber)
      : null;
  const fiberInvalid = fiberTouched && trimmedFiberText !== "" && validEditedFiber === null;
  const previewFiber: number | undefined = fiberTouched
    ? validEditedFiber !== null
      ? validEditedFiber
      : undefined
    : scaledFiber;

  const scaledAlcohol = !isQuickAdd && entry.alcohol !== undefined ? roundMacro(entry.alcohol * ratio) : entry.alcohol;
  const displayedAlcoholText = alcoholTouched ? alcoholText : scaledAlcohol !== undefined ? String(scaledAlcohol) : "";
  const trimmedAlcoholText = alcoholText.trim().replace(",", ".");
  const parsedEditedAlcohol = trimmedAlcoholText === "" ? null : Number(trimmedAlcoholText);
  const validEditedAlcohol =
    parsedEditedAlcohol !== null &&
    Number.isFinite(parsedEditedAlcohol) &&
    parsedEditedAlcohol >= 0 &&
    parsedEditedAlcohol <= 500
      ? roundMacro(parsedEditedAlcohol)
      : null;
  const alcoholInvalid = showAlcohol && alcoholTouched && trimmedAlcoholText !== "" && validEditedAlcohol === null;
  const previewAlcohol: number | undefined = alcoholTouched
    ? validEditedAlcohol !== null
      ? validEditedAlcohol
      : undefined
    : scaledAlcohol;

  const resolvedExtended = resolveEntryExtendedNutrients(entry, nextTotalGrams, recents, customFoods);
  const previewExtended = {
    ...resolvedExtended,
    ...(fiberTouched ? { fiber: previewFiber } : {}),
    ...(alcoholTouched ? { alcohol: previewAlcohol } : {}),
  };
  const previewExtendedSummary = formatExtendedNutrientsSummary(previewExtended, { showAlcohol });

  const parsedGi = parseOptionalGlycemicIndex(giText);
  const giInvalid = giTouched && !parsedGi.valid;
  const previewGiValue = giTouched ? parsedGi.value : entry.glycemicIndex;
  const previewGlycemic = (() => {
    if (!showGlycemicIndex) return null;
    const previewEntry = {
      foodId: entry.foodId,
      name: isQuickAdd ? name.trim() || entry.name : entry.name,
      totalGrams: nextTotalGrams,
      kcal: previewKcal,
      protein: previewP,
      fat: previewF,
      carbs: previewC,
      ...(previewFiber !== undefined ? { fiber: previewFiber } : {}),
      ...(resolvedExtended.sugars !== undefined ? { sugars: resolvedExtended.sugars } : {}),
      source: entry.source,
      ...(previewGiValue !== undefined ? { glycemicIndex: previewGiValue } : {}),
    };
    const resolved = resolveEntryGlycemicIndex(previewEntry, recents, customFoods);
    if (!resolved) return null;
    const availCarbs = computeAvailableCarbs(previewC, previewFiber, entry.source);
    const gl = computeFoodGlycemicLoad(resolved.gi, availCarbs);
    return {
      gi: resolved.gi,
      gl,
      giBand: classifyGiBand(resolved.gi),
      glBand: classifyFoodGlBand(gl),
      isEstimated: resolved.isEstimated,
    };
  })();

  const previewHealth = evaluateSingleEntryHealth({
    item: {
      foodId: entry.foodId,
      name: isQuickAdd ? name.trim() || entry.name : entry.name,
      ...(entry.brand ? { brand: entry.brand } : {}),
      source: entry.source,
      totalGrams: nextTotalGrams,
      kcal: previewKcal,
      protein: previewP,
      fat: previewF,
      carbs: previewC,
      ...(previewExtended.fiber !== undefined ? { fiber: previewExtended.fiber } : {}),
      ...(previewExtended.sugars !== undefined ? { sugars: previewExtended.sugars } : {}),
      ...(previewExtended.saturatedFat !== undefined ? { saturatedFat: previewExtended.saturatedFat } : {}),
      ...(previewExtended.salt !== undefined ? { salt: previewExtended.salt } : {}),
      ...(previewExtended.alcohol !== undefined ? { alcohol: previewExtended.alcohol } : {}),
      ...(previewGiValue !== undefined ? { glycemicIndex: previewGiValue } : {}),
      ...pickFoodHealthMetadata(entry),
    },
    preferences: foodLogState.healthPreferences,
    recents,
    customFoods,
  });

  const compactHealth = previewHealth !== null ? buildCompactHealthSignals(previewHealth) : null;
  const currentTab: "edit" | "health" = previewHealth !== null ? activeTab : "edit";
  const hasDangerChip = compactHealth?.chips.some((chip) => chip.tone === "danger") ?? false;
  const hasValidationError = fiberInvalid || giInvalid || alcoholInvalid;

  const { setScrollView, onStripLayout, onContentSizeChange, getChipOnLayout } = useAutoCenterHourStrip(
    hour,
    currentTab === "edit",
  );

  const healthChipToneStyle = (tone: MealHealthBadgeTone) => {
    switch (tone) {
      case "danger":
        return st.healthChipDanger;
      case "warning":
        return st.healthChipWarning;
      case "success":
        return st.healthChipSuccess;
    }
  };

  const isGramUnit = isGramServing(activeServing);
  const presets = isGramUnit ? [50, 100, 150, 200, 250] : [0.5, 1, 1.5, 2, 3];

  const handleSelectServing = (next: ServingOption) => {
    if (next.id === activeServing.id) return;
    const converted = next.grams > 0 ? nextTotalGrams / next.grams : parsedAmount;
    const nextIsGram = isGramServing(next);
    const rounded = nextIsGram ? Math.max(1, Math.round(converted)) : Math.max(0.1, Math.round(converted * 10) / 10);
    setSelectedServingId(next.id);
    setAmountText(String(rounded));
  };

  const handleSave = () => {
    if (fiberInvalid || giInvalid || alcoholInvalid) return;
    let fiberPatch: number | null | undefined;
    if (fiberTouched) {
      if (trimmedFiberText === "") {
        fiberPatch = entry.fiber !== undefined ? null : undefined;
      } else if (validEditedFiber !== null) {
        fiberPatch = validEditedFiber;
      }
    }

    let giPatch: number | null | undefined;
    if (giTouched) {
      if (giText.trim() === "") {
        giPatch = entry.glycemicIndex !== undefined ? null : undefined;
      } else if (parsedGi.valid && parsedGi.value !== undefined) {
        giPatch = parsedGi.value;
      }
    }

    let alcoholPatch: number | null | undefined;
    if (showAlcohol && alcoholTouched) {
      if (trimmedAlcoholText === "") {
        alcoholPatch = entry.alcohol !== undefined ? null : undefined;
      } else if (validEditedAlcohol !== null) {
        alcoholPatch = validEditedAlcohol;
      }
    }

    if (isQuickAdd) {
      onSave(entry.id, {
        hour,
        name: name.trim() || entry.name,
        kcal: previewKcal,
        protein: previewP,
        fat: previewF,
        carbs: previewC,
        ...(fiberPatch !== undefined ? { fiber: fiberPatch } : {}),
        ...(giPatch !== undefined ? { glycemicIndex: giPatch } : {}),
        ...(alcoholPatch !== undefined ? { alcohol: alcoholPatch } : {}),
      });
    } else {
      onSave(entry.id, {
        amount: parsedAmount,
        servingId: activeServing.id,
        servingLabel: activeServing.label,
        servingGrams: activeServing.grams,
        hour,
        ...(fiberPatch !== undefined ? { fiber: fiberPatch } : {}),
        ...(giPatch !== undefined ? { glycemicIndex: giPatch } : {}),
        ...(alcoholPatch !== undefined ? { alcohol: alcoholPatch } : {}),
      });
    }
    track("food_entry_edit", {});
    onClose();
  };

  return (
    <Sheet
      visible
      onClose={onClose}
      title={entry.name}
      subtitle={entry.brand ? `${entry.brand} · ${formatHour(entry.hour)}` : formatHour(entry.hour)}
      footer={<Button title="Save Changes" icon="check" fullWidth disabled={hasValidationError} onPress={handleSave} />}
    >
      <View style={st.pinnedTop}>
        <Card tone="muted" style={st.summaryCard}>
          <View style={st.summaryRow}>
            <View style={st.summaryLeft}>
              <Text variant="metric" tabular>
                {formatKcal(previewKcal)} kcal
              </Text>
              {!isQuickAdd ? (
                <Text variant="small" color="textMuted" tabular>
                  {formatAmountLabel(parsedAmount, activeServing.label, nextTotalGrams)}
                </Text>
              ) : null}
            </View>
            <View style={st.macroBadges}>
              <Badge label={`P ${formatGrams(previewP)}g`} tone="protein" />
              <Badge label={`F ${formatGrams(previewF)}g`} tone="fat" />
              <Badge label={`C ${formatGrams(previewC)}g`} tone="carbs" />
              {previewFiber !== undefined ? <Badge label={`Fi ${formatGrams(previewFiber)}g`} tone="fiber" /> : null}
              {showAlcohol && previewAlcohol !== undefined && previewAlcohol > 0 ? (
                <Badge label={`Alc ${roundMacro(previewAlcohol)}g`} tone="alcohol" />
              ) : null}
            </View>
          </View>
          {!keyboardVisible && (previewExtendedSummary !== null || previewGlycemic !== null) ? (
            <View style={st.extendedRow}>
              {previewExtendedSummary !== null ? (
                <Text variant="caption" color="textMuted" tabular>
                  {previewExtendedSummary}
                </Text>
              ) : null}
              {previewGlycemic !== null ? (
                <View style={st.glycemicRow}>
                  <GlycemicPill
                    kind="gi"
                    value={previewGlycemic.gi}
                    band={previewGlycemic.giBand}
                    isEstimated={previewGlycemic.isEstimated}
                    showBandLabel
                    size="sm"
                  />
                  <GlycemicPill
                    kind="gl"
                    value={previewGlycemic.gl}
                    band={previewGlycemic.glBand}
                    isEstimated={previewGlycemic.isEstimated}
                    showBandLabel
                    size="sm"
                  />
                </View>
              ) : null}
            </View>
          ) : null}
          {!keyboardVisible && compactHealth !== null && compactHealth.chips.length > 0 ? (
            <View style={st.healthStrip}>
              {compactHealth.chips.map((chip) => (
                <Tappable
                  key={chip.key}
                  label={`${chip.label}. Open Health & Allergies`}
                  hitSlop={6}
                  onPress={() => setActiveTab("health")}
                  style={[st.healthChip, healthChipToneStyle(chip.tone)]}
                >
                  <Text variant="caption" color={chip.tone}>
                    {chip.label}
                  </Text>
                </Tappable>
              ))}
            </View>
          ) : null}
        </Card>

        {previewHealth !== null ? (
          <View style={st.segmentedControl} accessibilityRole="tablist">
            <Tappable
              label={hasValidationError ? "Edit Entry, has validation errors" : "Edit Entry"}
              role="tab"
              selected={currentTab === "edit"}
              onPress={() => setActiveTab("edit")}
              style={[st.segmentBtn, currentTab === "edit" ? st.segmentBtnActive : null]}
            >
              <Text variant="smallStrong" color={currentTab === "edit" ? "text" : "textMuted"}>
                Edit Entry
              </Text>
              {hasValidationError && currentTab === "health" ? (
                <View style={[st.attentionBadge, st.attentionBadgeDanger]}>
                  <Text variant="caption" color="danger">
                    !
                  </Text>
                </View>
              ) : null}
            </Tappable>
            <Tappable
              label={
                compactHealth !== null && compactHealth.attentionCount > 0
                  ? `Health & Allergies, ${compactHealth.attentionCount} needing attention`
                  : "Health & Allergies"
              }
              role="tab"
              selected={currentTab === "health"}
              onPress={() => setActiveTab("health")}
              style={[st.segmentBtn, currentTab === "health" ? st.segmentBtnActive : null]}
            >
              <Text variant="smallStrong" color={currentTab === "health" ? "text" : "textMuted"}>
                Health &amp; Allergies
              </Text>
              {compactHealth !== null && compactHealth.attentionCount > 0 ? (
                <View style={[st.attentionBadge, hasDangerChip ? st.attentionBadgeDanger : st.attentionBadgeWarning]}>
                  <Text variant="caption" color={hasDangerChip ? "danger" : "warning"} tabular>
                    {compactHealth.attentionCount}
                  </Text>
                </View>
              ) : null}
            </Tappable>
          </View>
        ) : null}
      </View>

      <ScrollView
        key={currentTab}
        style={st.scroll}
        contentContainerStyle={st.content}
        keyboardShouldPersistTaps="handled"
      >
        {currentTab === "health" && previewHealth !== null ? (
          <HealthInsightsSection
            summary={previewHealth}
            hideHeader
            singleItem
            onOpenSettings={() => {
              onClose();
              router.push("/settings/health-profiles");
            }}
          />
        ) : (
          <>
            {isQuickAdd ? (
              <View style={{ gap: space.md }}>
                <TextField label="Label" value={name} onChangeText={setName} />
                <TextField label="Calories (kcal)" value={kcalText} onChangeText={setKcalText} keyboardType="numeric" />
                <View style={{ flexDirection: "row", gap: space.sm }}>
                  <TextField
                    label="Protein (g)"
                    value={proteinText}
                    onChangeText={setProteinText}
                    keyboardType="decimal-pad"
                    style={{ flex: 1 }}
                  />
                  <TextField
                    label="Fat (g)"
                    value={fatText}
                    onChangeText={setFatText}
                    keyboardType="decimal-pad"
                    style={{ flex: 1 }}
                  />
                  <TextField
                    label="Carbs (g)"
                    value={carbsText}
                    onChangeText={setCarbsText}
                    keyboardType="decimal-pad"
                    style={{ flex: 1 }}
                  />
                </View>
              </View>
            ) : (
              <View style={{ gap: space.sm }}>
                {servingOptions.length > 1 ? (
                  <View style={{ gap: space.xs }}>
                    <Text variant="smallStrong" color="textMuted">
                      SERVING / UNIT
                    </Text>
                    <View style={st.presetRow}>
                      {servingOptions.map((opt) => {
                        const active = opt.id === activeServing.id;
                        const chipLabel = formatServingChipLabel(opt);
                        return (
                          <Tappable
                            key={opt.id}
                            label={`Switch unit to ${chipLabel}`}
                            selected={active}
                            onPress={() => handleSelectServing(opt)}
                            style={[st.chip, active ? st.chipActive : null]}
                          >
                            <Text variant="smallStrong" color={active ? "primary" : "textBody"} tabular>
                              {chipLabel}
                            </Text>
                          </Tappable>
                        );
                      })}
                    </View>
                  </View>
                ) : null}
                <TextField
                  label={`Amount (${activeServing.label})`}
                  value={amountText}
                  onChangeText={setAmountText}
                  keyboardType="decimal-pad"
                  suffix={activeServing.label}
                />
                <View style={st.presetRow}>
                  {presets.map((val) => {
                    const active = Math.abs(parsedAmount - val) < 0.01;
                    return (
                      <Tappable
                        key={val}
                        label={`Set amount to ${val} ${activeServing.label}`}
                        selected={active}
                        onPress={() => setAmountText(String(val))}
                        style={[st.chip, active ? st.chipActive : null]}
                      >
                        <Text variant="smallStrong" color={active ? "primary" : "textBody"} tabular>
                          {val} {isGramUnit ? "g" : "×"}
                        </Text>
                      </Tappable>
                    );
                  })}
                </View>
              </View>
            )}

            <View style={{ gap: 4 }}>
              <View style={{ flexDirection: "row", gap: space.sm }}>
                <TextField
                  label="Fiber (g)"
                  value={displayedFiberText}
                  onChangeText={(text) => {
                    setFiberTouched(true);
                    setFiberText(text);
                  }}
                  keyboardType="decimal-pad"
                  placeholder="Opt"
                  suffix="g"
                  style={{ flex: 1 }}
                />
                {showAlcohol ? (
                  <TextField
                    label="Alcohol (g)"
                    value={displayedAlcoholText}
                    onChangeText={(text) => {
                      setAlcoholTouched(true);
                      setAlcoholText(text);
                    }}
                    keyboardType="decimal-pad"
                    placeholder="Opt"
                    suffix="g"
                    style={{ flex: 1 }}
                  />
                ) : null}
                {showGlycemicIndex ? (
                  <TextField
                    label="GI (0–100)"
                    value={giText}
                    onChangeText={(text) => {
                      setGiTouched(true);
                      setGiText(text);
                    }}
                    keyboardType="numeric"
                    placeholder="Opt"
                    style={{ flex: 1 }}
                  />
                ) : null}
              </View>
              {fiberInvalid ? (
                <Text variant="caption" color="danger">
                  Enter a valid non-negative fiber value or leave blank to clear.
                </Text>
              ) : null}
              {alcoholInvalid ? (
                <Text variant="caption" color="danger">
                  Enter a valid alcohol value (0–500 g) or leave blank to clear.
                </Text>
              ) : null}
              {giInvalid ? (
                <Text variant="caption" color="danger">
                  Enter an integer between 0 and 100, or leave blank to clear.
                </Text>
              ) : null}
            </View>

            <View style={{ gap: space.xs }}>
              <Text variant="smallStrong" color="textMuted">
                TIMELINE HOUR
              </Text>
              <ScrollView
                ref={setScrollView}
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={st.hourScroll}
                onLayout={onStripLayout}
                onContentSizeChange={onContentSizeChange}
              >
                {visibleHours.map((h) => {
                  const active = hour === h;
                  return (
                    <View key={h} onLayout={getChipOnLayout(h)}>
                      <Tappable
                        label={`Move to ${formatHour(h)}`}
                        selected={active}
                        onPress={() => setHour(h)}
                        style={[st.chip, active ? st.chipActive : null]}
                      >
                        <Text variant="smallStrong" color={active ? "primary" : "textBody"} tabular>
                          {formatHour(h)}
                        </Text>
                      </Tappable>
                    </View>
                  );
                })}
              </ScrollView>
            </View>

            <View style={st.actionRow}>
              <Button
                title="Move"
                icon="move"
                variant="outline"
                size="sm"
                style={{ flex: 1 }}
                onPress={() => {
                  onClose();
                  onMove(entry);
                }}
              />
              <Button
                title="Copy"
                icon="copy"
                variant="outline"
                size="sm"
                style={{ flex: 1 }}
                onPress={() => {
                  onClose();
                  onCopy(entry);
                }}
              />
              <Button
                title="Delete"
                icon="trash"
                variant="danger"
                size="sm"
                style={{ flex: 1 }}
                onPress={() => {
                  track("food_entry_delete", { count: 1 });
                  onDelete(entry.id);
                  onClose();
                }}
              />
            </View>
          </>
        )}
      </ScrollView>
    </Sheet>
  );
}
