import { ScrollView, View } from "react-native";
import { Icon, Sheet, Tappable, Text, radius, space, themedStyles } from "@/ui";
import type { QuickAddActionId, QuickAddMenuItem, QuickAddMenuSection } from "./quickAddMenuHelpers";

type QuickAddMenuSheetProps = {
  visible: boolean;
  sections: readonly QuickAddMenuSection[];
  onClose: () => void;
  onSelect: (actionId: QuickAddActionId) => void;
};

type QuickAddMenuRow = [QuickAddMenuItem, QuickAddMenuItem | null];

function pairItems(items: readonly QuickAddMenuItem[]): QuickAddMenuRow[] {
  const rows: QuickAddMenuRow[] = [];
  for (let i = 0; i < items.length; i += 2) {
    rows.push([items[i]!, items[i + 1] ?? null]);
  }
  return rows;
}

const useSt = themedStyles((c) => ({
  scroll: {
    flexShrink: 1,
    minHeight: 0,
  },
  content: {
    paddingHorizontal: space.lg,
    paddingTop: space.sm,
    paddingBottom: space.sm,
    gap: space.md,
  },
  section: {
    gap: space.xs,
  },
  sectionTitle: {
    letterSpacing: 0.6,
  },
  grid: {
    gap: space.xs,
  },
  row: {
    flexDirection: "row",
    gap: space.xs,
  },
  tile: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    paddingHorizontal: space.sm,
    paddingVertical: space.sm,
    borderRadius: radius.md,
    backgroundColor: c.page,
    borderWidth: 1,
    borderColor: c.border,
  },
  iconBadge: {
    width: 32,
    height: 32,
    borderRadius: radius.sm,
    backgroundColor: c.primarySoft,
    alignItems: "center",
    justifyContent: "center",
  },
  tileText: {
    flex: 1,
    minWidth: 0,
    gap: 1,
  },
  spacer: {
    flex: 1,
  },
}));

export function QuickAddMenuSheet({ visible, sections, onClose, onSelect }: QuickAddMenuSheetProps) {
  const st = useSt();

  return (
    <Sheet visible={visible} variant="bottom" title="Add" onClose={onClose}>
      <ScrollView style={st.scroll} contentContainerStyle={st.content} showsVerticalScrollIndicator={false}>
        {sections.map((section) => {
          if (section.items.length === 0) return null;
          const rows = pairItems(section.items);
          return (
            <View key={section.id} style={st.section}>
              <Text variant="caption" color="textMuted" style={st.sectionTitle}>
                {section.title.toUpperCase()}
              </Text>
              <View style={st.grid}>
                {rows.map(([left, right]) => (
                  <View key={left.id} style={st.row}>
                    <QuickAddTile item={left} onSelect={onSelect} />
                    {right ? <QuickAddTile item={right} onSelect={onSelect} /> : <View style={st.spacer} />}
                  </View>
                ))}
              </View>
            </View>
          );
        })}
      </ScrollView>
    </Sheet>
  );
}

function QuickAddTile({ item, onSelect }: { item: QuickAddMenuItem; onSelect: (actionId: QuickAddActionId) => void }) {
  const st = useSt();

  return (
    <Tappable label={`${item.title} — ${item.subtitle}`} onPress={() => onSelect(item.id)} style={st.tile}>
      <View style={st.iconBadge}>
        <Icon name={item.icon} size={17} color="primary" />
      </View>
      <View style={st.tileText}>
        <Text variant="smallStrong" numberOfLines={1}>
          {item.title}
        </Text>
        <Text variant="caption" color="textMuted" numberOfLines={1}>
          {item.subtitle}
        </Text>
      </View>
    </Tappable>
  );
}
