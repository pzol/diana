import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Platform, ScrollView, TextInput, View } from "react-native";
import {
  exportEntriesToMacroFactorCsv,
  formatKcal,
  parseMacroFactorCsv,
  toDateKey,
  type CsvExportRange,
  type FoodEntry,
  type MacroFactorCsvParseResult,
} from "@diana/contracts";
import { track } from "@/features/analytics";
import { exportBowelLogCsv } from "@/features/bowel/exportBowelCsv";
import { RecipeCsvSheet } from "@/features/recipes/RecipeCsvSheet";
import { copyTextToClipboard, exportCsvFile, pickCsvFileText, shareCsvFileWeb } from "@/lib/csvFileIO";
import type { CsvImportClearMode, CsvImportProgress } from "@/store/foodLogEngine";
import { foodLogActions, useFoodLog } from "@/store/foodLogStore";
import { Badge, Button, Card, Heading, Sheet, Text, radius, space, themedStyles, useColors } from "@/ui";
import { CsvFileImportButton, WebCsvDownloadLink } from "./CsvActionButtons";

const useSt = themedStyles((c) => ({
  sectionCard: {
    gap: space.md,
  },
  rowBetween: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.md,
  },
  statsBox: {
    borderRadius: radius.md,
    padding: space.md,
    backgroundColor: c.surfaceMuted,
    borderWidth: 1,
    borderColor: c.border,
    gap: space.xs,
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

export function ImportExportCsvCard({ entries }: { entries: readonly FoodEntry[] }) {
  const { state: logState } = useFoodLog();
  const st = useSt();
  const c = useColors();
  const [busy, setBusy] = useState(false);
  const [recipeCsvOpen, setRecipeCsvOpen] = useState(false);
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
    range: CsvExportRange;
    rangeLabel: string;
  } | null>(null);
  const [webExportError, setWebExportError] = useState<string | null>(null);
  const [webActionBusy, setWebActionBusy] = useState(false);

  const openParsedImport = (fileName: string, content: string) => {
    const parsed = parseMacroFactorCsv(content);
    if (parsed.error || parsed.rows.length === 0) {
      track("csv_import", { result: "error" });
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

  const handleExportBowelCsv = async () => {
    setBusy(true);
    setNotice(null);
    try {
      const outcome = await exportBowelLogCsv(logState.bowelEntries, toDateKey(new Date()));
      if (outcome.ok) {
        setNotice({ tone: "success", text: outcome.message });
      } else if (!outcome.cancelled) {
        setNotice({ tone: "error", text: outcome.message });
      }
    } finally {
      setBusy(false);
    }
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
          range,
          rangeLabel,
        });
        return;
      }
      const result = await exportCsvFile(filename, exported.csv);
      if (result.ok) {
        track("csv_export", { range });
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
      track("csv_import", { result: "success" });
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
      track("csv_import", { result: "error" });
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
        track("csv_export", { range: webExport.range });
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
        track("csv_export", { range: webExport.range });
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

        <View style={st.csvDivider} />

        <View style={{ gap: space.xs }}>
          <View style={st.rowBetween}>
            <Text variant="bodyStrong">Recipes CSV</Text>
            <Badge
              label={`${logState.recipes.length} ${logState.recipes.length === 1 ? "recipe" : "recipes"}`}
              tone="neutral"
            />
          </View>
          <Text variant="small" color="textMuted">
            Export your recipe library or import Diana, MacroFactor, or simple Recipe CSVs.
          </Text>
          <View style={{ marginTop: space.xs }}>
            <Button
              title="Import / Export Recipes CSV"
              icon="download"
              variant="outline"
              size="sm"
              disabled={busy}
              fullWidth
              onPress={() => setRecipeCsvOpen(true)}
            />
          </View>
        </View>

        {logState.showBowelTracking ? (
          <>
            <View style={st.csvDivider} />
            <View style={{ gap: space.xs }}>
              <View style={st.rowBetween}>
                <Text variant="bodyStrong">Bowel Log CSV</Text>
                <Badge
                  label={`${logState.bowelEntries.length} ${logState.bowelEntries.length === 1 ? "entry" : "entries"}`}
                  tone="neutral"
                />
              </View>
              <Text variant="small" color="textMuted">
                Export your Bristol Stool Scale history, symptoms, and flags as a CSV report.
              </Text>
              <View style={{ marginTop: space.xs }}>
                <Button
                  title="Export Bowel Log CSV"
                  icon="download"
                  variant="outline"
                  size="sm"
                  disabled={busy || logState.bowelEntries.length === 0}
                  fullWidth
                  onPress={() => void handleExportBowelCsv()}
                />
              </View>
            </View>
          </>
        ) : null}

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
            <View style={st.statsBox}>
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
                  const { rowCount, range, rangeLabel, filename } = webExport;
                  track("csv_export", { range });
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
              <View style={st.statsBox}>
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
      <RecipeCsvSheet visible={recipeCsvOpen} recipes={logState.recipes} onClose={() => setRecipeCsvOpen(false)} />
    </>
  );
}
