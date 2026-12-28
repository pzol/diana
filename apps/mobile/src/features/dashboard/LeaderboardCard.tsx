import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, View } from "react-native";
import {
  LEADERBOARD_MIN_COMPLIANCE_DAYS,
  LeaderboardAliasSchema,
  type DateKey,
  type LeaderboardBoard,
  type LeaderboardResponse,
  type LeaderboardRow,
} from "@diana/contracts";
import { useAuthSession } from "@/lib/auth/authStore";
import { fetchLeaderboard, optOutLeaderboard, syncLeaderboardMe } from "@/lib/leaderboardClient";
import { Badge, Button, Card, Icon, Tappable, Text, TextField, themedStyles, useColors, radius, space } from "@/ui";
import {
  canAutoSyncLeaderboard,
  isLeaderboardOptedInForOwner,
  resolveLeaderboardOptOutResult,
} from "./leaderboardCardCore";

export type LeaderboardCardProps = {
  weekKey: DateKey;
  weekOffset?: number;
  optIn: boolean;
  alias?: string;
  storedOwnerId?: string;
  currentOwnerId?: string | null;
  currentStreak: number;
  weeklyCompliancePct: number | null;
  loggedDays: number;
  perfectWeeksStreak: number;
  onSaveSettings: (input: { optIn: boolean; alias?: string; ownerId?: string }) => void;
};

const BOARDS: readonly { id: LeaderboardBoard; label: string }[] = [
  { id: "streak", label: "Streak" },
  { id: "compliance", label: "Macro %" },
  { id: "weeks", label: "7/7 Weeks" },
];

const useSt = themedStyles((c) => ({
  card: {
    gap: space.sm,
  },
  rowBetween: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
  },
  headerRight: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
  },
  leaveBtn: {
    paddingHorizontal: space.xs,
    paddingVertical: 2,
    borderRadius: radius.sm,
  },
  tabsRow: {
    flexDirection: "row",
    gap: space.xs,
  },
  tabPill: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 6,
    paddingHorizontal: space.sm,
    borderRadius: radius.pill,
    backgroundColor: c.surfaceMuted,
    borderWidth: 1,
    borderColor: c.border,
  },
  tabPillActive: {
    backgroundColor: c.primarySoft,
    borderColor: c.primaryTint,
  },
  rankBanner: {
    paddingHorizontal: space.sm,
    paddingVertical: 6,
    borderRadius: radius.md,
    backgroundColor: c.surfaceMuted,
  },
  ladder: {
    gap: space.xs,
  },
  ladderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
    paddingHorizontal: space.sm,
    paddingVertical: 8,
    borderRadius: radius.md,
    backgroundColor: c.surfaceMuted,
    borderWidth: 1,
    borderColor: "transparent",
  },
  ladderRowMe: {
    backgroundColor: c.primarySoft,
    borderColor: c.primaryTint,
  },
  ladderLeft: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    minWidth: 0,
  },
  rankText: {
    minWidth: 32,
  },
  loadingRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: space.sm,
    paddingVertical: space.md,
  },
  fallbackBox: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
    padding: space.sm,
    borderRadius: radius.md,
    backgroundColor: c.surfaceMuted,
  },
  optInActions: {
    gap: space.xs,
  },
}));

function formatBoardMetric(row: LeaderboardRow, board: LeaderboardBoard): string {
  switch (board) {
    case "streak":
      return `${row.currentStreak.toLocaleString("en-US")}d`;
    case "compliance":
      return row.weeklyCompliancePct !== null ? `${row.weeklyCompliancePct}%` : "—";
    case "weeks":
      return `${row.perfectWeeksStreak} ${row.perfectWeeksStreak === 1 ? "wk" : "wks"}`;
  }
}

