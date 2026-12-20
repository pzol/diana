import { useMemo, useRef, useState, type ComponentRef } from "react";
import { ScrollView, View } from "react-native";
import {
  computeTotalGrams,
  formatAmountLabel,
  formatGrams,
  formatHour,
  formatKcal,
  POLISH_FOOD_STAPLES,
  roundKcal,
  roundMacro,
  type FoodEntry,
  type FoodItem,
  type Hour,
  type RecentFood,
  type ServingOption,
} from "@diana/contracts";
import { Badge, Button, Card, Sheet, Tappable, Text, TextField, themedStyles, radius, space } from "@/ui";

const useSt = themedStyles((c) => ({
  content: {
    padding: space.lg,
    gap: space.lg,
  },
  summaryCard: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.md,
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

const DAYTIME_HOURS: readonly Hour[] = Array.from({ length: 18 }, (_, i) => (i + 6) as Hour);

type EntryEditProps = {
  entry: FoodEntry;
  recents?: readonly RecentFood[];
  customFoods?: readonly FoodItem[];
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
      name?: string;
    },
  ) => void;
  onCopy: (entry: FoodEntry) => void;
  onMove: (entry: FoodEntry) => void;
  onDelete: (entryId: string) => void;
};

function buildServingOptions(
  entry: FoodEntry,
  recents: readonly RecentFood[],
  customFoods: readonly FoodItem[],
): ServingOption[] {
  const matchedFood =
    customFoods.find((f) => f.id === entry.foodId) ??
    recents.find((r) => r.food.id === entry.foodId)?.food ??
    POLISH_FOOD_STAPLES.find((f) => f.id === entry.foodId);

  const options: ServingOption[] = [];
  const seen = new Set<string>();
  const add = (opt: ServingOption) => {
    const key = `${opt.id}:${opt.grams}`;
    if (seen.has(key) || seen.has(opt.id)) return;
    seen.add(key);
    seen.add(opt.id);
    options.push(opt);
  };

  add({ id: entry.servingId, label: entry.servingLabel, grams: entry.servingGrams });
  if (matchedFood) {
    for (const s of matchedFood.servings) add(s);
  }
  add({ id: "g", label: "g", grams: 1 });
  return options;
}

export function EntryEditSheet(props: Omit<EntryEditProps, "entry"> & { entry: FoodEntry | null }) {
  if (!props.entry) return null;
  return <EntryEditSheetContent key={props.entry.id} {...props} entry={props.entry} />;
}

function EntryEditSheetContent({
  entry,
  recents = [],
  customFoods = [],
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
  const hourScrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const hourStripWidthRef = useRef(0);
  const hourContentWidthRef = useRef(0);
  const activeHourLayoutRef = useRef<{ x: number; width: number } | null>(null);
  const didScrollToHourRef = useRef(false);

  const visibleHours = entry.hour < 6 ? [entry.hour, ...DAYTIME_HOURS] : DAYTIME_HOURS;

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
  const [name, setName] = useState(entry.name);
  const [kcalText, setKcalText] = useState(String(entry.kcal));
  const [proteinText, setProteinText] = useState(String(entry.protein));
  const [fatText, setFatText] = useState(String(entry.fat));
  const [carbsText, setCarbsText] = useState(String(entry.carbs));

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

  const isGramUnit = activeServing.id === "g" && Math.abs(activeServing.grams - 1) < 0.01;
  const presets = isGramUnit ? [50, 100, 150, 200, 250] : [0.5, 1, 1.5, 2, 3];

  const handleSelectServing = (next: ServingOption) => {
    if (next.id === activeServing.id) return;
    const converted = next.grams > 0 ? nextTotalGrams / next.grams : parsedAmount;
    const nextIsGram = next.id === "g" && Math.abs(next.grams - 1) < 0.01;
    const rounded = nextIsGram ? Math.max(1, Math.round(converted)) : Math.max(0.1, Math.round(converted * 10) / 10);
    setSelectedServingId(next.id);
    setAmountText(String(rounded));
  };

  const handleSave = () => {
    if (isQuickAdd) {
      onSave(entry.id, {
        hour,
        name: name.trim() || entry.name,
        kcal: previewKcal,
        protein: previewP,
        fat: previewF,
        carbs: previewC,
      });
    } else {
      onSave(entry.id, {
        amount: parsedAmount,
        servingId: activeServing.id,
        servingLabel: activeServing.label,
        servingGrams: activeServing.grams,
        hour,
      });
    }
    onClose();
  };

  return (
    <Sheet
      visible
      onClose={onClose}
      title={entry.name}
      subtitle={entry.brand ? `${entry.brand} · ${formatHour(entry.hour)}` : formatHour(entry.hour)}
      footer={<Button title="Save Changes" icon="check" fullWidth onPress={handleSave} />}
    >
      <ScrollView contentContainerStyle={st.content}>
        <Card tone="muted" style={st.summaryCard}>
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
          </View>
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
                    const optIsGram = opt.id === "g" && Math.abs(opt.grams - 1) < 0.01;
                    const gramsPattern = new RegExp(`(^|\\D)${opt.grams}(?:[.,]0+)?\\s*g\\b`, "i");
                    const chipLabel = optIsGram
                      ? "g (grams)"
                      : gramsPattern.test(opt.label)
                        ? opt.label
                        : `${opt.label} (${opt.grams} g)`;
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

        <View style={{ gap: space.xs }}>
          <Text variant="smallStrong" color="textMuted">
            TIMELINE HOUR
          </Text>
          <ScrollView
            ref={hourScrollRef}
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={st.hourScroll}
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
              onDelete(entry.id);
              onClose();
            }}
          />
        </View>
      </ScrollView>
    </Sheet>
  );
}
