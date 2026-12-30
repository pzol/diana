import { clampHour, toDateKey, type DateKey, type Hour } from "@diana/contracts";

export type AddFoodInitialMode = "search" | "quick" | "custom";

export type AddFoodModalState = {
  visible: boolean;
  date: DateKey;
  hour: Hour;
  initialMode: AddFoodInitialMode;
  initialOpenScanner: boolean;
  initialOpenAiPhoto: boolean;
  initialOpenLabelScanner: boolean;
  requestId: number;
};

export type OpenAddFoodModalOptions = {
  initialMode?: AddFoodInitialMode;
  initialOpenScanner?: boolean;
  initialOpenAiPhoto?: boolean;
  initialOpenLabelScanner?: boolean;
};

export function createInitialAddFoodModalState(now = new Date()): AddFoodModalState {
  return {
    visible: false,
    date: toDateKey(now),
    hour: clampHour(now.getHours()),
    initialMode: "search",
    initialOpenScanner: false,
    initialOpenAiPhoto: false,
    initialOpenLabelScanner: false,
    requestId: 0,
  };
}

export function resolveOpenAddFoodModalState(
  prev: AddFoodModalState,
  input: {
    date?: DateKey;
    hour?: Hour;
    selectedDate: DateKey;
    now?: Date;
    options?: OpenAddFoodModalOptions;
  },
): AddFoodModalState {
  const now = input.now ?? new Date();
  const today = toDateKey(now);
  const resolvedDate = input.date ?? input.selectedDate;
  const defaultHour = resolvedDate === today ? clampHour(now.getHours()) : 12;
  const options = input.options;
  return {
    visible: true,
    date: resolvedDate,
    hour: input.hour ?? defaultHour,
    initialMode: options?.initialMode ?? (options?.initialOpenLabelScanner ? "custom" : "search"),
    initialOpenScanner: Boolean(options?.initialOpenScanner),
    initialOpenAiPhoto: Boolean(options?.initialOpenAiPhoto),
    initialOpenLabelScanner: Boolean(options?.initialOpenLabelScanner),
    requestId: prev.requestId + 1,
  };
}

export function resolveCloseAddFoodModalState(prev: AddFoodModalState): AddFoodModalState {
  if (!prev.visible) return prev;
  return {
    ...prev,
    visible: false,
    initialMode: "search",
    initialOpenScanner: false,
    initialOpenAiPhoto: false,
    initialOpenLabelScanner: false,
  };
}
