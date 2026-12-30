import { Modal, Platform, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { formatKcal, type DateKey } from "@diana/contracts";
import { Button, Card, Heading, Icon, Tappable, Text, layout, radius, space, themedStyles } from "@/ui";

export type PostCommitFirstMeal = {
  date: DateKey;
  dayLabel: string;
  timeLabel: string;
  title: string;
  kcal: number;
};

export type PostCommitScreenProps = {
  visible: boolean;
  addedMealsCount: number;
  firstMeal: PostCommitFirstMeal | null;
  onOpenFoodLog: (targetDate: DateKey) => void;
  onBackToPlan: () => void;
  onUndo: () => void;
};

const useSt = themedStyles((c) => ({
  root: {
    flex: 1,
    backgroundColor: c.page,
  },
  container: {
    flex: 1,
    width: "100%",
    ...(Platform.OS === "web" ? { maxWidth: layout.maxContent } : {}),
    alignSelf: "center",
    paddingHorizontal: space.xl,
  },
  scrollContent: {
    flexGrow: 1,
    justifyContent: "center",
    gap: space.xl,
    paddingVertical: space.xxl,
  },
  hero: {
    alignItems: "center",
    gap: space.md,
  },
  badgeCircle: {
    width: 68,
    height: 68,
    borderRadius: radius.pill,
    backgroundColor: c.successBg,
    alignItems: "center",
    justifyContent: "center",
  },
  firstUpCard: {
    gap: space.sm,
  },
  firstUpDivider: {
    height: 1,
    backgroundColor: c.border,
    marginVertical: space.xs,
  },
  actions: {
    gap: space.md,
    paddingTop: space.md,
  },
  undoLink: {
    minHeight: layout.touch,
    alignItems: "center",
    justifyContent: "center",
  },
}));

export function PostCommitScreen({
  visible,
  addedMealsCount,
  firstMeal,
  onOpenFoodLog,
  onBackToPlan,
  onUndo,
}: PostCommitScreenProps) {
  const st = useSt();
  const insets = useSafeAreaInsets();

  if (!visible) return null;

  const mealCountCopy = `${addedMealsCount} ${addedMealsCount === 1 ? "meal is" : "meals are"} in your Food Log, ready to mark as eaten.`;

  return (
    <Modal
      visible
      animationType="slide"
      presentationStyle={Platform.OS === "ios" ? "fullScreen" : "pageSheet"}
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={onBackToPlan}
    >
      <View style={st.root}>
        <View
          style={[
            st.container,
            {
              paddingTop: Math.max(insets.top, space.lg),
              paddingBottom: Math.max(insets.bottom, space.xl),
            },
          ]}
        >
          <ScrollView contentContainerStyle={st.scrollContent} showsVerticalScrollIndicator={false}>
            <View style={st.hero}>
              <View style={st.badgeCircle}>
                <Icon name="checkCircle" size={38} color="success" />
              </View>
              <Heading level={1} align="center">
                Your week is planned
              </Heading>
              <Text variant="body" color="textMuted" align="center">
                {mealCountCopy}
              </Text>
            </View>

            {firstMeal ? (
              <Card style={st.firstUpCard}>
                <Text variant="caption" color="primary">
                  FIRST UP
                </Text>
                <Heading level={3}>{firstMeal.title}</Heading>
                <Text variant="smallStrong" color="textMuted" tabular>
                  {firstMeal.dayLabel} · {firstMeal.timeLabel} · {formatKcal(firstMeal.kcal)} kcal
                </Text>
                <View style={st.firstUpDivider} />
                <Text variant="small" color="textBody">
                  Tap Mark eaten when you&apos;ve had it. Changes to your plan show up there too.
                </Text>
              </Card>
            ) : null}
          </ScrollView>

          <View style={st.actions}>
            {firstMeal ? (
              <Button title="Open Food Log" fullWidth onPress={() => onOpenFoodLog(firstMeal.date)} />
            ) : null}
            <Button title="Back to plan" variant={firstMeal ? "outline" : "primary"} fullWidth onPress={onBackToPlan} />
            <Tappable label="Undo adding plan to Food Log" onPress={onUndo} style={st.undoLink}>
              <Text variant="smallStrong" color="textMuted">
                Undo
              </Text>
            </Tappable>
          </View>
        </View>
      </View>
    </Modal>
  );
}
