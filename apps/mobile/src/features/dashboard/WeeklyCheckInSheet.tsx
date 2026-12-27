import { ScrollView, View } from "react-native";
import { formatKcal, type WeeklyCheckInSnapshot } from "@diana/contracts";
import { Badge, Button, Heading, Sheet, Text, radius, space, themedStyles } from "@/ui";

const useSt = themedStyles((c) => ({
  content: {
    padding: space.lg,
    gap: space.md,
  },
  section: {
    gap: space.xs,
  },
  statsRow: {
    flexDirection: "row",
    gap: space.sm,
  },
  statTile: {
    flex: 1,
    paddingHorizontal: space.sm,
    paddingVertical: space.xs,
    borderRadius: radius.md,
    backgroundColor: c.surfaceMuted,
    gap: 2,
  },
  compareRow: {
    flexDirection: "row",
    gap: space.sm,
  },
  compareCol: {
    flex: 1,
    padding: space.sm,
    borderRadius: radius.md,
    backgroundColor: c.surfaceMuted,
    borderWidth: 1,
    borderColor: c.border,
    gap: space.xs,
  },
  compareColProposed: {
    backgroundColor: c.primarySoft,
    borderColor: c.primaryTint,
  },
  macroLine: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  deltaRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.xs,
  },
  onTrackBox: {
    padding: space.md,
    borderRadius: radius.md,
    backgroundColor: c.surfaceMuted,
    borderWidth: 1,
    borderColor: c.border,
    gap: space.xs,
  },
  footerStack: {
    gap: space.xs,
  },
  secondaryRow: {
    flexDirection: "row",
    gap: space.xs,
  },
  secondaryBtn: {
    flex: 1,
  },
}));

function signedInt(delta: number, unit: string): string {
  const sign = delta > 0 ? "+" : "";
  return `${sign}${formatKcal(delta)} ${unit}`;
}

