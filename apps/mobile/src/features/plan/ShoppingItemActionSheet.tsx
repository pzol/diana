import { useMemo, useState } from "react";
import { ScrollView, View } from "react-native";
import {
  formatGramsWithUnit,
  SHOPPING_AISLE_LABELS,
  SHOPPING_AISLE_ORDER,
  type ShoppingAisle,
  type ShoppingListViewItem,
  type ShoppingManualItem,
} from "@diana/contracts";
import { Badge, Button, Card, Icon, Sheet, Tappable, Text, TextField, themedStyles, layout, radius, space } from "@/ui";
import { buildRemovalBreakdown } from "./shoppingSheetHelpers";

export type ShoppingItemActionTarget =
  { kind: "list-item"; item: ShoppingListViewItem } | { kind: "manual-item"; item: ShoppingManualItem };

type ActionSheetMode = "menu" | "edit-quantity" | "aisle" | "confirm-remove";

export type ShoppingItemActionSheetProps = {
  visible: boolean;
  target: ShoppingItemActionTarget | null;
  initialMode?: "menu" | "confirm-remove";
  editableManualItem?: ShoppingManualItem;
  ownerDisplayName?: string;
  rangeLabel: string;
  onClose: () => void;
  onAlreadyHaveIt: (item: ShoppingListViewItem) => Promise<void> | void;
  onEditManualQuantity: (
    item: ShoppingManualItem,
    patch: { grams?: number; quantityLabel?: string },
  ) => Promise<void> | void;
  onMoveToAisle: (target: ShoppingItemActionTarget, aisle: ShoppingAisle) => Promise<void> | void;
  onRemoveManualItem: (item: ShoppingManualItem) => Promise<void> | void;
  onRemoveOnlyAddedPortion: (item: ShoppingListViewItem) => Promise<void> | void;
  onRemoveAllOfItem: (item: ShoppingListViewItem) => Promise<void> | void;
};

const useSt = themedStyles((c) => ({
  body: {
    padding: space.lg,
    gap: space.sm,
  },
  actionRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    minHeight: layout.touch + 6,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.surface,
    gap: space.sm,
  },
  actionRowDanger: {
    borderColor: c.danger,
    backgroundColor: c.dangerBg,
  },
  actionLeft: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
  },
  actionTextCol: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  aisleList: {
    gap: space.xs,
    padding: space.lg,
  },
  aisleRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    minHeight: layout.touch,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.surface,
  },
  aisleRowActive: {
    borderColor: c.primary,
    backgroundColor: c.primarySoft,
  },
  breakdownCard: {
    gap: space.xs,
  },
  buttonStack: {
    gap: space.sm,
    paddingTop: space.xs,
  },
  inlineButtons: {
    flexDirection: "row",
    gap: space.sm,
    paddingTop: space.xs,
  },
}));

export function ShoppingItemActionSheet(props: ShoppingItemActionSheetProps) {
  if (!props.visible || !props.target) return null;
  const initialMode = props.initialMode ?? "menu";
  const targetKey =
    props.target.kind === "list-item"
      ? `list:${props.target.item.key}:${initialMode}`
      : `manual:${props.target.item.id}:${initialMode}`;
  return <ShoppingItemActionSheetContent key={targetKey} {...props} target={props.target} />;
}

