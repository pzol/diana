import { AddFoodSheet } from "@/features/entry/AddFoodSheet";
import { closeAddFoodModal, useAddFoodModal } from "@/store/addFoodModalStore";
import { foodLogActions, useFoodLog } from "@/store/foodLogStore";

export function AddFoodHost() {
  const modal = useAddFoodModal();
  const { state } = useFoodLog();

  return (
    <AddFoodSheet
      visible={modal.visible}
      date={modal.date}
      initialHour={modal.hour}
      initialOpenScanner={modal.initialOpenScanner}
      requestId={modal.requestId}
      logState={state}
      recents={state.recents}
      customFoods={state.customFoods}
      onlineFoodDbEnabled={state.onlineFoodDbEnabled}
      onClose={closeAddFoodModal}
      onLogMeal={(input) => foodLogActions.logMealBatch(input)}
      onSaveMeal={(meal) => foodLogActions.saveMeal(meal)}
      onSaveCustomFood={(food) => foodLogActions.saveCustomFood(food)}
    />
  );
}
