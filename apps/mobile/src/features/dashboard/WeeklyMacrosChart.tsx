import { useMemo, useState } from "react";
import { View } from "react-native";
import Svg, { Circle, G, Line, Path, Polyline, Rect, Text as SvgText } from "react-native-svg";
import {
  ALCOHOL_KCAL_PER_GRAM,
  computeDailySeriesWithEma,
  computeMacroCompliance,
  formatGrams,
  formatKcal,
  getTargetsForDate,
  parseDateKey,
  roundKcal,
  roundMacro,
  type ComplianceStatus,
  type DailyTargets,
  type DateKey,
  type DayLogFlag,
  type FoodEntry,
  type MacroMetricCompliance,
} from "@diana/contracts";
import { Card, Heading, Icon, Tappable, Text, themedStyles, useColors, radius, space } from "@/ui";
import { EFSA_FIBER_AI_G, evaluateCarbsEfsaBadge, evaluateFiberEfsaBadge, type EuGuidelineBadge } from "./euGuidelines";
import { complianceToneColors, MACRO_OPTIONS, macroAccentColor } from "./macroChartTheme";
import { MacroContributorsSheet, type MacroContributorSlotOption } from "./MacroContributorsSheet";
import {
  buildWeeklyMacroBuckets,
  complianceTone,
  computeEnergySplit,
  computeMacroEmaSeries,
  computeMacroRowScale,
  computePfcOverallGramCompliancePct,
  computeRawLoggedAverages,
  computeTargetBand,
  defaultSelectedIndex,
  macroGramComplianceTone,
  resolveMacroWindowConfig,
  topRoundedRectPath,
  type MacroKind,
  type MacroWindow,
} from "./weeklyMacrosMath";

type MacroGraphMode = "rows" | "stacked";

const ROW_CHART_HEIGHT = 96;
const ROW_PAD_TOP = 12;
const ROW_PAD_BOTTOM = 6;
const ROW_PAD_LEFT = 32;
const ROW_PAD_RIGHT = 6;

const STACK_CHART_HEIGHT = 212;
const STACK_PAD_TOP = 24;
const STACK_PAD_BOTTOM = 8;
const STACK_PAD_LEFT = 36;
const STACK_PAD_RIGHT = 6;

const WINDOW_OPTIONS: readonly MacroWindow[] = [7, 30, 90];

type ChartSlot = {
  id: string;
  dateKey: DateKey;
  startDateKey: DateKey;
  endDateKey: DateKey;
  openDateKey: DateKey;
  inspectorTitle: string;
  badgeText: string | null;
  dayFlag: DayLogFlag | null;
  isToday: boolean;
  kcal: number;
  protein: number;
  fat: number;
  carbs: number;
  fiber: number;
  alcohol: number;
  hasData: boolean;
  status: Record<MacroKind, ComplianceStatus>;
};

const useSt = themedStyles((c) => ({
  card: {
    gap: space.sm,
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: space.sm,
  },
  headerBlock: {
    flex: 1,
    gap: 2,
  },
  segBar: {
    flexDirection: "row",
    backgroundColor: c.surfaceMuted,
    borderWidth: 1,
    borderColor: c.border,
    borderRadius: radius.sm,
    padding: 2,
    gap: 2,
  },
  segBtn: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radius.xs,
    alignItems: "center",
    justifyContent: "center",
  },
  segBtnSm: {
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: radius.xs,
    alignItems: "center",
    justifyContent: "center",
  },
  segBtnActive: {
    backgroundColor: c.surface,
  },
  subBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
  },
  tonePill: {
    borderRadius: radius.pill,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 3,
  },
  summaryBox: {
    backgroundColor: c.page,
    borderWidth: 1,
    borderColor: c.border,
    borderRadius: radius.md,
    padding: space.sm,
    gap: space.sm,
  },
  summaryTop: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
  },
  summaryDateWrap: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: space.xs,
    flexShrink: 1,
  },
  todayPill: {
    backgroundColor: c.primarySoft,
    borderWidth: 1,
    borderColor: c.primaryTint,
    borderRadius: radius.pill,
    paddingHorizontal: 7,
    paddingVertical: 1,
  },
  excludedPill: {
    backgroundColor: c.surfaceMuted,
    borderWidth: 1,
    borderColor: c.borderStrong,
    borderRadius: radius.pill,
    paddingHorizontal: 7,
    paddingVertical: 1,
  },
  kcalPill: {
    backgroundColor: c.primarySoft,
    borderWidth: 1,
    borderColor: c.primaryTint,
    borderRadius: radius.pill,
    paddingHorizontal: 10,
    paddingVertical: 3,
  },
  summaryMacroRow: {
    flexDirection: "row",
    gap: space.xs,
  },
  summaryMacroPill: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.border,
    borderRadius: radius.sm,
    paddingHorizontal: 6,
    paddingVertical: 6,
    gap: 3,
  },
  summaryMacroLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
  },
  summaryAlcoholRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: c.alcoholSoft,
    borderRadius: radius.sm,
    paddingHorizontal: space.sm,
    paddingVertical: 4,
    alignSelf: "flex-start",
  },
  dot: {
    width: 7,
    height: 7,
    borderRadius: radius.pill,
  },
  rowsStack: {
    gap: space.sm,
  },
  rowCard: {
    backgroundColor: c.page,
    borderWidth: 1,
    borderColor: c.border,
    borderRadius: radius.md,
    padding: space.sm,
    gap: space.xs,
  },
  rowHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.xs,
    minHeight: 34,
    paddingVertical: 3,
  },
  rowHeaderLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    flexShrink: 1,
    minWidth: 0,
  },
  rowHeaderRight: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    flexShrink: 0,
  },
  avgPill: {
    backgroundColor: c.surfaceMuted,
    borderWidth: 1,
    borderColor: c.border,
    borderRadius: radius.pill,
    paddingHorizontal: 8,
    paddingVertical: 2,
    flexShrink: 1,
  },
  efsaPill: {
    borderWidth: 1,
    borderRadius: radius.pill,
    paddingHorizontal: 6,
    paddingVertical: 2,
    flexShrink: 0,
  },
  compliancePill: {
    borderWidth: 1,
    borderRadius: radius.pill,
    paddingHorizontal: 8,
    paddingVertical: 2,
    flexShrink: 0,
  },
  rowChartWrap: {
    width: "100%",
    height: ROW_CHART_HEIGHT,
    overflow: "hidden",
  },
  stackChartWrap: {
    width: "100%",
    height: STACK_CHART_HEIGHT,
    overflow: "hidden",
  },
  bottomDateStrip: {
    flexDirection: "row",
    alignItems: "center",
  },
  bottomDateCell: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 5,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: "transparent",
  },
  bottomDateCellSelected: {
    backgroundColor: c.primarySoft,
    borderColor: c.primaryTint,
  },
  axisTicksRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  legendFooter: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    flexWrap: "wrap",
    gap: 6,
    paddingTop: 2,
  },
  legendItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  bandSwatch: {
    width: 12,
    height: 8,
    borderRadius: 2,
    backgroundColor: c.primarySoft,
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: c.primary,
  },
  emaSwatch: {
    width: 12,
    height: 2,
    borderRadius: 1,
    backgroundColor: c.text,
    opacity: 0.72,
  },
}));

