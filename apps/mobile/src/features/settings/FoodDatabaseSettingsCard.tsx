import { useEffect, useMemo, useRef, useState } from "react";
import { Switch, View } from "react-native";
import { formatKcal, mergeCuratedWithStaples, POLISH_FOOD_STAPLES, type NutriScoreSystem } from "@diana/contracts";
import { useCuratedFoodsOverlay } from "@/lib/curatedFoodsCache";
import { getPolishFoodDatabaseStats, resolveApiBaseUrl, type FoodDatabaseStatus } from "@/lib/foodSearch";
import { checkIsOnlineNow, useNetworkState } from "@/lib/networkState";
import { foodLogActions, useFoodLog } from "@/store/foodLogStore";
import { Badge, Button, Card, Heading, Icon, Tappable, Text, radius, space, themedStyles, useColors } from "@/ui";

const NUTRI_SCORE_OPTIONS: readonly {
  value: NutriScoreSystem;
  title: string;
  isDefault?: boolean;
  description: string;
}[] = [
  {
    value: "satiety",
    title: "Satiety / Macro-NRF",
    isDefault: true,
    description: "Rewards high protein, high fiber, low calorie density, and balanced macros.",
  },
  {
    value: "nutriscore-2023",
    title: "Nutri-Score 2023 (EU)",
    description: "Official EU per-100g point table weighing energy, sat. fat, sugars, salt, fiber, and protein.",
  },
  {
    value: "off",
    title: "Off",
    description: "Hide Nutri-Score badges on meals.",
  },
];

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
  feedbackSuccessBox: {
    borderRadius: radius.sm,
    paddingHorizontal: space.sm,
    paddingVertical: space.xs,
    backgroundColor: c.successBg,
    borderWidth: 1,
    borderColor: c.success,
  },
  feedbackWarningBox: {
    borderRadius: radius.sm,
    paddingHorizontal: space.sm,
    paddingVertical: space.xs,
    backgroundColor: c.warningBg,
    borderWidth: 1,
    borderColor: c.warning,
  },
  feedbackDangerBox: {
    borderRadius: radius.sm,
    paddingHorizontal: space.sm,
    paddingVertical: space.xs,
    backgroundColor: c.dangerBg,
    borderWidth: 1,
    borderColor: c.danger,
  },
  scoreOptionList: {
    gap: space.xs,
  },
  scoreOption: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: space.sm,
    padding: space.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.surfaceMuted,
  },
  scoreOptionActive: {
    borderColor: c.primary,
    backgroundColor: c.primarySoft,
  },
  scoreOptionBody: {
    flex: 1,
    gap: 2,
  },
  scoreOptionTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
    flexWrap: "wrap",
  },
  giLegendRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
    flexWrap: "wrap",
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

