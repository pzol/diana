import { useMemo, useState, type ReactElement } from "react";
import { Platform, ScrollView, TextInput, View } from "react-native";
import {
  exportRecipesToCsv,
  parseRecipesCsv,
  toDateKey,
  type Recipe,
  type RecipeCsvFormat,
  type RecipeCsvParseResult,
} from "@diana/contracts";
import { CsvFileImportButton, WebCsvDownloadLink } from "@/features/settings/CsvActionButtons";
import { copyTextToClipboard, exportCsvFile, pickCsvFileText, shareCsvFileWeb } from "@/lib/csvFileIO";
import { foodLogActions } from "@/store/foodLogStore";
import { Badge, Button, Card, Heading, Sheet, Text, radius, space, themedStyles, useColors } from "@/ui";

export type RecipeCsvSheetProps = {
  visible: boolean;
  recipes: readonly Recipe[];
  singleRecipe?: Recipe | null;
  onClose: () => void;
};

const useSt = themedStyles((c) => ({
  scrollContent: {
    padding: space.lg,
    gap: space.md,
    paddingBottom: space.xl,
  },
  rowBetween: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
  },
  noticeBox: {
    borderRadius: radius.sm,
    paddingHorizontal: space.sm,
    paddingVertical: space.xs,
    borderWidth: 1,
  },
  noticeSuccess: {
    backgroundColor: c.primarySoft,
    borderColor: c.primary,
  },
  noticeError: {
    backgroundColor: c.dangerBg,
    borderColor: c.danger,
  },
  warningBox: {
    borderRadius: radius.sm,
    paddingHorizontal: space.sm,
    paddingVertical: space.xs,
    borderWidth: 1,
    backgroundColor: c.warningBg,
    borderColor: c.warning,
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
  previewItemRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
  },
  pasteInput: {
    minHeight: 120,
    maxHeight: 200,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: c.borderStrong,
    backgroundColor: c.surfaceMuted,
    padding: space.md,
    color: c.text,
    fontSize: 13,
    textAlignVertical: "top",
  },
}));

function formatLabelForCsv(format: RecipeCsvFormat): string {
  switch (format) {
    case "diana":
      return "Diana CSV";
    case "macrofactor":
      return "MacroFactor CSV";
    case "simple":
      return "Simple CSV";
  }
}

function makeFilenameSlug(name: string): string {
  const slug = name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 36);
  return slug || "recipe";
}

