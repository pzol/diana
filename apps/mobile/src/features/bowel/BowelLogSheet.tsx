import { useMemo, useState } from "react";
import { ScrollView, View } from "react-native";
import {
  BRISTOL_SCALE,
  formatBowelTime,
  getBristolMeta,
  parseDateKey,
  toDateKey,
  type BowelEntry,
  type BowelSymptom,
  type BowelUrgency,
  type BowelVolume,
  type BristolType,
  type DateKey,
  type Hour,
} from "@diana/contracts";
import { Badge, Button, Icon, Sheet, Tappable, Text, TextField, radius, space, themedStyles, useColors } from "@/ui";
import { getBowelQuickDatePresets, stepBowelDateKey } from "../dashboard/bowelDetails";
import { bristolBucketColors, bristolCategoryLabel, bristolCategoryToken } from "./bowelColors";

export type BowelLogSheetSaveInput = {
  date: DateKey;
  hour: Hour;
  minute: number;
  bristolType: BristolType;
  volume?: BowelVolume;
  urgency?: BowelUrgency;
  symptoms?: BowelSymptom[];
  blood?: boolean;
  mucus?: boolean;
  note?: string;
};

export interface BowelLogSheetProps {
  visible: boolean;
  date: DateKey;
  maxDate?: DateKey;
  initialHour?: Hour;
  initialMinute?: number;
  editingEntry?: BowelEntry | null;
  onClose: () => void;
  onSave: (input: BowelLogSheetSaveInput, editingId?: string) => void;
  onDelete?: (id: string) => void;
}

const MAX_STEP_MINUTES = 23 * 60 + 45;
const NOTE_MAX_LENGTH = 300;

const VOLUME_OPTIONS: readonly { value: BowelVolume; label: string }[] = [
  { value: "small", label: "Small" },
  { value: "medium", label: "Medium" },
  { value: "large", label: "Large" },
];

const URGENCY_OPTIONS: readonly { value: BowelUrgency; label: string }[] = [
  { value: "normal", label: "Normal" },
  { value: "urgent", label: "Urgent" },
  { value: "straining", label: "Straining" },
];

const SYMPTOM_OPTIONS: readonly { value: BowelSymptom; label: string }[] = [
  { value: "bloating", label: "Bloating" },
  { value: "cramps", label: "Cramps" },
  { value: "gas", label: "Gas" },
  { value: "nausea", label: "Nausea" },
];

function formatDateSubtitle(date: DateKey): string {
  return parseDateKey(date).toLocaleDateString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function resolveInitialMinutes(
  editingEntry: BowelEntry | null | undefined,
  initialHour: Hour | undefined,
  initialMinute: number | undefined,
): number {
  if (editingEntry) {
    const h = Math.max(0, Math.min(23, editingEntry.hour));
    const m = Math.max(0, Math.min(59, editingEntry.minute ?? 0));
    return h * 60 + m;
  }
  if (initialHour !== undefined) {
    const h = Math.max(0, Math.min(23, initialHour));
    const m = Math.max(0, Math.min(59, initialMinute ?? 0));
    return h * 60 + m;
  }
  const now = new Date();
  return now.getHours() * 60 + now.getMinutes();
}

function entryHasOptionalDetails(entry: BowelEntry | null | undefined): boolean {
  if (!entry) return false;
  return Boolean(
    entry.volume !== undefined ||
    entry.urgency !== undefined ||
    (entry.symptoms && entry.symptoms.length > 0) ||
    entry.blood ||
    entry.mucus ||
    (entry.note && entry.note.trim().length > 0),
  );
}

const useSt = themedStyles((c) => ({
  scroll: {
    flexShrink: 1,
    minHeight: 0,
  },
  content: {
    paddingHorizontal: space.lg,
    paddingTop: space.md,
    paddingBottom: space.lg,
    gap: space.md,
  },
  timeStepper: {
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
    padding: 2,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.surfaceMuted,
  },
  stepBtn: {
    width: 28,
    height: 30,
    borderRadius: radius.sm,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: c.surface,
  },
  stepBtnDisabled: {
    opacity: 0.4,
  },
  timeLabel: {
    minWidth: 44,
    textAlign: "center",
  },
  section: {
    gap: space.xs,
  },
  dateStepper: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.xs,
    padding: 4,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.surfaceMuted,
  },
  dateStepBtn: {
    width: 34,
    height: 34,
    borderRadius: radius.sm,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: c.surface,
  },
  dateLabel: {
    flex: 1,
    textAlign: "center",
  },
  bristolRow: {
    flexDirection: "row",
    gap: 6,
  },
  bristolBtn: {
    flex: 1,
    minHeight: 46,
    borderRadius: radius.md,
    borderWidth: 1.5,
    alignItems: "center",
    justifyContent: "center",
  },
  bristolBanner: {
    borderRadius: radius.md,
    borderWidth: 1,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    gap: 2,
  },
  bristolBannerHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
  },
  detailsToggle: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: space.xs,
    gap: space.sm,
  },
  detailsToggleLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
    flex: 1,
  },
  detailsBody: {
    gap: space.md,
    paddingTop: space.xs,
  },
  chipRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.xs,
  },
  chip: {
    paddingHorizontal: space.md,
    paddingVertical: space.xs,
    minHeight: 34,
    justifyContent: "center",
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: c.borderStrong,
    backgroundColor: c.surface,
  },
  chipActive: {
    borderColor: c.primary,
    backgroundColor: c.primarySoft,
  },
  flagChipActive: {
    borderColor: c.danger,
    backgroundColor: c.dangerBg,
  },
  footerRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
  },
}));

