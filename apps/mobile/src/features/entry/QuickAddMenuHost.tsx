import { useCallback, useMemo, useState } from "react";
import { Platform } from "react-native";
import { router } from "expo-router";
import { clampHour, toDateKey, type DateKey, type Hour } from "@diana/contracts";
import { BowelLogSheet } from "@/features/bowel/BowelLogSheet";
import { EditMealSheet, type EditMealDraft } from "@/features/plan/EditMealSheet";
import { EditRecipeSheet, type EditRecipeDraft } from "@/features/recipes/EditRecipeSheet";
import { computeBodyFatTrend } from "@/lib/bodyCompositionSync";
import { computeWeightTrend } from "@/lib/weightSync";
import { openAddFoodModal } from "@/store/addFoodModalStore";
import { foodLogActions, useFoodLog } from "@/store/foodLogStore";
import { closeQuickAddMenu, requestOpenShoppingAddItem, useQuickAddMenu } from "@/store/quickAddMenuStore";
import { useModalHandoff } from "@/ui/useModalHandoff";
import { isNutritionOcrSupported } from "../../../modules/diana-ocr";
import { LogWeightSheet } from "./LogWeightSheet";
import { buildQuickAddMenuSections, type QuickAddActionId } from "./quickAddMenuHelpers";
import { QuickAddMenuSheet } from "./QuickAddMenuSheet";

type ActiveGlobalSheet = null | "weight" | "bowel" | "saved-meal" | "recipe";

const NEW_SAVED_MEAL_DRAFT: EditMealDraft = { kind: "new" };
const NEW_RECIPE_DRAFT: EditRecipeDraft = { kind: "new-standard" };

export function QuickAddMenuHost() {
  const menu = useQuickAddMenu();
  const { state } = useFoodLog();
  const [activeSheet, setActiveSheet] = useState<ActiveGlobalSheet>(null);
  const [bowelInitial, setBowelInitial] = useState<{ date: DateKey; hour: Hour; minute: number }>(() => {
    const now = new Date();
    return {
      date: toDateKey(now),
      hour: clampHour(now.getHours()),
      minute: now.getMinutes(),
    };
  });

  const sections = useMemo(
    () =>
      buildQuickAddMenuSections({
        isWeb: Platform.OS === "web",
        ocrSupported: isNutritionOcrSupported(),
        showBowelTracking: state.showBowelTracking,
      }),
    [state.showBowelTracking],
  );

  const latestScaleKg = useMemo(
    () => (activeSheet === "weight" ? computeWeightTrend(state.weightEntries).latestScaleKg : null),
    [activeSheet, state.weightEntries],
  );

  const latestBodyFatPct = useMemo(
    () => (activeSheet === "weight" ? computeBodyFatTrend(state.bodyFatEntries).latestPct : null),
    [activeSheet, state.bodyFatEntries],
  );

  const handleCloseActiveSheet = useCallback(() => {
    setActiveSheet(null);
  }, []);

  const scheduleModalHandoff = useModalHandoff();

  const handleSelect = useCallback(
    (actionId: QuickAddActionId) => {
      closeQuickAddMenu();
      scheduleModalHandoff(() => {
        switch (actionId) {
          case "food":
            openAddFoodModal(undefined, undefined, { initialMode: "search" });
            return;
          case "ai-photo":
            openAddFoodModal(undefined, undefined, { initialOpenAiPhoto: true });
            return;
          case "barcode":
            openAddFoodModal(undefined, undefined, { initialOpenScanner: true });
            return;
          case "quick-add":
            openAddFoodModal(undefined, undefined, { initialMode: "quick" });
            return;
          case "custom-food":
            openAddFoodModal(undefined, undefined, { initialMode: "custom" });
            return;
          case "scan-label":
            openAddFoodModal(undefined, undefined, { initialMode: "custom", initialOpenLabelScanner: true });
            return;
          case "weight":
            setActiveSheet("weight");
            return;
          case "bowel": {
            const now = new Date();
            setBowelInitial({
              date: toDateKey(now),
              hour: clampHour(now.getHours()),
              minute: now.getMinutes(),
            });
            setActiveSheet("bowel");
            return;
          }
          case "shopping-item":
            requestOpenShoppingAddItem();
            router.navigate("/plan");
            return;
          case "saved-meal":
            setActiveSheet("saved-meal");
            return;
          case "recipe":
            setActiveSheet("recipe");
            return;
        }
      });
    },
    [scheduleModalHandoff],
  );

  return (
    <>
      <QuickAddMenuSheet
        visible={menu.visible}
        sections={sections}
        onClose={closeQuickAddMenu}
        onSelect={handleSelect}
      />

      <LogWeightSheet
        visible={activeSheet === "weight"}
        latestScaleKg={latestScaleKg}
        latestBodyFatPct={latestBodyFatPct}
        onClose={handleCloseActiveSheet}
      />

      {state.showBowelTracking && activeSheet === "bowel" ? (
        <BowelLogSheet
          visible
          date={bowelInitial.date}
          initialHour={bowelInitial.hour}
          initialMinute={bowelInitial.minute}
          onSave={(input) => {
            foodLogActions.logBowelEntry(input);
          }}
          onClose={handleCloseActiveSheet}
        />
      ) : null}

      <EditMealSheet
        draft={activeSheet === "saved-meal" ? NEW_SAVED_MEAL_DRAFT : null}
        entries={state.entries}
        recents={state.recents}
        customFoods={state.customFoods}
        onlineFoodDbEnabled={state.onlineFoodDbEnabled}
        usOnlineFoodDbEnabled={state.usOnlineFoodDbEnabled}
        fatSecretOnlineFoodDbEnabled={state.fatSecretOnlineFoodDbEnabled}
        showGlycemicIndex={state.showGlycemicIndex}
        onSave={(meal) => {
          foodLogActions.saveMeal(meal);
        }}
        onClose={handleCloseActiveSheet}
      />

      <EditRecipeSheet
        draft={activeSheet === "recipe" ? NEW_RECIPE_DRAFT : null}
        recents={state.recents}
        customFoods={state.customFoods}
        onSave={(recipe) => {
          foodLogActions.saveRecipe(recipe);
        }}
        onClose={handleCloseActiveSheet}
      />
    </>
  );
}
