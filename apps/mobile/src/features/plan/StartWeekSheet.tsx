import { useMemo, useState } from "react";
import { Alert, ScrollView, View } from "react-native";
import {
  createEmptyWeekPlan,
  getWeekDateKeys,
  getWeekStartDateKey,
  seedWeekPlanFromFrequentMeals,
  seedWeekPlanFromLoggedWeek,
  seedWeekPlanFromPreviousPlan,
  shiftDateKey,
  type DateKey,
  type FoodEntry,
  type WeekPlan,
} from "@diana/contracts";
import type { FrequentMealBundle } from "@/store/foodLogEngine";
import { Badge, Button, Card, Icon, Sheet, Tappable, Text, themedStyles, radius, space } from "@/ui";
import { bundleToFrequentMealSeedBundle, getAvailableStartSources, type StartWeekSourceId } from "./weekPlanUiHelpers";

export type StartWeekSheetProps = {
  visible: boolean;
  onClose: () => void;
  currentWeekKey: DateKey;
  nextWeekKey: DateKey;
  previousPlan: WeekPlan | null;
  lastWeekLoggedEntries: readonly FoodEntry[];
  frequentBundles: readonly FrequentMealBundle[];
  hasDraftForWeek?: (weekKey: DateKey) => boolean;
  onSeedDraft: (draft: WeekPlan, openRepeatSheet: boolean) => void;
};

type WeekTargetChoice = "next" | "current";

const useSt = themedStyles((c) => ({
  content: {
    padding: space.lg,
    gap: space.md,
    paddingBottom: space.xl,
  },
  section: {
    gap: space.xs,
  },
  weekRow: {
    flexDirection: "row",
    gap: space.xs,
  },
  weekPill: {
    flex: 1,
    minHeight: 54,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.surface,
    justifyContent: "center",
    gap: 2,
  },
  weekPillActive: {
    borderColor: c.primary,
    backgroundColor: c.primarySoft,
  },
  sourceList: {
    gap: space.sm,
  },
  sourceCard: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: space.sm,
    padding: space.md,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.surface,
  },
  sourceCardActive: {
    borderColor: c.primary,
    backgroundColor: c.primarySoft,
  },
  sourceRadio: {
    paddingTop: 2,
  },
  sourceBody: {
    flex: 1,
    minWidth: 0,
    gap: 4,
  },
  sourceTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: space.xs,
  },
}));

function formatShortWeekRange(weekKey: DateKey): string {
  const days = getWeekDateKeys(weekKey);
  const start = days[0].slice(5);
  const end = days[6].slice(5);
  return `${start} – ${end}`;
}

export function StartWeekSheet(props: StartWeekSheetProps) {
  if (!props.visible) return null;
  return <StartWeekSheetContent key={`${props.currentWeekKey}:${props.nextWeekKey}`} {...props} />;
}