export function WeeklyCheckInSheet({
  visible,
  snapshot,
  onClose,
  onAccept,
  onKeep,
  onSnooze,
}: {
  visible: boolean;
  snapshot: WeeklyCheckInSnapshot;
  onClose: () => void;
  onAccept: () => void;
  onKeep: () => void;
  onSnooze: () => void;
}) {
  const st = useSt();

  const kcalDelta = snapshot.proposedTargets.kcal - snapshot.currentTargets.kcal;
  const proteinDelta = snapshot.proposedTargets.protein - snapshot.currentTargets.protein;
  const fatDelta = snapshot.proposedTargets.fat - snapshot.currentTargets.fat;
  const carbsDelta = snapshot.proposedTargets.carbs - snapshot.currentTargets.carbs;

  const weekLabel = snapshot.weekKey.replace("-", " · ");

  const footer = (
    <View style={st.footerStack}>
      {snapshot.noChangeNeeded ? (
        <Button title="Done — Stay on Track" icon="check" variant="primary" fullWidth onPress={onKeep} />
      ) : (
        <Button title="Accept New Targets" icon="check" variant="primary" fullWidth onPress={onAccept} />
      )}
      <View style={st.secondaryRow}>
        {!snapshot.noChangeNeeded ? (
          <Button title="Keep Current" variant="secondary" size="sm" style={st.secondaryBtn} onPress={onKeep} />
        ) : null}
        <Button title="Remind Me Tomorrow" variant="ghost" size="sm" style={st.secondaryBtn} onPress={onSnooze} />
      </View>
    </View>
  );

  return (
    <Sheet visible={visible} onClose={onClose} title="Weekly Check-In" subtitle={weekLabel} footer={footer}>
      <ScrollView contentContainerStyle={st.content}>
        <View style={st.section}>
          <Text variant="caption" color="textMuted">
            LAST 7 DAYS SNAPSHOT
          </Text>
          <View style={st.statsRow}>
            <View style={st.statTile}>
              <Text variant="caption" color="textMuted">
                AVG INTAKE
              </Text>
              <Text variant="bodyStrong" tabular>
                {snapshot.avgIntake7d !== null ? `${formatKcal(snapshot.avgIntake7d)}` : "—"}
              </Text>
              <Text variant="caption" color="textSubtle">
                kcal / day
              </Text>
            </View>

            <View style={st.statTile}>
              <Text variant="caption" color="textMuted">
                WEIGHT TREND
              </Text>
              <Text variant="bodyStrong" tabular>
                {snapshot.weightTrendDelta7dKg !== null
                  ? `${snapshot.weightTrendDelta7dKg > 0 ? "+" : ""}${snapshot.weightTrendDelta7dKg.toFixed(2)}`
                  : "—"}
              </Text>
              <Text variant="caption" color="textSubtle">
                kg / week
              </Text>
            </View>

            <View style={st.statTile}>
              <Text variant="caption" color="textMuted">
                EST. BURN
              </Text>
              <Text variant="bodyStrong" color="primary" tabular>
                {formatKcal(snapshot.newMaintenanceKcal)}
              </Text>
              <Text variant="caption" color="textSubtle" tabular>
                {snapshot.maintenanceDeltaKcal >= 0 ? "+" : ""}
                {formatKcal(snapshot.maintenanceDeltaKcal)} vs {formatKcal(snapshot.previousMaintenanceKcal)}
              </Text>
            </View>
          </View>
        </View>

        <View style={st.section}>
          <Text variant="caption" color="textMuted">
            DAILY TARGETS
          </Text>

          {snapshot.noChangeNeeded ? (
            <View style={st.onTrackBox}>
              <View style={st.deltaRow}>
                <Badge label="On track — no change needed" tone="success" />
              </View>
              <Text variant="small" color="textMuted">
                Your Dynamic TDEE is aligned with your current daily target ({formatKcal(snapshot.currentTargets.kcal)}{" "}
                kcal). Keep doing what you are doing.
              </Text>
              <View style={st.deltaRow}>
                <Badge label={`${formatKcal(snapshot.currentTargets.kcal)} kcal`} tone="primary" />
                <Badge label={`P ${snapshot.currentTargets.protein}g`} tone="protein" />
                <Badge label={`F ${snapshot.currentTargets.fat}g`} tone="fat" />
                <Badge label={`C ${snapshot.currentTargets.carbs}g`} tone="carbs" />
              </View>
            </View>
          ) : (
            <>
              <View style={st.compareRow}>
                <View style={st.compareCol}>
                  <Text variant="caption" color="textMuted">
                    CURRENT
                  </Text>
                  <Heading level={3} tabular>
                    {formatKcal(snapshot.currentTargets.kcal)} kcal
                  </Heading>
                  <View style={st.macroLine}>
                    <Text variant="small" color="textMuted">
                      Protein
                    </Text>
                    <Text variant="smallStrong" tabular>
                      {snapshot.currentTargets.protein}g
                    </Text>
                  </View>
                  <View style={st.macroLine}>
                    <Text variant="small" color="textMuted">
                      Fat
                    </Text>
                    <Text variant="smallStrong" tabular>
                      {snapshot.currentTargets.fat}g
                    </Text>
                  </View>
                  <View style={st.macroLine}>
                    <Text variant="small" color="textMuted">
                      Carbs
                    </Text>
                    <Text variant="smallStrong" tabular>
                      {snapshot.currentTargets.carbs}g
                    </Text>
                  </View>
                </View>

                <View style={[st.compareCol, st.compareColProposed]}>
                  <Text variant="caption" color="primary">
                    PROPOSED
                  </Text>
                  <Heading level={3} color="primary" tabular>
                    {formatKcal(snapshot.proposedTargets.kcal)} kcal
                  </Heading>
                  <View style={st.macroLine}>
                    <Text variant="small" color="textMuted">
                      Protein
                    </Text>
                    <Text variant="smallStrong" tabular>
                      {snapshot.proposedTargets.protein}g
                    </Text>
                  </View>
                  <View style={st.macroLine}>
                    <Text variant="small" color="textMuted">
                      Fat
                    </Text>
                    <Text variant="smallStrong" tabular>
                      {snapshot.proposedTargets.fat}g
                    </Text>
                  </View>
                  <View style={st.macroLine}>
                    <Text variant="small" color="textMuted">
                      Carbs
                    </Text>
                    <Text variant="smallStrong" tabular>
                      {snapshot.proposedTargets.carbs}g
                    </Text>
                  </View>
                </View>
              </View>

              <View style={st.deltaRow}>
                <Badge label={signedInt(kcalDelta, "kcal")} tone={kcalDelta >= 0 ? "success" : "primary"} />
                {proteinDelta !== 0 ? <Badge label={signedInt(proteinDelta, "g P")} tone="protein" /> : null}
                {fatDelta !== 0 ? <Badge label={signedInt(fatDelta, "g F")} tone="fat" /> : null}
                {carbsDelta !== 0 ? <Badge label={signedInt(carbsDelta, "g C")} tone="carbs" /> : null}
              </View>
            </>
          )}
        </View>
      </ScrollView>
    </Sheet>
  );
}
