import { useEffect, useMemo, useState } from "react";
import { Image, Keyboard, Platform, ScrollView, View } from "react-native";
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
  shiftDateKey,
  type DateKey,
  type FoodEntry,
  type FoodEntryLocation,
  type FoodItem,
  type Hour,
  type RecentFood,
  type ServingOption,
} from "@diana/contracts";
import { track } from "@/features/analytics";
import { toJpegDataUri } from "@/features/entry/aiPhotoPrepCore";
import { HealthSegmentedTabs, type HealthTabKey } from "@/features/shared/CompactHealthTabs";
import { confirmDestructiveAction } from "@/features/shared/confirmDestructiveAction";
import { FoodPhotoLightbox } from "@/features/shared/FoodPhotoLightbox";
import {
  formatExtendedNutrientsSummary,
  resolveEntryExtendedNutrients,
} from "@/features/shared/extendedNutrientsHelpers";
import { parseOptionalGlycemicIndex, resolveEntryGlycemicIndex } from "@/features/shared/glycemicHelpers";
import { GlycemicPill } from "@/features/shared/GlycemicPill";
import { buildCompactHealthSignals, evaluateSingleEntryHealth } from "@/features/shared/healthHelpers";
import { HealthInsightsSection } from "@/features/shared/HealthInsightsSection";
import { buildServingOptions, formatServingChipLabel, isGramServing } from "@/features/shared/mealFormHelpers";
import { MealInsightsSheet } from "@/features/shared/MealInsightsSheet";
import { NutriScoreBadge } from "@/features/shared/NutriScoreBadge";
import { getFoodConceptImageForFood } from "@/lib/foodConceptAssets";
import type { EntryUpdatePatch } from "@/store/foodLogEngine";
import { foodLogActions, useFoodLog } from "@/store/foodLogStore";
import {
  Badge,
  Button,
  Card,
  fixedColors,
  Icon,
  layout,
  radius,
  Sheet,
  space,
  Tappable,
  Text,
  TextField,
  themedStyles,
} from "@/ui";
import {
  buildEntryPortionChips,
  ENTRY_EDIT_MEAL_SCALE_PRESETS,
  findMealGroupSiblings,
  formatEntryDateLabel,
  scaleMacroValueFromRate,
  validateManualEntryEdits,
  type NaturalPortionChip,
} from "./entryEditHelpers";
import { computePreviewNutriScore } from "./entryNutriScoreHelpers";
import { PlacePickerModal } from "./PlacePickerModal";

const ALL_HOURS: readonly Hour[] = [
  0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23,
];

type MacroFieldKey = "kcal" | "protein" | "fat" | "carbs";

