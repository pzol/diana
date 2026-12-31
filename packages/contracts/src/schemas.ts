import { z } from "zod";

export const DateKeySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Expected YYYY-MM-DD date key");
export type DateKey = z.infer<typeof DateKeySchema>;

export const HourSchema = z.number().int().min(0).max(23);
export type Hour = z.infer<typeof HourSchema>;

export const FoodSourceSchema = z.enum([
  "polish-staples",
  "openfoodfacts-pl",
  "openfoodfacts-us",
  "fatsecret",
  "custom",
  "quick-add",
]);
export type FoodSource = z.infer<typeof FoodSourceSchema>;

export const EntryStatusSchema = z.enum(["eaten", "planned"]);
export type EntryStatus = z.infer<typeof EntryStatusSchema>;

export const NutriScoreGradeSchema = z.enum(["A", "B", "C", "D", "E"]);
export type NutriScoreGrade = z.infer<typeof NutriScoreGradeSchema>;

export const NutriScoreSystemSchema = z.enum(["satiety", "nutriscore-2023", "off"]);
export type NutriScoreSystem = z.infer<typeof NutriScoreSystemSchema>;

export const DEFAULT_NUTRI_SCORE_SYSTEM: Exclude<NutriScoreSystem, "off"> = "satiety";

export const GlycemicBandSchema = z.enum(["low", "medium", "high"]);
export type GlycemicBand = z.infer<typeof GlycemicBandSchema>;

export const GlycemicIndexSchema = z.number().int().min(0).max(100);

export const DEFAULT_SHOW_GLYCEMIC_INDEX = true;

export const DEFAULT_SHOW_BOWEL_TRACKING = false;

export const DEFAULT_STORE_AI_FOOD_PHOTOS = true;

export const DEFAULT_LOG_FOOD_LOCATION = false;

export const FoodEntryLocationSourceSchema = z.enum(["google-places", "manual", "reverse-geocode"]);
export type FoodEntryLocationSource = z.infer<typeof FoodEntryLocationSourceSchema>;

export const FoodEntryLocationSchema = z.object({
  placeId: z.string().trim().min(1).max(256).optional(),
  name: z.string().trim().min(1).max(160),
  address: z.string().trim().min(1).max(240).optional(),
  category: z.string().trim().min(1).max(80).optional(),
  lat: z.number().finite().min(-90).max(90).optional(),
  lng: z.number().finite().min(-180).max(180).optional(),
  source: FoodEntryLocationSourceSchema,
  resolvedAt: z.string().min(1).max(64).optional(),
});
export type FoodEntryLocation = z.infer<typeof FoodEntryLocationSchema>;

export const FOOD_PHOTO_MAX_EDGE = 480;
export const FOOD_PHOTO_STORAGE_QUALITY = 0.65;
export const FOOD_PHOTO_MAX_BASE64_LENGTH = 110_000;

export const FoodPhotoSchema = z
  .object({
    id: z.string().min(1).max(160),
    date: DateKeySchema,
    mimeType: z.literal("image/jpeg"),
    width: z.number().int().positive().max(4096),
    height: z.number().int().positive().max(4096),
    imageBase64: z
      .string()
      .min(1)
      .max(FOOD_PHOTO_MAX_BASE64_LENGTH)
      .regex(/^\/9j\/[A-Za-z0-9+/]+=*$/, "Expected base64-encoded JPEG image"),
    createdAt: z.string().min(1).max(64),
  })
  .strict();
export type FoodPhoto = z.infer<typeof FoodPhotoSchema>;

export const BristolTypeSchema = z.union([
  z.literal(1),
  z.literal(2),
  z.literal(3),
  z.literal(4),
  z.literal(5),
  z.literal(6),
  z.literal(7),
]);
export type BristolType = z.infer<typeof BristolTypeSchema>;

export const BristolCategorySchema = z.enum(["constipated", "ideal", "loose"]);
export type BristolCategory = z.infer<typeof BristolCategorySchema>;

export const BowelVolumeSchema = z.enum(["small", "medium", "large"]);
export type BowelVolume = z.infer<typeof BowelVolumeSchema>;

export const BowelUrgencySchema = z.enum(["normal", "urgent", "straining"]);
export type BowelUrgency = z.infer<typeof BowelUrgencySchema>;

export const BowelSymptomSchema = z.enum(["bloating", "cramps", "gas", "nausea"]);
export type BowelSymptom = z.infer<typeof BowelSymptomSchema>;