export function LeaderboardCard({
  weekKey,
  weekOffset = 0,
  optIn,
  alias,
  storedOwnerId,
  currentOwnerId,
  currentStreak,
  weeklyCompliancePct,
  loggedDays,
  perfectWeeksStreak,
  onSaveSettings,
}: LeaderboardCardProps) {
  const st = useSt();
  const c = useColors();
  const authSession = useAuthSession();
  const resolvedOwnerId = currentOwnerId !== undefined ? currentOwnerId : (authSession.user?.ownerId ?? null);

  const effectiveOptIn = isLeaderboardOptedInForOwner({
    optIn,
    storedOwnerId,
    currentOwnerId: resolvedOwnerId,
  });
  const allowAutoSync = canAutoSyncLeaderboard({
    optIn,
    alias,
    storedOwnerId,
    currentOwnerId: resolvedOwnerId,
    weekOffset,
  });

  const [aliasInput, setAliasInput] = useState(alias ?? "");
  const [submitting, setSubmitting] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [joinError, setJoinError] = useState<string | null>(null);
  const [leaveError, setLeaveError] = useState<string | null>(null);

  const [board, setBoard] = useState<LeaderboardBoard>("streak");
  const [reloadNonce, setReloadNonce] = useState(0);
  const requestKey = `${weekKey}:${board}:${reloadNonce}`;
  const [fetchState, setFetchState] = useState<{ key: string | null; data: LeaderboardResponse | null }>({
    key: null,
    data: null,
  });

  const syncedWeekKeyRef = useRef<DateKey | null>(null);
  const data = effectiveOptIn && fetchState.key === requestKey ? fetchState.data : null;
  const loading = effectiveOptIn && fetchState.key !== requestKey;

  useEffect(() => {
    if (!effectiveOptIn) {
      syncedWeekKeyRef.current = null;
      return;
    }

    const controller = new AbortController();
    let active = true;

    async function load() {
      const parsedAlias = LeaderboardAliasSchema.safeParse(alias ?? "");
      if (allowAutoSync && parsedAlias.success && syncedWeekKeyRef.current !== weekKey) {
        const syncRes = await syncLeaderboardMe(
          {
            alias: parsedAlias.data,
            weekKey,
            currentStreak,
            weeklyCompliancePct,
            loggedDays,
            perfectWeeksStreak,
          },
          { signal: controller.signal },
        );
        if (!active) return;
        if (syncRes.ok) {
          syncedWeekKeyRef.current = weekKey;
        }
      }

      const snapshot = await fetchLeaderboard({
        weekKey,
        board,
        signal: controller.signal,
      });
      if (!active) return;
      setFetchState({ key: requestKey, data: snapshot });
    }

    void load();

    return () => {
      active = false;
      controller.abort();
    };
  }, [
    effectiveOptIn,
    allowAutoSync,
    alias,
    weekKey,
    board,
    currentStreak,
    weeklyCompliancePct,
    loggedDays,
    perfectWeeksStreak,
    requestKey,
  ]);

  const handleJoin = async () => {
    const parsed = LeaderboardAliasSchema.safeParse(aliasInput);
    if (!parsed.success) {
      setJoinError(parsed.error.issues[0]?.message ?? "Alias must be 2–24 characters (letters, numbers, _, -).");
      return;
    }

    setJoinError(null);
    setSubmitting(true);
    const res = await syncLeaderboardMe({
      alias: parsed.data,
      weekKey,
      currentStreak,
      weeklyCompliancePct,
      loggedDays,
      perfectWeeksStreak,
    });
    setSubmitting(false);

    if (!res.ok) {
      setJoinError(res.error ?? "Could not join the consistency board right now.");
      return;
    }

    syncedWeekKeyRef.current = weekKey;
    setLeaveError(null);
    onSaveSettings({
      optIn: true,
      alias: parsed.data,
      ...(resolvedOwnerId ? { ownerId: resolvedOwnerId } : {}),
    });
  };

  const handleLeave = async () => {
    setLeaveError(null);
    setLeaving(true);
    const result = await optOutLeaderboard();
    setLeaving(false);

    const outcome = resolveLeaderboardOptOutResult(result);
    if (!outcome.shouldClearLocalOptIn) {
      setLeaveError(outcome.errorMessage);
      return;
    }

    syncedWeekKeyRef.current = null;
    setFetchState({ key: null, data: null });
    onSaveSettings({ optIn: false });
  };

  if (!effectiveOptIn) {
    return (
      <Card style={st.card}>
        <View style={st.rowBetween}>
          <Text variant="caption" color="textMuted">
            GLOBAL CONSISTENCY BOARD
          </Text>
          <Badge label="Opt-in" tone="neutral" />
        </View>
        <Text variant="small" color="textMuted">
          Global Consistency Board · Opt-in · Ranked by habits (streak, macro %, 7/7 weeks), never weight or low kcal.
        </Text>
        <View style={st.optInActions}>
          <TextField
            value={aliasInput}
            onChangeText={(text) => {
              setAliasInput(text);
              if (joinError) setJoinError(null);
            }}
            placeholder="Choose an alias (2–24 chars)"
            accessibilityLabel="Leaderboard alias"
            returnKeyType="done"
            onSubmitEditing={() => {
              void handleJoin();
            }}
          />
          {joinError ? (
            <Text variant="caption" color="danger">
              {joinError}
            </Text>
          ) : (
            <Text variant="caption" color="textSubtle">
              Letters, numbers, underscores, and hyphens only. Only aggregate stats are shared.
            </Text>
          )}
        </View>
        <Button
          title="Join Consistency Board"
          variant="primary"
          size="sm"
          loading={submitting}
          onPress={() => {
            void handleJoin();
          }}
        />
      </Card>
    );
  }

  return (
    <Card style={st.card}>
      <View style={st.rowBetween}>
        <Text variant="caption" color="textMuted">
          GLOBAL CONSISTENCY BOARD
        </Text>
        <View style={st.headerRight}>
          {data?.myPercentile != null ? <Badge label={`Top ${data.myPercentile}%`} tone="primary" /> : null}
          <Tappable
            label="Leave global consistency board"
            disabled={leaving}
            onPress={() => {
              void handleLeave();
            }}
            style={st.leaveBtn}
          >
            <Text variant="caption" color="textMuted">
              {leaving ? "Leaving..." : "Leave"}
            </Text>
          </Tappable>
        </View>
      </View>

      {leaveError ? (
        <Text variant="caption" color="danger">
          {leaveError}
        </Text>
      ) : null}

      <View style={st.tabsRow}>
        {BOARDS.map((item) => {
          const active = board === item.id;
          return (
            <Tappable
              key={item.id}
              label={`Show ${item.label} board`}
              selected={active}
              onPress={() => setBoard(item.id)}
              style={[st.tabPill, active ? st.tabPillActive : null]}
            >
              <Text variant="caption" color={active ? "primaryText" : "textMuted"}>
                {item.label}
              </Text>
            </Tappable>
          );
        })}
      </View>

      {loading && !data ? (
        <View style={st.loadingRow}>
          <ActivityIndicator size="small" color={c.primary} />
          <Text variant="small" color="textMuted">
            Loading board...
          </Text>
        </View>
      ) : data ? (
        <>
          <View style={st.rankBanner}>
            <Text variant="smallStrong" color="text" tabular>
              {data.myRank !== null
                ? `Your rank: #${data.myRank.toLocaleString("en-US")} of ${data.totalParticipants.toLocaleString("en-US")} active loggers`
                : board === "compliance" && loggedDays < LEADERBOARD_MIN_COMPLIANCE_DAYS
                  ? `Log ${LEADERBOARD_MIN_COMPLIANCE_DAYS}+ complete days to rank on Macro % · ${data.totalParticipants.toLocaleString("en-US")} active`
                  : `${data.totalParticipants.toLocaleString("en-US")} active loggers this week`}
            </Text>
          </View>

          {data.rows.length > 0 ? (
            <View style={st.ladder}>
              {data.rows.map((row) => (
                <View key={`${row.rank}-${row.alias}`} style={[st.ladderRow, row.isMe ? st.ladderRowMe : null]}>
                  <View style={st.ladderLeft}>
                    <Text
                      variant="smallStrong"
                      color={row.isMe ? "primaryText" : "textMuted"}
                      style={st.rankText}
                      tabular
                    >
                      #{row.rank}
                    </Text>
                    <Text
                      variant={row.isMe ? "smallStrong" : "small"}
                      color={row.isMe ? "primaryText" : "text"}
                      numberOfLines={1}
                      style={{ flex: 1 }}
                    >
                      {row.isMe ? `${row.alias} (You)` : row.alias}
                    </Text>
                  </View>
                  <Text variant="smallStrong" color={row.isMe ? "primaryText" : "text"} tabular>
                    {formatBoardMetric(row, board)}
                  </Text>
                </View>
              ))}
            </View>
          ) : (
            <Text variant="small" color="textMuted">
              No ranked entries on this board yet for this week.
            </Text>
          )}
        </>
      ) : (
        <View style={st.fallbackBox}>
          <View style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: space.xs }}>
            <Icon name="cloud" size={16} color="textMuted" />
            <Text variant="small" color="textMuted" style={{ flex: 1 }}>
              Board unavailable offline or while signed out.
            </Text>
          </View>
          <Button title="Retry" variant="secondary" size="sm" onPress={() => setReloadNonce((n) => n + 1)} />
        </View>
      )}
    </Card>
  );
}