function StartWeekSheetContent({
  onClose,
  currentWeekKey,
  nextWeekKey,
  previousPlan,
  lastWeekLoggedEntries,
  frequentBundles,
  hasDraftForWeek,
  onSeedDraft,
}: StartWeekSheetProps) {
  const st = useSt();

  const sources = useMemo(
    () =>
      getAvailableStartSources({
        previousPlan,
        lastWeekLoggedEntries,
        frequentBundles,
      }),
    [previousPlan, lastWeekLoggedEntries, frequentBundles],
  );

  const defaultSourceId: StartWeekSourceId = sources.find((s) => s.recommended)?.id ?? "scratch";
  const [weekChoice, setWeekChoice] = useState<WeekTargetChoice>("next");
  const [selectedSourceId, setSelectedSourceId] = useState<StartWeekSourceId>(defaultSourceId);

  const effectiveSource = sources.find((s) => s.id === selectedSourceId) ?? sources[0];
  const targetWeekKey = weekChoice === "next" ? nextWeekKey : currentWeekKey;

  const handleContinue = () => {
    if (!effectiveSource) return;

    let draft: WeekPlan;
    let openRepeatSheet: boolean;

    switch (effectiveSource.id) {
      case "repeat-plan": {
        draft = previousPlan
          ? seedWeekPlanFromPreviousPlan(previousPlan, targetWeekKey)
          : { ...createEmptyWeekPlan(targetWeekKey), isDraft: true };
        openRepeatSheet = false;
        break;
      }
      case "copy-log": {
        const firstLogged = lastWeekLoggedEntries.find((entry) => entry.status !== "planned");
        const sourceWeekKey = firstLogged ? getWeekStartDateKey(firstLogged.date) : shiftDateKey(currentWeekKey, -7);
        draft = seedWeekPlanFromLoggedWeek(lastWeekLoggedEntries, sourceWeekKey, targetWeekKey);
        openRepeatSheet = false;
        break;
      }
      case "frequent-meals": {
        const seedBundles = frequentBundles.map(bundleToFrequentMealSeedBundle);
        draft = seedWeekPlanFromFrequentMeals(seedBundles, targetWeekKey);
        openRepeatSheet = true;
        break;
      }
      case "scratch": {
        draft = { ...createEmptyWeekPlan(targetWeekKey), isDraft: true };
        openRepeatSheet = true;
        break;
      }
    }

    const commitSeed = () => {
      onSeedDraft(draft, openRepeatSheet);
      onClose();
    };

    if (hasDraftForWeek?.(targetWeekKey)) {
      Alert.alert(
        "Replace existing draft?",
        "You already have an unsaved draft for this week. Starting a new plan will overwrite it.",
        [
          { text: "Cancel", style: "cancel" },
          { text: "Replace draft", style: "destructive", onPress: commitSeed },
        ],
      );
      return;
    }

    commitSeed();
  };

  const ctaTitle = effectiveSource?.skipsRepeatSheet ? "Preview week" : "Choose repeating meals";

  return (
    <Sheet
      visible
      variant="bottom"
      onClose={onClose}
      onBack={onClose}
      title="Plan a week"
      subtitle="Draft stays separate until you add it to your Food Log"
      footer={
        <View style={{ flexDirection: "row", gap: space.sm }}>
          <Button title="Back" icon="chevronLeft" variant="secondary" onPress={onClose} />
          <View style={{ flex: 1 }}>
            <Button
              title={ctaTitle}
              icon={effectiveSource?.skipsRepeatSheet ? "check" : "chevronRight"}
              fullWidth
              disabled={!effectiveSource}
              onPress={handleContinue}
            />
          </View>
        </View>
      }
    >
      <ScrollView contentContainerStyle={st.content} keyboardShouldPersistTaps="handled">
        <View style={st.section}>
          <Text variant="smallStrong" color="textMuted">
            WHICH WEEK?
          </Text>
          <View style={st.weekRow}>
            <Tappable
              label="Plan next week Monday to Sunday"
              selected={weekChoice === "next"}
              onPress={() => setWeekChoice("next")}
              style={[st.weekPill, weekChoice === "next" ? st.weekPillActive : null]}
            >
              <Text variant="smallStrong" color={weekChoice === "next" ? "primary" : "text"}>
                Next week (Mon–Sun)
              </Text>
              <Text variant="caption" color="textMuted" tabular>
                {formatShortWeekRange(nextWeekKey)}
              </Text>
            </Tappable>
            <Tappable
              label="Plan rest of this week"
              selected={weekChoice === "current"}
              onPress={() => setWeekChoice("current")}
              style={[st.weekPill, weekChoice === "current" ? st.weekPillActive : null]}
            >
              <Text variant="smallStrong" color={weekChoice === "current" ? "primary" : "text"}>
                Rest of this week
              </Text>
              <Text variant="caption" color="textMuted" tabular>
                {formatShortWeekRange(currentWeekKey)}
              </Text>
            </Tappable>
          </View>
        </View>

        <View style={st.section}>
          <Text variant="smallStrong" color="textMuted">
            START FROM
          </Text>
          <View style={st.sourceList}>
            {sources.map((opt) => {
              const active = effectiveSource?.id === opt.id;
              return (
                <Tappable
                  key={opt.id}
                  label={opt.title}
                  selected={active}
                  onPress={() => setSelectedSourceId(opt.id)}
                  style={[st.sourceCard, active ? st.sourceCardActive : null]}
                >
                  <View style={st.sourceRadio}>
                    <Icon
                      name={active ? "checkCircle" : "circleOutline"}
                      size={20}
                      color={active ? "primary" : "textSubtle"}
                    />
                  </View>
                  <View style={st.sourceBody}>
                    <View style={st.sourceTitleRow}>
                      <Text variant="bodyStrong" color={active ? "primary" : "text"}>
                        {opt.title}
                      </Text>
                      {opt.recommended ? <Badge label="Recommended" tone="primary" /> : null}
                    </View>
                    <Text variant="small" color="textMuted">
                      {opt.subtitle}
                    </Text>
                  </View>
                </Tappable>
              );
            })}
          </View>
        </View>

        {sources.length === 1 && sources[0]?.id === "scratch" ? (
          <Card tone="muted" style={{ gap: 4 }}>
            <Text variant="smallStrong">New to weekly planning?</Text>
            <Text variant="caption" color="textMuted">
              We&apos;ll include ready-made starter breakfasts in the next step so you can build your first week fast.
            </Text>
          </Card>
        ) : null}
      </ScrollView>
    </Sheet>
  );
}