type EditedMacroBaseline = {
  grams: number;
  kcal: number;
  protein: number;
  fat: number;
  carbs: number;
};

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
    gap: space.sm,
  },
  summaryLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    flex: 1,
    minWidth: 0,
  },
  summaryThumb: {
    width: 44,
    height: 44,
    borderRadius: radius.sm,
    backgroundColor: c.surfaceMuted,
    flexShrink: 0,
  },
  heroPhotoWrap: {
    width: 44,
    height: 44,
    borderRadius: radius.sm,
    overflow: "hidden",
    backgroundColor: c.surfaceMuted,
    borderWidth: 1,
    borderColor: c.borderStrong,
    position: "relative",
    flexShrink: 0,
  },
  heroPhotoImage: {
    width: "100%",
    height: "100%",
  },
  heroAiBadge: {
    position: "absolute",
    right: 2,
    bottom: 2,
    paddingHorizontal: 4,
    paddingVertical: 1,
    borderRadius: radius.xs,
    backgroundColor: c.overlay,
  },
  heroAiBadgeText: {
    color: fixedColors.onCamera,
    fontSize: 9,
    lineHeight: 11,
  },
  summaryMetrics: {
    flex: 1,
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
  macroBadges: {
    flexDirection: "row",
    justifyContent: "flex-end",
    maxWidth: 148,
    flexShrink: 0,
    gap: space.xs,
    flexWrap: "wrap",
  },
  sectionCard: {
    gap: space.sm,
  },
  amountHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
  },
  scaleMealLink: {
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
    paddingVertical: 2,
  },
  scaleMealPanel: {
    backgroundColor: c.surfaceMuted,
    borderWidth: 1,
    borderColor: c.border,
    borderRadius: radius.md,
    padding: space.sm,
    gap: space.sm,
  },
  presetRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.xs,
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
  accordionCard: {
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.surface,
    overflow: "hidden",
  },
  accordionHeader: {
    minHeight: layout.touch,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
  },
  accordionHeaderLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
    flex: 1,
    minWidth: 0,
  },
  accordionHeaderRight: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
    flexShrink: 0,
  },
  accordionBody: {
    paddingHorizontal: space.md,
    paddingBottom: space.md,
    paddingTop: space.xs,
    gap: space.sm,
    borderTopWidth: 1,
    borderTopColor: c.border,
  },
  macroGridRow: {
    flexDirection: "row",
    gap: space.xs,
  },
  pickerPillRow: {
    flexDirection: "row",
    gap: space.sm,
  },
  pickerPill: {
    flex: 1,
    minHeight: layout.touch,
    paddingHorizontal: space.md,
    paddingVertical: space.xs,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: c.borderStrong,
    backgroundColor: c.surface,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.xs,
  },
  pickerPillActive: {
    borderColor: c.primary,
    backgroundColor: c.primarySoft,
  },
  pickerPillLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
    flexShrink: 1,
    minWidth: 0,
  },
  pickerPanel: {
    backgroundColor: c.surfaceMuted,
    borderWidth: 1,
    borderColor: c.border,
    borderRadius: radius.md,
    padding: space.sm,
    gap: space.sm,
  },
  dateStepperRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
  },
  dateStepperBtn: {
    width: layout.touch,
    height: layout.touch,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: c.borderStrong,
    backgroundColor: c.surface,
    alignItems: "center",
    justifyContent: "center",
  },
  dateStepperCenter: {
    flex: 1,
    alignItems: "center",
    gap: 1,
  },
  hourGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.xs,
  },
  hourCell: {
    width: "23.5%",
    minHeight: 34,
    paddingHorizontal: space.xs,
    paddingVertical: space.xs,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: c.borderStrong,
    backgroundColor: c.surface,
    alignItems: "center",
    justifyContent: "center",
  },
  hourCellActive: {
    borderColor: c.primary,
    backgroundColor: c.primarySoft,
  },
  actionRow: {
    flexDirection: "row",
    gap: space.sm,
  },
  locationCard: {
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.surface,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    gap: space.sm,
  },
  locationRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
  },
  locationLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
    flex: 1,
    minWidth: 0,
  },
  locationTextCol: {
    flex: 1,
    minWidth: 0,
    gap: 1,
  },
  locationActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
    flexShrink: 0,
  },
}));