function formatSelectedDate(dateKey: DateKey): string {
  const d = parseDateKey(dateKey);
  const weekday = d.toLocaleDateString("en-GB", { weekday: "short" });
  const day = d.getDate();
  const month = d.toLocaleDateString("en-GB", { month: "short" });
  return `${weekday}, ${day} ${month}`;
}

function formatShortDate(dateKey: DateKey): string {
  const d = parseDateKey(dateKey);
  const day = d.getDate();
  const month = d.toLocaleDateString("en-GB", { month: "short" });
  return `${day} ${month}`;
}

function formatWeekRange(startKey: DateKey, endKey: DateKey): string {
  const s = parseDateKey(startKey);
  const e = parseDateKey(endKey);
  const sMonth = s.toLocaleDateString("en-GB", { month: "short" });
  const eMonth = e.toLocaleDateString("en-GB", { month: "short" });
  if (sMonth === eMonth) {
    return `${s.getDate()}–${e.getDate()} ${eMonth}`;
  }
  return `${s.getDate()} ${sMonth} – ${e.getDate()} ${eMonth}`;
}

export function WeeklyMacrosChart({
  entries,
  targets,
  endDateKey,
  dayFlags,
  showAlcohol = true,
  onSelectDate,
}: {
  entries: readonly FoodEntry[];
  targets: DailyTargets;
  endDateKey: DateKey;
  dayFlags?: Readonly<Record<string, DayLogFlag>>;
  showAlcohol?: boolean;
  onSelectDate?: (date: DateKey) => void;
}) {
  const st = useSt();
  const c = useColors();
  const [windowDays, setWindowDays] = useState<MacroWindow>(30);
  const [mode, setMode] = useState<MacroGraphMode>("rows");
  const [selection, setSelection] = useState<{ anchor: DateKey; window: MacroWindow; idx: number } | null>(null);
  const [contributorsMacro, setContributorsMacro] = useState<MacroKind | null>(null);
  const [rowChartWidth, setRowChartWidth] = useState(300);
  const [stackChartWidth, setStackChartWidth] = useState(320);

  const windowConfig = useMemo(() => resolveMacroWindowConfig(endDateKey, windowDays), [endDateKey, windowDays]);

  const trend = useMemo(
    () => computeDailySeriesWithEma(entries, windowConfig.seriesEndDateKey, windowConfig.seriesWindowDays, 7, dayFlags),
    [entries, windowConfig.seriesEndDateKey, windowConfig.seriesWindowDays, dayFlags],
  );
  const compliance = useMemo(
    () => computeMacroCompliance(entries, targets, windowConfig.complianceEndDateKey, windowDays, dayFlags),
    [entries, targets, windowConfig.complianceEndDateKey, windowDays, dayFlags],
  );

  const dailyLoggedMask = useMemo(
    () => compliance.protein.days.map((d) => d.status !== "empty"),
    [compliance.protein.days],
  );

  const rawLoggedAverages = useMemo(
    () => computeRawLoggedAverages(trend.points, dailyLoggedMask),
    [trend.points, dailyLoggedMask],
  );

  const carbsEfsaBadge = useMemo(
    () => evaluateCarbsEfsaBadge(rawLoggedAverages.avgCarbs, rawLoggedAverages.avgKcal, rawLoggedAverages.loggedDays),
    [rawLoggedAverages.avgCarbs, rawLoggedAverages.avgKcal, rawLoggedAverages.loggedDays],
  );
  const fiberEfsaBadge = useMemo(
    () => evaluateFiberEfsaBadge(rawLoggedAverages.avgFiber, rawLoggedAverages.loggedDays),
    [rawLoggedAverages.avgFiber, rawLoggedAverages.loggedDays],
  );

  const slots: readonly ChartSlot[] = useMemo(() => {
    if (windowDays === 90) {
      const buckets = buildWeeklyMacroBuckets(trend.points, dailyLoggedMask, targets);
      return buckets.map((b, idx) => ({
        id: `${b.startDateKey}-${b.endDateKey}`,
        dateKey: b.endDateKey,
        startDateKey: b.startDateKey,
        endDateKey: b.endDateKey,
        openDateKey: b.lastLoggedDateKey ?? b.endDateKey,
        inspectorTitle: formatWeekRange(b.startDateKey, b.endDateKey),
        badgeText:
          idx === buckets.length - 1 ? `${b.loggedDays}/${b.totalDays}d · Last 7d` : `${b.loggedDays}/${b.totalDays}d`,
        dayFlag: null,
        isToday: false,
        kcal: b.avgKcal,
        protein: b.avgProtein,
        fat: b.avgFat,
        carbs: b.avgCarbs,
        fiber: b.avgFiber,
        alcohol: b.avgAlcohol,
        hasData: b.loggedDays > 0,
        status: b.status,
      }));
    }

    return trend.points.map((pt, idx) => {
      const isToday = windowConfig.includesToday && pt.dateKey === endDateKey;
      const pStatus: ComplianceStatus = isToday ? "empty" : (compliance.protein.days[idx]?.status ?? "empty");
      const fStatus: ComplianceStatus = isToday ? "empty" : (compliance.fat.days[idx]?.status ?? "empty");
      const cStatus: ComplianceStatus = isToday ? "empty" : (compliance.carbs.days[idx]?.status ?? "empty");
      const fiStatus: ComplianceStatus = isToday ? "empty" : (compliance.fiber.days[idx]?.status ?? "empty");
      const splitKcal = computeEnergySplit(pt.protein, pt.fat, pt.carbs, pt.alcohol, showAlcohol).totalKcal;
      const flag = dayFlags?.[pt.dateKey] ?? null;
      return {
        id: pt.dateKey,
        dateKey: pt.dateKey,
        startDateKey: pt.dateKey,
        endDateKey: pt.dateKey,
        openDateKey: pt.dateKey,
        inspectorTitle: formatSelectedDate(pt.dateKey),
        badgeText: isToday ? "TODAY" : null,
        dayFlag: flag,
        isToday,
        kcal: Math.round(pt.kcal > 0 ? pt.kcal : splitKcal),
        protein: pt.protein,
        fat: pt.fat,
        carbs: pt.carbs,
        fiber: pt.fiber,
        alcohol: pt.alcohol,
        hasData: !isToday && pStatus !== "empty",
        status: { protein: pStatus, fat: fStatus, carbs: cStatus, fiber: fiStatus },
      };
    });
  }, [
    windowDays,
    windowConfig.includesToday,
    trend.points,
    dailyLoggedMask,
    targets,
    compliance,
    endDateKey,
    dayFlags,
    showAlcohol,
  ]);

  const fallbackIdx = useMemo(() => defaultSelectedIndex(slots.map((s) => s.hasData)), [slots]);
  const rawIdx =
    selection && selection.anchor === endDateKey && selection.window === windowDays ? selection.idx : fallbackIdx;
  const safeIdx = Math.max(0, Math.min(slots.length - 1, rawIdx));
  const selectedSlot = slots[safeIdx];

  const contributorSelectedSlot: MacroContributorSlotOption | null = useMemo(() => {
    if (!selectedSlot) return null;
    return {
      title: selectedSlot.inspectorTitle,
      scope:
        windowDays === 90
          ? { kind: "bucket", startDateKey: selectedSlot.startDateKey, endDateKey: selectedSlot.endDateKey }
          : { kind: "day", dateKey: selectedSlot.dateKey },
      openDateKey: selectedSlot.openDateKey,
      isToday: selectedSlot.isToday,
      dayFlag: selectedSlot.dayFlag,
    };
  }, [selectedSlot, windowDays]);

  const overallPfcPct = computePfcOverallGramCompliancePct(compliance, compliance.loggedDays);
  const overallTone = overallPfcPct === null ? "neutral" : complianceTone(overallPfcPct, compliance.loggedDays);
  const overallPalette = complianceToneColors(overallTone, c);

  const dayMeta7 = useMemo(() => {
    if (windowDays !== 7) return [];
    return trend.points.map((pt) => {
      const d = parseDateKey(pt.dateKey);
      const weekdayShort = d.toLocaleDateString("en-GB", { weekday: "short" }).slice(0, 3);
      return {
        dateKey: pt.dateKey,
        weekdayShort,
        dayNum: String(d.getDate()),
      };
    });
  }, [windowDays, trend.points]);

  const axisTicks = useMemo(() => {
    if (windowDays === 7 || slots.length === 0) return [];
    const lastIdx = slots.length - 1;
    const indices = [0, Math.round(lastIdx / 3), Math.round((2 * lastIdx) / 3), lastIdx];
    return indices.map((idx) => {
      const slot = slots[idx];
      return slot ? formatShortDate(slot.dateKey) : "";
    });
  }, [windowDays, slots]);

  const targetSplit = useMemo(
    () => computeEnergySplit(targets.protein, targets.fat, targets.carbs),
    [targets.protein, targets.fat, targets.carbs],
  );
  const hasAlcoholInWindow = useMemo(() => showAlcohol && slots.some((s) => s.alcohol > 0), [showAlcohol, slots]);

  const macroRows: readonly {
    kind: MacroKind;
    label: string;
    color: string;
    target: number;
    values: number[];
    emaValues: (number | null)[];
    metric: MacroMetricCompliance;
    efsaBadge: EuGuidelineBadge | null;
  }[] = useMemo(() => {
    const slotLoggedMask = slots.map((s) => s.hasData);
    const valuesByKind: Record<MacroKind, number[]> = {
      protein: slots.map((s) => s.protein),
      fat: slots.map((s) => s.fat),
      carbs: slots.map((s) => s.carbs),
      fiber: slots.map((s) => s.fiber),
    };
    const efsaByKind: Record<MacroKind, EuGuidelineBadge | null> = {
      protein: null,
      fat: null,
      carbs: carbsEfsaBadge,
      fiber: fiberEfsaBadge,
    };
    return MACRO_OPTIONS.map(({ kind, label }) => {
      const vals = valuesByKind[kind];
      const metric = compliance[kind];
      return {
        kind,
        label,
        color: macroAccentColor(kind, c),
        target: metric.target,
        values: vals,
        emaValues: windowDays === 30 ? computeMacroEmaSeries(vals, slotLoggedMask, 7) : [],
        metric,
        efsaBadge: efsaByKind[kind],
      };
    });
  }, [c, slots, windowDays, compliance, carbsEfsaBadge, fiberEfsaBadge]);

  const handleSelectSlot = (idx: number) => {
    setSelection({ anchor: endDateKey, window: windowDays, idx });
  };

  const handleOpenSelected = () => {
    if (selectedSlot && onSelectDate) {
      onSelectDate(selectedSlot.openDateKey);
    }
  };

  const activePadLeft = mode === "rows" ? ROW_PAD_LEFT + space.sm : STACK_PAD_LEFT + space.sm;
  const activePadRight = mode === "rows" ? ROW_PAD_RIGHT + space.sm : STACK_PAD_RIGHT + space.sm;

  const renderSlotHitOverlay = (
    left: number,
    right: number,
    keyPrefix: string,
    options?: { macroKind?: MacroKind; macroLabel?: string; hideFromScreenReader?: boolean },
  ) => (
    <View
      accessible={options?.hideFromScreenReader ? false : undefined}
      accessibilityElementsHidden={options?.hideFromScreenReader ? true : undefined}
      importantForAccessibility={options?.hideFromScreenReader ? "no-hide-descendants" : "auto"}
      style={{
        position: "absolute",
        top: 0,
        bottom: 0,
        left,
        right,
        flexDirection: "row",
      }}
    >
      {slots.map((slot, idx) => {
        const isSelected = idx === safeIdx;
        const flagNote = slot.isToday
          ? "today, not counted in compliance"
          : slot.dayFlag === "partial"
            ? "partial day"
            : slot.dayFlag === "fasting"
              ? "fasting day"
              : null;
        let a11yLabel: string;
        if (options?.macroKind && options.macroLabel) {
          const val = slot[options.macroKind];
          const status = flagNote ?? slot.status[options.macroKind];
          a11yLabel = `${slot.inspectorTitle}, ${options.macroLabel} ${formatGrams(val)}g, ${status}`;
        } else {
          const statusNote =
            flagNote ??
            `Protein ${formatGrams(slot.protein)}g ${slot.status.protein}, Fat ${formatGrams(slot.fat)}g ${slot.status.fat}, Carbs ${formatGrams(slot.carbs)}g ${slot.status.carbs}, Fiber ${formatGrams(slot.fiber)}g ${slot.status.fiber}`;
          a11yLabel = `${slot.inspectorTitle}, ${formatKcal(slot.kcal)} kcal, ${statusNote}`;
        }
        return (
          <Tappable
            key={`${keyPrefix}-${slot.id}`}
            label={a11yLabel}
            selected={isSelected}
            onPress={() => handleSelectSlot(idx)}
            style={{ flex: 1 }}
          >
            <View />
          </Tappable>
        );
      })}
    </View>
  );

  return (
    <Card style={st.card}>
      <View style={st.headerRow}>
        <View style={st.headerBlock}>
          <Heading level={3}>Macro Compliance</Heading>
          <Text variant="caption" color="textMuted" tabular>
            {windowDays === 90
              ? `Last 90d · ${compliance.loggedDays}/90 days logged (weekly avg)`
              : `Last ${windowDays}d + today · ${compliance.loggedDays}/${windowDays} days logged`}
          </Text>
        </View>

        <View style={st.segBar}>
          {WINDOW_OPTIONS.map((w) => {
            const active = windowDays === w;
            return (
              <Tappable
                key={w}
                label={`Show ${w}-day macro compliance`}
                selected={active}
                onPress={() => {
                  setWindowDays(w);
                  setSelection(null);
                }}
                style={[st.segBtn, active ? st.segBtnActive : null]}
              >
                <Text variant="caption" style={{ fontWeight: "700" }} color={active ? "primaryText" : "textMuted"}>
                  {w}d
                </Text>
              </Tappable>
            );
          })}
        </View>
      </View>

      <View style={st.subBar}>
        <View style={[st.tonePill, { backgroundColor: overallPalette.bg, borderColor: overallPalette.border }]}>
          <Text variant="caption" style={{ fontWeight: "700" }} color={overallPalette.text} tabular>
            {compliance.loggedDays === 0
              ? "No logged days"
              : overallPfcPct === null
                ? "—"
                : `${overallPfcPct}% on target`}
          </Text>
        </View>

        <View style={st.segBar}>
          {(
            [
              { id: "rows", label: "Rows" },
              { id: "stacked", label: "%" },
            ] as const
          ).map((opt) => {
            const active = mode === opt.id;
            return (
              <Tappable
                key={opt.id}
                label={`Switch macro chart to ${opt.id === "rows" ? "Rows" : "Stacked %"}`}
                selected={active}
                onPress={() => setMode(opt.id)}
                style={[st.segBtnSm, active ? st.segBtnActive : null]}
              >
                <Text variant="caption" style={{ fontWeight: "700" }} color={active ? "primaryText" : "textMuted"}>
                  {opt.label}
                </Text>
              </Tappable>
            );
          })}
        </View>
      </View>

      {selectedSlot ? (
        <Tappable
          label={`${selectedSlot.inspectorTitle}${selectedSlot.badgeText ? `, ${selectedSlot.badgeText}` : ""}${selectedSlot.isToday ? (selectedSlot.dayFlag ? `, ${selectedSlot.dayFlag} day, not counted in compliance` : ", not counted in compliance") : selectedSlot.dayFlag ? `, ${selectedSlot.dayFlag} day excluded from compliance` : ""}, ${windowDays === 90 ? "Average " : ""}${formatKcal(selectedSlot.kcal)} kcal, Protein ${formatGrams(selectedSlot.protein)}g${selectedSlot.status.protein !== "empty" ? ` ${selectedSlot.status.protein}` : ""}, Fat ${formatGrams(selectedSlot.fat)}g${selectedSlot.status.fat !== "empty" ? ` ${selectedSlot.status.fat}` : ""}, Carbs ${formatGrams(selectedSlot.carbs)}g${selectedSlot.status.carbs !== "empty" ? ` ${selectedSlot.status.carbs}` : ""}, Fiber ${formatGrams(selectedSlot.fiber)}g${selectedSlot.status.fiber !== "empty" ? ` ${selectedSlot.status.fiber}` : ""}${showAlcohol && selectedSlot.alcohol > 0 ? `, Alcohol ${roundMacro(selectedSlot.alcohol)}g (${roundKcal(selectedSlot.alcohol * ALCOHOL_KCAL_PER_GRAM)} kcal)` : ""}. Open in Food Log`}
          onPress={handleOpenSelected}
          disabled={!onSelectDate}
          style={st.summaryBox}
        >
          <View style={st.summaryTop}>
            <View style={st.summaryDateWrap}>
              <Text variant="bodyStrong">{selectedSlot.inspectorTitle}</Text>
              {selectedSlot.badgeText ? (
                <View style={st.todayPill}>
                  <Text variant="caption" color="primaryText">
                    {selectedSlot.badgeText}
                  </Text>
                </View>
              ) : null}
              {selectedSlot.isToday ? (
                <View style={st.excludedPill}>
                  <Text variant="caption" color="textMuted">
                    NOT COUNTED
                  </Text>
                </View>
              ) : null}
              {selectedSlot.dayFlag ? (
                <View style={st.excludedPill}>
                  <Text variant="caption" color="textMuted">
                    {selectedSlot.dayFlag === "partial" ? "PARTIAL" : "FASTING"}
                  </Text>
                </View>
              ) : null}
            </View>
            <View style={st.kcalPill}>
              <Text variant="smallStrong" color="primaryText" tabular>
                {windowDays === 90 ? "Avg " : ""}
                {formatKcal(selectedSlot.kcal)}
                {windowDays !== 90 && targets.dayBudgetSchedule && targets.dayBudgetSchedule.mode !== "even"
                  ? ` / ${formatKcal(getTargetsForDate(selectedSlot.dateKey, targets).kcal)}`
                  : ""}{" "}
                kcal
              </Text>
            </View>
          </View>

          <View style={st.summaryMacroRow}>
            {(
              [
                { kind: "protein", label: "P", value: selectedSlot.protein, color: c.protein },
                { kind: "fat", label: "F", value: selectedSlot.fat, color: c.fat },
                { kind: "carbs", label: "C", value: selectedSlot.carbs, color: c.carbs },
                { kind: "fiber", label: "Fi", value: selectedSlot.fiber, color: c.fiber },
              ] as const
            ).map((item) => {
              const isHit = selectedSlot.status[item.kind] === "hit";
              return (
                <View key={item.kind} style={st.summaryMacroPill}>
                  <View style={st.summaryMacroLeft}>
                    <View style={[st.dot, { backgroundColor: item.color }]} />
                    <Text variant="caption" color={item.kind}>
                      {item.label}
                    </Text>
                  </View>
                  <Text variant="smallStrong" color={isHit ? "primaryText" : "text"} numberOfLines={1} tabular>
                    {formatGrams(item.value)}g{isHit ? " ✓" : ""}
                  </Text>
                </View>
              );
            })}
          </View>

          {showAlcohol && selectedSlot.alcohol > 0 ? (
            <View style={st.summaryAlcoholRow}>
              <View style={[st.dot, { backgroundColor: c.alcohol }]} />
              <Text variant="caption" color="alcohol" tabular>
                Alcohol {roundMacro(selectedSlot.alcohol)}g (
                {formatKcal(roundKcal(selectedSlot.alcohol * ALCOHOL_KCAL_PER_GRAM))} kcal)
              </Text>
            </View>
          ) : null}
        </Tappable>
      ) : null}

      {mode === "rows" ? (
        <View style={st.rowsStack}>
          {macroRows.map((row) => {
            const scale = computeMacroRowScale(row.kind, row.values, row.target);
            const band = computeTargetBand(row.kind, row.target, scale.maxY);
            const plotW = Math.max(120, rowChartWidth - ROW_PAD_LEFT - ROW_PAD_RIGHT);
            const plotH = ROW_CHART_HEIGHT - ROW_PAD_TOP - ROW_PAD_BOTTOM;
            const step = plotW / Math.max(1, slots.length);
            const barW =
              windowDays === 7
                ? Math.min(24, step * 0.56)
                : windowDays === 30
                  ? Math.max(4, step * 0.64)
                  : Math.min(18, step * 0.58);
            const barRadius = windowDays === 30 ? 2 : 4;
            const yFor = (val: number) =>
              ROW_PAD_TOP + plotH - (Math.max(0, Math.min(scale.maxY, val)) / scale.maxY) * plotH;
            const baseY = ROW_PAD_TOP + plotH;
            const ticks = [0, scale.midY, scale.maxY];
            const bandTopY = yFor(band.high);
            const bandBottomY = yFor(band.low);
            const targetY = yFor(row.target);

            const rowTone = macroGramComplianceTone(
              row.kind,
              row.metric.avgPctOfTarget,
              compliance.loggedDays,
              row.target,
            );
            const rowPalette = complianceToneColors(rowTone, c);
            const efsaPalette = row.efsaBadge ? complianceToneColors(row.efsaBadge.tone, c) : null;
            const showFiberEfsaLine = row.kind === "fiber" && Math.round(row.target) !== EFSA_FIBER_AI_G;
            const efsaFiberY = showFiberEfsaLine ? yFor(EFSA_FIBER_AI_G) : 0;
            const efsaLabelY = showFiberEfsaLine
              ? Math.max(ROW_PAD_TOP - 2, Math.min(baseY - 14, efsaFiberY - 6.5))
              : 0;

            const emaPoints =
              windowDays === 30
                ? row.emaValues
                    .map((v, idx) => {
                      if (v === null) return null;
                      const cx = ROW_PAD_LEFT + step * idx + step / 2;
                      return `${cx.toFixed(1)},${yFor(v).toFixed(1)}`;
                    })
                    .filter((pt): pt is string => pt !== null)
                    .join(" ")
                : "";

            const hasRowCompliance = compliance.loggedDays > 0 && row.target > 0;
            const efsaA11yNote = row.efsaBadge
              ? row.kind === "carbs"
                ? `, ${row.efsaBadge.label.replace(" ✓", "")} of energy, ${
                    row.efsaBadge.tone === "success" ? "within" : "outside"
                  } EFSA 45 to 60 percent recommendation`
                : `, ${row.efsaBadge.tone === "success" ? "meets" : "below"} EFSA 25 grams per day recommendation`
              : "";
            const rowHeaderA11yLabel = `${row.label}, average ${formatGrams(row.metric.avg)} of ${formatGrams(row.target)} grams, ${
              hasRowCompliance ? `${row.metric.avgPctOfTarget}% of target` : "no data"
            }${efsaA11yNote}. Inspect top contributing foods`;

            return (
              <View key={row.kind} style={st.rowCard}>
                <Tappable
                  label={rowHeaderA11yLabel}
                  hitSlop={{ top: 6, left: 6, right: 6, bottom: 2 }}
                  onPress={() => setContributorsMacro(row.kind)}
                  style={st.rowHeader}
                >
                  <View style={st.rowHeaderLeft}>
                    <View style={[st.dot, { backgroundColor: row.color }]} />
                    <Text variant="smallStrong">{row.label}</Text>
                    <View style={st.avgPill}>
                      <Text variant="caption" color="textMuted" numberOfLines={1} tabular>
                        Avg{" "}
                        <Text variant="caption" color="text" tabular>
                          {formatGrams(row.metric.avg)}
                        </Text>{" "}
                        / {formatGrams(row.target)}g
                      </Text>
                    </View>
                    {row.efsaBadge && efsaPalette ? (
                      <View style={[st.efsaPill, { backgroundColor: efsaPalette.bg, borderColor: efsaPalette.border }]}>
                        <Text
                          variant="caption"
                          style={{ fontWeight: "700" }}
                          color={efsaPalette.text}
                          numberOfLines={1}
                          tabular
                        >
                          {row.efsaBadge.label}
                        </Text>
                      </View>
                    ) : null}
                  </View>
                  <View style={st.rowHeaderRight}>
                    <View
                      style={[st.compliancePill, { backgroundColor: rowPalette.bg, borderColor: rowPalette.border }]}
                    >
                      <Text variant="caption" style={{ fontWeight: "700" }} color={rowPalette.text} tabular>
                        {hasRowCompliance ? `${row.metric.avgPctOfTarget}%` : "—"}
                      </Text>
                    </View>
                    <Icon name="chevronRight" size={14} color="textSubtle" />
                  </View>
                </Tappable>

                <View
                  style={st.rowChartWrap}
                  onLayout={(e) => {
                    const w = Math.floor(e.nativeEvent.layout.width);
                    if (w > 80 && Math.abs(w - rowChartWidth) > 2) setRowChartWidth(w);
                  }}
                >
                  <Svg width={rowChartWidth} height={ROW_CHART_HEIGHT}>
                    {row.target > 0 ? (
                      <G>
                        <Rect
                          x={ROW_PAD_LEFT}
                          y={bandTopY}
                          width={plotW}
                          height={Math.max(0, bandBottomY - bandTopY)}
                          fill={c.primary}
                          fillOpacity={0.14}
                        />
                        {row.kind !== "fiber" ? (
                          <Line
                            x1={ROW_PAD_LEFT}
                            y1={bandTopY}
                            x2={ROW_PAD_LEFT + plotW}
                            y2={bandTopY}
                            stroke={c.primary}
                            strokeOpacity={0.28}
                            strokeWidth={1}
                          />
                        ) : null}
                        <Line
                          x1={ROW_PAD_LEFT}
                          y1={bandBottomY}
                          x2={ROW_PAD_LEFT + plotW}
                          y2={bandBottomY}
                          stroke={c.primary}
                          strokeOpacity={0.28}
                          strokeWidth={1}
                        />
                      </G>
                    ) : null}

                    {ticks.map((tick) => {
                      const y = yFor(tick);
                      return (
                        <G key={tick}>
                          <Line
                            x1={ROW_PAD_LEFT}
                            y1={y}
                            x2={ROW_PAD_LEFT + plotW}
                            y2={y}
                            stroke={c.border}
                            strokeOpacity={tick === 0 ? 0.9 : 0.45}
                            strokeWidth={1}
                          />
                          <SvgText x={ROW_PAD_LEFT - 6} y={y + 3} fontSize={9.5} fill={c.textSubtle} textAnchor="end">
                            {tick}
                          </SvgText>
                        </G>
                      );
                    })}

                    <Rect
                      x={ROW_PAD_LEFT + step * safeIdx + 1}
                      y={ROW_PAD_TOP - 2}
                      width={Math.max(4, step - 2)}
                      height={plotH + 4}
                      rx={windowDays === 30 ? 3 : 6}
                      fill={c.primary}
                      fillOpacity={0.09}
                      stroke={c.primary}
                      strokeOpacity={0.35}
                      strokeWidth={1}
                    />

                    {row.target > 0 ? (
                      <Line
                        x1={ROW_PAD_LEFT}
                        y1={targetY}
                        x2={ROW_PAD_LEFT + plotW}
                        y2={targetY}
                        stroke={c.primary}
                        strokeOpacity={0.75}
                        strokeWidth={1}
                        strokeDasharray="3,3"
                      />
                    ) : null}

                    {showFiberEfsaLine ? (
                      <Line
                        x1={ROW_PAD_LEFT}
                        y1={efsaFiberY}
                        x2={ROW_PAD_LEFT + plotW}
                        y2={efsaFiberY}
                        stroke={c.warning}
                        strokeOpacity={0.75}
                        strokeWidth={1}
                        strokeDasharray="4,3"
                      />
                    ) : null}

                    {row.values.map((val, idx) => {
                      const cx = ROW_PAD_LEFT + step * idx + step / 2;
                      const x = cx - barW / 2;
                      const isSelected = idx === safeIdx;
                      const slot = slots[idx];
                      const isTodaySlot = slot?.isToday ?? false;
                      const status = slot?.status[row.kind] ?? "empty";
                      const isExcluded = !isTodaySlot && !slot?.hasData && val > 0;
                      const isOutOfBand = status === "under" || status === "over";
                      const rawY = yFor(val);
                      const barH = Math.max(3, baseY - rawY);
                      const barY = baseY - barH;

                      if (val <= 0) {
                        return (
                          <Rect key={idx} x={x} y={baseY - 2} width={barW} height={2} rx={1} fill={c.borderStrong} />
                        );
                      }

                      if (isTodaySlot || isExcluded) {
                        return (
                          <Path
                            key={idx}
                            d={topRoundedRectPath(x, barY, barW, barH, barRadius)}
                            fill={isTodaySlot ? row.color : c.borderStrong}
                            fillOpacity={isTodaySlot ? (isSelected ? 0.55 : 0.28) : isSelected ? 0.45 : 0.28}
                            stroke={isTodaySlot ? row.color : c.textSubtle}
                            strokeOpacity={isTodaySlot ? (isSelected ? 0.95 : 0.7) : 0.7}
                            strokeWidth={1}
                            strokeDasharray="2,2"
                          />
                        );
                      }

                      if (!isSelected && isOutOfBand) {
                        return (
                          <G key={idx}>
                            <Path
                              d={topRoundedRectPath(x, barY, barW, barH, barRadius)}
                              fill={row.color}
                              fillOpacity={0.22}
                              stroke={row.color}
                              strokeOpacity={0.6}
                              strokeWidth={1}
                            />
                            {windowDays !== 30 ? (
                              <Circle cx={cx} cy={Math.max(4, barY - 5)} r={2.2} fill={row.color} fillOpacity={0.85} />
                            ) : null}
                          </G>
                        );
                      }

                      return (
                        <Path
                          key={idx}
                          d={topRoundedRectPath(x, barY, barW, barH, barRadius)}
                          fill={row.color}
                          fillOpacity={isSelected ? 1 : 0.55}
                        />
                      );
                    })}

                    {emaPoints.length > 0 ? (
                      <Polyline
                        points={emaPoints}
                        fill="none"
                        stroke={c.text}
                        strokeOpacity={0.72}
                        strokeWidth={1.6}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    ) : null}

                    {showFiberEfsaLine ? (
                      <G>
                        <Rect
                          x={ROW_PAD_LEFT + 4}
                          y={efsaLabelY}
                          width={48}
                          height={13}
                          rx={3}
                          fill={c.page}
                          fillOpacity={0.88}
                        />
                        <SvgText
                          x={ROW_PAD_LEFT + 28}
                          y={efsaLabelY + 9.5}
                          fontSize={8.5}
                          fontWeight="700"
                          fill={c.warning}
                          textAnchor="middle"
                        >
                          EFSA 25g
                        </SvgText>
                      </G>
                    ) : null}
                  </Svg>

                  {renderSlotHitOverlay(ROW_PAD_LEFT, ROW_PAD_RIGHT, `hit-${row.kind}`, {
                    macroKind: windowDays === 30 ? undefined : row.kind,
                    macroLabel: windowDays === 30 ? undefined : row.label,
                    hideFromScreenReader: windowDays === 30 && row.kind !== "protein",
                  })}
                </View>
              </View>
            );
          })}
        </View>
      ) : (
        <View style={st.rowCard}>
          <Tappable
            label="Caloric Split (%). Inspect top foods contributing to macro compliance"
            hitSlop={{ top: 6, left: 6, right: 6, bottom: 2 }}
            onPress={() => setContributorsMacro("protein")}
            style={st.rowHeader}
          >
            <View style={st.rowHeaderLeft}>
              <Text variant="smallStrong">Caloric Split (%)</Text>
              {targetSplit.totalKcal > 0 ? (
                <View style={st.avgPill}>
                  <Text variant="caption" color="textMuted" tabular>
                    Goal {targetSplit.proteinPct}% P · {targetSplit.fatPct}% F · {targetSplit.carbsPct}% C
                  </Text>
                </View>
              ) : null}
            </View>
            <Icon name="chevronRight" size={14} color="textSubtle" />
          </Tappable>

          <View
            style={st.stackChartWrap}
            onLayout={(e) => {
              const w = Math.floor(e.nativeEvent.layout.width);
              if (w > 80 && Math.abs(w - stackChartWidth) > 2) setStackChartWidth(w);
            }}
          >
            {(() => {
              const plotW = Math.max(120, stackChartWidth - STACK_PAD_LEFT - STACK_PAD_RIGHT);
              const topPad = windowDays === 7 ? STACK_PAD_TOP : 12;
              const plotH = STACK_CHART_HEIGHT - topPad - STACK_PAD_BOTTOM;
              const step = plotW / Math.max(1, slots.length);
              const barW =
                windowDays === 7
                  ? Math.min(28, step * 0.62)
                  : windowDays === 30
                    ? Math.max(4, step * 0.68)
                    : Math.min(20, step * 0.62);
              const barRadius = windowDays === 30 ? 2 : 4;
              const baseY = topPad + plotH;
              const yForPct = (pct: number) => topPad + plotH - (pct / 100) * plotH;
              const pctTicks = [0, 50, 100];

              return (
                <>
                  <Svg width={stackChartWidth} height={STACK_CHART_HEIGHT}>
                    {pctTicks.map((pct) => {
                      const y = yForPct(pct);
                      return (
                        <G key={pct}>
                          <Line
                            x1={STACK_PAD_LEFT}
                            y1={y}
                            x2={STACK_PAD_LEFT + plotW}
                            y2={y}
                            stroke={c.border}
                            strokeOpacity={pct === 0 ? 0.9 : 0.45}
                            strokeWidth={1}
                          />
                          <SvgText x={STACK_PAD_LEFT - 6} y={y + 3} fontSize={9.5} fill={c.textSubtle} textAnchor="end">
                            {pct}%
                          </SvgText>
                        </G>
                      );
                    })}

                    <Rect
                      x={STACK_PAD_LEFT + step * safeIdx + 1}
                      y={2}
                      width={Math.max(4, step - 2)}
                      height={STACK_CHART_HEIGHT - 4}
                      rx={windowDays === 30 ? 3 : 6}
                      fill={c.primary}
                      fillOpacity={0.09}
                      stroke={c.primary}
                      strokeOpacity={0.35}
                      strokeWidth={1}
                    />

                    {slots.map((slot, idx) => {
                      const cx = STACK_PAD_LEFT + step * idx + step / 2;
                      const x = cx - barW / 2;
                      const isSelected = idx === safeIdx;
                      const split = computeEnergySplit(slot.protein, slot.fat, slot.carbs, slot.alcohol, showAlcohol);
                      const fillOpacity = isSelected ? 1 : 0.55;

                      const hP = split.totalKcal > 0 ? (split.proteinKcal / split.totalKcal) * plotH : 0;
                      const hF = split.totalKcal > 0 ? (split.fatKcal / split.totalKcal) * plotH : 0;
                      const rawHA =
                        split.alcoholKcal > 0 && split.totalKcal > 0
                          ? (split.alcoholKcal / split.totalKcal) * plotH
                          : 0;
                      const hC =
                        split.carbsKcal > 0 && split.totalKcal > 0
                          ? rawHA > 0
                            ? (split.carbsKcal / split.totalKcal) * plotH
                            : Math.max(0, plotH - hP - hF)
                          : 0;
                      const hA = rawHA > 0 ? Math.max(0, plotH - hP - hF - hC) : 0;

                      const yP = baseY - hP;
                      const yF = yP - hF;
                      const yC = yF - hC;
                      const yA = topPad;

                      return (
                        <G key={slot.id}>
                          {windowDays === 7 ? (
                            <SvgText
                              x={cx}
                              y={15}
                              fontSize={10}
                              fontWeight={isSelected ? "700" : "500"}
                              fill={isSelected ? c.primaryText : c.textMuted}
                              textAnchor="middle"
                            >
                              {slot.kcal > 0 ? String(slot.kcal) : "—"}
                            </SvgText>
                          ) : null}

                          {split.totalKcal > 0 ? (
                            <>
                              {hA > 0 ? (
                                <Path
                                  d={topRoundedRectPath(x, yA, barW, hA, barRadius)}
                                  fill={c.alcohol}
                                  fillOpacity={fillOpacity}
                                />
                              ) : null}

                              {hC > 0 ? (
                                hA <= 0 ? (
                                  <Path
                                    d={topRoundedRectPath(x, yC, barW, hC, barRadius)}
                                    fill={c.carbs}
                                    fillOpacity={fillOpacity}
                                  />
                                ) : (
                                  <Rect
                                    x={x}
                                    y={yC}
                                    width={barW}
                                    height={hC}
                                    fill={c.carbs}
                                    fillOpacity={fillOpacity}
                                  />
                                )
                              ) : null}

                              {hF > 0 ? (
                                hA <= 0 && hC <= 0 ? (
                                  <Path
                                    d={topRoundedRectPath(x, yF, barW, hF, barRadius)}
                                    fill={c.fat}
                                    fillOpacity={fillOpacity}
                                  />
                                ) : (
                                  <Rect x={x} y={yF} width={barW} height={hF} fill={c.fat} fillOpacity={fillOpacity} />
                                )
                              ) : null}

                              {hP > 0 ? (
                                hA <= 0 && hC <= 0 && hF <= 0 ? (
                                  <Path
                                    d={topRoundedRectPath(x, yP, barW, hP, barRadius)}
                                    fill={c.protein}
                                    fillOpacity={fillOpacity}
                                  />
                                ) : (
                                  <Rect
                                    x={x}
                                    y={yP}
                                    width={barW}
                                    height={hP}
                                    fill={c.protein}
                                    fillOpacity={fillOpacity}
                                  />
                                )
                              ) : null}

                              {isSelected && windowDays === 7
                                ? (
                                    [
                                      { key: "a", h: hA, y: yA, pct: split.alcoholPct },
                                      { key: "c", h: hC, y: yC, pct: split.carbsPct },
                                      { key: "f", h: hF, y: yF, pct: split.fatPct },
                                      { key: "p", h: hP, y: yP, pct: split.proteinPct },
                                    ] as const
                                  ).map((seg) =>
                                    seg.h >= 16 && seg.pct > 0 ? (
                                      <SvgText
                                        key={seg.key}
                                        x={cx}
                                        y={seg.y + seg.h / 2 + 3.5}
                                        fontSize={9.5}
                                        fontWeight="700"
                                        fill={c.onPrimary}
                                        textAnchor="middle"
                                      >
                                        {seg.pct}%
                                      </SvgText>
                                    ) : null,
                                  )
                                : null}
                            </>
                          ) : (
                            <Rect x={x} y={baseY - 2} width={barW} height={2} rx={1} fill={c.borderStrong} />
                          )}
                        </G>
                      );
                    })}
                  </Svg>

                  {renderSlotHitOverlay(STACK_PAD_LEFT, STACK_PAD_RIGHT, "stack-hit")}
                </>
              );
            })()}
          </View>
        </View>
      )}

      {windowDays === 7 ? (
        <View style={[st.bottomDateStrip, { paddingLeft: activePadLeft, paddingRight: activePadRight }]}>
          {dayMeta7.map((d, idx) => {
            const isSelected = idx === safeIdx;
            const isTodayCell = d.dateKey === endDateKey;
            return (
              <Tappable
                key={`bottom-${d.dateKey}`}
                label={`Select ${d.weekdayShort} ${d.dayNum}${isTodayCell ? ", today" : ""}`}
                selected={isSelected}
                onPress={() => handleSelectSlot(idx)}
                style={[st.bottomDateCell, isSelected ? st.bottomDateCellSelected : null]}
              >
                <Text variant="caption" color={isSelected ? "primaryText" : "textMuted"}>
                  {d.weekdayShort}
                </Text>
                <Text variant="caption" color={isSelected ? "primaryText" : "textSubtle"} tabular>
                  {d.dayNum}
                </Text>
              </Tappable>
            );
          })}
        </View>
      ) : (
        <View style={[st.axisTicksRow, { paddingLeft: activePadLeft, paddingRight: activePadRight }]}>
          {axisTicks.map((tick, idx) => (
            <Text key={`${tick}-${idx}`} variant="caption" color="textSubtle" tabular>
              {tick}
            </Text>
          ))}
        </View>
      )}

      <View style={st.legendFooter}>
        {mode === "rows" ? (
          <>
            <View style={st.legendItem}>
              <View style={st.bandSwatch} />
              <Text variant="caption" color="textMuted">
                Target band
              </Text>
            </View>
            {windowDays === 30 ? (
              <View style={st.legendItem}>
                <Text variant="caption" color="textSubtle">
                  ·
                </Text>
                <View style={st.emaSwatch} />
                <Text variant="caption" color="textMuted">
                  7d EMA
                </Text>
              </View>
            ) : null}
            <Text variant="caption" color="textMuted">
              · P ≥90% · F 75–115% · C ±15% · Fi ≥85%
            </Text>
            <View style={st.legendItem}>
              <Text variant="caption" color="textSubtle">
                ·
              </Text>
              <Svg width={12} height={4}>
                <Line
                  x1={0}
                  y1={2}
                  x2={12}
                  y2={2}
                  stroke={c.warning}
                  strokeWidth={1.5}
                  strokeDasharray="3,2"
                  strokeOpacity={0.85}
                />
              </Svg>
              <Text variant="caption" color="textMuted">
                EFSA: C 45–60% E% · Fi ≥25g
              </Text>
            </View>
          </>
        ) : (
          <>
            <View style={st.legendItem}>
              <View style={[st.dot, { backgroundColor: c.protein }]} />
              <Text variant="caption" color="textMuted">
                P×4
              </Text>
            </View>
            <View style={st.legendItem}>
              <View style={[st.dot, { backgroundColor: c.fat }]} />
              <Text variant="caption" color="textMuted">
                F×9
              </Text>
            </View>
            <View style={st.legendItem}>
              <View style={[st.dot, { backgroundColor: c.carbs }]} />
              <Text variant="caption" color="textMuted">
                C×4
              </Text>
            </View>
            {hasAlcoholInWindow ? (
              <View style={st.legendItem}>
                <View style={[st.dot, { backgroundColor: c.alcohol }]} />
                <Text variant="caption" color="textMuted">
                  Alcohol×7
                </Text>
              </View>
            ) : null}
            <Text variant="caption" color="textMuted">
              · EFSA C 45–60% E%
            </Text>
          </>
        )}
      </View>
      <MacroContributorsSheet
        visible={contributorsMacro !== null}
        onClose={() => setContributorsMacro(null)}
        initialMacro={contributorsMacro ?? "protein"}
        entries={entries}
        targets={targets}
        windowDays={windowDays}
        complianceEndDateKey={windowConfig.complianceEndDateKey}
        dayFlags={dayFlags}
        selectedSlot={contributorSelectedSlot}
        onSelectDate={onSelectDate}
      />
    </Card>
  );
}
