import { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, RefreshControl, ScrollView, View } from "react-native";
import {
  formatAmountLabel,
  formatGrams,
  formatHour,
  formatKcal,
  parseDateKey,
  shiftDateKey,
  type DateKey,
  type FriendMember,
} from "@diana/contracts";
import { friendsActions, type FriendLogCacheEntry } from "@/store/friendsStore";
import {
  Badge,
  Button,
  Card,
  Heading,
  Icon,
  IconButton,
  Tappable,
  Text,
  themedStyles,
  radius,
  space,
  useColors,
} from "@/ui";
import {
  filterEatenFriendEntries,
  formatFriendDisplayName,
  formatFriendLogLabel,
  groupFriendEntriesByHour,
  sumFriendEntriesMacros,
  type FriendCopyRequest,
} from "./friendCopyHelpers";

const useSt = themedStyles((c) => ({
  root: {
    flex: 1,
  },
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
    paddingHorizontal: space.md,
    paddingVertical: space.xs,
    backgroundColor: c.primarySoft,
    borderBottomWidth: 1,
    borderBottomColor: c.primaryTint,
  },
  topBarLeft: {
    flex: 1,
    minWidth: 0,
    gap: 4,
  },
  friendPickerBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
    alignSelf: "flex-start",
    maxWidth: "100%",
    paddingVertical: 2,
  },
  friendPickerLabel: {
    flexShrink: 1,
  },
  dateStepper: {
    flexDirection: "row",
    alignItems: "center",
    marginLeft: -space.sm,
  },
  dateJumpBtn: {
    paddingHorizontal: space.xs,
    paddingVertical: space.xs,
    flexShrink: 1,
  },
  topBarActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
    flexShrink: 0,
  },
  scrollContent: {
    paddingHorizontal: space.lg,
    paddingTop: space.sm,
    paddingBottom: 112,
    gap: space.md,
  },
  summaryCard: {
    gap: space.sm,
    paddingVertical: space.sm + 2,
    paddingHorizontal: space.lg,
  },
  summaryHeaderRow: {
    flexDirection: "row",
    alignItems: "baseline",
    justifyContent: "space-between",
    gap: space.sm,
  },
  macroRow: {
    flexDirection: "row",
    gap: space.sm,
  },
  macroCol: {
    flex: 1,
    gap: 2,
  },
  stateCard: {
    alignItems: "center",
    paddingVertical: space.xl,
    paddingHorizontal: space.lg,
    gap: space.sm,
  },
  stateMessage: {
    textAlign: "center",
  },
  inlineNotice: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.md,
    backgroundColor: c.warningBg,
    borderWidth: 1,
    borderColor: c.warning,
  },
  inlineNoticeLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    flex: 1,
    minWidth: 0,
  },
  hourSection: {
    gap: space.xs,
  },
  hourHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
    paddingTop: space.xs,
  },
  hourHeaderLeft: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: space.xs,
    flex: 1,
    minWidth: 0,
  },
  entryCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.border,
    borderRadius: radius.md,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
  },
  entryTapArea: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    minWidth: 0,
  },
  entryInfo: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  entryNameRow: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: space.xs,
  },
  entryName: {
    flexShrink: 1,
  },
  entryKcalCol: {
    alignItems: "flex-end",
    gap: 2,
  },
  macroMiniRow: {
    flexDirection: "row",
    gap: 6,
  },
}));

function formatFriendHeaderDate(key: DateKey, todayKey: DateKey): string {
  if (key === todayKey) return "Today";
  if (key === shiftDateKey(todayKey, -1)) return "Yesterday";
  if (key === shiftDateKey(todayKey, 1)) return "Tomorrow";
  return parseDateKey(key).toLocaleDateString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
  });
}

export type FriendLogViewProps = {
  friend: FriendMember;
  date: DateKey;
  todayDate: DateKey;
  logEntry: FriendLogCacheEntry | undefined;
  onChangeDate: (date: DateKey) => void;
  onBackToMyLog: () => void;
  onCopyRequest: (request: FriendCopyRequest) => void;
  onOpenLogPicker?: () => void;
};