function RecipeCsvSheetContent({ recipes, singleRecipe, onClose }: Omit<RecipeCsvSheetProps, "visible">): ReactElement {
  const st = useSt();
  const c = useColors();

  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: "success" | "error"; text: string; details?: readonly string[] } | null>(
    null,
  );
  const [pendingImport, setPendingImport] = useState<{
    fileName: string;
    parsed: RecipeCsvParseResult;
  } | null>(null);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState("");

  const exportTargets = useMemo(() => (singleRecipe ? [singleRecipe] : recipes), [singleRecipe, recipes]);
  const todayKey = toDateKey(new Date());
  const exportFilename = singleRecipe
    ? `Diana-Recipe-${makeFilenameSlug(singleRecipe.name)}-${todayKey}.csv`
    : `Diana-Recipes-${todayKey}.csv`;

  const exportCsvContent = useMemo(
    () => (exportTargets.length > 0 ? exportRecipesToCsv(exportTargets) : ""),
    [exportTargets],
  );

  const handleExportNative = async () => {
    if (busy || exportTargets.length === 0) return;
    setBusy(true);
    setNotice(null);
    try {
      const result = await exportCsvFile(exportFilename, exportCsvContent);
      if (result.ok) {
        setNotice({
          tone: "success",
          text: `Exported ${exportTargets.length} ${exportTargets.length === 1 ? "recipe" : "recipes"} to ${exportFilename}.`,
        });
      } else if (!result.cancelled) {
        setNotice({ tone: "error", text: result.message });
      }
    } finally {
      setBusy(false);
    }
  };

  const handleWebShare = async () => {
    if (busy || exportTargets.length === 0) return;
    setBusy(true);
    setNotice(null);
    try {
      const result = await shareCsvFileWeb(exportFilename, exportCsvContent);
      if (result.ok) {
        setNotice({
          tone: "success",
          text: `Shared ${exportTargets.length} ${exportTargets.length === 1 ? "recipe" : "recipes"}.`,
        });
      } else if (!result.cancelled) {
        setNotice({ tone: "error", text: result.message });
      }
    } finally {
      setBusy(false);
    }
  };

  const handleCopyCsv = async () => {
    if (busy || exportTargets.length === 0) return;
    setBusy(true);
    setNotice(null);
    try {
      const copied = await copyTextToClipboard(exportCsvContent);
      if (copied) {
        setNotice({
          tone: "success",
          text: `Copied ${exportTargets.length} ${exportTargets.length === 1 ? "recipe" : "recipes"} CSV to clipboard.`,
        });
      } else {
        setNotice({ tone: "error", text: "Could not copy CSV to clipboard." });
      }
    } finally {
      setBusy(false);
    }
  };

  const handleParsedText = (fileName: string, content: string) => {
    const parsed = parseRecipesCsv(content);
    if (parsed.error || parsed.recipes.length === 0) {
      setPendingImport(null);
      setNotice({
        tone: "error",
        text: parsed.error ?? "No valid recipes found in CSV file.",
        ...(parsed.warnings.length > 0 ? { details: parsed.warnings } : {}),
      });
      return;
    }
    setNotice(null);
    setPendingImport({ fileName, parsed });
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
      handleParsedText(picked.fileName, picked.content);
    } finally {
      setBusy(false);
    }
  };

  const handleParsePasted = () => {
    const trimmed = pasteText.trim();
    if (!trimmed) {
      setNotice({ tone: "error", text: "Paste CSV content first." });
      return;
    }
    setPasteOpen(false);
    setPasteText("");
    handleParsedText("pasted-recipes.csv", trimmed);
  };

  const existingRecipeIds = useMemo(() => new Set(recipes.map((r) => r.id)), [recipes]);
  const importCounts = useMemo(() => {
    if (!pendingImport) return null;
    let updateCount = 0;
    for (const r of pendingImport.parsed.recipes) {
      if (existingRecipeIds.has(r.id)) updateCount += 1;
    }
    const newCount = pendingImport.parsed.recipes.length - updateCount;
    return { newCount, updateCount };
  }, [pendingImport, existingRecipeIds]);

  const handleConfirmImport = () => {
    if (!pendingImport) return;
    const count = pendingImport.parsed.recipes.length;
    foodLogActions.saveRecipes(pendingImport.parsed.recipes);
    setPendingImport(null);
    setNotice({
      tone: "success",
      text: `Imported ${count} ${count === 1 ? "recipe" : "recipes"} into your library.`,
    });
  };

  return (
    <Sheet
      visible
      variant="bottom"
      onClose={onClose}
      title={singleRecipe ? "Export Recipe CSV" : "Recipes CSV"}
      subtitle={singleRecipe ? singleRecipe.name : "Diana, MacroFactor & Simple CSV"}
    >
      <ScrollView contentContainerStyle={st.scrollContent} keyboardShouldPersistTaps="handled">
        {notice ? (
          <View style={[st.noticeBox, notice.tone === "success" ? st.noticeSuccess : st.noticeError, { gap: 2 }]}>
            <Text variant="caption" color={notice.tone === "success" ? "primary" : "danger"}>
              {notice.text}
            </Text>
            {notice.details && notice.details.length > 0 ? (
              <>
                {notice.details.slice(0, 5).map((detail, idx) => (
                  <Text
                    key={`${idx}-${detail}`}
                    variant="caption"
                    color={notice.tone === "success" ? "primary" : "danger"}
                  >
                    • {detail}
                  </Text>
                ))}
                {notice.details.length > 5 ? (
                  <Text variant="caption" color={notice.tone === "success" ? "primary" : "danger"}>
                    +{notice.details.length - 5} more
                  </Text>
                ) : null}
              </>
            ) : null}
          </View>
        ) : null}

        <Card style={{ gap: space.sm }}>
          <View style={st.rowBetween}>
            <Heading level={3}>Export</Heading>
            <Badge
              label={`${exportTargets.length} ${exportTargets.length === 1 ? "recipe" : "recipes"}`}
              tone="primary"
            />
          </View>
          <Text variant="small" color="textMuted">
            {singleRecipe
              ? "Export this recipe in Diana's lossless CSV format."
              : "Export all saved Standard and Baker's recipes as a portable CSV."}
          </Text>

          {exportTargets.length === 0 ? (
            <Text variant="caption" color="textSubtle">
              No recipes to export yet.
            </Text>
          ) : Platform.OS === "web" ? (
            <View style={{ gap: space.sm }}>
              <WebCsvDownloadLink
                filename={exportFilename}
                csvContent={exportCsvContent}
                onDownloaded={() =>
                  setNotice({
                    tone: "success",
                    text: `Exported ${exportTargets.length} ${exportTargets.length === 1 ? "recipe" : "recipes"} to ${exportFilename}.`,
                  })
                }
              />
              <View style={{ flexDirection: "row", gap: space.sm }}>
                <Button
                  title="Share CSV"
                  icon="upload"
                  variant="secondary"
                  size="sm"
                  disabled={busy}
                  style={{ flex: 1 }}
                  onPress={() => void handleWebShare()}
                />
                <Button
                  title="Copy CSV"
                  icon="copy"
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  style={{ flex: 1 }}
                  onPress={() => void handleCopyCsv()}
                />
              </View>
            </View>
          ) : (
            <Button
              title={singleRecipe ? "Export & Share Recipe CSV" : "Export & Share Recipes CSV"}
              icon="download"
              variant="secondary"
              disabled={busy}
              loading={busy}
              fullWidth
              onPress={() => void handleExportNative()}
            />
          )}
        </Card>

        {!singleRecipe ? (
          <Card style={{ gap: space.sm }}>
            <View style={st.rowBetween}>
              <Heading level={3}>Import</Heading>
              <Badge label="Auto-detect" tone="neutral" />
            </View>
            <Text variant="small" color="textMuted">
              Import recipes from Diana CSV, MacroFactor Recipes CSV, or a simple spreadsheet CSV.
            </Text>

            <View style={{ flexDirection: "row", gap: space.sm }}>
              <CsvFileImportButton
                title="Import CSV File"
                disabled={busy}
                loading={busy}
                style={{ flex: 1 }}
                onPressNative={() => void handlePickImportNative()}
                onWebFileLoaded={(fileName, content) => handleParsedText(fileName, content)}
                onWebFileError={(msg) => setNotice({ tone: "error", text: msg })}
              />
              <Button
                title={pasteOpen ? "Hide Paste" : "Paste CSV"}
                variant="outline"
                size="sm"
                disabled={busy}
                onPress={() => setPasteOpen((v) => !v)}
              />
            </View>

            {pasteOpen ? (
              <View style={{ gap: space.sm }}>
                <TextInput
                  value={pasteText}
                  onChangeText={setPasteText}
                  multiline
                  placeholder={'"Recipe Name","Kind","Row Role","Item Name",...'}
                  placeholderTextColor={c.textSubtle}
                  style={st.pasteInput}
                  autoCapitalize="none"
                  autoCorrect={false}
                />
                <Button
                  title="Preview Pasted CSV"
                  icon="check"
                  size="sm"
                  disabled={pasteText.trim().length === 0}
                  onPress={handleParsePasted}
                />
              </View>
            ) : null}

            {pendingImport ? (
              <View style={st.previewBox}>
                <View style={st.rowBetween}>
                  <Text variant="smallStrong" numberOfLines={1} style={{ flex: 1 }}>
                    {pendingImport.fileName}
                  </Text>
                  <Badge label={formatLabelForCsv(pendingImport.parsed.format)} tone="primary" />
                </View>

                <Text variant="small" color="textBody" tabular>
                  Found {pendingImport.parsed.recipes.length}{" "}
                  {pendingImport.parsed.recipes.length === 1 ? "recipe" : "recipes"} (
                  {formatLabelForCsv(pendingImport.parsed.format)})
                  {pendingImport.parsed.skippedRows > 0
                    ? `, ${pendingImport.parsed.skippedRows} skipped ${
                        pendingImport.parsed.skippedRows === 1 ? "row" : "rows"
                      }`
                    : ", 0 skipped rows"}
                </Text>

                {importCounts ? (
                  <Text variant="caption" color={importCounts.updateCount > 0 ? "warning" : "textMuted"} tabular>
                    {importCounts.newCount} new
                    {importCounts.updateCount > 0 ? ` · ${importCounts.updateCount} will update existing` : ""}
                  </Text>
                ) : null}

                {pendingImport.parsed.warnings.length > 0 ? (
                  <View style={st.warningBox}>
                    <Text variant="caption" color="warning">
                      Warnings ({pendingImport.parsed.warnings.length})
                    </Text>
                    {pendingImport.parsed.warnings.slice(0, 5).map((warning, idx) => (
                      <Text key={`${idx}-${warning}`} variant="caption" color="warning">
                        • {warning}
                      </Text>
                    ))}
                    {pendingImport.parsed.warnings.length > 5 ? (
                      <Text variant="caption" color="warning">
                        +{pendingImport.parsed.warnings.length - 5} more
                      </Text>
                    ) : null}
                  </View>
                ) : null}

                <View style={{ gap: 4 }}>
                  {pendingImport.parsed.recipes.slice(0, 6).map((r) => (
                    <View key={r.id} style={st.previewItemRow}>
                      <Text variant="small" numberOfLines={1} style={{ flex: 1 }}>
                        • {r.name}
                      </Text>
                      <Badge
                        label={r.kind === "bakers" ? "Baker's" : "Standard"}
                        tone={r.kind === "bakers" ? "warning" : "neutral"}
                      />
                    </View>
                  ))}
                  {pendingImport.parsed.recipes.length > 6 ? (
                    <Text variant="caption" color="textMuted">
                      + {pendingImport.parsed.recipes.length - 6} more recipes
                    </Text>
                  ) : null}
                </View>

                <View style={{ flexDirection: "row", gap: space.sm, marginTop: space.xs }}>
                  <Button
                    title="Cancel"
                    variant="ghost"
                    size="sm"
                    style={{ flex: 1 }}
                    onPress={() => setPendingImport(null)}
                  />
                  <Button
                    title={`Import ${pendingImport.parsed.recipes.length} ${
                      pendingImport.parsed.recipes.length === 1 ? "recipe" : "recipes"
                    }`}
                    icon="check"
                    size="sm"
                    style={{ flex: 2 }}
                    onPress={handleConfirmImport}
                  />
                </View>
              </View>
            ) : null}
          </Card>
        ) : null}
      </ScrollView>
    </Sheet>
  );
}

export function RecipeCsvSheet({ visible, recipes, singleRecipe, onClose }: RecipeCsvSheetProps): ReactElement | null {
  if (!visible) return null;
  return (
    <RecipeCsvSheetContent
      key={singleRecipe ? `single-${singleRecipe.id}` : "all-recipes"}
      recipes={recipes}
      singleRecipe={singleRecipe}
      onClose={onClose}
    />
  );
}
