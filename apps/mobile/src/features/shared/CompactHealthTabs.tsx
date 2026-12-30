import { View } from "react-native";
import type { MealHealthBadgeTone } from "@diana/contracts";
import type { CompactHealthChip } from "@/features/shared/healthHelpers";
import { Tappable, Text, radius, space, themedStyles } from "@/ui";

export type HealthTabKey = "primary" | "health";

const useSt = themedStyles((c) => ({
  healthStrip: {
    borderTopWidth: 1,
    borderTopColor: c.border,
    paddingTop: space.xs,
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.xs,
  },
  healthChip: {
    maxWidth: "100%",
    flexShrink: 1,
    minHeight: 28,
    justifyContent: "center",
    paddingHorizontal: space.sm,
    paddingVertical: 4,
    borderRadius: radius.pill,
    borderWidth: 1,
  },
  healthChipDanger: {
    backgroundColor: c.dangerBg,
    borderColor: c.danger,
  },
  healthChipWarning: {
    backgroundColor: c.warningBg,
    borderColor: c.warning,
  },
  healthChipSuccess: {
    backgroundColor: c.successBg,
    borderColor: c.success,
  },
  segmentedControl: {
    flexDirection: "row",
    padding: 3,
    borderRadius: radius.md,
    backgroundColor: c.surfaceMuted,
    borderWidth: 1,
    borderColor: c.border,
    gap: space.xs,
  },
  segmentBtn: {
    flex: 1,
    minHeight: 36,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: space.xs,
    paddingVertical: space.xs,
    paddingHorizontal: space.sm,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: "transparent",
  },
  segmentBtnActive: {
    backgroundColor: c.surfaceElevated,
    borderColor: c.border,
  },
  attentionBadge: {
    minWidth: 18,
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: radius.pill,
    alignItems: "center",
    justifyContent: "center",
  },
  attentionBadgeDanger: {
    backgroundColor: c.dangerBg,
  },
  attentionBadgeWarning: {
    backgroundColor: c.warningBg,
  },
}));

type CompactHealthStripProps = {
  chips: readonly CompactHealthChip[];
  onPressHealth?: () => void;
};

export function CompactHealthStrip({ chips, onPressHealth }: CompactHealthStripProps) {
  const st = useSt();
  if (chips.length === 0) return null;

  const chipToneStyle = (tone: MealHealthBadgeTone) => {
    switch (tone) {
      case "danger":
        return st.healthChipDanger;
      case "warning":
        return st.healthChipWarning;
      case "success":
        return st.healthChipSuccess;
    }
  };

  return (
    <View style={st.healthStrip}>
      {chips.map((chip) =>
        onPressHealth ? (
          <Tappable
            key={chip.key}
            label={`${chip.label}. Open Health & Allergies`}
            hitSlop={6}
            onPress={onPressHealth}
            style={[st.healthChip, chipToneStyle(chip.tone)]}
          >
            <Text variant="caption" color={chip.tone}>
              {chip.label}
            </Text>
          </Tappable>
        ) : (
          <View key={chip.key} style={[st.healthChip, chipToneStyle(chip.tone)]}>
            <Text variant="caption" color={chip.tone}>
              {chip.label}
            </Text>
          </View>
        ),
      )}
    </View>
  );
}

type HealthSegmentedTabsProps = {
  primaryLabel: string;
  activeTab: HealthTabKey;
  onSelectTab: (tab: HealthTabKey) => void;
  attentionCount: number;
  hasDanger: boolean;
  primaryHasError?: boolean;
};

export function HealthSegmentedTabs({
  primaryLabel,
  activeTab,
  onSelectTab,
  attentionCount,
  hasDanger,
  primaryHasError = false,
}: HealthSegmentedTabsProps) {
  const st = useSt();

  return (
    <View style={st.segmentedControl} accessibilityRole="tablist">
      <Tappable
        label={primaryHasError ? `${primaryLabel}, has validation errors` : primaryLabel}
        role="tab"
        selected={activeTab === "primary"}
        onPress={() => onSelectTab("primary")}
        style={[st.segmentBtn, activeTab === "primary" ? st.segmentBtnActive : null]}
      >
        <Text variant="smallStrong" color={activeTab === "primary" ? "text" : "textMuted"}>
          {primaryLabel}
        </Text>
        {primaryHasError && activeTab === "health" ? (
          <View style={[st.attentionBadge, st.attentionBadgeDanger]}>
            <Text variant="caption" color="danger">
              !
            </Text>
          </View>
        ) : null}
      </Tappable>
      <Tappable
        label={attentionCount > 0 ? `Health & Allergies, ${attentionCount} needing attention` : "Health & Allergies"}
        role="tab"
        selected={activeTab === "health"}
        onPress={() => onSelectTab("health")}
        style={[st.segmentBtn, activeTab === "health" ? st.segmentBtnActive : null]}
      >
        <Text variant="smallStrong" color={activeTab === "health" ? "text" : "textMuted"}>
          Health &amp; Allergies
        </Text>
        {attentionCount > 0 ? (
          <View style={[st.attentionBadge, hasDanger ? st.attentionBadgeDanger : st.attentionBadgeWarning]}>
            <Text variant="caption" color={hasDanger ? "danger" : "warning"} tabular>
              {attentionCount}
            </Text>
          </View>
        ) : null}
      </Tappable>
    </View>
  );
}