export function FriendLogView({
  friend,
  date,
  todayDate,
  logEntry,
  onChangeDate,
  onBackToMyLog,
  onCopyRequest,
  onOpenLogPicker,
}: FriendLogViewProps) {
  const st = useSt();
  const c = useColors();
  const [pullRefreshing, setPullRefreshing] = useState(false);

  const displayName = formatFriendDisplayName(friend);
  const logLabel = formatFriendLogLabel(friend);

  useEffect(() => {
    if (!friend.canViewTheirLog) return;
    void friendsActions.fetchFriendFoodLog(friend.friendOwnerId, date);
  }, [friend.friendOwnerId, friend.canViewTheirLog, date]);

  const handleRefresh = async () => {
    setPullRefreshing(true);
    try {
      await friendsActions.fetchFriendFoodLog(friend.friendOwnerId, date, { force: true });
    } finally {
      setPullRefreshing(false);
    }
  };

  const effectiveStatus = !friend.canViewTheirLog ? "forbidden" : (logEntry?.status ?? "loading");
  const entries = useMemo(
    () => (effectiveStatus === "forbidden" ? [] : (logEntry?.entries ?? [])),
    [effectiveStatus, logEntry?.entries],
  );
  const eatenEntries = useMemo(() => filterEatenFriendEntries(entries), [entries]);
  const totals = useMemo(() => sumFriendEntriesMacros(entries), [entries]);
  const hourGroups = useMemo(() => groupFriendEntriesByHour(entries), [entries]);

  const canCopyDay = eatenEntries.length > 0;

  return (
    <View style={st.root}>
      <View style={st.topBar}>
        <View style={st.topBarLeft}>
          {onOpenLogPicker ? (
            <Tappable
              label={`Switch food log, currently viewing ${logLabel}`}
              onPress={onOpenLogPicker}
              style={st.friendPickerBtn}
            >
              <Text variant="smallStrong" color="primary" numberOfLines={1} style={st.friendPickerLabel}>
                {logLabel}
              </Text>
              <Icon name="chevronDown" size={14} color="primary" />
            </Tappable>
          ) : (
            <Text variant="smallStrong" color="primary" numberOfLines={1}>
              {logLabel}
            </Text>
          )}
          <View style={st.dateStepper}>
            <IconButton
              icon="chevronLeft"
              label="Previous day"
              size={18}
              onPress={() => onChangeDate(shiftDateKey(date, -1))}
            />
            <Tappable
              label={`Jump to today, currently ${date}`}
              onPress={() => onChangeDate(todayDate)}
              style={st.dateJumpBtn}
            >
              <Heading level={3} numberOfLines={1}>
                {formatFriendHeaderDate(date, todayDate)}
              </Heading>
            </Tappable>
            <IconButton
              icon="chevronRight"
              label="Next day"
              size={18}
              onPress={() => onChangeDate(shiftDateKey(date, 1))}
            />
          </View>
        </View>
        <View style={st.topBarActions}>
          {canCopyDay ? (
            <IconButton
              icon="copy"
              label="Copy entire day"
              variant="surface"
              size={18}
              onPress={() => onCopyRequest({ kind: "day", entries: eatenEntries, sourceDate: date })}
            />
          ) : null}
          <Button title="My log" size="sm" variant="outline" onPress={onBackToMyLog} />
        </View>
      </View>

      <ScrollView
        contentContainerStyle={st.scrollContent}
        refreshControl={
          <RefreshControl
            refreshing={pullRefreshing}
            onRefresh={() => {
              void handleRefresh();
            }}
            tintColor={c.primary}
          />
        }
      >
        {effectiveStatus === "forbidden" ? (
          <Card style={st.stateCard}>
            <Icon name="eyeOff" size={28} color="warning" />
            <Heading level={3}>Access removed</Heading>
            <Text variant="small" color="textMuted" style={st.stateMessage}>
              {displayName} no longer shares their food log with you.
            </Text>
            <Button title="Back to My log" variant="primary" size="sm" onPress={onBackToMyLog} />
          </Card>
        ) : effectiveStatus === "loading" && entries.length === 0 ? (
          <Card style={st.stateCard}>
            <ActivityIndicator color={c.primary} />
            <Text variant="small" color="textMuted">
              Loading {logLabel}...
            </Text>
          </Card>
        ) : effectiveStatus === "offline" && entries.length === 0 ? (
          <Card style={st.stateCard}>
            <Icon name="wifiOff" size={28} color="warning" />
            <Heading level={3}>Offline</Heading>
            <Text variant="small" color="textMuted" style={st.stateMessage}>
              Could not reach the server to load {logLabel}. Check your connection and try again.
            </Text>
            <Button
              title="Retry"
              icon="refresh"
              variant="secondary"
              size="sm"
              onPress={() => {
                void handleRefresh();
              }}
            />
          </Card>
        ) : effectiveStatus === "error" && entries.length === 0 ? (
          <Card style={st.stateCard}>
            <Heading level={3}>Could not load log</Heading>
            <Text variant="small" color="textMuted" style={st.stateMessage}>
              {logEntry?.error ?? "Something went wrong while loading this food log."}
            </Text>
            <Button
              title="Retry"
              icon="refresh"
              variant="secondary"
              size="sm"
              onPress={() => {
                void handleRefresh();
              }}
            />
          </Card>
        ) : (
          <>
            {effectiveStatus === "offline" || effectiveStatus === "error" ? (
              <View style={st.inlineNotice}>
                <View style={st.inlineNoticeLeft}>
                  {effectiveStatus === "offline" ? <Icon name="wifiOff" size={16} color="warning" /> : null}
                  <Text variant="caption" color="warning" numberOfLines={2}>
                    {effectiveStatus === "offline"
                      ? "Offline — showing cached entries"
                      : (logEntry?.error ?? "Refresh failed — showing cached entries")}
                  </Text>
                </View>
                <Button
                  title="Retry"
                  size="sm"
                  variant="outline"
                  onPress={() => {
                    void handleRefresh();
                  }}
                />
              </View>
            ) : null}

            <Card style={st.summaryCard}>
              <View style={st.summaryHeaderRow}>
                <Text variant="caption" color="textMuted">
                  CONSUMED TOTALS
                </Text>
                <Text variant="metric" tabular>
                  {formatKcal(totals.kcal)}{" "}
                  <Text variant="small" color="textMuted">
                    kcal
                  </Text>
                </Text>
              </View>
              <View style={st.macroRow}>
                <View style={st.macroCol}>
                  <Text variant="caption" color="protein">
                    Protein
                  </Text>
                  <Text variant="bodyStrong" tabular>
                    {formatGrams(totals.protein)}g
                  </Text>
                </View>
                <View style={st.macroCol}>
                  <Text variant="caption" color="carbs">
                    Carbs
                  </Text>
                  <Text variant="bodyStrong" tabular>
                    {formatGrams(totals.carbs)}g
                  </Text>
                </View>
                <View style={st.macroCol}>
                  <Text variant="caption" color="fat">
                    Fat
                  </Text>
                  <Text variant="bodyStrong" tabular>
                    {formatGrams(totals.fat)}g
                  </Text>
                </View>
                <View style={st.macroCol}>
                  <Text variant="caption" color="fiber">
                    Fiber
                  </Text>
                  <Text variant="bodyStrong" tabular>
                    {formatGrams(totals.fiber)}g
                  </Text>
                </View>
              </View>
            </Card>

            {entries.length === 0 ? (
              <Card style={st.stateCard}>
                <Text variant="bodyStrong">No entries synced for this day</Text>
                <Text variant="small" color="textMuted" style={st.stateMessage}>
                  Pull down to refresh once {displayName} syncs their meals.
                </Text>
              </Card>
            ) : (
              hourGroups.map((group) => {
                const groupEatenEntries = filterEatenFriendEntries(group.entries);
                return (
                  <View key={group.hour} style={st.hourSection}>
                    <View style={st.hourHeader}>
                      <View style={st.hourHeaderLeft}>
                        <Text variant="bodyStrong" tabular>
                          {formatHour(group.hour)}
                        </Text>
                        <Badge label={`${formatKcal(group.totals.kcal)} kcal`} tone="primary" />
                        <Text variant="caption" color="textMuted" tabular>
                          P {formatGrams(group.totals.protein)} · C {formatGrams(group.totals.carbs)} · F{" "}
                          {formatGrams(group.totals.fat)}
                          {group.totals.fiber > 0 ? ` · Fi ${formatGrams(group.totals.fiber)}g` : ""}
                        </Text>
                      </View>
                      <Button
                        title="Copy meal"
                        icon="copy"
                        size="sm"
                        variant="outline"
                        disabled={groupEatenEntries.length === 0}
                        onPress={() =>
                          onCopyRequest({
                            kind: "meal",
                            entries: groupEatenEntries,
                            sourceDate: date,
                            sourceHour: group.hour,
                          })
                        }
                      />
                    </View>

                    {group.entries.map((entry) => {
                      const isPlanned = entry.status === "planned";
                      return (
                        <View key={entry.id} style={st.entryCard}>
                          <Tappable
                            label={`Copy ${entry.name}, ${formatKcal(entry.kcal)} kcal${isPlanned ? ", planned" : ""}`}
                            onPress={() => onCopyRequest({ kind: "item", entry, sourceDate: date })}
                            style={st.entryTapArea}
                          >
                            <View style={st.entryInfo}>
                              <View style={st.entryNameRow}>
                                <Text
                                  variant="bodyStrong"
                                  color={isPlanned ? "textMuted" : "text"}
                                  numberOfLines={1}
                                  style={st.entryName}
                                >
                                  {entry.name}
                                </Text>
                                {isPlanned ? <Badge label="Planned" tone="warning" /> : null}
                              </View>
                              <Text variant="caption" color="textMuted" numberOfLines={1} tabular>
                                {entry.brand ? `${entry.brand} · ` : ""}
                                {entry.source === "quick-add"
                                  ? "Quick Add"
                                  : formatAmountLabel(entry.amount, entry.servingLabel, entry.totalGrams)}
                              </Text>
                            </View>
                            <View style={st.entryKcalCol}>
                              <Text variant="bodyStrong" color={isPlanned ? "textMuted" : "text"} tabular>
                                {formatKcal(entry.kcal)} kcal
                              </Text>
                              <View style={st.macroMiniRow}>
                                <Text variant="caption" color="protein" tabular>
                                  P{formatGrams(entry.protein)}
                                </Text>
                                <Text variant="caption" color="carbs" tabular>
                                  C{formatGrams(entry.carbs)}
                                </Text>
                                <Text variant="caption" color="fat" tabular>
                                  F{formatGrams(entry.fat)}
                                </Text>
                              </View>
                            </View>
                          </Tappable>
                          <Button
                            title="Copy"
                            size="sm"
                            variant="secondary"
                            onPress={() => onCopyRequest({ kind: "item", entry, sourceDate: date })}
                          />
                        </View>
                      );
                    })}
                  </View>
                );
              })
            )}
          </>
        )}
      </ScrollView>
    </View>
  );
}
