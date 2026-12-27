import { View } from "react-native";
import { formatGrams, formatKcal } from "@diana/contracts";
import { track } from "@/features/analytics";
import type { RepeatDayOption } from "@/store/foodLogEngine";
import { Card, Icon, Tappable, Text, themedStyles, radius, space } from "@/ui";

const useSt = themedStyles((c) => ({
  card: {
    gap: space.sm,
    marginBottom: space.md,
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.xs,
  },
  optionList: {
    gap: space.xs,
  },
  optionBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    backgroundColor: c.surfaceMuted,
    borderWidth: 1,
    borderColor: c.borderStrong,
    borderRadius: radius.md,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
  },
  iconWrap: {
    width: 34,
    height: 34,
    borderRadius: radius.sm,
    backgroundColor: c.primarySoft,
    alignItems: "center",
    justifyContent: "center",
  },
  optionBody: {
    flex: 1,
    gap: 2,
  },
  actionPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: space.sm,
    paddingVertical: 6,
    borderRadius: radius.pill,
    backgroundColor: c.primarySoft,
    borderWidth: 1,
    borderColor: c.primaryTint,
  },
}));

export function RepeatDayCard({
  options,
  onRepeat,
}: {
  options: readonly RepeatDayOption[];
  onRepeat: (option: RepeatDayOption) => void;
}) {
  const st = useSt();
  if (options.length === 0) return null;

  return (
    <Card style={st.card}>
      <View style={st.headerRow}>
        <Text variant="caption" color="textMuted">
          1-TAP REPEAT FULL DAY
        </Text>
        <Text variant="caption" color="textSubtle">
          Instant copy
        </Text>
      </View>

      <View style={st.optionList}>
        {options.map((opt) => (
          <Tappable
            key={`${opt.kind}-${opt.sourceDate}`}
            label={`${opt.label} (${opt.itemCount} ${opt.itemCount === 1 ? "item" : "items"}, ${formatKcal(opt.totals.kcal)} kcal)`}
            onPress={() => {
              track("food_entry_add", {
                source: "repeat_day",
                item_count: Math.max(1, Math.min(100, opt.itemCount)),
              });
              onRepeat(opt);
            }}
            style={st.optionBtn}
          >
            <View style={st.iconWrap}>
              <Icon name={opt.kind === "previous-day" ? "history" : "calendar"} size={18} color="primary" />
            </View>
            <View style={st.optionBody}>
              <Text variant="bodyStrong" numberOfLines={1}>
                {opt.label}
              </Text>
              <Text variant="caption" color="textMuted" numberOfLines={1} tabular>
                {opt.itemCount} {opt.itemCount === 1 ? "item" : "items"} · {formatKcal(opt.totals.kcal)} kcal · P{" "}
                {formatGrams(opt.totals.protein)} · F {formatGrams(opt.totals.fat)} · C {formatGrams(opt.totals.carbs)}
              </Text>
            </View>
            <View style={st.actionPill}>
              <Icon name="copy" size={14} color="primary" />
              <Text variant="caption" color="primary">
                Copy
              </Text>
            </View>
          </Tappable>
        ))}
      </View>
    </Card>
  );
}