export function BowelLogSheet(props: BowelLogSheetProps) {
  if (!props.visible) return null;
  const contentKey = props.editingEntry
    ? `edit-${props.editingEntry.id}-${props.editingEntry.updatedAt}`
    : `new-${props.date}-${props.initialHour ?? "now"}-${props.initialMinute ?? "now"}`;
  return <BowelLogSheetContent key={contentKey} {...props} />;
}

function BowelLogSheetContent({
  date,
  maxDate,
  initialHour,
  initialMinute,
  editingEntry,
  onClose,
  onSave,
  onDelete,
}: BowelLogSheetProps) {
  const st = useSt();
  const c = useColors();

  const [fallbackMaxDate] = useState<DateKey>(() => toDateKey(new Date()));
  const effectiveMaxDate = maxDate ?? fallbackMaxDate;
  const [entryDate, setEntryDate] = useState<DateKey>(() => {
    if (editingEntry) return editingEntry.date;
    return date > effectiveMaxDate ? effectiveMaxDate : date;
  });
  const quickDatePresets = useMemo(() => getBowelQuickDatePresets(effectiveMaxDate), [effectiveMaxDate]);
  const nextDayDisabled = entryDate >= effectiveMaxDate;

  const [totalMinutes, setTotalMinutes] = useState(() =>
    resolveInitialMinutes(editingEntry, initialHour, initialMinute),
  );
  const [bristolType, setBristolType] = useState<BristolType>(editingEntry?.bristolType ?? 4);
  const [volume, setVolume] = useState<BowelVolume | undefined>(editingEntry?.volume);
  const [urgency, setUrgency] = useState<BowelUrgency | undefined>(editingEntry?.urgency);
  const [symptoms, setSymptoms] = useState<BowelSymptom[]>(() => editingEntry?.symptoms ?? []);
  const [blood, setBlood] = useState<boolean>(editingEntry?.blood ?? false);
  const [mucus, setMucus] = useState<boolean>(editingEntry?.mucus ?? false);
  const [note, setNote] = useState<string>(editingEntry?.note ?? "");
  const [detailsOpen, setDetailsOpen] = useState<boolean>(() => entryHasOptionalDetails(editingEntry));

  const hour = Math.floor(totalMinutes / 60) as Hour;
  const minute = totalMinutes % 60;
  const activeMeta = getBristolMeta(bristolType);
  const activeBucket = bristolBucketColors(c, activeMeta.category);

  const stepMinutes = (delta: -15 | 15) => {
    setTotalMinutes((prev) => Math.max(0, Math.min(MAX_STEP_MINUTES, prev + delta)));
  };

  const toggleSymptom = (symptom: BowelSymptom) => {
    setSymptoms((prev) => (prev.includes(symptom) ? prev.filter((item) => item !== symptom) : [...prev, symptom]));
  };

  const handleSave = () => {
    const trimmedNote = note.trim().slice(0, NOTE_MAX_LENGTH);
    onSave(
      {
        date: entryDate,
        hour,
        minute,
        bristolType,
        ...(volume !== undefined ? { volume } : {}),
        ...(urgency !== undefined ? { urgency } : {}),
        ...(symptoms.length > 0 ? { symptoms } : {}),
        ...(blood ? { blood: true } : {}),
        ...(mucus ? { mucus: true } : {}),
        ...(trimmedNote.length > 0 ? { note: trimmedNote } : {}),
      },
      editingEntry?.id,
    );
    onClose();
  };

  const handleDelete = () => {
    if (!editingEntry || !onDelete) return;
    onDelete(editingEntry.id);
    onClose();
  };

  const timeStepper = (
    <View style={st.timeStepper}>
      <Tappable
        label="Subtract 15 minutes"
        disabled={totalMinutes <= 0}
        hitSlop={6}
        onPress={() => stepMinutes(-15)}
        style={[st.stepBtn, totalMinutes <= 0 ? st.stepBtnDisabled : null]}
      >
        <Icon name="minus" size={14} color="text" />
      </Tappable>
      <Text variant="smallStrong" color="text" tabular style={st.timeLabel}>
        {formatBowelTime(hour, minute)}
      </Text>
      <Tappable
        label="Add 15 minutes"
        disabled={totalMinutes >= MAX_STEP_MINUTES}
        hitSlop={6}
        onPress={() => stepMinutes(15)}
        style={[st.stepBtn, totalMinutes >= MAX_STEP_MINUTES ? st.stepBtnDisabled : null]}
      >
        <Icon name="plus" size={14} color="text" />
      </Tappable>
    </View>
  );

  const footer =
    editingEntry && onDelete ? (
      <View style={st.footerRow}>
        <Button title="Delete" icon="trash" variant="danger" onPress={handleDelete} />
        <Button title="Save changes" icon="check" style={{ flex: 1 }} onPress={handleSave} />
      </View>
    ) : (
      <Button title={editingEntry ? "Save changes" : "Save entry"} icon="check" fullWidth onPress={handleSave} />
    );

  return (
    <Sheet
      visible
      onClose={onClose}
      title={editingEntry ? "Edit bowel movement" : "Log bowel movement"}
      subtitle={formatDateSubtitle(entryDate)}
      headerRight={timeStepper}
      footer={footer}
    >
      <ScrollView style={st.scroll} contentContainerStyle={st.content} keyboardShouldPersistTaps="handled">
        <View style={st.section}>
          <Text variant="smallStrong" color="textMuted">
            DATE
          </Text>
          <View style={st.dateStepper}>
            <Tappable
              label="Previous day"
              hitSlop={6}
              onPress={() => setEntryDate((prev) => stepBowelDateKey(prev, -1, effectiveMaxDate))}
              style={st.dateStepBtn}
            >
              <Icon name="chevronLeft" size={18} color="text" />
            </Tappable>
            <Text variant="bodyStrong" color="text" style={st.dateLabel}>
              {formatDateSubtitle(entryDate)}
            </Text>
            <Tappable
              label="Next day"
              disabled={nextDayDisabled}
              hitSlop={6}
              onPress={() => setEntryDate((prev) => stepBowelDateKey(prev, 1, effectiveMaxDate))}
              style={[st.dateStepBtn, nextDayDisabled ? st.stepBtnDisabled : null]}
            >
              <Icon name="chevronRight" size={18} color="text" />
            </Tappable>
          </View>
          <View style={st.chipRow}>
            {quickDatePresets.map((preset) => {
              const active = preset.date === entryDate;
              return (
                <Tappable
                  key={preset.id}
                  label={`Set date to ${preset.label}`}
                  selected={active}
                  onPress={() => setEntryDate(preset.date)}
                  style={[st.chip, active ? st.chipActive : null]}
                >
                  <Text variant="smallStrong" color={active ? "primary" : "textBody"}>
                    {preset.label}
                  </Text>
                </Tappable>
              );
            })}
          </View>
        </View>

        <View style={st.section}>
          <Text variant="smallStrong" color="textMuted">
            BRISTOL STOOL SCALE
          </Text>
          <View style={st.bristolRow}>
            {BRISTOL_SCALE.map((meta) => {
              const selected = meta.type === bristolType;
              const bucket = bristolBucketColors(c, meta.category);
              return (
                <Tappable
                  key={meta.type}
                  label={`Bristol Type ${meta.type}, ${meta.label}, ${bristolCategoryLabel(meta.category)}`}
                  selected={selected}
                  onPress={() => setBristolType(meta.type)}
                  style={[
                    st.bristolBtn,
                    selected
                      ? { backgroundColor: bucket.fg, borderColor: bucket.fg }
                      : { backgroundColor: bucket.bg, borderColor: c.border },
                  ]}
                >
                  <Text variant="h3" tabular style={{ color: selected ? c.onPrimary : bucket.fg }}>
                    {meta.type}
                  </Text>
                </Tappable>
              );
            })}
          </View>

          <View style={[st.bristolBanner, { backgroundColor: activeBucket.bg, borderColor: activeBucket.fg }]}>
            <View style={st.bristolBannerHeader}>
              <Text variant="bodyStrong" color="text" style={{ flexShrink: 1 }}>
                Type {activeMeta.type} · {activeMeta.label}
              </Text>
              <Badge
                label={bristolCategoryLabel(activeMeta.category)}
                tone={bristolCategoryToken(activeMeta.category)}
              />
            </View>
            <Text variant="caption" color="textMuted">
              {activeMeta.description}
            </Text>
          </View>
        </View>

        <View>
          <Tappable
            label={detailsOpen ? "Hide more details" : "Show more details"}
            onPress={() => setDetailsOpen((prev) => !prev)}
            style={st.detailsToggle}
          >
            <View style={st.detailsToggleLeft}>
              <Icon name={detailsOpen ? "chevronDown" : "chevronRight"} size={18} color="textMuted" />
              <Text variant="bodyStrong" color="text">
                More details
              </Text>
              {!detailsOpen ? (
                <Text variant="caption" color="textMuted" numberOfLines={1} style={{ flexShrink: 1 }}>
                  Volume, urgency, symptoms, flags, note
                </Text>
              ) : null}
            </View>
          </Tappable>

          {detailsOpen ? (
            <View style={st.detailsBody}>
              <View style={st.section}>
                <Text variant="smallStrong" color="textMuted">
                  VOLUME
                </Text>
                <View style={st.chipRow}>
                  {VOLUME_OPTIONS.map((opt) => {
                    const active = volume === opt.value;
                    return (
                      <Tappable
                        key={opt.value}
                        label={`Volume ${opt.label}`}
                        selected={active}
                        onPress={() => setVolume(active ? undefined : opt.value)}
                        style={[st.chip, active ? st.chipActive : null]}
                      >
                        <Text variant="smallStrong" color={active ? "primary" : "textBody"}>
                          {opt.label}
                        </Text>
                      </Tappable>
                    );
                  })}
                </View>
              </View>

              <View style={st.section}>
                <Text variant="smallStrong" color="textMuted">
                  URGENCY
                </Text>
                <View style={st.chipRow}>
                  {URGENCY_OPTIONS.map((opt) => {
                    const active = urgency === opt.value;
                    return (
                      <Tappable
                        key={opt.value}
                        label={`Urgency ${opt.label}`}
                        selected={active}
                        onPress={() => setUrgency(active ? undefined : opt.value)}
                        style={[st.chip, active ? st.chipActive : null]}
                      >
                        <Text variant="smallStrong" color={active ? "primary" : "textBody"}>
                          {opt.label}
                        </Text>
                      </Tappable>
                    );
                  })}
                </View>
              </View>

              <View style={st.section}>
                <Text variant="smallStrong" color="textMuted">
                  SYMPTOMS
                </Text>
                <View style={st.chipRow}>
                  {SYMPTOM_OPTIONS.map((opt) => {
                    const active = symptoms.includes(opt.value);
                    return (
                      <Tappable
                        key={opt.value}
                        label={`Symptom ${opt.label}`}
                        selected={active}
                        onPress={() => toggleSymptom(opt.value)}
                        style={[st.chip, active ? st.chipActive : null]}
                      >
                        <Text variant="smallStrong" color={active ? "primary" : "textBody"}>
                          {opt.label}
                        </Text>
                      </Tappable>
                    );
                  })}
                </View>
              </View>

              <View style={st.section}>
                <Text variant="smallStrong" color="textMuted">
                  RED FLAGS
                </Text>
                <View style={st.chipRow}>
                  <Tappable
                    label="Blood present"
                    selected={blood}
                    onPress={() => setBlood((prev) => !prev)}
                    style={[st.chip, blood ? st.flagChipActive : null]}
                  >
                    <Text variant="smallStrong" color={blood ? "danger" : "textBody"}>
                      Blood
                    </Text>
                  </Tappable>
                  <Tappable
                    label="Mucus present"
                    selected={mucus}
                    onPress={() => setMucus((prev) => !prev)}
                    style={[st.chip, mucus ? st.flagChipActive : null]}
                  >
                    <Text variant="smallStrong" color={mucus ? "danger" : "textBody"}>
                      Mucus
                    </Text>
                  </Tappable>
                </View>
              </View>

              <TextField
                label="Note"
                value={note}
                onChangeText={(text) => setNote(text.slice(0, NOTE_MAX_LENGTH))}
                placeholder="Optional note (e.g. after coffee, travel)"
                clearable
                returnKeyType="done"
              />
            </View>
          ) : null}
        </View>
      </ScrollView>
    </Sheet>
  );
}
