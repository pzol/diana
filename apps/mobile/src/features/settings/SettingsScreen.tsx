import { useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, PermissionsAndroid, Platform, ScrollView, Switch, TextInput, View } from "react-native";
import Constants from "expo-constants";
import {
  ACTIVITY_LEVEL_META,
  computeGoalPlan,
  DateKeySchema,
  daysBetweenDateKeys,
  exportEntriesToMacroFactorCsv,
  formatKcal,
  GOAL_PRIORITY_META,
  goalDirectionLabel,
  kcalFromMacros,
  parseDateKey,
  parseMacroFactorCsv,
  POLISH_FOOD_STAPLES,
  shiftDateKey,
  toDateKey,
  type ActivityLevel,
  type CsvExportRange,
  type DailyTargets,
  type DateKey,
  type FoodEntry,
  type GoalPlan,
  type GoalPriority,
  type MacroFactorCsvParseResult,
} from "@diana/contracts";
import { copyTextToClipboard, exportCsvFile, pickCsvFileText, shareCsvFileWeb } from "@/lib/csvFileIO";
import { getPolishFoodDatabaseStats, resolveApiBaseUrl, type FoodDatabaseStatus } from "@/lib/foodSearch";
import { computeWeightTrend } from "@/lib/weightSync";
import type { CsvImportClearMode, CsvImportProgress } from "@/store/foodLogEngine";
import { foodLogActions, useFoodLog } from "@/store/foodLogStore";
import { CsvFileImportButton, WebCsvDownloadLink } from "./CsvActionButtons";
import { HealthConnectCard } from "./HealthConnectCard";
import { SyncStatusCard } from "./SyncStatusCard";
import {
  Badge,
  Button,
  Card,
  Heading,
  Icon,
  Screen,
  Sheet,
  Tappable,
  Text,
  TextField,
  themedStyles,
  useAppearance,
  useColors,
  setAppearance,
  radius,
  space,
  type AppearancePref,
} from "@/ui";

const useSt = themedStyles((c) => ({
  header: {
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
  },
  content: {
    paddingHorizontal: space.lg,
    paddingBottom: space.xxxl,
    gap: space.lg,
  },
  sectionCard: {
    gap: space.md,
  },
  rowBetween: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.md,
  },
  segmented: {
    flexDirection: "row",
    backgroundColor: c.surfaceMuted,
    borderRadius: radius.md,
    padding: 3,
    gap: 4,
  },
  segmentBtn: {
    flex: 1,
    minHeight: 38,
    borderRadius: radius.sm,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
  },
  segmentBtnActive: {
    backgroundColor: c.surface,
  },
  chipWrap: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.xs,
  },
  chip: {
    paddingHorizontal: space.sm,
    paddingVertical: 7,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.surfaceMuted,
  },
  chipActive: {
    borderColor: c.primary,
    backgroundColor: c.primarySoft,
  },
  priorityTile: {
    flexBasis: "48%",
    flexGrow: 1,
    paddingHorizontal: space.sm,
    paddingVertical: space.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.surfaceMuted,
    gap: 2,
  },
  previewBox: {
    borderRadius: radius.md,
    padding: space.md,
    backgroundColor: c.surfaceMuted,
    borderWidth: 1,
    borderColor: c.border,
    gap: space.sm,
  },
  warningBox: {
    borderRadius: radius.sm,
    paddingHorizontal: space.sm,
    paddingVertical: space.xs,
    backgroundColor: c.warningBg,
  },
  dbStatsBox: {
    borderRadius: radius.md,
    padding: space.md,
    backgroundColor: c.surfaceMuted,
    borderWidth: 1,
    borderColor: c.border,
    gap: space.xs,
  },
  dbStatsGrid: {
    flexDirection: "row",
    gap: space.md,
  },
  dbStatCol: {
    flex: 1,
    gap: 2,
  },
  csvNoticeBox: {
    borderRadius: radius.sm,
    paddingHorizontal: space.sm,
    paddingVertical: space.xs,
    borderWidth: 1,
  },
  csvNoticeSuccess: {
    backgroundColor: c.primarySoft,
    borderColor: c.primary,
  },
  csvNoticeError: {
    backgroundColor: c.dangerBg,
    borderColor: c.danger,
  },
  csvDivider: {
    height: 1,
    backgroundColor: c.border,
  },
  pasteInput: {
    minHeight: 140,
    maxHeight: 240,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: c.borderStrong,
    backgroundColor: c.surfaceMuted,
    padding: space.md,
    color: c.text,
    fontSize: 13,
    textAlignVertical: "top",
  },
  importSheetBody: {
    position: "relative",
  },
  importOverlay: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: c.overlay,
    alignItems: "center",
    justifyContent: "center",
    padding: space.xl,
  },
  importOverlayCard: {
    width: "100%",
    maxWidth: 320,
    backgroundColor: c.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: c.border,
    padding: space.xl,
    alignItems: "center",
    gap: space.md,
  },
  importProgressTrack: {
    width: "100%",
    height: 8,
    borderRadius: radius.pill,
    backgroundColor: c.surfaceMuted,
    overflow: "hidden",
  },
  importProgressFill: {
    height: "100%",
    borderRadius: radius.pill,
    backgroundColor: c.primary,
  },
}));

