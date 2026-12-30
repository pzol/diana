import { useMemo, useState } from "react";
import { ScrollView, View } from "react-native";
import {
  DELETED_WEEK_PLAN_TTL_DAYS,
  formatWeekPlanDisplayTitle,
  isDeletedPlanExpired,
  type DateKey,
  type DeletedWeekPlanEntry,
  type WeekPlan,
} from "@diana/contracts";
import {
  Badge,
  Button,
  Card,
  Icon,
  IconButton,
  Sheet,
  Tappable,
  Text,
  TextField,
  themedStyles,
  layout,
  radius,
  space,
} from "@/ui";
import {
  formatConciseWeekRange,
  formatKcalNbsp,
  groupPlansForMyPlansList,
  type MyPlansListItem,
} from "./weekPlanUiHelpers";

export type MyPlansSheetProps = {
  visible: boolean;
  onClose: () => void;
  plans: Record<DateKey, WeekPlan>;
  drafts: Record<DateKey, WeekPlan>;
  deletedPlans: readonly DeletedWeekPlanEntry[];
  currentWeekKey: DateKey;
  nowIso: string;
  onOpenWeek: (weekKey: DateKey) => void;
  onUseAgain: (sourcePlan: WeekPlan) => void;
  onOpenNewPlan: () => void;
  onRenamePlan: (weekKey: DateKey, nextTitle: string) => void;
  onRequestDeletePlan: (weekKey: DateKey) => void;
  onRestoreDeleted: (deletedId: string, overwriteTarget?: boolean) => void;
};

const useSt = themedStyles((c) => ({
  content: {
    padding: space.lg,
    gap: space.lg,
    paddingBottom: space.xl,
  },
  section: {
    gap: space.sm,
  },
  sectionList: {
    gap: space.sm,
  },
  rowCard: {
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.surface,
    overflow: "hidden",
  },
  rowMain: {
    flexDirection: "row",
    alignItems: "center",
    paddingLeft: space.md,
    paddingRight: space.xs,
    gap: space.xs,
  },
  rowTapArea: {
    flex: 1,
    minWidth: 0,
    minHeight: layout.touch + 12,
    paddingVertical: space.sm,
    justifyContent: "center",
    gap: 4,
  },
  rowActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
  },
  useAgainBtn: {
    minHeight: layout.touch,
  },
  miniMenu: {
    flexDirection: "row",
    gap: space.sm,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderTopWidth: 1,
    borderTopColor: c.border,
    backgroundColor: c.surfaceMuted,
  },
  miniMenuBtn: {
    flex: 1,
    minHeight: layout.touch,
  },
  renameBox: {
    gap: space.sm,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderTopWidth: 1,
    borderTopColor: c.border,
    backgroundColor: c.surfaceMuted,
  },
  renameButtons: {
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: space.sm,
  },
  deletedToggle: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    minHeight: layout.touch,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.surfaceMuted,
  },
  deletedRow: {
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.surface,
    padding: space.md,
    gap: space.sm,
  },
  deletedRowHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
  },
  deletedInfo: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  restoreBtn: {
    minHeight: layout.touch,
  },
  conflictBox: {
    gap: space.sm,
    paddingTop: space.sm,
    borderTopWidth: 1,
    borderTopColor: c.border,
  },
  conflictActions: {
    flexDirection: "row",
    gap: space.sm,
  },
}));

function formatDeletedTiming(deletedAt: string, nowIso: string): string {
  const deletedMs = Date.parse(deletedAt);
  const nowMs = Date.parse(nowIso);
  if (!Number.isFinite(deletedMs) || !Number.isFinite(nowMs)) {
    return `${DELETED_WEEK_PLAN_TTL_DAYS}d left`;
  }
  const dayMs = 24 * 60 * 60 * 1000;
  const elapsedMs = Math.max(0, nowMs - deletedMs);
  const daysAgo = Math.floor(elapsedMs / dayMs);
  const remainingMs = Math.max(0, DELETED_WEEK_PLAN_TTL_DAYS * dayMs - elapsedMs);
  const daysLeft = Math.max(1, Math.ceil(remainingMs / dayMs));
  const ageText = daysAgo === 0 ? "Deleted today" : `Deleted ${daysAgo}d ago`;
  return `${ageText} · ${daysLeft}d left`;
}

export function MyPlansSheet(props: MyPlansSheetProps) {
  if (!props.visible) return null;
  return <MyPlansSheetContent {...props} />;
}

