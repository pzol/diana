import { useMemo, useState } from "react";
import { ScrollView, View } from "react-native";
import {
  formatGrams,
  formatHour,
  roundMacro,
  type DailyTargets,
  type DateKey,
  type DayLogFlag,
  type FoodEntry,
} from "@diana/contracts";
import { Button, Icon, Sheet, Tappable, Text, radius, space, themedStyles, useColors } from "@/ui";
import { complianceToneColors, MACRO_OPTIONS, macroAccentColor } from "./macroChartTheme";
import { computeMacroContributors, type MacroContributorScope } from "./macroContributors";
import { macroGramComplianceTone, type MacroKind, type MacroWindow } from "./weeklyMacrosMath";

export type MacroContributorSlotOption = {
  title: string;
  scope: Extract<MacroContributorScope, { kind: "day" | "bucket" }>;
  openDateKey: DateKey;
  isToday: boolean;
  dayFlag: DayLogFlag | null;
};

type ScopeMode = "window" | "slot";

const DEFAULT_VISIBLE_COUNT = 10;

function formatMacroAvg(value: number): string {
  const rounded = roundMacro(value);
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

const useSt = themedStyles((c) => ({
  content: {
    padding: space.lg,
    gap: space.md,
  },
  controlsStack: {
    gap: space.sm,
  },
  macroPillsRow: {
    flexDirection: "row",
    gap: space.xs,
  },
  macroPill: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
    paddingVertical: 7,
    paddingHorizontal: space.xs,
    borderRadius: radius.pill,
    backgroundColor: c.surfaceMuted,
    borderWidth: 1,
    borderColor: c.border,
  },
  macroPillActive: {
    backgroundColor: c.surfaceElevated,
  },
  dot: {
    width: 7,
    height: 7,
    borderRadius: radius.pill,
  },
  scopeSegBar: {
    flexDirection: "row",
    backgroundColor: c.surfaceMuted,
    borderWidth: 1,
    borderColor: c.border,
    borderRadius: radius.sm,
    padding: 2,
    gap: 2,
  },
  scopeSegBtn: {
    flex: 1,
    paddingHorizontal: space.sm,
    paddingVertical: 6,
    borderRadius: radius.xs,
    alignItems: "center",
    justifyContent: "center",
  },
  scopeSegBtnActive: {
    backgroundColor: c.surface,
  },
  heroCard: {
    backgroundColor: c.surfaceElevated,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: c.border,
    padding: space.md,
    gap: space.xs,
  },
  heroTopRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
  },
  heroLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
    flexShrink: 1,
    minWidth: 0,
  },
  compliancePill: {
    borderWidth: 1,
    borderRadius: radius.pill,
    paddingHorizontal: 9,
    paddingVertical: 2,
    flexShrink: 0,
  },
  listStack: {
    gap: space.sm,
  },
  itemCard: {
    backgroundColor: c.page,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: c.border,
    padding: space.sm,
    gap: 6,
  },
  itemTopRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
  },
  itemNameWrap: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    minWidth: 0,
  },
  itemAmountWrap: {
    flexShrink: 0,
  },
  barTrack: {
    height: 5,
    borderRadius: radius.pill,
    backgroundColor: c.surfaceMuted,
    overflow: "hidden",
  },
  barFill: {
    height: "100%",
    borderRadius: radius.pill,
  },
  itemMetaRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
  },
  emptyCard: {
    backgroundColor: c.page,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: c.border,
    padding: space.lg,
    alignItems: "center",
    gap: space.xs,
  },
}));

