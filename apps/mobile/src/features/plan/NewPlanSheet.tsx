import { useMemo, useState } from "react";
import { ScrollView, View } from "react-native";
import { getWeekStartDateKey, shiftDateKey, type DateKey, type WeekPlan } from "@diana/contracts";
import { Button, Icon, Sheet, Tappable, Text, themedStyles, layout, radius, space } from "@/ui";
import { formatConciseWeekRange, getNextFreeWeekKey } from "./weekPlanUiHelpers";

export type NewPlanSource = "usual-meals" | "last-week-log" | "empty";

export type NewPlanSheetProps = {
  visible: boolean;
  onClose: () => void;
  plans: Record<DateKey, WeekPlan>;
  drafts: Record<DateKey, WeekPlan>;
  todayDateKey: DateKey;
  hasUsualMeals: boolean;
  hasLastWeekLog: boolean;
  onOpenExistingWeek: (weekKey: DateKey) => void;
  onCreateDraft: (params: { targetWeekKey: DateKey; source: NewPlanSource; replaceExisting: boolean }) => void;
};

type WeekChoiceRow = {
  weekKey: DateKey;
  label: string;
  dateRange: string;
  hasLive: boolean;
  hasDraft: boolean;
};

type SourceOption = {
  id: NewPlanSource;
  title: string;
  subtitle: string;
};

const useSt = themedStyles((c) => ({
  content: {
    padding: space.lg,
    gap: space.lg,
    paddingBottom: space.xl,
  },
  section: {
    gap: space.sm,
  },
  list: {
    gap: space.sm,
  },
  optionCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    minHeight: layout.touch + 8,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.surface,
  },
  optionCardActive: {
    borderColor: c.primary,
    backgroundColor: c.primarySoft,
  },
  optionBody: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  conflictCard: {
    marginTop: space.xs,
    padding: space.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: c.borderStrong,
    backgroundColor: c.surfaceMuted,
    gap: space.sm,
  },
  conflictButtons: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.sm,
  },
  conflictBtn: {
    flex: 1,
    minHeight: layout.touch,
  },
}));

export function NewPlanSheet(props: NewPlanSheetProps) {
  if (!props.visible) return null;
  return <NewPlanSheetContent key={props.todayDateKey} {...props} />;
}

