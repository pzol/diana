import { useEffect, useSyncExternalStore } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  createWeekPlanStore,
  type AppliedEntryFingerprint,
  type RestoreDeletedPlanResult,
  type WeekPlanStoreSnapshot,
  type WeekPlanUndoToken,
} from "./weekPlanStoreCore";

const store = createWeekPlanStore(AsyncStorage);

export function useWeekPlanStore(): WeekPlanStoreSnapshot {
  useEffect(() => {
    void store.hydrate();
  }, []);
  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
}

export const weekPlanActions = {
  hydrate: store.hydrate,
  getSnapshot: store.getSnapshot,
  saveDraft: store.saveDraft,
  discardDraft: store.discardDraft,
  commitPlan: store.commitPlan,
  undoLastApply: store.undoLastApply,
  markPostCommitOnboardingSeen: store.markPostCommitOnboardingSeen,
  renamePlan: store.renamePlan,
  removePlanFromFoodLog: store.removePlanFromFoodLog,
  deletePlan: store.deletePlan,
  restoreDeletedPlan: store.restoreDeletedPlan,
  undoDeletePlan: store.undoDeletePlan,
  updateLivePlan: store.updateLivePlan,
  recordPlanSlotSkip: store.recordPlanSlotSkip,
  clearPlanSlotSkip: store.clearPlanSlotSkip,
  recordPlanSlotHandEdit: store.recordPlanSlotHandEdit,
  restorePlanSlotAfterEntryRestore: store.restorePlanSlotAfterEntryRestore,
  clearUndo: store.clearUndo,
  consumeUndo: store.consumeUndo,
  clear: store.clear,
};

export type { AppliedEntryFingerprint, RestoreDeletedPlanResult, WeekPlanStoreSnapshot, WeekPlanUndoToken };
