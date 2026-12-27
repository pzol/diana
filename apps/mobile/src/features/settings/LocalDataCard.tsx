import { foodLogActions } from "@/store/foodLogStore";
import { Button, Card, Heading, Text, space, themedStyles } from "@/ui";

const useSt = themedStyles(() => ({
  sectionCard: {
    gap: space.md,
  },
}));

export function LocalDataCard() {
  const st = useSt();

  return (
    <Card style={st.sectionCard}>
      <Heading level={3}>Local Data</Heading>
      <Text variant="small" color="textMuted">
        Remove all locally stored food log entries on this device. Your targets, custom foods, and account settings stay
        intact.
      </Text>
      <Button
        title="Clear All Logs"
        icon="trash"
        variant="danger"
        size="sm"
        onPress={() => foodLogActions.clearAllLogs()}
      />
    </Card>
  );
}