function formatDbTimestamp(iso: string | null): string {
  if (!iso) return "Bundled";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("en-GB", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function dbSourceLabel(source: FoodDatabaseStatus["source"]): string {
  switch (source) {
    case "device-sqlite":
      return "On-Device SQLite (Offline PL)";
    case "bff-sqlite":
      return "SQLite BFF (PL)";
    case "online-off":
      return "Open Food Facts PL (Online)";
    case "staples-only":
      return "Bundled PL Staples Only";
  }
}

function resolveAppVersionLabel(): string {
  const version = Constants.expoConfig?.version ?? "1.0.0";
  const extraBuild = (Constants.expoConfig?.extra as { build?: unknown } | undefined)?.build;
  const buildNum =
    typeof extraBuild === "number" || typeof extraBuild === "string"
      ? String(extraBuild)
      : Constants.expoConfig?.android?.versionCode
        ? String(Constants.expoConfig.android.versionCode)
        : (Constants.expoConfig?.ios?.buildNumber ?? "1");
  return `v${version} · Build ${buildNum}`;
}

const GOAL_PRIORITIES: readonly GoalPriority[] = ["high-protein", "balanced", "low-carb", "high-carb"];
const ACTIVITY_LEVELS: readonly ActivityLevel[] = ["sedentary", "light", "moderate", "active"];
const HORIZON_PRESETS = [
  { label: "+4 wks", days: 28 },
  { label: "+8 wks", days: 56 },
  { label: "+12 wks", days: 84 },
  { label: "+16 wks", days: 112 },
  { label: "+6 mo", days: 180 },
] as const;

function GoalPlannerCard({
  goalPlan,
  latestWeightKg,
  latestWeightSource,
  onApply,
}: {
  goalPlan?: GoalPlan;
  latestWeightKg?: number | null;
  latestWeightSource?: "health-connect" | "manual" | null;
  onApply: (plan: GoalPlan) => void;
}) {
  const st = useSt();
  const todayKey = toDateKey(new Date());
  const defaultTargetDate = shiftDateKey(todayKey, 84);

  const [currentWeightText, setCurrentWeightText] = useState(goalPlan ? String(goalPlan.currentWeightKg) : "80");
  const [targetWeightText, setTargetWeightText] = useState(goalPlan ? String(goalPlan.targetWeightKg) : "75");
  const [targetDateText, setTargetDateText] = useState<string>(goalPlan?.targetDate ?? defaultTargetDate);
  const [priority, setPriority] = useState<GoalPriority>(goalPlan?.priority ?? "high-protein");
  const [activityLevel, setActivityLevel] = useState<ActivityLevel>(goalPlan?.activityLevel ?? "moderate");
  const [appliedNotice, setAppliedNotice] = useState(false);
  const noticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const planSyncSig = goalPlan
    ? `${goalPlan.currentWeightKg}|${goalPlan.targetWeightKg}|${goalPlan.targetDate}|${goalPlan.priority}|${goalPlan.activityLevel}`
    : "none";
  const [prevPlanSyncSig, setPrevPlanSyncSig] = useState(planSyncSig);
  if (planSyncSig !== prevPlanSyncSig) {
    setPrevPlanSyncSig(planSyncSig);
    if (goalPlan) {
      setCurrentWeightText(String(goalPlan.currentWeightKg));
      setTargetWeightText(String(goalPlan.targetWeightKg));
      setTargetDateText(goalPlan.targetDate);
      setPriority(goalPlan.priority);
      setActivityLevel(goalPlan.activityLevel);
    }
  }

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
    };
  }, []);

  const parsedCurrent = Number(currentWeightText.replace(",", "."));
  const parsedTarget = Number(targetWeightText.replace(",", "."));
  const trimmedTargetDate = targetDateText.trim();
  const dateValid =
    DateKeySchema.safeParse(trimmedTargetDate).success &&
    toDateKey(parseDateKey(trimmedTargetDate as DateKey)) === trimmedTargetDate;
  const inputsValid =
    Number.isFinite(parsedCurrent) &&
    parsedCurrent >= 30 &&
    parsedCurrent <= 300 &&
    Number.isFinite(parsedTarget) &&
    parsedTarget >= 30 &&
    parsedTarget <= 300 &&
    dateValid;

  const previewPlan = useMemo(() => {
    if (!inputsValid) return null;
    return computeGoalPlan({
      currentWeightKg: parsedCurrent,
      targetWeightKg: parsedTarget,
      targetDate: trimmedTargetDate as DateKey,
      todayKey,
      priority,
      activityLevel,
    });
  }, [inputsValid, parsedCurrent, parsedTarget, trimmedTargetDate, todayKey, priority, activityLevel]);

  const daysUntilTarget = previewPlan ? daysBetweenDateKeys(todayKey, previewPlan.targetDate) : 0;

  const handleApply = () => {
    if (!previewPlan) return;
    onApply(previewPlan);
    setAppliedNotice(true);
    if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = setTimeout(() => setAppliedNotice(false), 2000);
  };

  return (
    <Card style={st.sectionCard}>
      <View style={st.rowBetween}>
        <View style={{ flex: 1 }}>
          <Heading level={3}>Weight & Calorie Goal Planner</Heading>
          <Text variant="small" color="textMuted">
            Set current & target weight, target date, and macro priority to plan your daily calories.
          </Text>
        </View>
        {appliedNotice ? <Badge label="Applied" tone="success" /> : null}
      </View>

      <View style={{ flexDirection: "row", gap: space.sm }}>
        <TextField
          label="Current Weight"
          value={currentWeightText}
          onChangeText={setCurrentWeightText}
          keyboardType="decimal-pad"
          placeholder="80"
          suffix="kg"
          style={{ flex: 1 }}
        />
        <TextField
          label="Target Weight"
          value={targetWeightText}
          onChangeText={setTargetWeightText}
          keyboardType="decimal-pad"
          placeholder="75"
          suffix="kg"
          style={{ flex: 1 }}
        />
      </View>

      {latestWeightKg != null ? (
        <View style={st.chipWrap}>
          <Tappable
            label={`Use latest weight ${latestWeightKg.toFixed(1)} kg`}
            onPress={() => setCurrentWeightText(latestWeightKg.toFixed(1))}
            style={[st.chip, st.chipActive]}
          >
            <Text variant="caption" color="primary" tabular>
              Use {latestWeightKg.toFixed(1)} kg (
              {latestWeightSource === "health-connect" ? "Health Connect" : "Latest log"})
            </Text>
          </Tappable>
        </View>
      ) : null}

      <View style={{ gap: space.xs }}>
        <TextField
          label="Target Date (YYYY-MM-DD)"
          value={targetDateText}
          onChangeText={setTargetDateText}
          placeholder={defaultTargetDate}
        />
        {!dateValid ? (
          <Text variant="caption" color="danger">
            Use YYYY-MM-DD format (e.g. 2027-03-20)
          </Text>
        ) : null}
        <View style={st.chipWrap}>
          {HORIZON_PRESETS.map((preset) => {
            const presetDate = shiftDateKey(todayKey, preset.days);
            const active = targetDateText.trim() === presetDate;
            return (
              <Tappable
                key={preset.label}
                label={`Set target date to ${preset.label}`}
                selected={active}
                onPress={() => setTargetDateText(presetDate)}
                style={[st.chip, active ? st.chipActive : null]}
              >
                <Text variant="caption" color={active ? "primary" : "textBody"}>
                  {preset.label}
                </Text>
              </Tappable>
            );
          })}
        </View>
      </View>

      <View style={{ gap: space.xs }}>
        <Text variant="label">Macro Priority</Text>
        <View style={st.chipWrap}>
          {GOAL_PRIORITIES.map((id) => {
            const meta = GOAL_PRIORITY_META[id];
            const active = priority === id;
            return (
              <Tappable
                key={id}
                label={`Macro priority ${meta.label}`}
                selected={active}
                onPress={() => setPriority(id)}
                style={[st.priorityTile, active ? st.chipActive : null]}
              >
                <Text variant="smallStrong" color={active ? "primary" : "text"}>
                  {meta.label}
                </Text>
                <Text variant="caption" color="textMuted" numberOfLines={2}>
                  {meta.description}
                </Text>
              </Tappable>
            );
          })}
        </View>
      </View>

      <View style={{ gap: space.xs }}>
        <Text variant="label">Activity Level</Text>
        <View style={st.segmented}>
          {ACTIVITY_LEVELS.map((lvl) => {
            const active = activityLevel === lvl;
            return (
              <Tappable
                key={lvl}
                label={`Activity level ${ACTIVITY_LEVEL_META[lvl].label}`}
                selected={active}
                onPress={() => setActivityLevel(lvl)}
                style={[st.segmentBtn, active ? st.segmentBtnActive : null]}
              >
                <Text variant="caption" color={active ? "primary" : "textMuted"}>
                  {ACTIVITY_LEVEL_META[lvl].label}
                </Text>
              </Tappable>
            );
          })}
        </View>
      </View>

      {previewPlan ? (
        <View style={st.previewBox}>
          <View style={st.rowBetween}>
            <View style={{ gap: 2 }}>
              <Text variant="caption" color="textMuted">
                PLANNED DAILY CALORIE GOAL
              </Text>
              <Text variant="metric" color="primary" tabular>
                {formatKcal(previewPlan.plannedTargets.kcal)} kcal / day
              </Text>
            </View>
            <Badge
              label={goalDirectionLabel(previewPlan)}
              tone={previewPlan.dailyDeltaKcal < 0 ? "primary" : previewPlan.dailyDeltaKcal > 0 ? "success" : "neutral"}
            />
          </View>

          <Text variant="small" color="textMuted" tabular>
            {previewPlan.dailyDeltaKcal >= 0 ? "+" : ""}
            {formatKcal(previewPlan.dailyDeltaKcal)} kcal/day vs ~{formatKcal(previewPlan.estimatedMaintenanceKcal)}{" "}
            maint. · {previewPlan.weeklyRateKg >= 0 ? "+" : ""}
            {previewPlan.weeklyRateKg.toFixed(2)} kg/wk
            {daysUntilTarget > 0 ? ` · ${daysUntilTarget} days` : ""}
          </Text>

          <View style={st.chipWrap}>
            <Badge label={`Protein ${previewPlan.plannedTargets.protein}g`} tone="protein" />
            <Badge label={`Fat ${previewPlan.plannedTargets.fat}g`} tone="fat" />
            <Badge label={`Carbs ${previewPlan.plannedTargets.carbs}g`} tone="carbs" />
          </View>

          {previewPlan.safetyNote ? (
            <View style={st.warningBox}>
              <Text variant="caption" color="warning">
                {previewPlan.safetyNote}
              </Text>
            </View>
          ) : null}

          <Button title="Plan & Apply Daily Calorie Goal" icon="check" fullWidth onPress={handleApply} />
        </View>
      ) : (
        <Text variant="small" color="danger">
          Enter valid weights (30–300 kg) and target date (YYYY-MM-DD) to compute your plan.
        </Text>
      )}
    </Card>
  );
}

