import { useState } from "react";
import { ScrollView, View } from "react-native";
import { formatHour, parseDateKey, shiftDateKey, toDateKey, type DateKey, type Hour } from "@diana/contracts";
import { track } from "@/features/analytics";
import { Button, IconButton, Sheet, Tappable, Text, themedStyles, radius, space } from "@/ui";

export type CopyMoveMode = "copy" | "move";

export const DAYTIME_HOURS: readonly Hour[] = Array.from({ length: 18 }, (_, i) => (i + 6) as Hour);

const useSt = themedStyles((c) => ({
  content: {
    padding: space.lg,
    gap: space.lg,
  },
  modeRow: {
    flexDirection: "row",
    backgroundColor: c.surfaceMuted,
    borderRadius: radius.md,
    padding: 3,
    gap: 4,
  },
  modeTab: {
    flex: 1,
    minHeight: 38,
    borderRadius: radius.sm,
    alignItems: "center",
    justifyContent: "center",
  },
  modeTabActive: {
    backgroundColor: c.surface,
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
  dateStepper: {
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
}));

function formatDateHeading(key: DateKey): string {
  const d = parseDateKey(key);
  return d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
}

type CopyMoveSheetProps = {
  visible: boolean;
  initialMode: CopyMoveMode;
  allowModeSwitch?: boolean;
  allowKeepHour?: boolean;
  subjectLabel: string;
  itemCount?: number;
  defaultDate: DateKey;
  defaultHour: Hour | "keep";
  onClose: () => void;
  onConfirm: (mode: CopyMoveMode, targetDate: DateKey, targetHour: Hour | "keep") => void;
};

export function CopyMoveSheet({ visible, ...rest }: CopyMoveSheetProps) {
  if (!visible) return null;
  return (
    <CopyMoveSheetContent
      key={`${rest.initialMode}-${rest.defaultDate}-${String(rest.defaultHour)}-${rest.subjectLabel}`}
      {...rest}
    />
  );
}

function CopyMoveSheetContent({
  initialMode,
  allowModeSwitch = true,
  allowKeepHour = false,
  subjectLabel,
  itemCount = 1,
  defaultDate,
  defaultHour,
  onClose,
  onConfirm,
}: Omit<CopyMoveSheetProps, "visible">) {
  const st = useSt();
  const [mode, setMode] = useState<CopyMoveMode>(initialMode);
  const [targetDate, setTargetDate] = useState<DateKey>(defaultDate);
  const [targetHour, setTargetHour] = useState<Hour | "keep">(defaultHour);

  const today = toDateKey(new Date());
  const yesterday = shiftDateKey(today, -1);
  const tomorrow = shiftDateKey(today, 1);

  const actionVerb = mode === "move" ? "Move" : "Copy";
  const hourSuffix = targetHour === "keep" ? "keeping hours" : `at ${formatHour(targetHour)}`;

  return (
    <Sheet
      visible
      onClose={onClose}
      title={`${actionVerb} ${subjectLabel}`}
      subtitle="Choose target day and hour"
      footer={
        <Button
          title={`${actionVerb} to ${targetDate === today ? "Today" : targetDate} · ${hourSuffix}`}
          icon={mode === "move" ? "move" : "copy"}
          fullWidth
          onPress={() => {
            track("food_entry_copy_move", {
              action: mode,
              count: Math.max(1, Math.min(100, itemCount)),
              cross_day: targetDate !== defaultDate,
            });
            onConfirm(mode, targetDate, targetHour);
            onClose();
          }}
        />
      }
    >
      <ScrollView contentContainerStyle={st.content}>
        {allowModeSwitch ? (
          <View style={st.modeRow}>
            <Tappable
              label="Move entries"
              selected={mode === "move"}
              onPress={() => setMode("move")}
              style={[st.modeTab, mode === "move" ? st.modeTabActive : null]}
            >
              <Text variant="smallStrong" color={mode === "move" ? "primary" : "textMuted"}>
                Move
              </Text>
            </Tappable>
            <Tappable
              label="Copy entries"
              selected={mode === "copy"}
              onPress={() => setMode("copy")}
              style={[st.modeTab, mode === "copy" ? st.modeTabActive : null]}
            >
              <Text variant="smallStrong" color={mode === "copy" ? "primary" : "textMuted"}>
                Copy
              </Text>
            </Tappable>
          </View>
        ) : null}

        <View style={st.section}>
          <Text variant="smallStrong" color="textMuted">
            TARGET DAY
          </Text>
          <View style={st.quickDates}>
            {[
              { label: "Yesterday", key: yesterday },
              { label: "Today", key: today },
              { label: "Tomorrow", key: tomorrow },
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

          <View style={st.dateStepper}>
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
        </View>

        <View style={st.section}>
          <Text variant="smallStrong" color="textMuted">
            TARGET HOUR
          </Text>
          {allowKeepHour ? (
            <Tappable
              label="Keep original hours"
              selected={targetHour === "keep"}
              onPress={() => setTargetHour("keep")}
              style={[st.chip, targetHour === "keep" ? st.chipActive : null, { alignSelf: "flex-start" }]}
            >
              <Text variant="smallStrong" color={targetHour === "keep" ? "primary" : "textBody"}>
                Keep original hours
              </Text>
            </Tappable>
          ) : null}

          <View style={st.hourGrid}>
            {(typeof defaultHour === "number" && defaultHour < 6 ? [defaultHour, ...DAYTIME_HOURS] : DAYTIME_HOURS).map(
              (h) => {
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
              },
            )}
          </View>
        </View>
      </ScrollView>
    </Sheet>
  );
}