export function FoodDatabaseSettingsCard() {
  const st = useSt();
  const c = useColors();
  const { state } = useFoodLog();
  const { isOnline, lastChangedAtMs } = useNetworkState();
  const curatedOverlay = useCuratedFoodsOverlay();
  const [dbStatus, setDbStatus] = useState<FoodDatabaseStatus | null>(null);
  const [dbRefreshing, setDbRefreshing] = useState(false);
  const [updateFeedback, setUpdateFeedback] = useState<{
    tone: "success" | "warning" | "danger";
    message: string;
    networkEpoch: number | null;
  } | null>(null);
  const dbReqSeqRef = useRef(0);
  const dbRefreshSeqRef = useRef(0);

  const visibleFeedback = updateFeedback && updateFeedback.networkEpoch === lastChangedAtMs ? updateFeedback : null;

  const handleRefreshFoodDb = async () => {
    const seq = ++dbReqSeqRef.current;
    const refreshSeq = ++dbRefreshSeqRef.current;
    const networkEpoch = lastChangedAtMs;
    setUpdateFeedback(null);

    const onlineNow = await checkIsOnlineNow();
    if (!onlineNow) {
      return;
    }

    setDbRefreshing(true);
    try {
      const next = await getPolishFoodDatabaseStats({
        forceRefresh: true,
        onlineEnabled: state.onlineFoodDbEnabled,
      });
      if (dbReqSeqRef.current === seq) {
        setDbStatus(next);
        if (!state.onlineFoodDbEnabled) {
          setUpdateFeedback({
            tone: "success",
            message: `Local food database checked · ${formatKcal(next.productCount)} products (online search is off).`,
            networkEpoch,
          });
        } else if (next.curatedRefreshStatus === "error" || !next.onlineReachable) {
          setUpdateFeedback({
            tone: "warning",
            message: `Could not reach the Diana food server — using local database (${formatKcal(next.productCount)} products).`,
            networkEpoch,
          });
        } else if (next.curatedRefreshStatus === "not-modified") {
          setUpdateFeedback({
            tone: "success",
            message: `Food database is up to date · ${formatKcal(next.productCount)} products.`,
            networkEpoch,
          });
        } else {
          setUpdateFeedback({
            tone: "success",
            message: `Food database updated · ${formatKcal(next.productCount)} products.`,
            networkEpoch,
          });
        }
      }
    } catch (err) {
      if (dbReqSeqRef.current === seq) {
        setUpdateFeedback({
          tone: "danger",
          message: err instanceof Error ? err.message : "Could not update the food database. Please try again.",
          networkEpoch,
        });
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

  const mergedStaplesCount = useMemo(
    () => mergeCuratedWithStaples(curatedOverlay.items, POLISH_FOOD_STAPLES).length,
    [curatedOverlay.items],
  );
  const totalDbCount = (dbStatus?.productCount ?? 0) + mergedStaplesCount + state.customFoods.length;
  const catalogCountLabel = dbStatus
    ? dbStatus.productCount > 0
      ? `${formatKcal(dbStatus.productCount)}${dbStatus.isCountExact ? "" : "+"}`
      : "0"
    : "…";

  return (
    <>
      <Card style={st.sectionCard}>
        <View style={st.rowBetween}>
          <Heading level={3}>Food Database</Heading>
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
                +{mergedStaplesCount} PL staples{curatedOverlay.count > 0 ? ` (${curatedOverlay.count} synced)` : ""} ·{" "}
                {state.customFoods.length} custom
              </Text>
            </View>
          </View>

          <Button
            title={dbRefreshing ? "Updating Database…" : "Update Food Database"}
            icon="refresh"
            variant="secondary"
            size="sm"
            loading={dbRefreshing}
            disabled={dbRefreshing || !isOnline}
            onPress={() => void handleRefreshFoodDb()}
          />

          {!isOnline ? (
            <View style={st.feedbackWarningBox}>
              <Text variant="caption" color="warning">
                You&apos;re offline — connect to the internet to check for food database updates.
              </Text>
            </View>
          ) : visibleFeedback ? (
            <View
              style={
                visibleFeedback.tone === "success"
                  ? st.feedbackSuccessBox
                  : visibleFeedback.tone === "warning"
                    ? st.feedbackWarningBox
                    : st.feedbackDangerBox
              }
            >
              <Text variant="caption" color={visibleFeedback.tone}>
                {visibleFeedback.message}
              </Text>
            </View>
          ) : null}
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

        <View style={st.rowBetween}>
          <View style={{ flex: 1 }}>
            <Text variant="bodyStrong">Open Food Facts US (online)</Text>
            <Text variant="small" color="textMuted">
              Searches us.openfoodfacts.org for US supermarket products & UPC barcodes.
            </Text>
          </View>
          <Switch
            value={state.usOnlineFoodDbEnabled}
            onValueChange={(value) => foodLogActions.updateTimelinePrefs({ usOnlineFoodDbEnabled: value })}
            trackColor={{ false: c.borderStrong, true: c.primary }}
          />
        </View>

        <View style={st.rowBetween}>
          <View style={{ flex: 1 }}>
            <Text variant="bodyStrong">FatSecret (online)</Text>
            <Text variant="small" color="textMuted">
              Searches FatSecret via Diana API for branded, generic, and restaurant foods.
            </Text>
          </View>
          <Switch
            value={state.fatSecretOnlineFoodDbEnabled}
            onValueChange={(value) => foodLogActions.updateTimelinePrefs({ fatSecretOnlineFoodDbEnabled: value })}
            trackColor={{ false: c.borderStrong, true: c.primary }}
          />
        </View>

        {state.fatSecretOnlineFoodDbEnabled ? (
          <Text variant="caption" color="textSubtle">
            Nutrition data powered by FatSecret.
          </Text>
        ) : null}

        <Text variant="caption" color="textSubtle">
          {dbStatus?.source === "bff-sqlite" ? `BFF API: ${resolveApiBaseUrl()} · ` : ""}
          Recents: {state.recents.length} · Custom foods: {state.customFoods.length}
        </Text>
      </Card>

      <Card style={st.sectionCard}>
        <View style={{ gap: 2 }}>
          <Heading level={3}>Meal Nutri-Score</Heading>
          <Text variant="small" color="textMuted">
            Choose how Diana grades meals on your Food Log and Plan.
          </Text>
        </View>

        <View style={st.scoreOptionList}>
          {NUTRI_SCORE_OPTIONS.map((opt) => {
            const active = state.nutriScoreSystem === opt.value;
            return (
              <Tappable
                key={opt.value}
                role="radio"
                label={`${opt.title}: ${opt.description}`}
                selected={active}
                onPress={() => foodLogActions.setNutriScoreSystem(opt.value)}
                style={[st.scoreOption, active ? st.scoreOptionActive : null]}
              >
                <Icon
                  name={active ? "checkCircle" : "circleOutline"}
                  size={20}
                  color={active ? "primary" : "textSubtle"}
                  style={{ marginTop: 1 }}
                />
                <View style={st.scoreOptionBody}>
                  <View style={st.scoreOptionTitleRow}>
                    <Text variant="bodyStrong" color={active ? "primary" : "text"}>
                      {opt.title}
                    </Text>
                    {opt.isDefault ? <Badge label="Default" tone="primary" /> : null}
                  </View>
                  <Text variant="small" color="textMuted">
                    {opt.description}
                  </Text>
                </View>
              </Tappable>
            );
          })}
        </View>
      </Card>

      <Card style={st.sectionCard}>
        <View style={st.rowBetween}>
          <View style={{ flex: 1, gap: 2 }}>
            <Heading level={3}>Show Glycemic Index (GI / GL)</Heading>
            <Text variant="small" color="textMuted">
              Display GI &amp; portion GL on foods, meals, and daily summary. Uses curated staples + ~estimated fallback
              for packaged foods.
            </Text>
          </View>
          <Switch
            value={state.showGlycemicIndex}
            onValueChange={(value) => foodLogActions.setShowGlycemicIndex(value)}
            trackColor={{ false: c.borderStrong, true: c.primary }}
          />
        </View>

        <View style={st.giLegendRow}>
          <Badge label="Low GI ≤ 55" tone="success" />
          <Badge label="Med 56–69" tone="warning" />
          <Badge label="High ≥ 70" tone="danger" />
        </View>
      </Card>
    </>
  );
}
