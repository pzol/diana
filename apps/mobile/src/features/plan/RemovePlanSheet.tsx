import { View } from "react-native";
import { Button, Sheet, Text, themedStyles, space } from "@/ui";

export type RemovePlanSheetProps = {
  visible: boolean;
  onClose: () => void;
  planTitle: string;
  uneatenCount: number;
  eatenCount: number;
  onRemoveFromFoodLog: () => void;
  onDeletePlanToo: () => void;
};

const useSt = themedStyles(() => ({
  content: {
    padding: space.lg,
    gap: space.lg,
  },
  actions: {
    gap: space.md,
  },
  actionGroup: {
    gap: space.xs,
  },
  helper: {
    textAlign: "center",
  },
}));

export function RemovePlanSheet({
  visible,
  onClose,
  planTitle,
  uneatenCount,
  eatenCount,
  onRemoveFromFoodLog,
  onDeletePlanToo,
}: RemovePlanSheetProps) {
  const st = useSt();

  const uneatenSentence = `${uneatenCount} ${uneatenCount === 1 ? "meal" : "meals"} you haven't marked as eaten will leave your Food Log.`;
  const eatenSentence = eatenCount > 0 ? ` ${eatenCount} eaten ${eatenCount === 1 ? "meal stays" : "meals stay"}.` : "";

  return (
    <Sheet visible={visible} variant="bottom" onClose={onClose} title="Remove this plan?" subtitle={planTitle}>
      <View style={st.content}>
        <Text variant="body" color="textBody">
          {`${uneatenSentence}${eatenSentence}`}
        </Text>

        <View style={st.actions}>
          <View style={st.actionGroup}>
            <Button title="Remove from Food Log" variant="outline" fullWidth onPress={onRemoveFromFoodLog} />
            <Text variant="caption" color="textMuted" style={st.helper}>
              Keeps the plan in My plans to use later
            </Text>
          </View>

          <View style={st.actionGroup}>
            <Button title="Delete plan too" variant="danger" fullWidth onPress={onDeletePlanToo} />
            <Text variant="caption" color="textMuted" style={st.helper}>
              You can restore it for 7 days
            </Text>
          </View>

          <Button title="Cancel" variant="ghost" fullWidth onPress={onClose} />
        </View>
      </View>
    </Sheet>
  );
}
