import { useMemo, useState } from "react";
import { ScrollView, View } from "react-native";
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
  roundKcal,
  roundMacro,
  type FoodEntry,
  type FoodItem,
  type Hour,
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
import {
  buildServingOptions,
  DAYTIME_HOURS,
  formatServingChipLabel,
  isGramServing,
  useAutoCenterHourStrip,
} from "@/features/shared/mealFormHelpers";
import { Badge, Button, Card, Sheet, Tappable, Text, TextField, themedStyles, radius, space } from "@/ui";

const useSt = themedStyles((c) => ({
  content: {
    padding: space.lg,
    gap: space.lg,
  },
  summaryCard: {
    gap: space.sm,
  },
  summaryRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.md,
  },
  extendedRow: {
    borderTopWidth: 1,
    borderTopColor: c.border,
    paddingTop: space.sm,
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
  onSave: (
    entryId: string,
    patch: {
      amount?: number;
      servingId?: string;
      servingLabel?: string;
      servingGrams?: number;
      hour: Hour;
      kcal?: number;
      protein?: number;
      fat?: number;
      carbs?: number;
      fiber?: number | null;
      glycemicIndex?: number | null;
      name?: string;
    },
  ) => void;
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
  const servingOptions = useMemo(() => buildServingOptions(entry, recents, customFoods), [entry, recents, customFoods]);
  const [selectedServingId, setSelectedServingId] = useState(entry.servingId);
  const [amountText, setAmountText] = useState(String(entry.amount));
  const [hour, setHour] = useState<Hour>(entry.hour);

  const visibleHours = entry.hour < 6 ? [entry.hour, ...DAYTIME_HOURS] : DAYTIME_HOURS;
  const { setScrollView, onStripLayout, onContentSizeChange, getChipOnLayout } = useAutoCenterHourStrip(hour, true);
  const [name, setName] = useState(entry.name);
  const [kcalText, setKcalText] = useState(String(entry.kcal));
  const [proteinText, setProteinText] = useState(String(entry.protein));
  const [fatText, setFatText] = useState(String(entry.fat));
  const [carbsText, setCarbsText] = useState(String(entry.carbs));
  const [fiberText, setFiberText] = useState(entry.fiber !== undefined ? String(entry.fiber) : "");
  const [fiberTouched, setFiberTouched] = useState(false);
  const [giText, setGiText] = useState(entry.glycemicIndex !== undefined ? String(entry.glycemicIndex) : "");
  const [giTouched, setGiTouched] = useState(false);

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

  const resolvedExtended = resolveEntryExtendedNutrients(entry, nextTotalGrams, recents, customFoods);
  const previewExtendedSummary = formatExtendedNutrientsSummary(
    fiberTouched ? { ...resolvedExtended, fiber: previewFiber } : resolvedExtended,
  );

  const parsedGi = parseOptionalGlycemicIndex(giText);
  const giInvalid = giTouched && !parsedGi.valid;
  const previewGlycemic = (() => {
    if (!showGlycemicIndex) return null;
    const previewGiValue = giTouched ? parsedGi.value : entry.glycemicIndex;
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
    if (fiberInvalid || giInvalid) return;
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
      footer={
        <Button title="Save Changes" icon="check" fullWidth disabled={fiberInvalid || giInvalid} onPress={handleSave} />
      }
    >
      <ScrollView contentContainerStyle={st.content}>
        <Card tone="muted" style={st.summaryCard}>
          <View style={st.summaryRow}>
            <View style={{ gap: 4 }}>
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
            </View>
          </View>
          {previewExtendedSummary !== null || previewGlycemic !== null ? (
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
        </Card>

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
          <TextField
            label="Fiber (g)"
            value={displayedFiberText}
            onChangeText={(text) => {
              setFiberTouched(true);
              setFiberText(text);
            }}
            keyboardType="decimal-pad"
            placeholder="Optional"
            suffix="g"
          />
          {fiberInvalid ? (
            <Text variant="caption" color="danger">
              Enter a valid non-negative number or leave blank to clear.
            </Text>
          ) : null}
        </View>

        {showGlycemicIndex ? (
          <View style={{ gap: 4 }}>
            <TextField
              label="GI (0–100)"
              value={giText}
              onChangeText={(text) => {
                setGiTouched(true);
                setGiText(text);
              }}
              keyboardType="numeric"
              placeholder="Optional"
            />
            {giInvalid ? (
              <Text variant="caption" color="danger">
                Enter an integer between 0 and 100, or leave blank to clear.
              </Text>
            ) : null}
          </View>
        ) : null}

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
      </ScrollView>
    </Sheet>
  );
}