export const BowelEntrySchema = z.object({
  id: z.string().min(1),
  date: DateKeySchema,
  hour: HourSchema,
  minute: z.number().int().min(0).max(59).optional(),
  bristolType: BristolTypeSchema,
  volume: BowelVolumeSchema.optional(),
  urgency: BowelUrgencySchema.optional(),
  symptoms: z.array(BowelSymptomSchema).optional(),
  blood: z.boolean().optional(),
  mucus: z.boolean().optional(),
  note: z.string().trim().max(300).optional(),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
});
export type BowelEntry = z.infer<typeof BowelEntrySchema>;

export const HealthProfileIdSchema = z.enum(["hashimoto", "insulin-resistance", "ibs", "hypertension", "celiac"]);
export type HealthProfileId = z.infer<typeof HealthProfileIdSchema>;

export const AllergenIdSchema = z.enum([
  "gluten",
  "dairy",
  "lactose",
  "eggs",
  "soy",
  "peanuts",
  "tree-nuts",
  "fish",
  "shellfish",
  "sesame",
]);
export type AllergenId = z.infer<typeof AllergenIdSchema>;

export const NovaGroupSchema = z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]);
export type NovaGroup = z.infer<typeof NovaGroupSchema>;

export const DietaryTagSchema = z.enum([
  "fodmap-onion-garlic",
  "fodmap-wheat",
  "fodmap-legumes",
  "fodmap-fructose",
  "fodmap-polyols",
  "fodmap-lactose",
  "thyroid-omega3",
  "thyroid-selenium",
  "thyroid-zinc",
  "heart-whole-food",
  "refined-grain",
  "processed-meat",
  "fried",
]);
export type DietaryTag = z.infer<typeof DietaryTagSchema>;

export const IngredientMetadataSourceSchema = z.enum(["curated", "off-tags", "off-ingredients", "name-inferred"]);
export type IngredientMetadataSource = z.infer<typeof IngredientMetadataSourceSchema>;

export const HealthPreferencesSchema = z.object({
  enabledProfiles: z.array(HealthProfileIdSchema).default([]),
  enabledAllergens: z.array(AllergenIdSchema).default([]),
});
export type HealthPreferences = z.infer<typeof HealthPreferencesSchema>;

export const DEFAULT_HEALTH_PREFERENCES: HealthPreferences = {
  enabledProfiles: [],
  enabledAllergens: [],
};

export const StandardDrinkGramsSchema = z.union([z.literal(8), z.literal(10), z.literal(14)]);
export type StandardDrinkGrams = z.infer<typeof StandardDrinkGramsSchema>;

export const DayLogFlagSchema = z.enum(["partial", "fasting"]);
export type DayLogFlag = z.infer<typeof DayLogFlagSchema>;

export const DayLogFlagsMapSchema = z.record(DateKeySchema, DayLogFlagSchema);
export type DayLogFlagsMap = z.infer<typeof DayLogFlagsMapSchema>;

export const ServingOptionSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  grams: z.number().positive(),
});
export type ServingOption = z.infer<typeof ServingOptionSchema>;

export const MacrosSchema = z.object({
  kcal: z.number().min(0),
  protein: z.number().min(0),
  fat: z.number().min(0),
  carbs: z.number().min(0),
  fiber: z.number().min(0).optional(),
  sugars: z.number().min(0).optional(),
  saturatedFat: z.number().min(0).optional(),
  salt: z.number().min(0).optional(),
  alcohol: z.number().min(0).optional(),
});
export type Macros = z.infer<typeof MacrosSchema>;

export const FoodItemSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  brand: z.string().min(1).optional(),
  barcode: z.string().min(1).optional(),
  source: FoodSourceSchema,
  aiRecognized: z.boolean().optional(),
  category: z.string().min(1).optional(),
  aliases: z.array(z.string()).optional(),
  per100g: MacrosSchema,
  glycemicIndex: GlycemicIndexSchema.optional(),
  novaGroup: NovaGroupSchema.optional(),
  allergens: z.array(AllergenIdSchema).optional(),
  traces: z.array(AllergenIdSchema).optional(),
  dietaryTags: z.array(DietaryTagSchema).optional(),
  ingredientMetadataSource: IngredientMetadataSourceSchema.optional(),
  servings: z.array(ServingOptionSchema).min(1),
  defaultServingId: z.string().min(1),
  defaultAmount: z.number().positive(),
});
export type FoodItem = z.infer<typeof FoodItemSchema>;

