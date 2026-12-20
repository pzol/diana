import { useState } from "react";
import { ScrollView, View } from "react-native";
import {
  formatAmountLabel,
  formatGrams,
  formatHour,
  formatKcal,
  roundKcal,
  roundMacro,
  type FoodEntry,
  type Hour,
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

const HOURS: readonly Hour[] = Array.from({ length: 24 }, (_, i) => i as Hour);

type EntryEditProps = {
  entry: FoodEntry;
  onClose: () => void;
  onSave: (
    entryId: string,
    patch: {
      amount?: number;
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

export function EntryEditSheet(props: Omit<EntryEditProps, "entry"> & { entry: FoodEntry | null }) {
  if (!props.entry) return null;
  return <EntryEditSheetContent key={props.entry.id} {...props} entry={props.entry} />;
}

function EntryEditSheetContent({ entry, onClose, onSave, onCopy, onMove, onDelete }: EntryEditProps) {
  const st = useSt();
  const [amountText, setAmountText] = useState(String(entry.amount));
  const [hour, setHour] = useState<Hour>(entry.hour);
  const [name, setName] = useState(entry.name);
  const [kcalText, setKcalText] = useState(String(entry.kcal));
  const [proteinText, setProteinText] = useState(String(entry.protein));
  const [fatText, setFatText] = useState(String(entry.fat));
  const [carbsText, setCarbsText] = useState(String(entry.carbs));

  const isQuickAdd = entry.source === "quick-add";
  const parsedAmount = Math.max(0.1, Number(amountText.replace(",", ".")) || entry.amount);
  const ratio = entry.amount > 0 ? parsedAmount / entry.amount : 1;

  const previewKcal = isQuickAdd ? roundKcal(Number(kcalText.replace(",", ".")) || 0) : roundKcal(entry.kcal * ratio);
  const previewP = isQuickAdd
    ? roundMacro(Number(proteinText.replace(",", ".")) || 0)
    : roundMacro(entry.protein * ratio);
  const previewF = isQuickAdd ? roundMacro(Number(fatText.replace(",", ".")) || 0) : roundMacro(entry.fat * ratio);
  const previewC = isQuickAdd ? roundMacro(Number(carbsText.replace(",", ".")) || 0) : roundMacro(entry.carbs * ratio);

  const presets = entry.servingLabel === "g" ? [50, 100, 150, 200, 250] : [0.5, 1, 1.5, 2, 3];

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
      onSave(entry.id, { amount: parsedAmount, hour });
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
                {formatAmountLabel(parsedAmount, entry.servingLabel, entry.servingGrams * parsedAmount)}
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
            <TextField
              label={`Amount (${entry.servingLabel})`}
              value={amountText}
              onChangeText={setAmountText}
              keyboardType="decimal-pad"
              suffix={entry.servingLabel}
            />
            <View style={st.presetRow}>
              {presets.map((val) => {
                const active = Math.abs(parsedAmount - val) < 0.01;
                return (
                  <Tappable
                    key={val}
                    label={`Set amount to ${val} ${entry.servingLabel}`}
                    selected={active}
                    onPress={() => setAmountText(String(val))}
                    style={[st.chip, active ? st.chipActive : null]}
                  >
                    <Text variant="smallStrong" color={active ? "primary" : "textBody"} tabular>
                      {val} {entry.servingLabel === "g" ? "g" : "×"}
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
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={st.hourScroll}>
            {HOURS.map((h) => {
              const active = hour === h;
              return (
                <Tappable
                  key={h}
                  label={`Move to ${formatHour(h)}`}
                  selected={active}
                  onPress={() => setHour(h)}
                  style={[st.chip, active ? st.chipActive : null]}
                >
                  <Text variant="smallStrong" color={active ? "primary" : "textBody"} tabular>
                    {formatHour(h)}
                  </Text>
                </Tappable>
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