function NewPlanSheetContent({
  onClose,
  plans,
  drafts,
  todayDateKey,
  hasUsualMeals,
  hasLastWeekLog,
  onOpenExistingWeek,
  onCreateDraft,
}: NewPlanSheetProps) {
  const st = useSt();

  const weekRows = useMemo<WeekChoiceRow[]>(() => {
    const thisWeekKey = getWeekStartDateKey(todayDateKey);
    const definitions: readonly { offset: number; label: string }[] = [
      { offset: 0, label: "This week" },
      { offset: 7, label: "Next week" },
      { offset: 14, label: "+2 weeks" },
      { offset: 21, label: "+3 weeks" },
    ];
    return definitions.map(({ offset, label }) => {
      const weekKey = offset === 0 ? thisWeekKey : shiftDateKey(thisWeekKey, offset);
      return {
        weekKey,
        label,
        dateRange: formatConciseWeekRange(weekKey),
        hasLive: Boolean(plans[weekKey]),
        hasDraft: Boolean(drafts[weekKey]),
      };
    });
  }, [todayDateKey, plans, drafts]);

  const initialWeekKey = useMemo<DateKey>(() => {
    const nextFree = getNextFreeWeekKey({ plans, drafts, todayDateKey });
    if (weekRows.some((row) => row.weekKey === nextFree)) {
      return nextFree;
    }
    const firstFreeRow = weekRows.find((row) => !row.hasLive && !row.hasDraft);
    return firstFreeRow?.weekKey ?? weekRows[0]!.weekKey;
  }, [plans, drafts, todayDateKey, weekRows]);

  const sourceOptions = useMemo<SourceOption[]>(() => {
    const opts: SourceOption[] = [];
    if (hasUsualMeals) {
      opts.push({
        id: "usual-meals",
        title: "My usual meals",
        subtitle: "Pre-fill from your most-logged meals",
      });
    }
    if (hasLastWeekLog) {
      opts.push({
        id: "last-week-log",
        title: "What I ate last week",
        subtitle: "Copy meals from last week's Food Log",
      });
    }
    opts.push({
      id: "empty",
      title: "Empty week",
      subtitle: "Start with blank meal slots",
    });
    return opts;
  }, [hasUsualMeals, hasLastWeekLog]);

  const [selectedWeekKey, setSelectedWeekKey] = useState<DateKey>(initialWeekKey);
  const [selectedSource, setSelectedSource] = useState<NewPlanSource>(sourceOptions[0]?.id ?? "empty");
  const [occupiedPromptWeekKey, setOccupiedPromptWeekKey] = useState<DateKey | null>(null);
  const [replaceConfirmedWeekKey, setReplaceConfirmedWeekKey] = useState<DateKey | null>(null);

  const effectiveSource: NewPlanSource = sourceOptions.some((opt) => opt.id === selectedSource)
    ? selectedSource
    : (sourceOptions[0]?.id ?? "empty");

  const selectedRow = weekRows.find((row) => row.weekKey === selectedWeekKey) ?? weekRows[0]!;
  const isSelectedOccupied = selectedRow.hasLive || selectedRow.hasDraft;
  const isReplacing = isSelectedOccupied && replaceConfirmedWeekKey === selectedRow.weekKey;

  const handleSelectWeekRow = (row: WeekChoiceRow) => {
    const occupied = row.hasLive || row.hasDraft;
    if (!occupied) {
      setSelectedWeekKey(row.weekKey);
      setOccupiedPromptWeekKey(null);
      setReplaceConfirmedWeekKey(null);
      return;
    }
    setOccupiedPromptWeekKey((prev) => (prev === row.weekKey ? null : row.weekKey));
  };

  const handleConfirmReplaceWeek = (weekKey: DateKey) => {
    setSelectedWeekKey(weekKey);
    setReplaceConfirmedWeekKey(weekKey);
    setOccupiedPromptWeekKey(null);
  };

  const handleSubmit = () => {
    if (isSelectedOccupied && !isReplacing) {
      setOccupiedPromptWeekKey(selectedRow.weekKey);
      return;
    }
    onCreateDraft({
      targetWeekKey: selectedRow.weekKey,
      source: effectiveSource,
      replaceExisting: isReplacing,
    });
  };

  const ctaTitle = isReplacing ? `Replace ${selectedRow.dateRange}` : `Create draft for ${selectedRow.dateRange}`;

  return (
    <Sheet
      visible
      variant="bottom"
      onClose={onClose}
      title="New plan"
      subtitle="Pick a week and starting point"
      footer={<Button title={ctaTitle} variant="primary" fullWidth onPress={handleSubmit} />}
    >
      <ScrollView contentContainerStyle={st.content} keyboardShouldPersistTaps="handled">
        <View style={st.section}>
          <Text variant="smallStrong" color="textMuted">
            WHICH WEEK?
          </Text>
          <View style={st.list}>
            {weekRows.map((row) => {
              const occupied = row.hasLive || row.hasDraft;
              const active = selectedRow.weekKey === row.weekKey;
              const showConflict = occupiedPromptWeekKey === row.weekKey;
              const occupancySubtitle = row.hasLive ? "Already has a plan" : row.hasDraft ? "Has draft" : null;

              return (
                <View key={row.weekKey}>
                  <Tappable
                    label={`${row.label}, ${row.dateRange}${occupancySubtitle ? `, ${occupancySubtitle}` : ""}`}
                    selected={active}
                    onPress={() => handleSelectWeekRow(row)}
                    style={[st.optionCard, active ? st.optionCardActive : null]}
                  >
                    <Icon
                      name={active ? "checkCircle" : "circleOutline"}
                      size={20}
                      color={active ? "primary" : "textSubtle"}
                    />
                    <View style={st.optionBody}>
                      <Text variant="bodyStrong" color={active ? "primary" : "text"} tabular>
                        {`${row.label} · ${row.dateRange}`}
                      </Text>
                      {occupancySubtitle ? (
                        <Text variant="small" color={isReplacing && active ? "warning" : "textMuted"}>
                          {isReplacing && active
                            ? `${occupancySubtitle} · Will replace planned meals`
                            : occupancySubtitle}
                        </Text>
                      ) : null}
                    </View>
                  </Tappable>

                  {showConflict && occupied ? (
                    <View style={st.conflictCard}>
                      <Text variant="small" color="textBody">
                        Replaces planned meals only. Eaten meals stay.
                      </Text>
                      <View style={st.conflictButtons}>
                        <Button
                          title="Open plan"
                          variant="secondary"
                          size="sm"
                          onPress={() => onOpenExistingWeek(row.weekKey)}
                          style={st.conflictBtn}
                        />
                        <Button
                          title="Replace"
                          variant="danger"
                          size="sm"
                          onPress={() => handleConfirmReplaceWeek(row.weekKey)}
                          style={st.conflictBtn}
                        />
                        <Button
                          title="Cancel"
                          variant="ghost"
                          size="sm"
                          onPress={() => setOccupiedPromptWeekKey(null)}
                          style={{ minHeight: layout.touch }}
                        />
                      </View>
                    </View>
                  ) : null}
                </View>
              );
            })}
          </View>
        </View>

        <View style={st.section}>
          <Text variant="smallStrong" color="textMuted">
            START FROM
          </Text>
          <View style={st.list}>
            {sourceOptions.map((opt) => {
              const active = effectiveSource === opt.id;
              return (
                <Tappable
                  key={opt.id}
                  label={opt.title}
                  selected={active}
                  onPress={() => setSelectedSource(opt.id)}
                  style={[st.optionCard, active ? st.optionCardActive : null]}
                >
                  <Icon
                    name={active ? "checkCircle" : "circleOutline"}
                    size={20}
                    color={active ? "primary" : "textSubtle"}
                  />
                  <View style={st.optionBody}>
                    <Text variant="bodyStrong" color={active ? "primary" : "text"}>
                      {opt.title}
                    </Text>
                    <Text variant="small" color="textMuted">
                      {opt.subtitle}
                    </Text>
                  </View>
                </Tappable>
              );
            })}
          </View>
        </View>
      </ScrollView>
    </Sheet>
  );
}