export const FoodEntrySchema = z.object({
  id: z.string().min(1),
  date: DateKeySchema,
  hour: HourSchema,
  status: EntryStatusSchema.optional(),
  mealId: z.string().min(1).optional(),
  mealLabel: z.string().min(1).optional(),
  planWeekKey: DateKeySchema.optional(),
  planSlotId: z.string().min(1).optional(),
  foodId: z.string().min(1),
  name: z.string().min(1),
  brand: z.string().min(1).optional(),
  source: FoodSourceSchema,
  aiRecognized: z.boolean().optional(),
  photoId: z.string().min(1).max(160).optional(),
  servingId: z.string().min(1),
  servingLabel: z.string().min(1),
  servingGrams: z.number().positive(),
  amount: z.number().positive(),
  totalGrams: z.number().positive(),
  kcal: z.number().min(0),
  protein: z.number().min(0),
  fat: z.number().min(0),
  carbs: z.number().min(0),
  fiber: z.number().min(0).optional(),
  sugars: z.number().min(0).optional(),
  saturatedFat: z.number().min(0).optional(),
  salt: z.number().min(0).optional(),
  alcohol: z.number().min(0).optional(),
  glycemicIndex: GlycemicIndexSchema.optional(),
  novaGroup: NovaGroupSchema.optional(),
  allergens: z.array(AllergenIdSchema).optional(),
  traces: z.array(AllergenIdSchema).optional(),
  dietaryTags: z.array(DietaryTagSchema).optional(),
  ingredientMetadataSource: IngredientMetadataSourceSchema.optional(),
  location: FoodEntryLocationSchema.optional().catch(undefined),
  loggedAt: z.string().min(1),
});
export type FoodEntry = z.infer<typeof FoodEntrySchema>;

export const RecentFoodSchema = z.object({
  food: FoodItemSchema,
  lastServingId: z.string().min(1),
  lastAmount: z.number().positive(),
  lastUsedAt: z.string().min(1),
  useCount: z.number().int().positive(),
});
export type RecentFood = z.infer<typeof RecentFoodSchema>;

export const SavedMealItemSchema = z.object({
  id: z.string().min(1),
  foodId: z.string().min(1),
  name: z.string().min(1),
  brand: z.string().min(1).optional(),
  source: FoodSourceSchema,
  aiRecognized: z.boolean().optional(),
  servingId: z.string().min(1),
  servingLabel: z.string().min(1),
  servingGrams: z.number().positive(),
  amount: z.number().positive(),
  totalGrams: z.number().positive(),
  kcal: z.number().min(0),
  protein: z.number().min(0),
  fat: z.number().min(0),
  carbs: z.number().min(0),
  fiber: z.number().min(0).optional(),
  sugars: z.number().min(0).optional(),
  saturatedFat: z.number().min(0).optional(),
  salt: z.number().min(0).optional(),
  alcohol: z.number().min(0).optional(),
  glycemicIndex: GlycemicIndexSchema.optional(),
  novaGroup: NovaGroupSchema.optional(),
  allergens: z.array(AllergenIdSchema).optional(),
  traces: z.array(AllergenIdSchema).optional(),
  dietaryTags: z.array(DietaryTagSchema).optional(),
  ingredientMetadataSource: IngredientMetadataSourceSchema.optional(),
});
export type SavedMealItem = z.infer<typeof SavedMealItemSchema>;

export const SavedMealSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  typicalHour: HourSchema,
  items: z.array(SavedMealItemSchema).min(1),
  sourceSignature: z.string().optional(),
  updatedAt: z.string().min(1),
});
export type SavedMeal = z.infer<typeof SavedMealSchema>;

export const DayBudgetModeSchema = z.enum(["even", "higher-weekends", "custom"]);
export type DayBudgetMode = z.infer<typeof DayBudgetModeSchema>;

/** 7 whole-calorie offsets relative to base daily calories for [Mon, Tue, Wed, Thu, Fri, Sat, Sun]. */
export const WeekdayOffsetsKcalSchema = z.tuple([
  z.number().int().min(-3000).max(3000),
  z.number().int().min(-3000).max(3000),
  z.number().int().min(-3000).max(3000),
  z.number().int().min(-3000).max(3000),
  z.number().int().min(-3000).max(3000),
  z.number().int().min(-3000).max(3000),
  z.number().int().min(-3000).max(3000),
]);
export type WeekdayOffsetsKcal = z.infer<typeof WeekdayOffsetsKcalSchema>;

export const DayBudgetScheduleSchema = z.object({
  mode: DayBudgetModeSchema,
  dayOffsetsKcal: WeekdayOffsetsKcalSchema.optional(),
});
export type DayBudgetSchedule = z.infer<typeof DayBudgetScheduleSchema>;

export const DailyTargetsSchema = z.object({
  kcal: z.number().int().min(500).max(10000),
  protein: z.number().int().min(0).max(600),
  fat: z.number().int().min(0).max(400),
  carbs: z.number().int().min(0).max(1200),
  fiber: z.number().int().min(0).max(200).optional(),
  dayBudgetSchedule: DayBudgetScheduleSchema.optional(),
});
export type DailyTargets = z.infer<typeof DailyTargetsSchema>;

