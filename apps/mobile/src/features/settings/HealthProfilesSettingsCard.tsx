import { Switch, View } from "react-native";
import {
  ALLERGEN_IDS,
  ALLERGEN_META,
  HEALTH_GUIDANCE_DISCLAIMER,
  HEALTH_PROFILE_IDS,
  HEALTH_PROFILE_META,
} from "@diana/contracts";
import { foodLogActions, useFoodLog } from "@/store/foodLogStore";
import { Badge, Card, Heading, Icon, Tappable, Text, radius, space, themedStyles, useColors } from "@/ui";

const useSt = themedStyles((c) => ({
  disclaimerBox: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: space.sm,
    padding: space.md,
    borderRadius: radius.md,
    backgroundColor: c.warningBg,
    borderWidth: 1,
    borderColor: c.warning,
  },
  disclaimerBody: {
    flex: 1,
    gap: 4,
  },
  sectionCard: {
    gap: space.md,
  },
  sectionHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
  },
  profileList: {
    gap: space.sm,
  },
  profileRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.md,
    paddingTop: space.sm,
    borderTopWidth: 1,
    borderTopColor: c.border,
  },
  profileRowFirst: {
    paddingTop: 0,
    borderTopWidth: 0,
  },
  profileInfo: {
    flex: 1,
    gap: 2,
  },
  celiacNoteBox: {
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.md,
    backgroundColor: c.primarySoft,
    borderWidth: 1,
    borderColor: c.primaryTint,
  },
  allergenGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.xs,
  },
  allergenChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    minHeight: 38,
    paddingHorizontal: space.md,
    paddingVertical: space.xs,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.surfaceMuted,
  },
  allergenChipActive: {
    borderColor: c.danger,
    backgroundColor: c.dangerBg,
  },
}));

export function HealthProfilesSettingsCard() {
  const st = useSt();
  const c = useColors();
  const { state } = useFoodLog();
  const { enabledProfiles, enabledAllergens } = state.healthPreferences;

  const celiacEnabled = enabledProfiles.includes("celiac");

  return (
    <>
      <View style={st.disclaimerBox} accessible accessibilityRole="text">
        <Icon name="sparkle" size={18} color="warning" style={{ marginTop: 1 }} />
        <View style={st.disclaimerBody}>
          <Text variant="smallStrong" color="warning">
            General dietary guidance — not medical advice
          </Text>
          <Text variant="small" color="textBody">
            {HEALTH_GUIDANCE_DISCLAIMER}
          </Text>
        </View>
      </View>

      <Card style={st.sectionCard}>
        <View style={st.sectionHeader}>
          <View style={{ flex: 1, gap: 2 }}>
            <Heading level={3}>Health Profiles (on logged meals)</Heading>
            <Text variant="small" color="textMuted">
              All off by default. Enable profiles to see instant meal ratings and swap tips on Timeline &amp; Plan.
            </Text>
          </View>
          <Badge
            label={enabledProfiles.length > 0 ? `${enabledProfiles.length} active` : "Off"}
            tone={enabledProfiles.length > 0 ? "primary" : "neutral"}
          />
        </View>

        <View style={st.profileList}>
          {HEALTH_PROFILE_IDS.map((profileId, index) => {
            const meta = HEALTH_PROFILE_META[profileId];
            const active = enabledProfiles.includes(profileId);
            return (
              <View key={profileId} style={[st.profileRow, index === 0 ? st.profileRowFirst : null]}>
                <View style={st.profileInfo}>
                  <Text variant="bodyStrong">{meta.label}</Text>
                  <Text variant="small" color="textMuted">
                    {meta.description}
                  </Text>
                </View>
                <Switch
                  value={active}
                  onValueChange={() => foodLogActions.toggleHealthProfile(profileId)}
                  trackColor={{ false: c.borderStrong, true: c.primary }}
                  accessibilityLabel={`Toggle ${meta.label}`}
                />
              </View>
            );
          })}
        </View>

        {celiacEnabled ? (
          <View style={st.celiacNoteBox}>
            <Text variant="small" color="primary">
              Gluten is automatically checked whenever Celiac (Gluten-free) is enabled, including unverified-item
              warnings.
            </Text>
          </View>
        ) : null}
      </Card>

      <Card style={st.sectionCard}>
        <View style={st.sectionHeader}>
          <View style={{ flex: 1, gap: 2 }}>
            <Heading level={3}>Allergies &amp; Sensitivities</Heading>
            <Text variant="small" color="textMuted">
              Flag confirmed allergens, traces, and unverified items on logged and planned meals.
            </Text>
          </View>
          <Badge
            label={enabledAllergens.length > 0 ? `${enabledAllergens.length} selected` : "None"}
            tone={enabledAllergens.length > 0 ? "danger" : "neutral"}
          />
        </View>

        <View style={st.allergenGrid}>
          {ALLERGEN_IDS.map((allergenId) => {
            const meta = ALLERGEN_META[allergenId];
            const active = enabledAllergens.includes(allergenId);
            return (
              <Tappable
                key={allergenId}
                role="checkbox"
                label={`${meta.label}${active ? ", selected" : ""}`}
                selected={active}
                onPress={() => foodLogActions.toggleAllergen(allergenId)}
                style={[st.allergenChip, active ? st.allergenChipActive : null]}
              >
                <Icon
                  name={active ? "checkCircle" : "circleOutline"}
                  size={16}
                  color={active ? "danger" : "textSubtle"}
                />
                <Text variant="smallStrong" color={active ? "danger" : "text"}>
                  {meta.label}
                </Text>
              </Tappable>
            );
          })}
        </View>
      </Card>
    </>
  );
}
