export type QuickAddActionId =
  | "food"
  | "ai-photo"
  | "barcode"
  | "quick-add"
  | "custom-food"
  | "scan-label"
  | "weight"
  | "bowel"
  | "shopping-item"
  | "saved-meal"
  | "recipe";

type QuickAddIconName =
  "search" | "camera" | "barcode" | "bolt" | "pencil" | "sparkle" | "scale" | "plus" | "plan" | "bookmark";

export type QuickAddMenuItem = {
  id: QuickAddActionId;
  title: string;
  subtitle: string;
  icon: QuickAddIconName;
};

export type QuickAddMenuSection = {
  id: "food-log" | "body-health" | "prep";
  title: string;
  items: readonly QuickAddMenuItem[];
};

type BuildQuickAddMenuOptions = {
  isWeb: boolean;
  ocrSupported: boolean;
  showBowelTracking: boolean;
};

export function buildQuickAddMenuSections(options: BuildQuickAddMenuOptions): QuickAddMenuSection[] {
  const foodLogItems: QuickAddMenuItem[] = [
    { id: "food", title: "Add food", subtitle: "Search & recents", icon: "search" },
  ];
  if (!options.isWeb) {
    foodLogItems.push({ id: "ai-photo", title: "AI photo", subtitle: "Snap meal photo", icon: "camera" });
  }
  foodLogItems.push(
    { id: "barcode", title: "Barcode", subtitle: "Scan packaging", icon: "barcode" },
    { id: "quick-add", title: "Quick add", subtitle: "Kcal & macros", icon: "bolt" },
    { id: "custom-food", title: "Custom food", subtitle: "Create food item", icon: "pencil" },
  );
  if (options.ocrSupported) {
    foodLogItems.push({ id: "scan-label", title: "Scan label", subtitle: "Nutrition OCR", icon: "sparkle" });
  }

  const bodyHealthItems: QuickAddMenuItem[] = [
    { id: "weight", title: "Weight", subtitle: "Log scale kg", icon: "scale" },
  ];
  if (options.showBowelTracking) {
    bodyHealthItems.push({ id: "bowel", title: "Bowel", subtitle: "Bristol scale", icon: "plus" });
  }

  const prepItems: QuickAddMenuItem[] = [
    { id: "shopping-item", title: "Shopping item", subtitle: "Add to list", icon: "plan" },
    { id: "saved-meal", title: "Saved meal", subtitle: "Library meal", icon: "bookmark" },
    { id: "recipe", title: "Recipe", subtitle: "Custom recipe", icon: "pencil" },
  ];

  return [
    { id: "food-log", title: "Food Log", items: foodLogItems },
    { id: "body-health", title: "Body & Health", items: bodyHealthItems },
    { id: "prep", title: "Prep", items: prepItems },
  ];
}