function ShoppingItemActionSheetContent({
  visible,
  target,
  initialMode = "menu",
  editableManualItem,
  ownerDisplayName,
  rangeLabel,
  onClose,
  onAlreadyHaveIt,
  onEditManualQuantity,
  onMoveToAisle,
  onRemoveManualItem,
  onRemoveOnlyAddedPortion,
  onRemoveAllOfItem,
}: Omit<ShoppingItemActionSheetProps, "target"> & { target: ShoppingItemActionTarget }) {
  const st = useSt();
  const effectiveManualItem = target.kind === "manual-item" ? target.item : editableManualItem;

  const breakdown = useMemo(() => {
    if (target.kind !== "list-item") return null;
    return buildRemovalBreakdown({
      item: target.item,
      ...(ownerDisplayName ? { ownerDisplayName } : {}),
      rangeLabel,
    });
  }, [target, ownerDisplayName, rangeLabel]);

  const isLegacyPlannedItem = target.kind === "list-item" && target.item.plannedGrams > 0;
  const startedInConfirmRemove = initialMode === "confirm-remove" && isLegacyPlannedItem;
  const [mode, setMode] = useState<ActionSheetMode>(() => (startedInConfirmRemove ? "confirm-remove" : "menu"));
  const [gramsDraft, setGramsDraft] = useState(() =>
    effectiveManualItem?.grams !== undefined ? String(Math.round(effectiveManualItem.grams)) : "",
  );
  const [labelDraft, setLabelDraft] = useState(() => effectiveManualItem?.quantityLabel ?? "");
  const [labelManuallyEdited, setLabelManuallyEdited] = useState(false);

  const handleGramsDraftChange = (text: string) => {
    setGramsDraft(text);
    if (!labelManuallyEdited) {
      const trimmed = text.trim();
      if (!trimmed) {
        setLabelDraft("");
        return;
      }
      const parsed = Number(trimmed.replace(",", "."));
      if (Number.isFinite(parsed) && parsed > 0) {
        setLabelDraft(formatGramsWithUnit(Math.round(parsed * 100) / 100));
      }
    }
  };

  const itemName = target.item.name;
  const currentAisle = target.item.aisle;

  const sheetTitle =
    mode === "aisle"
      ? "Move to aisle"
      : mode === "edit-quantity"
        ? "Edit quantity"
        : mode === "confirm-remove" && breakdown
          ? breakdown.title
          : itemName;

  const sheetSubtitle =
    mode === "menu"
      ? target.kind === "list-item"
        ? target.item.requiredLabel
        : (target.item.quantityLabel ?? SHOPPING_AISLE_LABELS[currentAisle])
      : itemName;

  const handleSaveQuantity = () => {
    if (!effectiveManualItem) return;
    const trimmedGrams = gramsDraft.trim();
    const parsedGrams = trimmedGrams ? Number(trimmedGrams.replace(",", ".")) : undefined;
    const trimmedLabel = labelDraft.trim();

    const patch: { grams?: number; quantityLabel?: string } = {};
    if (parsedGrams !== undefined && Number.isFinite(parsedGrams) && parsedGrams > 0) {
      const rounded = Math.round(parsedGrams * 100) / 100;
      patch.grams = rounded;
      patch.quantityLabel = trimmedLabel || formatGramsWithUnit(rounded);
    } else if (trimmedLabel) {
      patch.quantityLabel = trimmedLabel;
    }

    void onEditManualQuantity(effectiveManualItem, patch);
    onClose();
  };

  const handleRemoveTap = () => {
    if (target.kind === "manual-item") {
      void onRemoveManualItem(target.item);
      onClose();
      return;
    }
    if (isLegacyPlannedItem) {
      setMode("confirm-remove");
      return;
    }
    void onRemoveAllOfItem(target.item);
    onClose();
  };

  const handleBack = () => {
    if (mode === "confirm-remove" && startedInConfirmRemove) {
      onClose();
      return;
    }
    setMode("menu");
  };

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      onBack={mode !== "menu" ? handleBack : undefined}
      title={sheetTitle}
      subtitle={sheetSubtitle}
      variant="bottom"
    >
      {mode === "menu" ? (
        <View style={st.body}>
          {target.kind === "list-item" && target.item.plannedGrams > 0 ? (
            <Tappable
              label={`Mark ${itemName} as already have it`}
              onPress={() => {
                void onAlreadyHaveIt(target.item);
                onClose();
              }}
              style={st.actionRow}
            >
              <View style={st.actionLeft}>
                <Icon name="checkCircle" size={20} color="success" />
                <View style={st.actionTextCol}>
                  <Text variant="bodyStrong">Already have it</Text>
                  <Text variant="caption" color="textMuted">
                    Hide for this trip · Undo anytime
                  </Text>
                </View>
              </View>
              <Icon name="chevronRight" size={18} color="textMuted" />
            </Tappable>
          ) : null}

          {effectiveManualItem ? (
            <Tappable
              label={`Edit quantity for ${itemName}`}
              onPress={() => setMode("edit-quantity")}
              style={st.actionRow}
            >
              <View style={st.actionLeft}>
                <Icon name="pencil" size={20} color="primary" />
                <View style={st.actionTextCol}>
                  <Text variant="bodyStrong">Edit quantity</Text>
                  <Text variant="caption" color="textMuted">
                    {effectiveManualItem.quantityLabel ?? "Set grams or pack label"}
                  </Text>
                </View>
              </View>
              <Icon name="chevronRight" size={18} color="textMuted" />
            </Tappable>
          ) : null}

          <Tappable label={`Move ${itemName} to another aisle`} onPress={() => setMode("aisle")} style={st.actionRow}>
            <View style={st.actionLeft}>
              <Icon name="swapVertical" size={20} color="text" />
              <View style={st.actionTextCol}>
                <Text variant="bodyStrong">Move to aisle</Text>
                <Text variant="caption" color="textMuted">
                  Remembered for future lists
                </Text>
              </View>
            </View>
            <Badge label={SHOPPING_AISLE_LABELS[currentAisle]} tone="neutral" />
          </Tappable>

          <Tappable
            label={`Remove ${itemName} from shopping list`}
            onPress={handleRemoveTap}
            style={[st.actionRow, st.actionRowDanger]}
          >
            <View style={st.actionLeft}>
              <Icon name="trash" size={20} color="danger" />
              <View style={st.actionTextCol}>
                <Text variant="bodyStrong" color="danger">
                  Remove from shopping list
                </Text>
                {isLegacyPlannedItem ? (
                  <Text variant="caption" color="danger">
                    Used by planned or added meals
                  </Text>
                ) : null}
              </View>
            </View>
          </Tappable>
        </View>
      ) : mode === "edit-quantity" && effectiveManualItem ? (
        <View style={st.body}>
          {effectiveManualItem.grams !== undefined || effectiveManualItem.foodId !== undefined ? (
            <TextField
              label="Weight (grams)"
              value={gramsDraft}
              onChangeText={handleGramsDraftChange}
              keyboardType="decimal-pad"
              suffix="g"
              placeholder="e.g. 400"
              autoFocus
            />
          ) : null}
          <TextField
            label="Quantity label"
            value={labelDraft}
            onChangeText={(text) => {
              setLabelManuallyEdited(true);
              setLabelDraft(text);
            }}
            placeholder="e.g. 2 packs, 400 g"
            autoFocus={effectiveManualItem.grams === undefined && effectiveManualItem.foodId === undefined}
          />
          <View style={st.inlineButtons}>
            <Button title="Cancel" variant="outline" onPress={() => setMode("menu")} style={{ flex: 1 }} />
            <Button title="Save" onPress={handleSaveQuantity} style={{ flex: 1 }} />
          </View>
        </View>
      ) : mode === "aisle" ? (
        <ScrollView contentContainerStyle={st.aisleList}>
          {SHOPPING_AISLE_ORDER.map((aisle) => {
            const active = aisle === currentAisle;
            return (
              <Tappable
                key={aisle}
                label={`Move to ${SHOPPING_AISLE_LABELS[aisle]}`}
                selected={active}
                onPress={() => {
                  void onMoveToAisle(target, aisle);
                  onClose();
                }}
                style={[st.aisleRow, active ? st.aisleRowActive : null]}
              >
                <Text variant="bodyStrong" color={active ? "primary" : "text"}>
                  {SHOPPING_AISLE_LABELS[aisle]}
                </Text>
                {active ? <Icon name="check" size={18} color="primary" /> : null}
              </Tappable>
            );
          })}
        </ScrollView>
      ) : mode === "confirm-remove" && target.kind === "list-item" && breakdown ? (
        <View style={st.body}>
          <Card tone="muted" style={st.breakdownCard}>
            {breakdown.lines.map((line, idx) => (
              <Text
                key={idx}
                variant={idx === breakdown.lines.length - 1 ? "caption" : "small"}
                color={idx === breakdown.lines.length - 1 ? "textMuted" : "text"}
              >
                {line}
              </Text>
            ))}
          </Card>

          <View style={st.buttonStack}>
            {breakdown.canRemoveOnlyAdded ? (
              <Button
                title={`Remove only added ${formatGramsWithUnit(breakdown.addedGrams)}`}
                variant="secondary"
                fullWidth
                onPress={() => {
                  void onRemoveOnlyAddedPortion(target.item);
                  onClose();
                }}
              />
            ) : null}
            <Button
              title={`Remove all ${formatGramsWithUnit(breakdown.totalGrams)}`}
              variant="danger"
              fullWidth
              onPress={() => {
                void onRemoveAllOfItem(target.item);
                onClose();
              }}
            />
            <Button title="Cancel" variant="outline" fullWidth onPress={handleBack} />
          </View>
        </View>
      ) : null}
    </Sheet>
  );
}
