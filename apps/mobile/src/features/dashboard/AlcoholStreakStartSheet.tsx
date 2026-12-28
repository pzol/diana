import { useState } from "react";
import { View } from "react-native";
import type { DateKey } from "@diana/contracts";
import { Button, Icon, Sheet, Tappable, Text, TextField, radius, space, themedStyles } from "@/ui";
import { firstOfMonthDateKey, formatStreakStartDate, parseAlcoholStartDateInput } from "./alcoholStreakStartHelpers";

type AlcoholStreakStartSheetProps = {
  visible: boolean;
  todayKey: DateKey;
  customStartDate: DateKey | null;
  firstAlcoholDate: DateKey | null;
  onSelectDate: (date: DateKey | null) => void;
  onClose: () => void;
};

const useSt = themedStyles((c) => ({
  content: {
    padding: space.lg,
    gap: space.md,
  },
  optionCard: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
    padding: space.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.surfaceMuted,
  },
  optionCardActive: {
    borderColor: c.alcohol,
    backgroundColor: c.alcoholSoft,
  },
  optionText: {
    flex: 1,
    gap: 2,
  },
  section: {
    gap: space.xs,
  },
  presetsRow: {
    flexDirection: "row",
    gap: space.sm,
  },
  presetBtn: {
    flex: 1,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.surfaceMuted,
    gap: 2,
  },
  presetBtnActive: {
    borderColor: c.alcohol,
    backgroundColor: c.alcoholSoft,
  },
  customSection: {
    gap: space.xs,
  },
}));

export function AlcoholStreakStartSheet({
  visible,
  todayKey,
  customStartDate,
  firstAlcoholDate,
  onSelectDate,
  onClose,
}: AlcoholStreakStartSheetProps) {
  const st = useSt();
  const activeCustomStartDate = customStartDate !== null && customStartDate <= todayKey ? customStartDate : null;
  const initialDraft = activeCustomStartDate ?? firstAlcoholDate ?? todayKey;
  const [draft, setDraft] = useState<string>(initialDraft);
  const [wasVisible, setWasVisible] = useState<boolean>(visible);

  if (visible !== wasVisible) {
    setWasVisible(visible);
    if (visible) {
      setDraft(initialDraft);
    }
  }

  const isAuto = activeCustomStartDate === null;
  const firstOfMonth = firstOfMonthDateKey(todayKey);
  const parsed = parseAlcoholStartDateInput(draft, todayKey);

  const autoSubtitle = firstAlcoholDate
    ? `Currently ${formatStreakStartDate(firstAlcoholDate)}`
    : "No alcohol logged yet";

  const handleSaveCustom = () => {
    if (!parsed.ok) return;
    onSelectDate(parsed.date);
    onClose();
  };

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      title="Alcohol streak start date"
      subtitle="Only days on or after this date count toward your streak"
    >
      <View style={st.content}>
        <Tappable
          label={`Auto from first recorded drink. ${autoSubtitle}`}
          selected={isAuto}
          onPress={() => {
            onSelectDate(null);
            onClose();
          }}
          style={[st.optionCard, isAuto ? st.optionCardActive : null]}
        >
          <View style={st.optionText}>
            <Text variant="bodyStrong" color={isAuto ? "alcohol" : "text"}>
              Auto (from first recorded drink)
            </Text>
            <Text variant="small" color={isAuto ? "alcohol" : "textMuted"}>
              {autoSubtitle}
            </Text>
          </View>
          <Icon name={isAuto ? "checkCircle" : "circleOutline"} size={20} color={isAuto ? "alcohol" : "textSubtle"} />
        </Tappable>

        <View style={st.section}>
          <Text variant="caption" color="textMuted">
            QUICK PRESETS
          </Text>
          <View style={st.presetsRow}>
            <Tappable
              label={`Set start date to today, ${formatStreakStartDate(todayKey)}`}
              selected={activeCustomStartDate === todayKey}
              onPress={() => {
                onSelectDate(todayKey);
                onClose();
              }}
              style={[st.presetBtn, activeCustomStartDate === todayKey ? st.presetBtnActive : null]}
            >
              <Text variant="smallStrong" color={activeCustomStartDate === todayKey ? "alcohol" : "text"}>
                Today
              </Text>
              <Text variant="caption" color={activeCustomStartDate === todayKey ? "alcohol" : "textMuted"} tabular>
                {formatStreakStartDate(todayKey, todayKey)}
              </Text>
            </Tappable>

            <Tappable
              label={`Set start date to 1st of this month, ${formatStreakStartDate(firstOfMonth)}`}
              selected={activeCustomStartDate === firstOfMonth}
              onPress={() => {
                onSelectDate(firstOfMonth);
                onClose();
              }}
              style={[st.presetBtn, activeCustomStartDate === firstOfMonth ? st.presetBtnActive : null]}
            >
              <Text variant="smallStrong" color={activeCustomStartDate === firstOfMonth ? "alcohol" : "text"}>
                1st of this month
              </Text>
              <Text variant="caption" color={activeCustomStartDate === firstOfMonth ? "alcohol" : "textMuted"} tabular>
                {formatStreakStartDate(firstOfMonth, todayKey)}
              </Text>
            </Tappable>
          </View>
        </View>

        <View style={st.customSection}>
          <TextField
            label="Custom date (YYYY-MM-DD)"
            value={draft}
            onChangeText={setDraft}
            placeholder="YYYY-MM-DD"
            leadingIcon="calendar"
            returnKeyType="done"
            onSubmitEditing={handleSaveCustom}
            clearable
          />
          {!parsed.ok ? (
            <Text variant="caption" color="danger">
              {parsed.error}
            </Text>
          ) : null}
        </View>

        <Button title="Save custom date" onPress={handleSaveCustom} disabled={!parsed.ok} fullWidth />
      </View>
    </Sheet>
  );
}