function TargetsCard({ targets, onSave }: { targets: DailyTargets; onSave: (next: DailyTargets) => void }) {
  const st = useSt();
  const [kcalText, setKcalText] = useState(String(targets.kcal));
  const [proteinText, setProteinText] = useState(String(targets.protein));
  const [fatText, setFatText] = useState(String(targets.fat));
  const [carbsText, setCarbsText] = useState(String(targets.carbs));
  const [savedNotice, setSavedNotice] = useState(false);
  const noticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const targetsSig = `${targets.kcal}-${targets.protein}-${targets.fat}-${targets.carbs}`;
  const [prevTargetsSig, setPrevTargetsSig] = useState(targetsSig);
  if (targetsSig !== prevTargetsSig) {
    setPrevTargetsSig(targetsSig);
    setKcalText(String(targets.kcal));
    setProteinText(String(targets.protein));
    setFatText(String(targets.fat));
    setCarbsText(String(targets.carbs));
  }

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
    };
  }, []);

  const parseField = (raw: string, fallback = 0) => {
    const n = Number(raw.trim().replace(",", "."));
    return Number.isFinite(n) ? n : fallback;
  };

  const estimatedFromMacros = kcalFromMacros(
    Math.max(0, parseField(proteinText)),
    Math.max(0, parseField(fatText)),
    Math.max(0, parseField(carbsText)),
  );

  const handleSaveTargets = () => {
    const kcal = Math.max(500, Math.min(10000, Math.round(parseField(kcalText, targets.kcal) || targets.kcal)));
    const protein = Math.max(0, Math.min(600, Math.round(parseField(proteinText))));
    const fat = Math.max(0, Math.min(400, Math.round(parseField(fatText))));
    const carbs = Math.max(0, Math.min(1200, Math.round(parseField(carbsText))));
    setKcalText(String(kcal));
    setProteinText(String(protein));
    setFatText(String(fat));
    setCarbsText(String(carbs));
    onSave({ kcal, protein, fat, carbs });
    setSavedNotice(true);
    if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = setTimeout(() => setSavedNotice(false), 1800);
  };

  return (
    <Card style={st.sectionCard}>
      <View style={st.rowBetween}>
        <Heading level={3}>Daily Macro Targets</Heading>
        {savedNotice ? <Badge label="Saved" tone="success" /> : null}
      </View>

      <TextField
        label="Daily Calories (kcal)"
        value={kcalText}
        onChangeText={setKcalText}
        keyboardType="numeric"
        suffix="kcal"
      />

      <View style={{ flexDirection: "row", gap: space.sm }}>
        <TextField
          label="Protein (g)"
          value={proteinText}
          onChangeText={setProteinText}
          keyboardType="numeric"
          style={{ flex: 1 }}
        />
        <TextField
          label="Fat (g)"
          value={fatText}
          onChangeText={setFatText}
          keyboardType="numeric"
          style={{ flex: 1 }}
        />
        <TextField
          label="Carbs (g)"
          value={carbsText}
          onChangeText={setCarbsText}
          keyboardType="numeric"
          style={{ flex: 1 }}
        />
      </View>

      <View style={st.rowBetween}>
        <Tappable
          label="Sync calories from protein, fat and carbs"
          onPress={() => setKcalText(String(estimatedFromMacros))}
        >
          <Text variant="smallStrong" color="primary" tabular>
            Macros = {formatKcal(estimatedFromMacros)} kcal (sync)
          </Text>
        </Tappable>
        <Button title="Save Targets" icon="check" size="sm" onPress={handleSaveTargets} />
      </View>
    </Card>
  );
}

