import { useEffect, useRef, useState } from "react";
import { Switch, View } from "react-native";
import { formatKcal, POLISH_FOOD_STAPLES } from "@diana/contracts";
import { getPolishFoodDatabaseStats, resolveApiBaseUrl, type FoodDatabaseStatus } from "@/lib/foodSearch";
import { foodLogActions, useFoodLog } from "@/store/foodLogStore";
import { Badge, Button, Card, Heading, Text, radius, space, themedStyles, useColors } from "@/ui";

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
  const [dbStatus, setDbStatus] = useState<FoodDatabaseStatus | null>(null);
  const [dbRefreshing, setDbRefreshing] = useState(false);
  const dbReqSeqRef = useRef(0);
  const dbRefreshSeqRef = useRef(0);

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
  );
}