function MyPlansSheetContent({
  onClose,
  plans,
  drafts,
  deletedPlans,
  currentWeekKey,
  nowIso,
  onOpenWeek,
  onUseAgain,
  onOpenNewPlan,
  onRenamePlan,
  onRequestDeletePlan,
  onRestoreDeleted,
}: MyPlansSheetProps) {
  const st = useSt();
  const [menuWeekKey, setMenuWeekKey] = useState<DateKey | null>(null);
  const [renamingWeekKey, setRenamingWeekKey] = useState<DateKey | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [deletedExpanded, setDeletedExpanded] = useState(false);
  const [restoreConflictId, setRestoreConflictId] = useState<string | null>(null);

  const grouped = useMemo(
    () => groupPlansForMyPlansList({ plans, drafts, currentWeekKey }),
    [plans, drafts, currentWeekKey],
  );

  const activeDeletedPlans = useMemo(
    () => deletedPlans.filter((entry) => !isDeletedPlanExpired(entry, nowIso)),
    [deletedPlans, nowIso],
  );

  const hasAnyPlans = grouped.thisWeek.length > 0 || grouped.upcoming.length > 0 || grouped.recentlyUsed.length > 0;

  const handleToggleMenu = (weekKey: DateKey) => {
    setRenamingWeekKey((prev) => (prev === weekKey ? null : prev));
    setMenuWeekKey((prev) => (prev === weekKey ? null : weekKey));
  };

  const handleStartRename = (item: MyPlansListItem) => {
    setMenuWeekKey(null);
    setRenamingWeekKey(item.weekKey);
    setRenameDraft(item.title);
  };

  const handleSaveRename = (weekKey: DateKey) => {
    const trimmed = renameDraft.trim();
    if (!trimmed) return;
    onRenamePlan(weekKey, trimmed);
    setRenamingWeekKey(null);
    setRenameDraft("");
  };

  const handleDeletePress = (weekKey: DateKey) => {
    setMenuWeekKey(null);
    setRenamingWeekKey(null);
    onRequestDeletePlan(weekKey);
  };

  const handleRestorePress = (entry: DeletedWeekPlanEntry) => {
    const targetOccupied = Boolean(plans[entry.plan.weekKey] || drafts[entry.plan.weekKey]);
    if (targetOccupied) {
      setRestoreConflictId(entry.id);
      return;
    }
    setRestoreConflictId(null);
    onRestoreDeleted(entry.id, false);
  };

  const renderPlanRow = (item: MyPlansListItem) => {
    const isMenuOpen = menuWeekKey === item.weekKey;
    const isRenaming = renamingWeekKey === item.weekKey;
    const statusLabel = item.isLive ? "✓ In Food Log" : "Not in Food Log yet";
    const statusTone = item.isLive ? "success" : "neutral";

    return (
      <View key={item.weekKey} style={st.rowCard}>
        <View style={st.rowMain}>
          <Tappable
            label={`Open ${item.title}, ${item.dateRangeLabel}`}
            onPress={() => onOpenWeek(item.weekKey)}
            style={st.rowTapArea}
          >
            <Text variant="bodyStrong" numberOfLines={1}>
              {item.title}
            </Text>
            <Text variant="small" color="textMuted" numberOfLines={1} tabular>
              {`${item.dateRangeLabel} · Avg ${formatKcalNbsp(item.avgKcal)} kcal`}
            </Text>
            <Badge label={statusLabel} tone={statusTone} />
          </Tappable>

          <View style={st.rowActions}>
            {item.section === "recently-used" ? (
              <Button
                title="Use again"
                variant="secondary"
                size="sm"
                onPress={() => onUseAgain(item.plan)}
                style={st.useAgainBtn}
              />
            ) : null}
            <IconButton
              icon="dots"
              label={`More options for ${item.title}`}
              onPress={() => handleToggleMenu(item.weekKey)}
            />
          </View>
        </View>

        {isMenuOpen ? (
          <View style={st.miniMenu}>
            <Button
              title="Rename"
              icon="pencil"
              variant="outline"
              size="sm"
              onPress={() => handleStartRename(item)}
              style={st.miniMenuBtn}
            />
            <Button
              title="Delete"
              icon="trash"
              variant="danger"
              size="sm"
              onPress={() => handleDeletePress(item.weekKey)}
              style={st.miniMenuBtn}
            />
          </View>
        ) : null}

        {isRenaming ? (
          <View style={st.renameBox}>
            <TextField
              value={renameDraft}
              onChangeText={setRenameDraft}
              placeholder="Plan name"
              accessibilityLabel="Plan name"
              autoFocus
              clearable
              returnKeyType="done"
              onSubmitEditing={() => handleSaveRename(item.weekKey)}
            />
            <View style={st.renameButtons}>
              <Button
                title="Cancel"
                variant="ghost"
                size="sm"
                onPress={() => {
                  setRenamingWeekKey(null);
                  setRenameDraft("");
                }}
              />
              <Button
                title="Save"
                variant="primary"
                size="sm"
                disabled={renameDraft.trim().length === 0}
                onPress={() => handleSaveRename(item.weekKey)}
              />
            </View>
          </View>
        ) : null}
      </View>
    );
  };

  const renderSection = (heading: string, items: readonly MyPlansListItem[]) => {
    if (items.length === 0) return null;
    return (
      <View style={st.section}>
        <Text variant="smallStrong" color="textMuted">
          {heading}
        </Text>
        <View style={st.sectionList}>{items.map(renderPlanRow)}</View>
      </View>
    );
  };

  return (
    <Sheet
      visible
      variant="bottom"
      onClose={onClose}
      title="My plans"
      subtitle="Every plan is kept automatically"
      footer={<Button title="+ New plan" variant="primary" fullWidth onPress={onOpenNewPlan} />}
    >
      <ScrollView contentContainerStyle={st.content} keyboardShouldPersistTaps="handled">
        {hasAnyPlans ? (
          <>
            {renderSection("THIS WEEK", grouped.thisWeek)}
            {renderSection("UPCOMING", grouped.upcoming)}
            {renderSection("RECENTLY USED", grouped.recentlyUsed)}
          </>
        ) : (
          <Card tone="muted" style={{ gap: 4 }}>
            <Text variant="bodyStrong">No plans yet</Text>
            <Text variant="small" color="textMuted">
              Create your first weekly meal plan to get started.
            </Text>
          </Card>
        )}

        {activeDeletedPlans.length > 0 ? (
          <View style={st.section}>
            <Tappable
              label={`Recently deleted (${activeDeletedPlans.length})`}
              onPress={() => setDeletedExpanded((prev) => !prev)}
              style={st.deletedToggle}
            >
              <Text variant="smallStrong" color="textMuted">
                {`Recently deleted (${activeDeletedPlans.length})`}
              </Text>
              <Icon name={deletedExpanded ? "chevronDown" : "chevronRight"} size={18} color="textMuted" />
            </Tappable>

            {deletedExpanded ? (
              <View style={st.sectionList}>
                {activeDeletedPlans.map((entry) => {
                  const title = formatWeekPlanDisplayTitle(entry.plan);
                  const dateRange = formatConciseWeekRange(entry.plan.weekKey);
                  const timing = formatDeletedTiming(entry.deletedAt, nowIso);
                  const showingConflict = restoreConflictId === entry.id;

                  return (
                    <View key={entry.id} style={st.deletedRow}>
                      <View style={st.deletedRowHeader}>
                        <View style={st.deletedInfo}>
                          <Text variant="bodyStrong" numberOfLines={1}>
                            {title}
                          </Text>
                          <Text variant="caption" color="textMuted" numberOfLines={1} tabular>
                            {`${dateRange} · ${timing}`}
                          </Text>
                        </View>
                        <Button
                          title="Restore"
                          variant="outline"
                          size="sm"
                          onPress={() => handleRestorePress(entry)}
                          style={st.restoreBtn}
                        />
                      </View>

                      {showingConflict ? (
                        <View style={st.conflictBox}>
                          <Text variant="small" color="warning">
                            {plans[entry.plan.weekKey]
                              ? "This week has a live plan in your Food Log. Replace it? Uneaten meals will be removed; eaten meals stay."
                              : "Target week already has a plan — replace its draft?"}
                          </Text>
                          <View style={st.conflictActions}>
                            <Button
                              title={plans[entry.plan.weekKey] ? "Replace plan" : "Replace draft"}
                              variant="primary"
                              size="sm"
                              onPress={() => {
                                setRestoreConflictId(null);
                                onRestoreDeleted(entry.id, true);
                              }}
                              style={{ flex: 1, minHeight: layout.touch }}
                            />
                            <Button
                              title="Cancel"
                              variant="ghost"
                              size="sm"
                              onPress={() => setRestoreConflictId(null)}
                              style={{ minHeight: layout.touch }}
                            />
                          </View>
                        </View>
                      ) : null}
                    </View>
                  );
                })}
              </View>
            ) : null}
          </View>
        ) : null}
      </ScrollView>
    </Sheet>
  );
}
