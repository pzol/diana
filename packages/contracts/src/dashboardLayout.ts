import { z } from "zod";

export const DASHBOARD_CARD_IDS = [
  "today_macros",
  "weekly_review",
  "weight_trend",
  "activity",
  "dynamic_tdee",
  "goal_plan",
  "calorie_ema",
  "weekly_macros",
  "alcohol_trend",
  "bowel_trend",
] as const;

export const DEFAULT_DASHBOARD_CARD_ORDER = DASHBOARD_CARD_IDS;

export const DashboardCardIdSchema = z.enum(DASHBOARD_CARD_IDS);
export type DashboardCardId = z.infer<typeof DashboardCardIdSchema>;

export const DashboardLayoutSchema = z.object({
  order: z.array(DashboardCardIdSchema),
  hidden: z.array(DashboardCardIdSchema),
});
export type DashboardLayout = z.infer<typeof DashboardLayoutSchema>;

export const DEFAULT_DASHBOARD_LAYOUT: DashboardLayout = {
  order: [...DEFAULT_DASHBOARD_CARD_ORDER],
  hidden: [],
};

const DASHBOARD_CARD_ID_SET: ReadonlySet<string> = new Set(DASHBOARD_CARD_IDS);

function isDashboardCardId(value: unknown): value is DashboardCardId {
  return typeof value === "string" && DASHBOARD_CARD_ID_SET.has(value);
}

function isDefaultOrder(order: readonly DashboardCardId[]): boolean {
  return (
    order.length === DEFAULT_DASHBOARD_CARD_ORDER.length &&
    order.every((id, index) => id === DEFAULT_DASHBOARD_CARD_ORDER[index])
  );
}

export function normalizeDashboardLayout(raw: unknown): DashboardLayout {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return {
      order: [...DEFAULT_DASHBOARD_CARD_ORDER],
      hidden: [],
    };
  }

  const record = raw as Record<string, unknown>;
  const rawOrder = Array.isArray(record["order"]) ? record["order"] : [];
  const rawHidden = Array.isArray(record["hidden"]) ? record["hidden"] : [];

  const order: DashboardCardId[] = [];
  const seenOrder = new Set<DashboardCardId>();
  for (const item of rawOrder) {
    if (isDashboardCardId(item) && !seenOrder.has(item)) {
      seenOrder.add(item);
      order.push(item);
    }
  }
  for (const id of DEFAULT_DASHBOARD_CARD_ORDER) {
    if (!seenOrder.has(id)) {
      seenOrder.add(id);
      order.push(id);
    }
  }

  const hiddenSet = new Set<DashboardCardId>();
  for (const item of rawHidden) {
    if (isDashboardCardId(item)) {
      hiddenSet.add(item);
    }
  }
  const hidden = order.filter((id) => hiddenSet.has(id));

  return { order, hidden };
}

export function setDashboardCardVisible(
  layout: DashboardLayout,
  cardId: DashboardCardId,
  visible: boolean,
): DashboardLayout {
  const normalized = normalizeDashboardLayout(layout);
  const hiddenSet = new Set<DashboardCardId>(normalized.hidden);
  if (visible) {
    hiddenSet.delete(cardId);
  } else {
    hiddenSet.add(cardId);
  }
  return {
    order: normalized.order,
    hidden: normalized.order.filter((id) => hiddenSet.has(id)),
  };
}

export function reorderDashboardCards(layout: DashboardLayout, fromIndex: number, toIndex: number): DashboardLayout {
  const normalized = normalizeDashboardLayout(layout);
  const length = normalized.order.length;
  if (
    !Number.isInteger(fromIndex) ||
    !Number.isInteger(toIndex) ||
    fromIndex < 0 ||
    fromIndex >= length ||
    toIndex < 0 ||
    toIndex >= length ||
    fromIndex === toIndex
  ) {
    return normalized;
  }

  const nextOrder = [...normalized.order];
  const [moved] = nextOrder.splice(fromIndex, 1);
  if (moved === undefined) {
    return normalized;
  }
  nextOrder.splice(toIndex, 0, moved);

  const hiddenSet = new Set<DashboardCardId>(normalized.hidden);
  return {
    order: nextOrder,
    hidden: nextOrder.filter((id) => hiddenSet.has(id)),
  };
}

export function moveDashboardCard(
  layout: DashboardLayout,
  cardId: DashboardCardId,
  direction: "up" | "down",
): DashboardLayout {
  const normalized = normalizeDashboardLayout(layout);
  const index = normalized.order.indexOf(cardId);
  if (index === -1) {
    return normalized;
  }
  const targetIndex = direction === "up" ? index - 1 : index + 1;
  return reorderDashboardCards(normalized, index, targetIndex);
}

export function isDefaultDashboardLayout(layout: DashboardLayout): boolean {
  const normalized = normalizeDashboardLayout(layout);
  return normalized.hidden.length === 0 && isDefaultOrder(normalized.order);
}

export function formatDashboardLayoutSubtitle(layout: DashboardLayout): string {
  const normalized = normalizeDashboardLayout(layout);
  if (isDefaultDashboardLayout(normalized)) {
    return `Default layout · All ${DEFAULT_DASHBOARD_CARD_ORDER.length} cards`;
  }
  const total = normalized.order.length;
  const visibleCount = total - normalized.hidden.length;
  if (isDefaultOrder(normalized.order)) {
    return `${visibleCount} of ${total} cards shown`;
  }
  return `${visibleCount} of ${total} cards · Custom order`;
}
