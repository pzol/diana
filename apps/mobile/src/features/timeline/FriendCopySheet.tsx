import { useMemo, useState } from "react";
import { ScrollView, View } from "react-native";
import {
  clampHour,
  formatAmountLabel,
  formatGrams,
  formatHour,
  formatKcal,
  parseDateKey,
  shiftDateKey,
  toDateKey,
  type DateKey,
  type FoodEntry,
  type Hour,
} from "@diana/contracts";
import { generateId } from "@/store/foodLogEngine";
import { Button, Card, IconButton, Sheet, Tappable, Text, TextField, themedStyles, radius, space } from "@/ui";
import { DAYTIME_HOURS } from "./CopyMoveSheet";
import {
  buildFriendCopiedEntries,
  previewScaledFriendEntry,
  sumFriendEntriesMacros,
  type FriendCopyRequest,
} from "./friendCopyHelpers";

export type { FriendCopyRequest };

const useSt = themedStyles((c) => ({
  content: {
    padding: space.lg,
    gap: space.lg,
  },
  summaryCard: {
    gap: space.xs,
    backgroundColor: c.surfaceMuted,
  },
  macroRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.sm,
  },
  section: {
    gap: space.sm,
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
  stepper: {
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
  noteBox: {
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.md,
    backgroundColor: c.primarySoft,
    borderWidth: 1,
    borderColor: c.primaryTint,
  },
}));

function formatDateHeading(key: DateKey): string {
  return parseDateKey(key).toLocaleDateString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function parseGramsInput(raw: string): number | null {
  const normalized = raw.trim().replace(",", ".");
  if (!normalized) return null;
  const num = Number(normalized);
  if (!Number.isFinite(num) || num <= 0) return null;
  return num;
}

function requestKey(req: FriendCopyRequest): string {
  switch (req.kind) {
    case "item":
      return `item-${req.sourceDate}-${req.entry.id}`;
    case "meal":
      return `meal-${req.sourceDate}-${req.sourceHour}-${req.entries.length}`;
    case "day":
      return `day-${req.sourceDate}-${req.entries.length}`;
  }
}

export type FriendCopySheetProps = {
  request: FriendCopyRequest | null;
  onClose: () => void;
  onConfirm: (copiedEntries: FoodEntry[], targetDate: DateKey, targetHour?: Hour) => void;
};

export function FriendCopySheet({ request, onClose, onConfirm }: FriendCopySheetProps) {
  if (!request) return null;
  return <FriendCopySheetContent key={requestKey(request)} request={request} onClose={onClose} onConfirm={onConfirm} />;
}

function FriendCopySheetContent({
  request,
  onClose,
  onConfirm,
}: {
  request: FriendCopyRequest;
  onClose: () => void;
  onConfirm: (copiedEntries: FoodEntry[], targetDate: DateKey, targetHour?: Hour) => void;
}) {
  const st = useSt();
  const today = toDateKey(new Date());
  const yesterday = shiftDateKey(today, -1);

  const [targetDate, setTargetDate] = useState<DateKey>(today);
  const [targetHour, setTargetHour] = useState<Hour>(
    request.kind === "item" ? request.entry.hour : request.kind === "meal" ? request.sourceHour : (12 as Hour),
  );
  const [gramsText, setGramsText] = useState<string>(request.kind === "item" ? String(request.entry.totalGrams) : "");

  const parsedGrams = request.kind === "item" ? parseGramsInput(gramsText) : null;
  const gramsInvalid = request.kind === "item" && parsedGrams === null;

  const itemPreview = useMemo(() => {
    if (request.kind !== "item") return null;
    return previewScaledFriendEntry(request.entry, parsedGrams ?? undefined);
  }, [request, parsedGrams]);

  const groupSummary = useMemo(() => {
    if (request.kind === "item") return null;
    return {
      count: request.entries.length,
      totals: sumFriendEntriesMacros(request.entries),
    };
  }, [request]);

  const hourOptions = useMemo<readonly Hour[]>(() => {
    if (targetHour < 6) {
      return [targetHour, ...DAYTIME_HOURS];
    }
    return DAYTIME_HOURS;
  }, [targetHour]);

  const title =
    request.kind === "item"
      ? "Copy item"
      : request.kind === "meal"
        ? `Copy ${formatHour(request.sourceHour)} meal`
        : "Copy day";

  const subtitle =
    request.kind === "item"
      ? "Adjust portion, day, and hour for your log"
      : request.kind === "meal"
        ? "Choose target day and hour in your log"
        : "Choose target day in your log";

  const canConfirm = request.kind === "item" ? !gramsInvalid : request.entries.length > 0;
  const isFutureTargetDate = targetDate > today;

  const handleConfirm = () => {
    if (!canConfirm) return;
    const copied = buildFriendCopiedEntries({
      request,
      targetDate,
      todayDate: today,
      ...(request.kind !== "day" ? { targetHour } : {}),
      ...(request.kind === "item" && parsedGrams !== null ? { overrideGrams: parsedGrams } : {}),
      makeId: () => generateId("copy"),
      nowIso: new Date().toISOString(),
    });
    if (copied.length === 0) return;
    onConfirm(copied, targetDate, request.kind === "day" ? undefined : targetHour);
    onClose();
  };

  return (
    <Sheet
      visible
      onClose={onClose}
      title={title}
      subtitle={subtitle}
      footer={<Button title="Copy to My log" icon="copy" fullWidth disabled={!canConfirm} onPress={handleConfirm} />}
    >
      <ScrollView contentContainerStyle={st.content} keyboardShouldPersistTaps="handled">
        {request.kind === "item" && itemPreview ? (
          <>
            <Card style={st.summaryCard}>
              <Text variant="bodyStrong" numberOfLines={2}>
                {request.entry.name}
              </Text>
              <Text variant="caption" color="textMuted" tabular>
                {request.entry.brand ? `${request.entry.brand} · ` : ""}
                Original:{" "}
                {request.entry.source === "quick-add"
                  ? `${formatGrams(request.entry.totalGrams)} g`
                  : formatAmountLabel(request.entry.amount, request.entry.servingLabel, request.entry.totalGrams)}{" "}
                · {formatKcal(request.entry.kcal)} kcal
              </Text>
              <View style={st.macroRow}>
                <Text variant="smallStrong" color="text" tabular>
                  {formatKcal(itemPreview.kcal)} kcal
                </Text>
                <Text variant="small" color="protein" tabular>
                  P {formatGrams(itemPreview.protein)}g
                </Text>
                <Text variant="small" color="carbs" tabular>
                  C {formatGrams(itemPreview.carbs)}g
                </Text>
                <Text variant="small" color="fat" tabular>
                  F {formatGrams(itemPreview.fat)}g
                </Text>
                {itemPreview.fiber !== undefined && itemPreview.fiber > 0 ? (
                  <Text variant="small" color="fiber" tabular>
                    Fiber {formatGrams(itemPreview.fiber)}g
                  </Text>
                ) : null}
              </View>
            </Card>

            <View style={st.section}>
              <TextField
                label="GRAMS"
                value={gramsText}
                onChangeText={setGramsText}
                keyboardType="decimal-pad"
                placeholder={String(request.entry.totalGrams)}
                suffix="g"
                clearable
              />
              {gramsInvalid ? (
                <Text variant="caption" color="danger">
                  Enter a positive weight in grams.
                </Text>
              ) : null}
            </View>
          </>
        ) : groupSummary ? (
          <Card style={st.summaryCard}>
            <Text variant="bodyStrong" tabular>
              {groupSummary.count} {groupSummary.count === 1 ? "item" : "items"} ·{" "}
              {formatKcal(groupSummary.totals.kcal)} kcal
            </Text>
            <View style={st.macroRow}>
              <Text variant="small" color="protein" tabular>
                P {formatGrams(groupSummary.totals.protein)}g
              </Text>
              <Text variant="small" color="carbs" tabular>
                C {formatGrams(groupSummary.totals.carbs)}g
              </Text>
              <Text variant="small" color="fat" tabular>
                F {formatGrams(groupSummary.totals.fat)}g
              </Text>
              {groupSummary.totals.fiber > 0 ? (
                <Text variant="small" color="fiber" tabular>
                  Fiber {formatGrams(groupSummary.totals.fiber)}g
                </Text>
              ) : null}
            </View>
          </Card>
        ) : null}

        <View style={st.section}>
          <Text variant="smallStrong" color="textMuted">
            TARGET DATE
          </Text>
          <View style={st.quickDates}>
            {[
              { label: "Yesterday", key: yesterday },
              { label: "Today", key: today },
            ].map((opt) => {
              const active = targetDate === opt.key;
              return (
                <Tappable
                  key={opt.label}
                  label={`Select ${opt.label}`}
                  selected={active}
                  onPress={() => setTargetDate(opt.key)}
                  style={[st.chip, active ? st.chipActive : null]}
                >
                  <Text variant="smallStrong" color={active ? "primary" : "textBody"}>
                    {opt.label}
                  </Text>
                </Tappable>
              );
            })}
          </View>

          <View style={st.stepper}>
            <IconButton
              icon="chevronLeft"
              label="Previous day"
              onPress={() => setTargetDate((d) => shiftDateKey(d, -1))}
            />
            <Text variant="bodyStrong" tabular>
              {formatDateHeading(targetDate)}
            </Text>
            <IconButton icon="chevronRight" label="Next day" onPress={() => setTargetDate((d) => shiftDateKey(d, 1))} />
          </View>
          {isFutureTargetDate ? (
            <Text variant="caption" color="warning">
              Will be added as planned
            </Text>
          ) : null}
        </View>

        {request.kind === "day" ? (
          <View style={st.noteBox}>
            <Text variant="small" color="primary">
              Each meal&apos;s original hour will be preserved in your log.
            </Text>
          </View>
        ) : (
          <View style={st.section}>
            <Text variant="smallStrong" color="textMuted">
              TARGET HOUR
            </Text>
            <View style={st.stepper}>
              <IconButton
                icon="chevronLeft"
                label="Previous hour"
                disabled={targetHour <= 0}
                onPress={() => setTargetHour((h) => clampHour(h - 1))}
              />
              <Text variant="bodyStrong" tabular>
                {formatHour(targetHour)}
              </Text>
              <IconButton
                icon="chevronRight"
                label="Next hour"
                disabled={targetHour >= 23}
                onPress={() => setTargetHour((h) => clampHour(h + 1))}
              />
            </View>
            <View style={st.hourGrid}>
              {hourOptions.map((h) => {
                const active = targetHour === h;
                return (
                  <Tappable
                    key={h}
                    label={`Select hour ${formatHour(h)}`}
                    selected={active}
                    onPress={() => setTargetHour(h)}
                    style={[st.hourPill, active ? st.hourPillActive : null]}
                  >
                    <Text variant="smallStrong" color={active ? "primary" : "textBody"} tabular>
                      {formatHour(h)}
                    </Text>
                  </Tappable>
                );
              })}
            </View>
          </View>
        )}
      </ScrollView>
    </Sheet>
  );
}