type EntryEditProps = {
  entry: FoodEntry;
  recents?: readonly RecentFood[];
  customFoods?: readonly FoodItem[];
  showGlycemicIndex?: boolean;
  onClose: () => void;
  onSave: (entryId: string, patch: EntryUpdatePatch) => void;
  onScaleMeal?: (entryIds: readonly string[], multiplier: number) => void;
  onCopy: (entry: FoodEntry) => void;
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
  onScaleMeal,
  onCopy,
  onDelete,
}: EntryEditProps) {
  const st = useSt();
  const { state: foodLogState, todayDate: todayKey } = useFoodLog();
  const showAlcohol = foodLogState.showAlcohol;
  const entryPhoto = useMemo(
    () => (entry.photoId ? foodLogState.foodPhotos.find((p) => p.id === entry.photoId) : undefined),
    [entry.photoId, foodLogState.foodPhotos],
  );
  const linkedEntryCount = useMemo(() => {
    if (!entryPhoto) return 0;
    let count = 0;
    for (const item of foodLogState.entries) {
      if (item.photoId === entryPhoto.id) count += 1;
    }
    return count;
  }, [entryPhoto, foodLogState.entries]);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [insightsOpen, setInsightsOpen] = useState(false);
  const [placePickerOpen, setPlacePickerOpen] = useState(false);
  const [location, setLocation] = useState<FoodEntryLocation | undefined>(entry.location);

  const handleSelectLocation = (nextLocation: FoodEntryLocation | undefined) => {
    setLocation(nextLocation);
    foodLogActions.setEntriesLocation([entry.id], nextLocation);
  };

  const confirmRemovePhoto = () => {
    if (!entryPhoto) return;
    const photoId = entryPhoto.id;
    const message =
      linkedEntryCount > 1
        ? `This photo is linked to ${linkedEntryCount} items in this meal. Removing it deletes the photo from all linked items and synced devices.`
        : "This deletes the saved photo from this entry and across your synced devices.";
    confirmDestructiveAction({
      title: "Remove photo?",
      message,
      confirmLabel: "Remove",
      onConfirm: () => {
        setLightboxOpen(false);
        foodLogActions.removeFoodPhoto(photoId);
      },
    });
  };

  const servingOptions = useMemo(() => buildServingOptions(entry, recents, customFoods), [entry, recents, customFoods]);
  const mealSiblings = useMemo(() => findMealGroupSiblings(foodLogState.entries, entry), [foodLogState.entries, entry]);

  const [selectedServingId, setSelectedServingId] = useState(entry.servingId);
  const [amountText, setAmountText] = useState(String(entry.amount));
  const [date, setDate] = useState<DateKey>(entry.date);
  const [hour, setHour] = useState<Hour>(entry.hour);
  const [openPicker, setOpenPicker] = useState<"date" | "hour" | null>(null);
  const [scaleMealOpen, setScaleMealOpen] = useState(false);
  const [mealScaleFactor, setMealScaleFactor] = useState(1);
  const [activeTab, setActiveTab] = useState<HealthTabKey>("primary");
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

  const [name, setName] = useState(entry.name);
  const [editMacrosExpanded, setEditMacrosExpanded] = useState(false);
  const [macrosTouched, setMacrosTouched] = useState(false);
  const [editedBaseline, setEditedBaseline] = useState<EditedMacroBaseline | null>(null);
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
  const activeServing = useMemo(
    () =>
      servingOptions.find((s) => s.id === selectedServingId) ??
      servingOptions[0] ?? { id: entry.servingId, label: entry.servingLabel, grams: entry.servingGrams },
    [servingOptions, selectedServingId, entry.servingId, entry.servingLabel, entry.servingGrams],
  );

  const rawParsedAmount = Number(amountText.trim().replace(",", "."));
  const isAmountValid = Number.isFinite(rawParsedAmount) && rawParsedAmount > 0;
  const fallbackAmountInActiveUnit =
    activeServing.grams > 0 ? Math.max(0.1, entry.totalGrams / activeServing.grams) : entry.amount;
  const parsedAmount = isAmountValid ? Math.max(0.1, rawParsedAmount) : fallbackAmountInActiveUnit;
  const nextTotalGrams = Math.max(0.1, computeTotalGrams(activeServing.grams, parsedAmount));
  const ratio = entry.totalGrams > 0 ? nextTotalGrams / entry.totalGrams : 1;

  const autoScaledKcal = roundKcal(entry.kcal * ratio);
  const autoScaledP = roundMacro(entry.protein * ratio);
  const autoScaledF = roundMacro(entry.fat * ratio);
  const autoScaledC = roundMacro(entry.carbs * ratio);

  const displayedKcalText = isQuickAdd || macrosTouched ? kcalText : String(autoScaledKcal);
  const displayedProteinText = isQuickAdd || macrosTouched ? proteinText : String(autoScaledP);
  const displayedFatText = isQuickAdd || macrosTouched ? fatText : String(autoScaledF);
  const displayedCarbsText = isQuickAdd || macrosTouched ? carbsText : String(autoScaledC);

  const manualValidation = validateManualEntryEdits({
    name,
    kcalText: displayedKcalText,
    proteinText: displayedProteinText,
    fatText: displayedFatText,
    carbsText: displayedCarbsText,
  });

  const parseFallbackNumber = (text: string, rounder: (n: number) => number) => {
    const n = Number(text.trim().replace(",", "."));
    return Number.isFinite(n) && n >= 0 ? rounder(n) : 0;
  };

  const previewKcal =
    isQuickAdd || macrosTouched
      ? (manualValidation.parsed?.kcal ?? parseFallbackNumber(displayedKcalText, roundKcal))
      : autoScaledKcal;
  const previewP =
    isQuickAdd || macrosTouched
      ? (manualValidation.parsed?.protein ?? parseFallbackNumber(displayedProteinText, roundMacro))
      : autoScaledP;
  const previewF =
    isQuickAdd || macrosTouched
      ? (manualValidation.parsed?.fat ?? parseFallbackNumber(displayedFatText, roundMacro))
      : autoScaledF;
  const previewC =
    isQuickAdd || macrosTouched
      ? (manualValidation.parsed?.carbs ?? parseFallbackNumber(displayedCarbsText, roundMacro))
      : autoScaledC;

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
  const previewExtendedSummary = formatExtendedNutrientsSummary(previewExtended, {
    showAlcohol,
    omitFiber: previewFiber !== undefined,
  });

  const previewNutriScore = computePreviewNutriScore(
    {
      totalGrams: nextTotalGrams,
      kcal: previewKcal,
      protein: previewP,
      fat: previewF,
      carbs: previewC,
      ...(previewExtended.fiber !== undefined ? { fiber: previewExtended.fiber } : {}),
      ...(previewExtended.sugars !== undefined ? { sugars: previewExtended.sugars } : {}),
      ...(previewExtended.saturatedFat !== undefined ? { saturatedFat: previewExtended.saturatedFat } : {}),
      ...(previewExtended.salt !== undefined ? { salt: previewExtended.salt } : {}),
    },
    foodLogState.nutriScoreSystem,
  );

  const liveName = name.trim() || entry.name;
  const parsedGi = parseOptionalGlycemicIndex(giText);
  const giInvalid = giTouched && !parsedGi.valid;
  const previewGiValue = giTouched ? parsedGi.value : entry.glycemicIndex;
  const previewGlycemic = (() => {
    if (!showGlycemicIndex) return null;
    const previewEntry = {
      foodId: entry.foodId,
      name: liveName,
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
      name: liveName,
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
  const currentTab: HealthTabKey = previewHealth !== null ? activeTab : "primary";
  const hasDangerChip = compactHealth?.hasDanger ?? false;
  const amountInvalid = !isQuickAdd && !isAmountValid;
  const manualEditsInvalid = !manualValidation.valid;
  const hasValidationError = amountInvalid || manualEditsInvalid || fiberInvalid || giInvalid || alcoholInvalid;

  const hasUnsavedEdits =
    date !== entry.date ||
    hour !== entry.hour ||
    name.trim() !== entry.name ||
    macrosTouched ||
    fiberTouched ||
    giTouched ||
    alcoholTouched ||
    selectedServingId !== entry.servingId ||
    Math.abs(parsedAmount - entry.amount) >= 0.01;

  const portionChips = useMemo(
    () => buildEntryPortionChips(activeServing, servingOptions, parsedAmount),
    [activeServing, servingOptions, parsedAmount],
  );

  const dateLabel = formatEntryDateLabel(date, todayKey);
  const subtitleParts = [
    entryPhoto ? "AI Photo Meal" : entry.brand?.trim() || null,
    dateLabel,
    formatHour(hour),
  ].filter((part): part is string => Boolean(part));
  const sheetSubtitle = subtitleParts.join(" · ");

  const currentMealKcal = useMemo(() => mealSiblings.reduce((sum, item) => sum + item.kcal, 0), [mealSiblings]);
  const scaledMealKcal = useMemo(
    () => mealSiblings.reduce((sum, item) => sum + roundKcal(item.kcal * mealScaleFactor), 0),
    [mealSiblings, mealScaleFactor],
  );

  const syncManualMacrosForGrams = (nextGrams: number) => {
    if (!macrosTouched || !editedBaseline) return;
    setKcalText(String(scaleMacroValueFromRate(editedBaseline.kcal, editedBaseline.grams, nextGrams, roundKcal)));
    setProteinText(
      String(scaleMacroValueFromRate(editedBaseline.protein, editedBaseline.grams, nextGrams, roundMacro)),
    );
    setFatText(String(scaleMacroValueFromRate(editedBaseline.fat, editedBaseline.grams, nextGrams, roundMacro)));
    setCarbsText(String(scaleMacroValueFromRate(editedBaseline.carbs, editedBaseline.grams, nextGrams, roundMacro)));
  };

  const handleManualMacroChange = (field: MacroFieldKey, text: string) => {
    const nextKcalText = field === "kcal" ? text : displayedKcalText;
    const nextProteinText = field === "protein" ? text : displayedProteinText;
    const nextFatText = field === "fat" ? text : displayedFatText;
    const nextCarbsText = field === "carbs" ? text : displayedCarbsText;

    setMacrosTouched(true);
    setKcalText(nextKcalText);
    setProteinText(nextProteinText);
    setFatText(nextFatText);
    setCarbsText(nextCarbsText);

    const parsedCheck = validateManualEntryEdits({
      name: liveName,
      kcalText: nextKcalText,
      proteinText: nextProteinText,
      fatText: nextFatText,
      carbsText: nextCarbsText,
    });
    if (parsedCheck.parsed) {
      setEditedBaseline({
        grams: nextTotalGrams,
        kcal: parsedCheck.parsed.kcal,
        protein: parsedCheck.parsed.protein,
        fat: parsedCheck.parsed.fat,
        carbs: parsedCheck.parsed.carbs,
      });
    } else if (!editedBaseline) {
      setEditedBaseline({
        grams: nextTotalGrams,
        kcal: autoScaledKcal,
        protein: autoScaledP,
        fat: autoScaledF,
        carbs: autoScaledC,
      });
    }
  };

  const handleAmountChange = (text: string) => {
    setAmountText(text);
    const parsed = Number(text.trim().replace(",", "."));
    if (Number.isFinite(parsed) && parsed > 0) {
      const nextGrams = Math.max(0.1, computeTotalGrams(activeServing.grams, Math.max(0.1, parsed)));
      syncManualMacrosForGrams(nextGrams);
    }
  };

  const handleSelectServing = (next: ServingOption) => {
    if (next.id === activeServing.id) return;
    const converted = next.grams > 0 ? nextTotalGrams / next.grams : parsedAmount;
    const nextIsGram = isGramServing(next);
    const rounded = nextIsGram ? Math.max(1, Math.round(converted)) : Math.max(0.1, Math.round(converted * 10) / 10);
    setSelectedServingId(next.id);
    setAmountText(String(rounded));
    const nextGrams = Math.max(0.1, computeTotalGrams(next.grams, rounded));
    syncManualMacrosForGrams(nextGrams);
  };

  const handleSelectPortionChip = (chip: NaturalPortionChip) => {
    if (chip.servingId !== activeServing.id) {
      setSelectedServingId(chip.servingId);
    }
    setAmountText(String(chip.amount));
    syncManualMacrosForGrams(chip.grams);
  };

  const handleApplyMealScale = () => {
    if (!onScaleMeal || mealSiblings.length < 2 || mealScaleFactor === 1 || hasUnsavedEdits) return;
    onScaleMeal(
      mealSiblings.map((item) => item.id),
      mealScaleFactor,
    );
    track("food_entry_edit", {});
    onClose();
  };

  const handleSave = () => {
    if (hasValidationError || !manualValidation.parsed) return;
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

    const trimmedName = manualValidation.parsed.name;

    if (isQuickAdd) {
      onSave(entry.id, {
        date,
        hour,
        name: trimmedName,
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
        date,
        hour,
        name: trimmedName,
        ...(macrosTouched
          ? {
              kcal: previewKcal,
              protein: previewP,
              fat: previewF,
              carbs: previewC,
            }
          : {}),
        ...(fiberPatch !== undefined ? { fiber: fiberPatch } : {}),
        ...(giPatch !== undefined ? { glycemicIndex: giPatch } : {}),
        ...(alcoholPatch !== undefined ? { alcohol: alcoholPatch } : {}),
      });
    }
    track("food_entry_edit", {});
    onClose();
  };

  const quickDatePresets = [
    { label: "Today", value: todayKey },
    { label: "Yesterday", value: shiftDateKey(todayKey, -1) },
    { label: "−2d", value: shiftDateKey(todayKey, -2) },
  ] as const;

  const heroSubtitleText = !isQuickAdd
    ? entryPhoto
      ? `${formatAmountLabel(parsedAmount, activeServing.label, nextTotalGrams)} · Tap photo to zoom`
      : formatAmountLabel(parsedAmount, activeServing.label, nextTotalGrams)
    : entryPhoto
      ? "Tap photo to zoom"
      : null;

  if (placePickerOpen) {
    return (
      <Sheet
        visible
        onClose={() => setPlacePickerOpen(false)}
        onBack={() => setPlacePickerOpen(false)}
        title="Location"
        subtitle={liveName}
      >
        <PlacePickerModal
          currentLocation={location}
          allowDeviceLocation={foodLogState.logFoodLocation}
          onSelect={handleSelectLocation}
          onClose={() => setPlacePickerOpen(false)}
        />
      </Sheet>
    );
  }

  return (
    <Sheet
      visible
      onClose={lightboxOpen ? () => setLightboxOpen(false) : onClose}
      title={liveName}
      subtitle={sheetSubtitle}
      footer={<Button title="Save Changes" icon="check" fullWidth disabled={hasValidationError} onPress={handleSave} />}
    >
      <View style={st.pinnedTop}>
        <Card tone="muted" style={st.summaryCard}>
          <View style={st.summaryRow}>
            <View style={st.summaryLeft}>
              {entryPhoto ? (
                <Tappable
                  label={`Expand meal photo for ${liveName}`}
                  onPress={() => setLightboxOpen(true)}
                  style={st.heroPhotoWrap}
                >
                  <Image
                    source={{ uri: toJpegDataUri(entryPhoto.imageBase64) }}
                    resizeMode="cover"
                    style={st.heroPhotoImage}
                  />
                  <View style={st.heroAiBadge}>
                    <Text variant="caption" style={st.heroAiBadgeText}>
                      AI
                    </Text>
                  </View>
                </Tappable>
              ) : !isQuickAdd ? (
                (() => {
                  const thumb = getFoodConceptImageForFood({ id: entry.foodId, name: entry.name });
                  return thumb ? <Image source={thumb} resizeMode="cover" style={st.summaryThumb} /> : null;
                })()
              ) : null}
              <View style={st.summaryMetrics}>
                <Text variant="metric" tabular numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>
                  {formatKcal(previewKcal)} kcal
                </Text>
                {heroSubtitleText ? (
                  <Text variant="small" color="textMuted" tabular numberOfLines={1}>
                    {heroSubtitleText}
                  </Text>
                ) : null}
              </View>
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
          {!keyboardVisible &&
          (previewExtendedSummary !== null || previewNutriScore !== null || previewGlycemic !== null) ? (
            <View style={st.extendedRow}>
              {previewExtendedSummary !== null ? (
                <Text variant="caption" color="textMuted" tabular>
                  {previewExtendedSummary}
                </Text>
              ) : null}
              {previewNutriScore !== null || previewGlycemic !== null ? (
                <View style={st.glycemicRow}>
                  {previewNutriScore !== null ? (
                    <NutriScoreBadge
                      grade={previewNutriScore.grade}
                      isEstimated={previewNutriScore.isEstimated}
                      size="sm"
                      onPress={() => setInsightsOpen(true)}
                      accessibilityLabel={`Food Nutri-Score ${previewNutriScore.grade}${previewNutriScore.isEstimated ? " (estimated)" : ""}, tap for breakdown`}
                    />
                  ) : null}
                  {previewGlycemic !== null ? (
                    <>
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
                    </>
                  ) : null}
                </View>
              ) : null}
            </View>
          ) : null}
        </Card>

        {previewHealth !== null ? (
          <HealthSegmentedTabs
            primaryLabel="Edit Entry"
            activeTab={currentTab}
            onSelectTab={setActiveTab}
            attentionCount={compactHealth?.attentionCount ?? 0}
            hasDanger={hasDangerChip}
            primaryHasError={hasValidationError}
          />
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
                {manualValidation.nameError ? (
                  <Text variant="caption" color="danger">
                    {manualValidation.nameError}
                  </Text>
                ) : null}
                {manualValidation.macroError ? (
                  <Text variant="caption" color="danger">
                    {manualValidation.macroError}
                  </Text>
                ) : null}
              </View>
            ) : (
              <>
                <View style={st.sectionCard}>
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

                  <View style={st.amountHeaderRow}>
                    <Text variant="smallStrong" color="textMuted">
                      {`AMOUNT (${activeServing.label.toUpperCase()})`}
                    </Text>
                    {mealSiblings.length >= 2 && onScaleMeal ? (
                      <Tappable
                        label={`Scale whole meal (${mealSiblings.length} items)`}
                        selected={scaleMealOpen}
                        hitSlop={8}
                        onPress={() => setScaleMealOpen((prev) => !prev)}
                        style={st.scaleMealLink}
                      >
                        <Text variant="smallStrong" color="primary" tabular>
                          {`Scale whole meal (${mealSiblings.length})`}
                        </Text>
                        <Icon name={scaleMealOpen ? "chevronDown" : "chevronRight"} size={16} color="primary" />
                      </Tappable>
                    ) : null}
                  </View>

                  {scaleMealOpen && mealSiblings.length >= 2 && onScaleMeal ? (
                    <View style={st.scaleMealPanel}>
                      <Text variant="smallStrong" color="text" tabular>
                        {`${formatKcal(currentMealKcal)} kcal → ${formatKcal(scaledMealKcal)} kcal · ${mealSiblings.length} items`}
                      </Text>
                      <View style={st.presetRow}>
                        {ENTRY_EDIT_MEAL_SCALE_PRESETS.map((preset) => {
                          const active = Math.abs(mealScaleFactor - preset.factor) < 0.001;
                          return (
                            <Tappable
                              key={preset.label}
                              label={`Scale whole meal by ${preset.label}`}
                              selected={active}
                              onPress={() => setMealScaleFactor(preset.factor)}
                              style={[st.chip, active ? st.chipActive : null]}
                            >
                              <Text variant="smallStrong" color={active ? "primary" : "textBody"} tabular>
                                {preset.label}
                              </Text>
                            </Tappable>
                          );
                        })}
                      </View>
                      <Button
                        title={`Apply to all ${mealSiblings.length} items`}
                        icon="check"
                        size="sm"
                        disabled={mealScaleFactor === 1 || hasUnsavedEdits}
                        onPress={handleApplyMealScale}
                      />
                      {hasUnsavedEdits ? (
                        <Text variant="caption" color="textMuted">
                          Save or revert entry edits before scaling the whole meal.
                        </Text>
                      ) : null}
                    </View>
                  ) : null}

                  <TextField
                    accessibilityLabel={`Amount (${activeServing.label})`}
                    value={amountText}
                    onChangeText={handleAmountChange}
                    keyboardType="decimal-pad"
                    suffix={activeServing.label}
                  />
                  {amountInvalid ? (
                    <Text variant="caption" color="danger">
                      Enter a positive amount.
                    </Text>
                  ) : null}

                  <View style={st.presetRow}>
                    {portionChips.map((chip) => {
                      const active = chip.servingId === activeServing.id && Math.abs(parsedAmount - chip.amount) < 0.01;
                      return (
                        <Tappable
                          key={chip.key}
                          label={`Set amount to ${chip.label}`}
                          selected={active}
                          onPress={() => handleSelectPortionChip(chip)}
                          style={[st.chip, active ? st.chipActive : null]}
                        >
                          <Text variant="smallStrong" color={active ? "primary" : "textBody"} tabular>
                            {chip.label}
                          </Text>
                        </Tappable>
                      );
                    })}
                  </View>
                </View>

                <View style={st.accordionCard}>
                  <Tappable
                    label={editMacrosExpanded ? "Collapse Edit Name and Macros" : "Expand Edit Name and Macros"}
                    selected={editMacrosExpanded}
                    onPress={() => setEditMacrosExpanded((prev) => !prev)}
                    style={st.accordionHeader}
                  >
                    <View style={st.accordionHeaderLeft}>
                      <Icon name="pencil" size={16} color="primary" />
                      <Text variant="smallStrong" color="text" numberOfLines={1}>
                        Edit Name & Macros
                      </Text>
                    </View>
                    <View style={st.accordionHeaderRight}>
                      {entryPhoto ? <Badge label="Keeps AI photo" tone="primary" /> : null}
                      <Icon name={editMacrosExpanded ? "chevronUp" : "chevronDown"} size={18} color="textMuted" />
                    </View>
                  </Tappable>

                  {editMacrosExpanded ? (
                    <View style={st.accordionBody}>
                      <TextField label="Name" value={name} onChangeText={setName} />
                      <View style={st.macroGridRow}>
                        <TextField
                          label="kcal"
                          value={displayedKcalText}
                          onChangeText={(text) => handleManualMacroChange("kcal", text)}
                          keyboardType="decimal-pad"
                          style={{ flex: 1 }}
                        />
                        <TextField
                          label="P (g)"
                          value={displayedProteinText}
                          onChangeText={(text) => handleManualMacroChange("protein", text)}
                          keyboardType="decimal-pad"
                          style={{ flex: 1 }}
                        />
                        <TextField
                          label="F (g)"
                          value={displayedFatText}
                          onChangeText={(text) => handleManualMacroChange("fat", text)}
                          keyboardType="decimal-pad"
                          style={{ flex: 1 }}
                        />
                        <TextField
                          label="C (g)"
                          value={displayedCarbsText}
                          onChangeText={(text) => handleManualMacroChange("carbs", text)}
                          keyboardType="decimal-pad"
                          style={{ flex: 1 }}
                        />
                      </View>
                      {manualValidation.nameError ? (
                        <Text variant="caption" color="danger">
                          {manualValidation.nameError}
                        </Text>
                      ) : null}
                      {manualValidation.macroError ? (
                        <Text variant="caption" color="danger">
                          {manualValidation.macroError}
                        </Text>
                      ) : null}
                    </View>
                  ) : manualEditsInvalid ? (
                    <View style={st.accordionBody}>
                      <Text variant="caption" color="danger">
                        {manualValidation.nameError ?? manualValidation.macroError}
                      </Text>
                    </View>
                  ) : null}
                </View>
              </>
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
              <View style={st.pickerPillRow}>
                <Tappable
                  label={`Change date, currently ${dateLabel}`}
                  selected={openPicker === "date"}
                  onPress={() => setOpenPicker((prev) => (prev === "date" ? null : "date"))}
                  style={[st.pickerPill, openPicker === "date" ? st.pickerPillActive : null]}
                >
                  <View style={st.pickerPillLeft}>
                    <Icon name="calendar" size={16} color={openPicker === "date" ? "primary" : "textMuted"} />
                    <Text variant="smallStrong" color={openPicker === "date" ? "primary" : "text"} numberOfLines={1}>
                      {dateLabel}
                    </Text>
                  </View>
                  <Icon
                    name={openPicker === "date" ? "chevronUp" : "chevronDown"}
                    size={16}
                    color={openPicker === "date" ? "primary" : "textMuted"}
                  />
                </Tappable>

                <Tappable
                  label={`Change hour, currently ${formatHour(hour)}`}
                  selected={openPicker === "hour"}
                  onPress={() => setOpenPicker((prev) => (prev === "hour" ? null : "hour"))}
                  style={[st.pickerPill, openPicker === "hour" ? st.pickerPillActive : null]}
                >
                  <View style={st.pickerPillLeft}>
                    <Icon name="timeline" size={16} color={openPicker === "hour" ? "primary" : "textMuted"} />
                    <Text variant="smallStrong" color={openPicker === "hour" ? "primary" : "text"} tabular>
                      {formatHour(hour)}
                    </Text>
                  </View>
                  <Icon
                    name={openPicker === "hour" ? "chevronUp" : "chevronDown"}
                    size={16}
                    color={openPicker === "hour" ? "primary" : "textMuted"}
                  />
                </Tappable>
              </View>

              {openPicker === "date" ? (
                <View style={st.pickerPanel}>
                  <View style={st.presetRow}>
                    {quickDatePresets.map((preset) => {
                      const active = date === preset.value;
                      return (
                        <Tappable
                          key={preset.label}
                          label={`Set date to ${preset.label}`}
                          selected={active}
                          onPress={() => {
                            setDate(preset.value);
                            setOpenPicker(null);
                          }}
                          style={[st.chip, active ? st.chipActive : null]}
                        >
                          <Text variant="smallStrong" color={active ? "primary" : "textBody"}>
                            {preset.label}
                          </Text>
                        </Tappable>
                      );
                    })}
                  </View>
                  <View style={st.dateStepperRow}>
                    <Tappable
                      label="Previous day"
                      onPress={() => setDate((prev) => shiftDateKey(prev, -1))}
                      style={st.dateStepperBtn}
                    >
                      <Icon name="chevronLeft" size={18} color="text" />
                    </Tappable>
                    <View style={st.dateStepperCenter}>
                      <Text variant="smallStrong" color="text" tabular>
                        {dateLabel}
                      </Text>
                      <Text variant="caption" color="textMuted" tabular>
                        {date}
                      </Text>
                    </View>
                    <Tappable
                      label="Next day"
                      onPress={() => setDate((prev) => shiftDateKey(prev, 1))}
                      style={st.dateStepperBtn}
                    >
                      <Icon name="chevronRight" size={18} color="text" />
                    </Tappable>
                  </View>
                </View>
              ) : null}

              {openPicker === "hour" ? (
                <View style={st.pickerPanel}>
                  <View style={st.hourGrid}>
                    {ALL_HOURS.map((h) => {
                      const active = hour === h;
                      return (
                        <Tappable
                          key={h}
                          label={`Set hour to ${formatHour(h)}`}
                          selected={active}
                          onPress={() => {
                            setHour(h);
                            setOpenPicker(null);
                          }}
                          style={[st.hourCell, active ? st.hourCellActive : null]}
                        >
                          <Text variant="smallStrong" color={active ? "primary" : "textBody"} tabular>
                            {formatHour(h)}
                          </Text>
                        </Tappable>
                      );
                    })}
                  </View>
                </View>
              ) : null}
            </View>

            <View style={st.locationCard}>
              <View style={st.locationRow}>
                <View style={st.locationLeft}>
                  <Icon name="location" size={16} color={location ? "primary" : "textMuted"} />
                  <View style={st.locationTextCol}>
                    <Text variant="smallStrong" color={location ? "text" : "textMuted"} numberOfLines={1}>
                      {location ? location.name : "No location"}
                    </Text>
                    {location?.address ? (
                      <Text variant="caption" color="textMuted" numberOfLines={1}>
                        {location.address}
                      </Text>
                    ) : null}
                  </View>
                </View>
                <View style={st.locationActions}>
                  {location ? (
                    <>
                      <Button title="Change" variant="outline" size="sm" onPress={() => setPlacePickerOpen(true)} />
                      <Button
                        title="Remove"
                        variant="ghost"
                        size="sm"
                        onPress={() => handleSelectLocation(undefined)}
                      />
                    </>
                  ) : (
                    <Button title="Add location" variant="outline" size="sm" onPress={() => setPlacePickerOpen(true)} />
                  )}
                </View>
              </View>
            </View>

            <View style={st.actionRow}>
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
      {lightboxOpen && entryPhoto ? (
        <FoodPhotoLightbox
          inline
          photo={entryPhoto}
          title={liveName}
          onClose={() => setLightboxOpen(false)}
          onRemove={confirmRemovePhoto}
        />
      ) : null}
      <MealInsightsSheet
        visible={insightsOpen}
        onClose={() => setInsightsOpen(false)}
        onBeforeNavigate={onClose}
        data={
          previewNutriScore
            ? {
                mode: "meal",
                title: liveName,
                macros: {
                  kcal: previewKcal,
                  protein: previewP,
                  fat: previewF,
                  carbs: previewC,
                  ...(previewFiber !== undefined ? { fiber: previewFiber } : {}),
                },
                nutriScore: previewNutriScore,
                healthSummary: previewHealth,
              }
            : null
        }
      />
    </Sheet>
  );
}
