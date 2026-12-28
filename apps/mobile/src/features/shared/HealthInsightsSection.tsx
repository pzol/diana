import { View } from "react-native";
import { HEALTH_GUIDANCE_DISCLAIMER, type HealthProfileStatus, type MealHealthSummary } from "@diana/contracts";
import { Badge, Button, Text, radius, space, themedStyles, type BadgeTone } from "@/ui";
import { MealHealthPill } from "./MealHealthPill";

export type HealthInsightsSectionProps = {
  summary: MealHealthSummary;
  onOpenSettings?: () => void;
};

function toneForHealthProfileStatus(status: HealthProfileStatus): BadgeTone {
  switch (status) {
    case "supportive":
    case "safe":
      return "success";
    case "moderate":
    case "check-label":
      return "warning";
    case "limit":
    case "avoid":
      return "danger";
  }
}

const useSt = themedStyles((c) => ({
  section: {
    gap: space.sm,
  },
  healthHeroRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
  },
  allergenBannerDanger: {
    gap: space.xs,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.md,
    backgroundColor: c.dangerBg,
    borderWidth: 1,
    borderColor: c.danger,
  },
  allergenBannerWarning: {
    gap: space.xs,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.md,
    backgroundColor: c.warningBg,
    borderWidth: 1,
    borderColor: c.warning,
  },
  allergenGroup: {
    gap: 2,
  },
  profileCard: {
    gap: space.xs,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.md,
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.border,
  },
  profileCardHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
  },
  driverRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: space.xs,
  },
  driverText: {
    flex: 1,
  },
  profileTipBox: {
    gap: 2,
    marginTop: 2,
    paddingHorizontal: space.sm,
    paddingVertical: space.xs,
    borderRadius: radius.sm,
    backgroundColor: c.primarySoft,
    borderWidth: 1,
    borderColor: c.primaryTint,
  },
  noteBoxWarning: {
    gap: 4,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.md,
    backgroundColor: c.warningBg,
    borderWidth: 1,
    borderColor: c.warning,
  },
  noteBoxMuted: {
    gap: 4,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.md,
    backgroundColor: c.surfaceMuted,
    borderWidth: 1,
    borderColor: c.border,
  },
}));

export function HealthInsightsSection({ summary, onOpenSettings }: HealthInsightsSectionProps) {
  const st = useSt();

  const containsAlerts = summary.allergenAlerts.filter((a) => a.status === "contains");
  const traceAlerts = summary.allergenAlerts.filter((a) => a.status === "traces");
  const unverifiedAlerts = summary.allergenAlerts.filter((a) => a.status === "unverified");
  const hasAnyAllergenBanner = containsAlerts.length > 0 || traceAlerts.length > 0 || unverifiedAlerts.length > 0;

  return (
    <View style={st.section}>
      <View style={st.healthHeroRow}>
        <Text variant="smallStrong" color="textMuted">
          HEALTH &amp; ALLERGIES
        </Text>
        <MealHealthPill badge={summary.badge} />
      </View>

      {hasAnyAllergenBanner ? (
        <View style={containsAlerts.length > 0 ? st.allergenBannerDanger : st.allergenBannerWarning}>
          {containsAlerts.length > 0 ? (
            <View style={st.allergenGroup}>
              <Text variant="caption" color="danger">
                CONTAINS
              </Text>
              {containsAlerts.map((alert) => (
                <Text key={`contains-${alert.allergenId}`} variant="small" color="textBody">
                  <Text variant="smallStrong" color="danger">
                    {alert.label}:
                  </Text>{" "}
                  {alert.triggerItems.join(", ")}
                </Text>
              ))}
            </View>
          ) : null}

          {traceAlerts.length > 0 ? (
            <View style={st.allergenGroup}>
              <Text variant="caption" color="warning">
                MAY CONTAIN / TRACES
              </Text>
              {traceAlerts.map((alert) => (
                <Text key={`traces-${alert.allergenId}`} variant="small" color="textBody">
                  <Text variant="smallStrong" color="warning">
                    {alert.label}:
                  </Text>{" "}
                  {alert.triggerItems.join(", ")}
                </Text>
              ))}
            </View>
          ) : null}

          {unverifiedAlerts.length > 0 ? (
            <View style={st.allergenGroup}>
              <Text variant="caption" color="warning">
                UNVERIFIED — CHECK LABEL
              </Text>
              {unverifiedAlerts.map((alert) => (
                <Text key={`unverified-${alert.allergenId}`} variant="small" color="textBody">
                  <Text variant="smallStrong" color="warning">
                    {alert.label}:
                  </Text>{" "}
                  {alert.unverifiedItems.join(", ")}
                </Text>
              ))}
            </View>
          ) : null}
        </View>
      ) : null}

      {summary.profileRatings.map((rating) => (
        <View key={rating.profileId} style={st.profileCard}>
          <View style={st.profileCardHeader}>
            <Text variant="bodyStrong" style={{ flex: 1 }}>
              {rating.label}
            </Text>
            <Badge label={rating.statusLabel} tone={toneForHealthProfileStatus(rating.status)} />
          </View>

          {rating.drivers.slice(0, 3).map((driver, idx) => (
            <View key={idx} style={st.driverRow}>
              <Text variant="smallStrong" color="textMuted">
                •
              </Text>
              <Text variant="small" color="textMuted" style={st.driverText}>
                {driver}
              </Text>
            </View>
          ))}

          {rating.recommendations.length > 0 ? (
            <View style={st.profileTipBox}>
              {rating.recommendations.slice(0, 2).map((tip, idx) => (
                <Text key={idx} variant="small" color="textBody">
                  <Text variant="smallStrong" color="primary">
                    Tip:{" "}
                  </Text>
                  {tip}
                </Text>
              ))}
            </View>
          ) : null}
        </View>
      ))}

      <View style={summary.hasUnverifiedItems ? st.noteBoxWarning : st.noteBoxMuted}>
        <Text variant="caption" color={summary.hasUnverifiedItems ? "warning" : "textMuted"}>
          {summary.metadataSummary}
        </Text>
        <Text variant="caption" color="textMuted">
          {HEALTH_GUIDANCE_DISCLAIMER}
        </Text>
      </View>

      {onOpenSettings ? (
        <Button
          title="Health & Allergies settings"
          icon="settings"
          variant="outline"
          size="sm"
          onPress={onOpenSettings}
        />
      ) : null}
    </View>
  );
}