export function MacroContributorsSheet({
  visible,
  onClose,
  initialMacro,
  entries,
  targets,
  windowDays,
  complianceEndDateKey,
  dayFlags,
  selectedSlot,
  onSelectDate,
}: {
  visible: boolean;
  onClose: () => void;
  initialMacro: MacroKind;
  entries: readonly FoodEntry[];
  targets: DailyTargets;
  windowDays: MacroWindow;
  complianceEndDateKey: DateKey;
  dayFlags?: Readonly<Record<string, DayLogFlag>>;
  selectedSlot: MacroContributorSlotOption | null;
  onSelectDate?: (date: DateKey) => void;
}) {
  const st = useSt();
  const c = useColors();
  const [activeMacro, setActiveMacro] = useState<MacroKind>(initialMacro);
  const [scopeMode, setScopeMode] = useState<ScopeMode>("window");
  const [showAll, setShowAll] = useState(false);
  const [wasVisible, setWasVisible] = useState(visible);

  if (visible !== wasVisible) {
    setWasVisible(visible);
    if (visible) {
      setActiveMacro(initialMacro);
      setScopeMode("window");
      setShowAll(false);
    }
  }

  const effectiveScopeMode: ScopeMode = scopeMode === "slot" && selectedSlot ? "slot" : "window";

  const activeScope: MacroContributorScope = useMemo(() => {
    if (effectiveScopeMode === "slot" && selectedSlot) {
      return selectedSlot.scope;
    }
    return {
      kind: "window",
      complianceEndDateKey,
      windowDays,
    };
  }, [effectiveScopeMode, selectedSlot, complianceEndDateKey, windowDays]);

  const summary = useMemo(
    () =>
      visible
        ? computeMacroContributors({
            entries,
            targets,
            macro: activeMacro,
            scope: activeScope,
            dayFlags,
          })
        : null,
    [visible, entries, targets, activeMacro, activeScope, dayFlags],
  );

  if (!visible || !summary) {
    return null;
  }

  const macroMeta = MACRO_OPTIONS.find((m) => m.kind === activeMacro) ?? MACRO_OPTIONS[0]!;
  const activeColor = macroAccentColor(activeMacro, c);
  const isSingleDay = activeScope.kind === "day";

  let subtitle: string;
  if (effectiveScopeMode === "slot" && selectedSlot) {
    if (selectedSlot.scope.kind === "bucket") {
      subtitle = `${selectedSlot.title} · selected week (${summary.loggedDays} ${
        summary.loggedDays === 1 ? "logged day" : "logged days"
      })`;
    } else {
      const note =
        selectedSlot.isToday && selectedSlot.dayFlag
          ? ` (today · ${selectedSlot.dayFlag} day · not counted)`
          : selectedSlot.isToday
            ? " (today · not counted)"
            : selectedSlot.dayFlag
              ? ` (${selectedSlot.dayFlag} day)`
              : "";
      subtitle = `${selectedSlot.title} · selected bar${note}`;
    }
  } else {
    subtitle = `Last ${windowDays}d · ${summary.loggedDays} ${
      summary.loggedDays === 1 ? "logged day" : "logged days"
    } (excl. today)`;
  }

  const complianceTone = macroGramComplianceTone(
    activeMacro,
    summary.pctOfTarget,
    summary.loggedDays,
    summary.avgTargetGrams,
  );
  const compliancePalette = complianceToneColors(complianceTone, c);
  const showCompliancePct = summary.loggedDays > 0 && summary.avgTargetGrams > 0;

  const visibleItems = showAll ? summary.items : summary.items.slice(0, DEFAULT_VISIBLE_COUNT);
  const maxGrams = summary.items[0]?.totalGrams ?? 0;

  const heroSubtitle =
    summary.totalFoodCount === 0
      ? null
      : summary.totalFoodCount <= summary.topNCount
        ? `${summary.totalFoodCount} ${summary.totalFoodCount === 1 ? "food" : "foods"} contributed ${formatGrams(summary.totalMacroGrams)}g of ${macroMeta.label}`
        : `Top ${summary.topNCount} foods drive ${summary.topNSharePct}% of ${macroMeta.label} (${formatGrams(summary.topNGrams)} / ${formatGrams(summary.totalMacroGrams)}g)`;

  const emptyMessage =
    summary.loggedDays === 0
      ? isSingleDay && selectedSlot
        ? `No eaten foods logged on ${selectedSlot.title}.`
        : effectiveScopeMode === "slot" && selectedSlot
          ? `No compliance-counted logged days in ${selectedSlot.title}.`
          : `No compliance-counted logged days in the last ${windowDays} days.`
      : `No foods with more than 0g of ${macroMeta.label} in this ${isSingleDay ? "day" : "period"}.`;

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      title={`${macroMeta.label} Contributors`}
      subtitle={subtitle}
      variant="bottom"
    >
      <ScrollView contentContainerStyle={st.content} showsVerticalScrollIndicator={false}>
        <View style={st.controlsStack}>
          <View style={st.macroPillsRow}>
            {MACRO_OPTIONS.map((opt) => {
              const isSelected = opt.kind === activeMacro;
              const optColor = macroAccentColor(opt.kind, c);
              return (
                <Tappable
                  key={opt.kind}
                  label={`Show ${opt.label} contributors`}
                  selected={isSelected}
                  onPress={() => {
                    setActiveMacro(opt.kind);
                    setShowAll(false);
                  }}
                  style={[st.macroPill, isSelected ? [st.macroPillActive, { borderColor: optColor }] : null]}
                >
                  <View style={[st.dot, { backgroundColor: optColor }]} />
                  <Text
                    variant="caption"
                    style={{ fontWeight: isSelected ? "700" : "500" }}
                    color={isSelected ? "text" : "textMuted"}
                    numberOfLines={1}
                  >
                    {opt.label}
                  </Text>
                </Tappable>
              );
            })}
          </View>

          {selectedSlot ? (
            <View style={st.scopeSegBar}>
              <Tappable
                label={`Show contributors for last ${windowDays} days`}
                selected={effectiveScopeMode === "window"}
                onPress={() => {
                  setScopeMode("window");
                  setShowAll(false);
                }}
                style={[st.scopeSegBtn, effectiveScopeMode === "window" ? st.scopeSegBtnActive : null]}
              >
                <Text
                  variant="caption"
                  style={{ fontWeight: "700" }}
                  color={effectiveScopeMode === "window" ? "primaryText" : "textMuted"}
                  numberOfLines={1}
                >
                  Last {windowDays}d
                </Text>
              </Tappable>
              <Tappable
                label={`Show contributors for ${selectedSlot.title}`}
                selected={effectiveScopeMode === "slot"}
                onPress={() => {
                  setScopeMode("slot");
                  setShowAll(false);
                }}
                style={[st.scopeSegBtn, effectiveScopeMode === "slot" ? st.scopeSegBtnActive : null]}
              >
                <Text
                  variant="caption"
                  style={{ fontWeight: "700" }}
                  color={effectiveScopeMode === "slot" ? "primaryText" : "textMuted"}
                  numberOfLines={1}
                >
                  {selectedSlot.title}
                </Text>
              </Tappable>
            </View>
          ) : null}
        </View>

        <View style={st.heroCard}>
          <View style={st.heroTopRow}>
            <View style={st.heroLeft}>
              <View style={[st.dot, { backgroundColor: activeColor }]} />
              <Text variant="bodyStrong" numberOfLines={1} tabular>
                {isSingleDay
                  ? `${formatGrams(summary.totalMacroGrams)} / ${formatGrams(summary.avgTargetGrams)}g`
                  : `Avg ${formatGrams(summary.avgMacroGrams)} / ${formatGrams(summary.avgTargetGrams)}g`}
              </Text>
            </View>
            <View
              style={[
                st.compliancePill,
                { backgroundColor: compliancePalette.bg, borderColor: compliancePalette.border },
              ]}
            >
              <Text variant="caption" style={{ fontWeight: "700" }} color={compliancePalette.text} tabular>
                {showCompliancePct ? `${summary.pctOfTarget}%` : "—"}
              </Text>
            </View>
          </View>
          {heroSubtitle ? (
            <Text variant="small" color="textMuted" tabular>
              {heroSubtitle}
            </Text>
          ) : null}
        </View>

        {summary.items.length === 0 ? (
          <View style={st.emptyCard}>
            <Icon name="timeline" size={22} color="textSubtle" />
            <Text variant="small" color="textMuted" align="center">
              {emptyMessage}
            </Text>
          </View>
        ) : (
          <View style={st.listStack}>
            {visibleItems.map((item, index) => {
              const fillPct = maxGrams > 0 ? Math.max(4, Math.round((item.totalGrams / maxGrams) * 100)) : 0;
              const leftMeta =
                summary.totalTargetGrams > 0
                  ? `${item.shareOfIntakePct}% intake · ${item.shareOfTargetPct}% target`
                  : `${item.shareOfIntakePct}% intake`;
              const rightMeta = isSingleDay
                ? `${formatHour(item.earliestHour)}${item.logCount > 1 ? ` · ${item.logCount}×` : ""}`
                : `${item.logCount}× (${item.daysLogged}d) · ${formatMacroAvg(item.avgPerLogGrams)}g/log`;
              const secondaryAmount = isSingleDay
                ? item.totalFoodGrams !== null && item.totalFoodGrams > 0
                  ? ` · ${item.totalFoodGrams}g`
                  : ""
                : ` · ${formatMacroAvg(item.avgPerLoggedDay)}g/d`;

              return (
                <View key={item.key} style={st.itemCard}>
                  <View style={st.itemTopRow}>
                    <View style={st.itemNameWrap}>
                      <Text variant="caption" color="textSubtle" tabular>
                        #{index + 1}
                      </Text>
                      <Text variant="smallStrong" numberOfLines={1} style={{ flexShrink: 1 }}>
                        {item.name}
                        {item.brand ? (
                          <Text variant="caption" color="textMuted">
                            {" "}
                            · {item.brand}
                          </Text>
                        ) : null}
                      </Text>
                    </View>
                    <View style={st.itemAmountWrap}>
                      <Text variant="smallStrong" tabular>
                        {formatGrams(item.totalGrams)}g
                        {secondaryAmount ? (
                          <Text variant="caption" color="textMuted" tabular>
                            {secondaryAmount}
                          </Text>
                        ) : null}
                      </Text>
                    </View>
                  </View>

                  <View style={st.barTrack}>
                    <View style={[st.barFill, { width: `${fillPct}%`, backgroundColor: activeColor }]} />
                  </View>

                  <View style={st.itemMetaRow}>
                    <Text variant="caption" color="textMuted" tabular>
                      {leftMeta}
                    </Text>
                    <Text variant="caption" color="textSubtle" tabular>
                      {rightMeta}
                    </Text>
                  </View>
                </View>
              );
            })}

            {summary.totalFoodCount > DEFAULT_VISIBLE_COUNT ? (
              <Button
                variant="outline"
                size="sm"
                fullWidth
                icon={showAll ? "chevronUp" : "chevronDown"}
                title={showAll ? `Show top ${DEFAULT_VISIBLE_COUNT} foods` : `Show all ${summary.totalFoodCount} foods`}
                onPress={() => setShowAll((prev) => !prev)}
              />
            ) : null}
          </View>
        )}

        {effectiveScopeMode === "slot" && selectedSlot && onSelectDate ? (
          <Button
            variant="secondary"
            fullWidth
            icon="calendar"
            title={`Open ${selectedSlot.title} in Food Log`}
            onPress={() => {
              onClose();
              onSelectDate(selectedSlot.openDateKey);
            }}
          />
        ) : null}
      </ScrollView>
    </Sheet>
  );
}