function ImportExportCsvCard({ entries }: { entries: readonly FoodEntry[] }) {
  const st = useSt();
  const c = useColors();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [pendingImport, setPendingImport] = useState<{
    fileName: string;
    parsed: MacroFactorCsvParseResult;
    overlappingDays: number;
    existingDays: number;
  } | null>(null);
  const [importState, setImportState] = useState<{
    mode: CsvImportClearMode;
    progress: CsvImportProgress;
  } | null>(null);
  const importingRef = useRef(false);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState("");
  const [webExport, setWebExport] = useState<{
    filename: string;
    csv: string;
    rowCount: number;
    dayCount: number;
    rangeLabel: string;
  } | null>(null);
  const [webExportError, setWebExportError] = useState<string | null>(null);
  const [webActionBusy, setWebActionBusy] = useState(false);

  const openParsedImport = (fileName: string, content: string) => {
    const parsed = parseMacroFactorCsv(content);
    if (parsed.error || parsed.rows.length === 0) {
      setNotice({ tone: "error", text: parsed.error ?? "No valid rows found in CSV file." });
      return;
    }
    const existingDateSet = new Set(entries.map((e) => e.date));
    let overlappingDays = 0;
    for (const date of parsed.dates) {
      if (existingDateSet.has(date)) overlappingDays += 1;
    }
    setNotice(null);
    setPendingImport({
      fileName,
      parsed,
      overlappingDays,
      existingDays: existingDateSet.size,
    });
  };

  const handleExport = async (range: CsvExportRange) => {
    setBusy(true);
    setNotice(null);
    try {
      const todayKey = toDateKey(new Date());
      const exported = exportEntriesToMacroFactorCsv(entries, range, todayKey);
      const rangeLabel = range === "7d" ? "last 7 days" : range === "30d" ? "last 30 days" : "all time";
      if (exported.rowCount === 0) {
        setNotice({ tone: "error", text: `No logged entries in ${rangeLabel} to export.` });
        return;
      }
      const filename = `Diana-${range}-${todayKey}.csv`;
      if (Platform.OS === "web") {
        setWebExportError(null);
        setWebExport({
          filename,
          csv: exported.csv,
          rowCount: exported.rowCount,
          dayCount: exported.dayCount,
          rangeLabel,
        });
        return;
      }
      const result = await exportCsvFile(filename, exported.csv);
      if (result.ok) {
        setNotice({
          tone: "success",
          text: `Exported ${formatKcal(exported.rowCount)} entries (${rangeLabel}) to ${filename}.`,
        });
      } else if (!result.cancelled) {
        setNotice({ tone: "error", text: result.message });
      }
    } finally {
      setBusy(false);
    }
  };

  const handlePickImportNative = async () => {
    if (busy) return;
    setBusy(true);
    setNotice(null);
    try {
      const picked = await pickCsvFileText();
      if (picked.cancelled) return;
      if ("error" in picked) {
        setNotice({ tone: "error", text: picked.error });
        return;
      }
      openParsedImport(picked.fileName, picked.content);
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmImport = async (mode: CsvImportClearMode) => {
    if (!pendingImport || importingRef.current) return;
    importingRef.current = true;
    const total = pendingImport.parsed.rows.length;
    setImportState({
      mode,
      progress: { phase: "preparing", processed: 0, total, fraction: 0 },
    });
    try {
      const summary = await foodLogActions.importCsvRowsAsync(pendingImport.parsed.rows, mode, (progress) => {
        if (mountedRef.current) {
          setImportState({ mode, progress });
        }
      });
      if (!mountedRef.current) return;
      setImportState(null);
      setPendingImport(null);
      const clearedSuffix =
        summary.clearedDays > 0
          ? ` (cleared ${summary.clearedDays} existing ${summary.clearedDays === 1 ? "day" : "days"})`
          : " (kept existing logs)";
      setNotice({
        tone: "success",
        text: `Imported ${formatKcal(summary.importedCount)} entries across ${summary.importedDays} ${
          summary.importedDays === 1 ? "day" : "days"
        }${clearedSuffix}.`,
      });
    } catch (err: unknown) {
      if (!mountedRef.current) return;
      setImportState(null);
      setPendingImport(null);
      setNotice({
        tone: "error",
        text: err instanceof Error ? err.message : "Could not import CSV entries.",
      });
    } finally {
      importingRef.current = false;
    }
  };

  const handleParsePastedCsv = () => {
    const trimmed = pasteText.trim();
    if (!trimmed) {
      setNotice({ tone: "error", text: "Paste CSV content first." });
      return;
    }
    setPasteOpen(false);
    setPasteText("");
    openParsedImport("pasted.csv", trimmed);
  };

  const handleWebShare = async () => {
    if (!webExport || webActionBusy) return;
    setWebActionBusy(true);
    setWebExportError(null);
    try {
      const res = await shareCsvFileWeb(webExport.filename, webExport.csv);
      if (res.ok) {
        setWebExport(null);
        setNotice({
          tone: "success",
          text: `Shared ${formatKcal(webExport.rowCount)} entries (${webExport.rangeLabel}).`,
        });
      } else if (!res.cancelled) {
        setWebExportError(res.message);
      }
    } finally {
      setWebActionBusy(false);
    }
  };

  const handleWebCopy = async () => {
    if (!webExport || webActionBusy) return;
    setWebActionBusy(true);
    setWebExportError(null);
    try {
      const copied = await copyTextToClipboard(webExport.csv);
      if (copied) {
        setWebExport(null);
        setNotice({
          tone: "success",
          text: `Copied ${formatKcal(webExport.rowCount)} CSV rows (${webExport.rangeLabel}) to clipboard.`,
        });
      } else {
        setWebExportError("Could not copy CSV to clipboard.");
      }
    } finally {
      setWebActionBusy(false);
    }
  };

  return (
    <>
      <Card style={st.sectionCard}>
        <View style={st.rowBetween}>
          <Heading level={3}>Import & Export</Heading>
          <Badge label="MacroFactor CSV" tone="neutral" />
        </View>

        <View style={{ gap: space.xs }}>
          <Text variant="bodyStrong">Export CSV</Text>
          <Text variant="small" color="textMuted">
            Exports eaten food log entries in MacroFactor CSV format.
          </Text>
          <View style={{ flexDirection: "row", gap: space.sm, marginTop: space.xs }}>
            <Button
              title="7d"
              icon="download"
              variant="outline"
              size="sm"
              disabled={busy}
              style={{ flex: 1 }}
              onPress={() => void handleExport("7d")}
            />
            <Button
              title="30d"
              icon="download"
              variant="outline"
              size="sm"
              disabled={busy}
              style={{ flex: 1 }}
              onPress={() => void handleExport("30d")}
            />
            <Button
              title="All Time"
              icon="download"
              variant="outline"
              size="sm"
              disabled={busy}
              style={{ flex: 1 }}
              onPress={() => void handleExport("all")}
            />
          </View>
        </View>

        <View style={st.csvDivider} />

        <View style={{ gap: space.xs }}>
          <Text variant="bodyStrong">Import CSV</Text>
          <Text variant="small" color="textMuted">
            Import a MacroFactor or Diana CSV file. You will be asked whether to clear existing days before importing.
          </Text>
          <View style={{ flexDirection: "row", gap: space.sm, marginTop: space.xs }}>
            <CsvFileImportButton
              title="Import CSV File"
              disabled={busy}
              loading={busy}
              style={{ flex: 1 }}
              onPressNative={() => void handlePickImportNative()}
              onWebFileLoaded={(fileName, content) => openParsedImport(fileName, content)}
              onWebFileError={(msg) => setNotice({ tone: "error", text: msg })}
            />
            <Button
              title="Paste CSV"
              variant="outline"
              size="sm"
              disabled={busy}
              onPress={() => {
                setNotice(null);
                setPasteOpen(true);
              }}
            />
          </View>
        </View>

        {notice ? (
          <View style={[st.csvNoticeBox, notice.tone === "success" ? st.csvNoticeSuccess : st.csvNoticeError]}>
            <Text variant="caption" color={notice.tone === "success" ? "primary" : "danger"}>
              {notice.text}
            </Text>
          </View>
        ) : null}
      </Card>

      <Sheet
        visible={webExport !== null}
        title="Export Ready"
        subtitle={webExport?.filename}
        onClose={() => {
          setWebExport(null);
          setWebExportError(null);
        }}
      >
        {webExport ? (
          <ScrollView contentContainerStyle={{ padding: space.lg, gap: space.md }}>
            <View style={st.dbStatsBox}>
              <Text variant="bodyStrong" tabular>
                {formatKcal(webExport.rowCount)} entries across {webExport.dayCount}{" "}
                {webExport.dayCount === 1 ? "day" : "days"} ({webExport.rangeLabel})
              </Text>
              <Text variant="small" color="textMuted">
                Tap Download, Share, or Copy CSV below to save your export.
              </Text>
            </View>

            {webExportError ? (
              <View style={[st.csvNoticeBox, st.csvNoticeError]}>
                <Text variant="caption" color="danger">
                  {webExportError}
                </Text>
              </View>
            ) : null}

            <View style={{ gap: space.sm }}>
              <WebCsvDownloadLink
                filename={webExport.filename}
                csvContent={webExport.csv}
                onDownloaded={() => {
                  const { rowCount, rangeLabel, filename } = webExport;
                  setWebExport(null);
                  setNotice({
                    tone: "success",
                    text: `Exported ${formatKcal(rowCount)} entries (${rangeLabel}) to ${filename}.`,
                  });
                }}
              />
              <Button
                title="Share CSV"
                icon="upload"
                variant="secondary"
                disabled={webActionBusy}
                fullWidth
                onPress={() => void handleWebShare()}
              />
              <Button
                title="Copy CSV to Clipboard"
                icon="copy"
                variant="outline"
                disabled={webActionBusy}
                fullWidth
                onPress={() => void handleWebCopy()}
              />
              <Button title="Done" variant="ghost" fullWidth onPress={() => setWebExport(null)} />
            </View>
          </ScrollView>
        ) : null}
      </Sheet>

      <Sheet
        visible={pasteOpen}
        title="Paste CSV"
        subtitle="MacroFactor or Diana CSV format"
        onClose={() => setPasteOpen(false)}
      >
        <ScrollView contentContainerStyle={{ padding: space.lg, gap: space.md }} keyboardShouldPersistTaps="handled">
          <Text variant="small" color="textMuted">
            Paste the contents of a MacroFactor or Diana CSV export below (including the header row).
          </Text>
          <TextInput
            value={pasteText}
            onChangeText={setPasteText}
            multiline
            placeholder={'"Date","Time","Food Name","Serving Size","Serving Qty",...'}
            placeholderTextColor={c.textSubtle}
            style={st.pasteInput}
            autoCapitalize="none"
            autoCorrect={false}
          />
          <View style={{ flexDirection: "row", gap: space.sm }}>
            <Button
              title="Cancel"
              variant="ghost"
              style={{ flex: 1 }}
              onPress={() => {
                setPasteOpen(false);
                setPasteText("");
              }}
            />
            <Button
              title="Continue"
              icon="check"
              style={{ flex: 1 }}
              disabled={pasteText.trim().length === 0}
              onPress={handleParsePastedCsv}
            />
          </View>
        </ScrollView>
      </Sheet>

      <Sheet
        visible={pendingImport !== null}
        title="Import CSV"
        subtitle={pendingImport?.fileName}
        dismissible={importState === null}
        onClose={() => {
          if (!importState) setPendingImport(null);
        }}
      >
        {pendingImport ? (
          <View style={st.importSheetBody}>
            <ScrollView contentContainerStyle={{ padding: space.lg, gap: space.md }}>
              <View style={st.dbStatsBox}>
                <Text variant="bodyStrong" tabular>
                  {formatKcal(pendingImport.parsed.rows.length)} entries across {pendingImport.parsed.dates.length}{" "}
                  {pendingImport.parsed.dates.length === 1 ? "day" : "days"}
                </Text>
                {pendingImport.parsed.minDate && pendingImport.parsed.maxDate ? (
                  <Text variant="small" color="textMuted" tabular>
                    Date range: {pendingImport.parsed.minDate} → {pendingImport.parsed.maxDate}
                  </Text>
                ) : null}
                {pendingImport.parsed.skippedRows > 0 ? (
                  <Text variant="caption" color="warning">
                    {pendingImport.parsed.skippedRows} malformed{" "}
                    {pendingImport.parsed.skippedRows === 1 ? "row" : "rows"} skipped.
                  </Text>
                ) : null}
                {pendingImport.overlappingDays > 0 ? (
                  <Text variant="small" color="warning">
                    {pendingImport.overlappingDays} of those {pendingImport.overlappingDays === 1 ? "day" : "days"}{" "}
                    already have logged entries in Diana.
                  </Text>
                ) : pendingImport.existingDays > 0 ? (
                  <Text variant="small" color="textMuted">
                    You currently have {pendingImport.existingDays} other logged{" "}
                    {pendingImport.existingDays === 1 ? "day" : "days"} outside this CSV range.
                  </Text>
                ) : (
                  <Text variant="small" color="textMuted">
                    Your food log is currently empty.
                  </Text>
                )}
              </View>

              <View style={{ gap: space.xs }}>
                <Text variant="bodyStrong">Clear days before import?</Text>
                <Text variant="small" color="textMuted">
                  Choose whether to replace existing entries on imported days, merge alongside them, or clear your
                  entire log first.
                </Text>
              </View>

              <View style={{ gap: space.sm }}>
                <Button
                  title={
                    pendingImport.overlappingDays > 0
                      ? `Clear ${pendingImport.overlappingDays} overlapping ${
                          pendingImport.overlappingDays === 1 ? "day" : "days"
                        } & import`
                      : "Replace imported days & import"
                  }
                  icon="check"
                  fullWidth
                  disabled={importState !== null}
                  loading={importState?.mode === "clear-imported-days"}
                  onPress={() => void handleConfirmImport("clear-imported-days")}
                />
                <Button
                  title="Keep existing days & merge"
                  variant="secondary"
                  fullWidth
                  disabled={importState !== null}
                  loading={importState?.mode === "merge"}
                  onPress={() => void handleConfirmImport("merge")}
                />
                {pendingImport.existingDays > 0 ? (
                  <Button
                    title={`Clear all ${pendingImport.existingDays} existing ${
                      pendingImport.existingDays === 1 ? "day" : "days"
                    } & import`}
                    variant="danger"
                    fullWidth
                    disabled={importState !== null}
                    loading={importState?.mode === "clear-all"}
                    onPress={() => void handleConfirmImport("clear-all")}
                  />
                ) : null}
                <Button
                  title="Cancel"
                  variant="ghost"
                  fullWidth
                  disabled={importState !== null}
                  onPress={() => setPendingImport(null)}
                />
              </View>
            </ScrollView>

            {importState ? (
              <View
                testID="diana-csv-import-overlay"
                accessible
                accessibilityLiveRegion="polite"
                style={st.importOverlay}
              >
                <View style={st.importOverlayCard}>
                  <ActivityIndicator size="large" color={c.primary} />
                  <Text variant="bodyStrong">
                    {importState.progress.phase === "preparing"
                      ? "Preparing import…"
                      : importState.progress.phase === "saving"
                        ? "Saving food log…"
                        : "Importing entries…"}
                  </Text>
                  <View style={st.importProgressTrack}>
                    <View
                      style={[
                        st.importProgressFill,
                        {
                          width: `${Math.max(4, Math.min(100, Math.round(importState.progress.fraction * 100)))}%`,
                        },
                      ]}
                    />
                  </View>
                  <Text variant="small" color="textMuted" tabular>
                    {formatKcal(importState.progress.processed)} / {formatKcal(importState.progress.total)} entries ·{" "}
                    {Math.min(100, Math.round(importState.progress.fraction * 100))}%
                  </Text>
                  <Text variant="caption" color="textSubtle">
                    Keep Diana open until import finishes.
                  </Text>
                </View>
              </View>
            ) : null}
          </View>
        ) : null}
      </Sheet>
    </>
  );
}

export function SettingsScreen() {
  const st = useSt();
  const c = useColors();
  const { state } = useFoodLog();
  const { pref } = useAppearance();
  const versionLabel = resolveAppVersionLabel();
  const weightTrend = useMemo(() => computeWeightTrend(state.weightEntries), [state.weightEntries]);

  const [dbStatus, setDbStatus] = useState<FoodDatabaseStatus | null>(null);
  const [dbRefreshing, setDbRefreshing] = useState(false);
  const [liveActivityNotice, setLiveActivityNotice] = useState<string | null>(null);
  const [liveActivityBusy, setLiveActivityBusy] = useState(false);
  const dbReqSeqRef = useRef(0);
  const dbRefreshSeqRef = useRef(0);

  const handleToggleLiveActivity = async (nextValue: boolean) => {
    setLiveActivityBusy(true);
    setLiveActivityNotice(null);
    try {
      if (nextValue && Platform.OS === "android" && typeof Platform.Version === "number" && Platform.Version >= 33) {
        const res = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS);
        if (res !== PermissionsAndroid.RESULTS.GRANTED) {
          setLiveActivityNotice("Notification permission is required to show the Lock Screen live card.");
          return;
        }
      }
      const ok = await foodLogActions.setLiveActivityEnabled(nextValue);
      if (nextValue && !ok) {
        setLiveActivityNotice(
          Platform.OS === "ios"
            ? "Enable Live Activities for Diana in iOS Settings (requires iOS 16.2+ on a physical or native build)."
            : "Could not start Lock Screen live card. Check that notifications are enabled for Diana.",
        );
      }
    } catch {
      setLiveActivityNotice("Could not update Lock Screen live activity. Check notification permissions in Settings.");
    } finally {
      setLiveActivityBusy(false);
    }
  };

  const handleRefreshFoodDb = async () => {
    const seq = ++dbReqSeqRef.current;
    const refreshSeq = ++dbRefreshSeqRef.current;
    setDbRefreshing(true);
    try {
      const next = await getPolishFoodDatabaseStats({
        forceRefresh: true,
        onlineEnabled: state.onlineFoodDbEnabled,
      });
      if (dbReqSeqRef.current === seq) {
        setDbStatus(next);
      }
    } finally {
      if (dbRefreshSeqRef.current === refreshSeq) {
        setDbRefreshing(false);
      }
    }
  };

  useEffect(() => {
    const seq = ++dbReqSeqRef.current;
    void getPolishFoodDatabaseStats({
      forceRefresh: false,
      onlineEnabled: state.onlineFoodDbEnabled,
    }).then((next) => {
      if (dbReqSeqRef.current === seq) setDbStatus(next);
    });
    return () => {
      dbReqSeqRef.current += 1;
      dbRefreshSeqRef.current += 1;
      setDbRefreshing(false);
    };
  }, [state.onlineFoodDbEnabled]);

  const totalDbCount = (dbStatus?.productCount ?? 0) + POLISH_FOOD_STAPLES.length + state.customFoods.length;
  const catalogCountLabel = dbStatus
    ? dbStatus.productCount > 0
      ? `${formatKcal(dbStatus.productCount)}${dbStatus.isCountExact ? "" : "+"}`
      : "0"
    : "…";

  return (
    <Screen>
      <View style={[st.header, st.rowBetween]}>
        <Heading level={1}>More & Settings</Heading>
        <Badge label={versionLabel} tone="neutral" />
      </View>

      <ScrollView contentContainerStyle={st.content}>
        <HealthConnectCard
          weightEntries={state.weightEntries}
          healthConnectEnabled={state.healthConnectEnabled}
          lastSyncedAt={state.healthConnectLastSyncedAt}
          hasGoalPlan={Boolean(state.goalPlan)}
        />

        <SyncStatusCard />

        <GoalPlannerCard
          goalPlan={state.goalPlan}
          latestWeightKg={weightTrend.latestTrendKg ?? weightTrend.latestScaleKg}
          latestWeightSource={weightTrend.latestEntry?.source ?? null}
          onApply={(plan) => foodLogActions.applyGoalPlan(plan)}
        />

        <TargetsCard targets={state.targets} onSave={(next) => foodLogActions.updateTargets(next)} />

        <Card style={st.sectionCard}>
          <Heading level={3}>Appearance</Heading>
          <View style={st.segmented}>
            {(
              [
                { id: "system", label: "System", icon: "phone" },
                { id: "light", label: "Light", icon: "sun" },
                { id: "dark", label: "Dark", icon: "moon" },
              ] as const satisfies readonly { id: AppearancePref; label: string; icon: "phone" | "sun" | "moon" }[]
            ).map((opt) => {
              const active = pref === opt.id;
              return (
                <Tappable
                  key={opt.id}
                  label={`Switch appearance to ${opt.label}`}
                  selected={active}
                  onPress={() => void setAppearance(opt.id)}
                  style={[st.segmentBtn, active ? st.segmentBtnActive : null]}
                >
                  <Icon name={opt.icon} size={16} color={active ? "primary" : "textMuted"} />
                  <Text variant="smallStrong" color={active ? "primary" : "textMuted"}>
                    {opt.label}
                  </Text>
                </Tappable>
              );
            })}
          </View>

          <View style={st.rowBetween}>
            <View style={{ flex: 1 }}>
              <Text variant="bodyStrong">Show all 24 timeline hours</Text>
              <Text variant="small" color="textMuted">
                When off, timeline focuses on 06:00–23:00 (hours with entries always show).
              </Text>
            </View>
            <Switch
              value={state.showAllHours}
              onValueChange={(value) => foodLogActions.updateTimelinePrefs({ showAllHours: value })}
              trackColor={{ false: c.borderStrong, true: c.primary }}
            />
          </View>

          {Platform.OS !== "web" ? (
            <>
              <View style={st.csvDivider} />
              <View style={st.rowBetween}>
                <View style={{ flex: 1 }}>
                  <Text variant="bodyStrong">Lock Screen Live Activity</Text>
                  <Text variant="small" color="textMuted">
                    {Platform.OS === "ios"
                      ? "Show today's calories and P/F/C macros live on your Lock Screen and Dynamic Island."
                      : "Pin today's calories and P/F/C macros live on your Lock Screen and notification shade."}
                  </Text>
                </View>
                <Switch
                  value={state.liveActivityEnabled}
                  disabled={liveActivityBusy}
                  onValueChange={(value) => void handleToggleLiveActivity(value)}
                  trackColor={{ false: c.borderStrong, true: c.primary }}
                />
              </View>
              {liveActivityNotice ? (
                <View style={st.warningBox}>
                  <Text variant="caption" color="warning">
                    {liveActivityNotice}
                  </Text>
                </View>
              ) : null}
            </>
          ) : null}
        </Card>

        <Card style={st.sectionCard}>
          <View style={st.rowBetween}>
            <Heading level={3}>Polish Food Database</Heading>
            <Badge
              label={dbStatus ? `${formatKcal(totalDbCount)}${dbStatus.isCountExact ? "" : "+"} foods` : "Checking…"}
              tone={dbStatus?.onlineReachable ? "primary" : "neutral"}
            />
          </View>

          <View style={st.dbStatsBox}>
            <View style={st.dbStatsGrid}>
              <View style={st.dbStatCol}>
                <Text variant="caption" color="textMuted">
                  POLISH CATALOG
                </Text>
                <Text variant="bodyStrong" tabular>
                  {catalogCountLabel} products
                </Text>
                <Text variant="caption" color="textSubtle">
                  {dbStatus ? dbSourceLabel(dbStatus.source) : "Loading database…"}
                </Text>
              </View>
              <View style={st.dbStatCol}>
                <Text variant="caption" color="textMuted">
                  LAST UPDATED
                </Text>
                <Text variant="bodyStrong" tabular>
                  {dbStatus ? formatDbTimestamp(dbStatus.updatedAt ?? dbStatus.checkedAt) : "Checking…"}
                </Text>
                <Text variant="caption" color="textSubtle">
                  +{POLISH_FOOD_STAPLES.length} PL staples · {state.customFoods.length} custom
                </Text>
              </View>
            </View>

            <Button
              title={dbRefreshing ? "Updating Database…" : "Update Food Database"}
              icon="refresh"
              variant="secondary"
              size="sm"
              loading={dbRefreshing}
              onPress={() => void handleRefreshFoodDb()}
            />
          </View>

          <View style={st.rowBetween}>
            <View style={{ flex: 1 }}>
              <Text variant="bodyStrong">Open Food Facts Poland (online)</Text>
              <Text variant="small" color="textMuted">
                Searches pl.openfoodfacts.org for Polish supermarket products & EAN barcodes.
              </Text>
            </View>
            <Switch
              value={state.onlineFoodDbEnabled}
              onValueChange={(value) => foodLogActions.updateTimelinePrefs({ onlineFoodDbEnabled: value })}
              trackColor={{ false: c.borderStrong, true: c.primary }}
            />
          </View>

          <Text variant="caption" color="textSubtle">
            {dbStatus?.source === "bff-sqlite" ? `BFF API: ${resolveApiBaseUrl()} · ` : ""}
            Recents: {state.recents.length} · Custom foods: {state.customFoods.length}
          </Text>
        </Card>

        <ImportExportCsvCard entries={state.entries} />

        <Card style={st.sectionCard}>
          <Heading level={3}>Data</Heading>
          <View style={{ flexDirection: "row", gap: space.sm }}>
            <Button
              title="Seed Sample PL Days"
              variant="outline"
              size="sm"
              style={{ flex: 1 }}
              onPress={() => foodLogActions.seedSampleDays()}
            />
            <Button
              title="Clear All Logs"
              variant="danger"
              size="sm"
              style={{ flex: 1 }}
              onPress={() => foodLogActions.clearAllLogs()}
            />
          </View>
        </Card>
      </ScrollView>
    </Screen>
  );
}
