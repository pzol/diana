import { useCallback, useState } from "react";
import { ScrollView, View } from "react-native";
import type { SystemPermissionId } from "@/features/settings/systemPermissionsCore";
import type { LaunchPromptPermissionConfig } from "@/lib/permissionOnboarding";
import { Badge, Button, Card, Heading, Icon, Sheet, Text, radius, space, themedStyles } from "@/ui";

export type NewPermissionOnboardingSheetProps = {
  visible: boolean;
  items: readonly LaunchPromptPermissionConfig[];
  onEnable: (id: SystemPermissionId) => Promise<boolean> | boolean;
  onDismiss: () => void;
};

const useSt = themedStyles((c) => ({
  content: {
    paddingHorizontal: space.lg,
    paddingTop: space.md,
    paddingBottom: space.md,
    gap: space.md,
  },
  card: {
    gap: space.sm,
  },
  cardHeader: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: space.md,
  },
  iconCircle: {
    width: 40,
    height: 40,
    borderRadius: radius.pill,
    backgroundColor: c.primarySoft,
    alignItems: "center",
    justifyContent: "center",
  },
  cardText: {
    flex: 1,
    gap: 4,
  },
  badgeRow: {
    flexDirection: "row",
    flexWrap: "wrap",
  },
  actions: {
    gap: space.xs,
  },
  footnote: {
    textAlign: "center",
    paddingTop: space.xs,
  },
  listScroll: {
    maxHeight: 420,
  },
}));

export function NewPermissionOnboardingSheet({
  visible,
  items,
  onEnable,
  onDismiss,
}: NewPermissionOnboardingSheetProps) {
  const st = useSt();
  const [busyId, setBusyId] = useState<SystemPermissionId | null>(null);
  const [anyEnabled, setAnyEnabled] = useState(false);

  const handleEnable = useCallback(
    async (id: SystemPermissionId) => {
      if (busyId !== null) return;
      setBusyId(id);
      try {
        const granted = await onEnable(id);
        if (granted) {
          setAnyEnabled(true);
        }
      } finally {
        setBusyId(null);
      }
    },
    [busyId, onEnable],
  );

  if (!visible || items.length === 0) return null;

  const isSingle = items.length === 1;
  const singleItem = isSingle ? items[0] : null;

  const cardsContent = (
    <>
      {items.map((item) => (
        <Card key={item.id} style={st.card}>
          <View style={st.cardHeader}>
            <View style={st.iconCircle}>
              <Icon name={item.icon} size={20} color="primary" />
            </View>
            <View style={st.cardText}>
              <Heading level={3}>{item.title}</Heading>
              <Text variant={isSingle ? "body" : "small"} color="textMuted">
                {item.description}
              </Text>
            </View>
          </View>
          <View style={st.badgeRow}>
            <Badge label={item.privacyNote} tone="neutral" />
          </View>
          {!isSingle ? (
            <Button
              title={item.enableLabel}
              icon={item.icon}
              variant="primary"
              size="sm"
              fullWidth
              loading={busyId === item.id}
              disabled={busyId !== null && busyId !== item.id}
              onPress={() => void handleEnable(item.id)}
            />
          ) : null}
        </Card>
      ))}
      <Text variant="caption" color="textSubtle" style={st.footnote}>
        Won&apos;t ask again · Manage anytime in Privacy &amp; Diagnostics
      </Text>
    </>
  );

  return (
    <Sheet
      visible={visible}
      onClose={onDismiss}
      title="New Permission Available"
      dismissible={busyId === null}
      footer={
        isSingle && singleItem ? (
          <View style={st.actions}>
            <Button
              title={singleItem.enableLabel}
              icon={singleItem.icon}
              variant="primary"
              fullWidth
              loading={busyId === singleItem.id}
              onPress={() => void handleEnable(singleItem.id)}
            />
            <Button title="Not Now" variant="ghost" fullWidth disabled={busyId !== null} onPress={onDismiss} />
          </View>
        ) : (
          <Button
            title={anyEnabled ? "Done" : "Not Now"}
            variant="secondary"
            fullWidth
            disabled={busyId !== null}
            onPress={onDismiss}
          />
        )
      }
    >
      {isSingle ? (
        <View style={st.content}>{cardsContent}</View>
      ) : (
        <ScrollView style={st.listScroll} contentContainerStyle={st.content} showsVerticalScrollIndicator={false}>
          {cardsContent}
        </ScrollView>
      )}
    </Sheet>
  );
}