export const DEFAULT_DAILY_TARGETS: DailyTargets = {
  kcal: 2200,
  protein: 160,
  fat: 70,
  carbs: 230,
};

export const GoalPrioritySchema = z.enum(["high-protein", "balanced", "low-carb", "high-carb"]);
export type GoalPriority = z.infer<typeof GoalPrioritySchema>;

export const GoalMacroModeSchema = z.enum(["preset", "percent", "custom"]);
export type GoalMacroMode = z.infer<typeof GoalMacroModeSchema>;

export const MacroPercentsSchema = z
  .object({
    protein: z.number().int().min(0).max(100),
    fat: z.number().int().min(0).max(100),
    carbs: z.number().int().min(0).max(100),
  })
  .refine((v) => v.protein + v.fat + v.carbs === 100, {
    message: "Macro percentages must sum to 100",
  });
export type MacroPercents = z.infer<typeof MacroPercentsSchema>;

export const ActivityLevelSchema = z.enum(["sedentary", "light", "moderate", "active"]);
export type ActivityLevel = z.infer<typeof ActivityLevelSchema>;

export const GoalPlanSchema = z.object({
  currentWeightKg: z.number().min(30).max(300),
  targetWeightKg: z.number().min(30).max(300),
  startDate: DateKeySchema.optional(),
  targetDate: DateKeySchema,
  priority: GoalPrioritySchema,
  macroMode: GoalMacroModeSchema.optional(),
  macroPercents: MacroPercentsSchema.optional(),
  activityLevel: ActivityLevelSchema.default("moderate"),
  estimatedMaintenanceKcal: z.number().int().min(800).max(6000),
  weeklyRateKg: z.number().min(-5).max(5),
  dailyDeltaKcal: z.number().int().min(-4000).max(4000),
  plannedTargets: DailyTargetsSchema,
  safetyNote: z.string().optional(),
  updatedAt: z.string().min(1),
});
export type GoalPlan = z.infer<typeof GoalPlanSchema>;

export const WeightSourceSchema = z.enum(["health-connect", "manual"]);
export type WeightSource = z.infer<typeof WeightSourceSchema>;

export const WeightEntrySchema = z.object({
  id: z.string().min(1),
  date: DateKeySchema,
  recordedAt: z.string().min(1),
  weightKg: z.number().finite().min(20).max(400),
  source: WeightSourceSchema,
});
export type WeightEntry = z.infer<typeof WeightEntrySchema>;

export const BodyFatEntrySchema = z.object({
  id: z.string().min(1),
  date: DateKeySchema,
  recordedAt: z.string().min(1),
  percentage: z.number().finite().min(1).max(75),
  source: WeightSourceSchema,
});
export type BodyFatEntry = z.infer<typeof BodyFatEntrySchema>;

export const LeanBodyMassEntrySchema = z.object({
  id: z.string().min(1),
  date: DateKeySchema,
  recordedAt: z.string().min(1),
  massKg: z.number().finite().min(10).max(250),
  source: WeightSourceSchema,
});
export type LeanBodyMassEntry = z.infer<typeof LeanBodyMassEntrySchema>;

export const ActivitySourceSchema = z.enum(["health-connect", "apple-health"]);
export type ActivitySource = z.infer<typeof ActivitySourceSchema>;

export const DailyActivityEntrySchema = z.object({
  date: DateKeySchema,
  steps: z.number().int().min(0).max(250_000).optional(),
  activeKcal: z.number().min(0).max(15_000).optional(),
  source: ActivitySourceSchema,
});
export type DailyActivityEntry = z.infer<typeof DailyActivityEntrySchema>;

export const RemoteSourceStatusSchema = z.enum(["ok", "degraded", "skipped"]);
export type RemoteSourceStatus = z.infer<typeof RemoteSourceStatusSchema>;

export const FoodSearchResponseSchema = z.object({
  query: z.string(),
  items: z.array(FoodItemSchema),
  sources: z.object({
    localCount: z.number().int().min(0),
    remoteCount: z.number().int().min(0),
    remoteStatus: RemoteSourceStatusSchema,
  }),
});
export type FoodSearchResponse = z.infer<typeof FoodSearchResponseSchema>;

export const BarcodeLookupResponseSchema = z.object({
  barcode: z.string().min(1),
  item: FoodItemSchema.nullable(),
  remoteStatus: RemoteSourceStatusSchema,
});
export type BarcodeLookupResponse = z.infer<typeof BarcodeLookupResponseSchema>;
