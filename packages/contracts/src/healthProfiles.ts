import { computeMealGlycemicSummary, type MealGlycemicSummary } from "./glycemicIndex";
import { formatGrams } from "./nutrition";
import { normalizePolish } from "./polishText";
import type {
  AllergenId,
  DietaryTag,
  FoodSource,
  HealthPreferences,
  HealthProfileId,
  IngredientMetadataSource,
  NovaGroup,
} from "./schemas";

export interface HealthProfileMeta {
  id: HealthProfileId;
  label: string;
  shortLabel: string;
  description: string;
}

export interface AllergenMeta {
  id: AllergenId;
  label: string;
  shortLabel: string;
}

export const HEALTH_PROFILE_IDS: ReadonlyArray<HealthProfileId> = [
  "hashimoto",
  "insulin-resistance",
  "ibs",
  "hypertension",
  "celiac",
];

export const HEALTH_PROFILE_META: Readonly<Record<HealthProfileId, HealthProfileMeta>> = {
  "hashimoto": {
    id: "hashimoto",
    label: "Hashimoto's",
    shortLabel: "Hashimoto",
    description: "Anti-inflammatory whole-food quality, NOVA 4, sugars, alcohol, GL, and thyroid-supportive staples",
  },
  "insulin-resistance": {
    id: "insulin-resistance",
    label: "Insulin Resistance",
    shortLabel: "IR",
    description: "Meal glycemic load, sugars, fiber, and protein/fat pairing relative to available carbs",
  },
  "ibs": {
    id: "ibs",
    label: "IBS (Low-FODMAP)",
    shortLabel: "IBS",
    description: "Flags common high-FODMAP triggers (onion, garlic, wheat/rye, legumes, fructose, polyols, lactose)",
  },
  "hypertension": {
    id: "hypertension",
    label: "Hypertension / Heart",
    shortLabel: "Heart",
    description: "Meal salt/sodium, saturated fat, fiber, alcohol, ultra-processing, and heart-healthy staples",
  },
  "celiac": {
    id: "celiac",
    label: "Celiac (Gluten-free)",
    shortLabel: "Celiac",
    description: "Strict gluten safety check with unverified-item warnings",
  },
};

export const ALLERGEN_IDS: ReadonlyArray<AllergenId> = [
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
];

/**
 * Returns the effective set of active allergens for a user's health preferences,
 * automatically including `"gluten"` whenever the `"celiac"` profile is enabled.
 */
export function resolveActiveAllergenSet(preferences?: HealthPreferences | null): ReadonlySet<AllergenId> {
  if (!preferences) return new Set();
  const active = new Set<AllergenId>();
  for (const allergen of preferences.enabledAllergens) {
    if (ALLERGEN_IDS.includes(allergen)) {
      active.add(allergen);
    }
  }
  if (preferences.enabledProfiles.includes("celiac")) {
    active.add("gluten");
  }
  return active;
}

export const ALLERGEN_META: Readonly<Record<AllergenId, AllergenMeta>> = {
  "gluten": { id: "gluten", label: "Gluten / Wheat", shortLabel: "Gluten" },
  "dairy": { id: "dairy", label: "Dairy / Milk", shortLabel: "Dairy" },
  "lactose": { id: "lactose", label: "Lactose", shortLabel: "Lactose" },
  "eggs": { id: "eggs", label: "Eggs", shortLabel: "Eggs" },
  "soy": { id: "soy", label: "Soy", shortLabel: "Soy" },
  "peanuts": { id: "peanuts", label: "Peanuts", shortLabel: "Peanuts" },
  "tree-nuts": { id: "tree-nuts", label: "Tree Nuts", shortLabel: "Tree Nuts" },
  "fish": { id: "fish", label: "Fish", shortLabel: "Fish" },
  "shellfish": { id: "shellfish", label: "Shellfish", shortLabel: "Shellfish" },
  "sesame": { id: "sesame", label: "Sesame", shortLabel: "Sesame" },
};

export const HEALTH_GUIDANCE_DISCLAIMER =
  "This is general dietary guidance, NOT medical advice. Always consult a doctor or qualified healthcare professional for medical conditions, and always verify product packaging for severe allergies or celiac disease.";

export interface FoodHealthMetadata {
  novaGroup?: NovaGroup;
  allergens?: AllergenId[];
  traces?: AllergenId[];
  dietaryTags?: DietaryTag[];
  ingredientMetadataSource?: IngredientMetadataSource;
}

export interface ClassifyOffHealthMetadataInput {
  novaGroup?: unknown;
  allergensTags?: unknown;
  tracesTags?: unknown;
  ingredientsText?: unknown;
  name?: string;
  category?: string;
}

export interface InferFoodHealthMetadataInput {
  name: string;
  category?: string;
  novaGroup?: NovaGroup;
  allergens?: readonly AllergenId[];
  traces?: readonly AllergenId[];
  dietaryTags?: readonly DietaryTag[];
  ingredientMetadataSource?: IngredientMetadataSource;
}

/**
 * Returns a shallow object containing only the defined `FoodHealthMetadata` fields
 * from `source` (or `{}` when none are defined).
 */
export function pickFoodHealthMetadata(source?: Partial<FoodHealthMetadata> | null): Partial<FoodHealthMetadata> {
  if (!source) return {};
  return {
    ...(source.novaGroup !== undefined ? { novaGroup: source.novaGroup } : {}),
    ...(source.allergens && source.allergens.length > 0 ? { allergens: source.allergens } : {}),
    ...(source.traces && source.traces.length > 0 ? { traces: source.traces } : {}),
    ...(source.dietaryTags && source.dietaryTags.length > 0 ? { dietaryTags: source.dietaryTags } : {}),
    ...(source.ingredientMetadataSource !== undefined
      ? { ingredientMetadataSource: source.ingredientMetadataSource }
      : {}),
  };
}

export type AllergenMatchStatus = "contains" | "traces" | "unverified" | "clear";

export interface MealAllergenAlert {
  allergenId: AllergenId;
  label: string;
  status: AllergenMatchStatus;
  triggerItems: string[];
  unverifiedItems: string[];
}

export type HealthProfileStatus = "supportive" | "moderate" | "limit" | "safe" | "check-label" | "avoid";

export interface MealHealthProfileRating {
  profileId: HealthProfileId;
  label: string;
  shortLabel: string;
  status: HealthProfileStatus;
  statusLabel: string;
  drivers: string[];
  recommendations: string[];
}

export type MealHealthBadgeTone = "danger" | "warning" | "success";

export interface MealHealthBadgeSummary {
  tone: MealHealthBadgeTone;
  label: string;
}

export interface MealHealthSummary {
  allergenAlerts: MealAllergenAlert[];
  profileRatings: MealHealthProfileRating[];
  badge: MealHealthBadgeSummary;
  metadataSummary: string;
  hasUnverifiedItems: boolean;
}

export interface MealHealthEntryInput {
  name: string;
  brand?: string;
  category?: string;
  source?: FoodSource;
  totalGrams: number;
  kcal: number;
  protein: number;
  fat: number;
  carbs: number;
  fiber?: number;
  sugars?: number;
  saturatedFat?: number;
  salt?: number;
  alcohol?: number;
  glycemicIndex?: number;
  novaGroup?: NovaGroup;
  allergens?: readonly AllergenId[];
  traces?: readonly AllergenId[];
  dietaryTags?: readonly DietaryTag[];
  ingredientMetadataSource?: IngredientMetadataSource;
}

export interface EvaluateMealHealthInput {
  entries: readonly MealHealthEntryInput[];
  preferences: HealthPreferences;
  mealGlycemic?: MealGlycemicSummary | null;
}

const LACTOSE_FREE_RE =
  /\b(?:bezlaktozow\w*|bez laktozy|lactose free|0% laktozy|nie zawiera laktozy|without lactose)\b/;
const GLUTEN_FREE_RE = /\b(?:bezglutenow\w*|bez glutenu|gluten free|nie zawiera glutenu)\b/;
const DAIRY_FREE_RE = /\b(?:bez mleka|bez nabialu|dairy free|milk free|nie zawiera mleka)\b/;
const EGG_FREE_RE = /\b(?:bez jaj\w*|egg free|nie zawiera jaj\w*)\b/;
const SOY_FREE_RE = /\b(?:bez soi|soy free|soya free|nie zawiera soi)\b/;
const VEGAN_RE = /\b(?:wegansk\w*|vegan|roslinn\w*\s+(?:ser\w*|mlek\w*|jogurt\w*|masl\w*))\b/;
const PLANT_MILK_RE =
  /\b(?:napoj\w*|mlek\w*|milk|smietank\w*|krem\w*|cream)\s+(?:owsian\w*|sojow\w*|migdal\w*|kokosow\w*|ryzow\w*|konopn\w*|orzechow\w*|oat|soy|almond|coconut|rice|cashew|hemp)\b|\b(?:oat|soy|almond|coconut|rice|cashew|hemp)\s+(?:milk|cream)\b/;
const NON_DAIRY_BUTTER_RE =
  /\b(?:masl\w*\s+(?:kakaow\w*|orzechow\w*|migdalow\w*|z nerkowc\w*|shea)|krem\w*\s+orzechow\w*|(?:cocoa|shea|peanut|almond|cashew)\s+butter)\b/;
const LACTIC_ACID_RE =
  /\b(?:kwas\w*\s+mlekow\w*|fermentacj\w*\s+mlekow\w*|bakteri\w*\s+mlekow\w*|mlekow\w*|milchsaure\w*|lactic\s+acid)\b/;
const TRACE_SECTION_RE =
  /(?<![\p{L}\p{N}])(?:mo[żz]e\s+zawiera[ćc]|may\s+contain|traces\s+of|[śs]ladowe\s+ilo[śs]ci|w\s+zak[łl]adzie|in\s+a\s+facility|kann\s+spuren\s+von|spuren(?:\s+von)?\s*:)(?![\p{L}\p{N}])/iu;
const PAREN_TRACE_RE =
  /\([^)]*(?<![\p{L}\p{N}])(?:mo[żz]e\s+zawiera[ćc]|may\s+contain|traces\s+of|[śs]ladowe\s+ilo[śs]ci|w\s+zak[łl]adzie|in\s+a\s+facility|kann\s+spuren\s+von|spuren(?:\s+von)?\s*:)(?![\p{L}\p{N}])[^)]*\)|\[[^\]]*(?<![\p{L}\p{N}])(?:mo[żz]e\s+zawiera[ćc]|may\s+contain|traces\s+of|[śs]ladowe\s+ilo[śs]ci|w\s+zak[łl]adzie|in\s+a\s+facility|kann\s+spuren\s+von|spuren(?:\s+von)?\s*:)(?![\p{L}\p{N}])[^\]]*\]/giu;
const LOW_LACTOSE_DAIRY_RE = /\b(?:gouda|cheddar|parmezan|parmesan|masl(?:o|a|e|em)|butter)\b/;
const HIGH_LACTOSE_DAIRY_RE =
  /\b(?:mlek\w*|milk|jogurt\w*|yogurt\w*|kefir\w*|skyr\w*|twarog\w*|serek\w*|smietan\w*|serwatk\w*|whey|lody|ice cream|latte|cappuccino|maslank\w*|buttermilk|laktoz\w*|lactose)\b|milch/;

const OFF_TAG_MAP: Readonly<Record<string, AllergenId>> = {
  "gluten": "gluten",
  "wheat": "gluten",
  "rye": "gluten",
  "barley": "gluten",
  "oats": "gluten",
  "spelt": "gluten",
  "kamut": "gluten",
  "cereals-containing-gluten": "gluten",
  "pszenica": "gluten",
  "zyto": "gluten",
  "jeczmien": "gluten",
  "orkisz": "gluten",
  "zboza-zawierajace-gluten": "gluten",
  "milk": "dairy",
  "dairy": "dairy",
  "mleko": "dairy",
  "nabial": "dairy",
  "lactose": "lactose",
  "laktoza": "lactose",
  "eggs": "eggs",
  "egg": "eggs",
  "jaja": "eggs",
  "jajka": "eggs",
  "jajo": "eggs",
  "soybeans": "soy",
  "soy": "soy",
  "soya": "soy",
  "soja": "soy",
  "peanuts": "peanuts",
  "peanut": "peanuts",
  "orzeszki-ziemne": "peanuts",
  "orzechy-ziemne": "peanuts",
  "arachidy": "peanuts",
  "fistaszki": "peanuts",
  "nuts": "tree-nuts",
  "tree-nuts": "tree-nuts",
  "almonds": "tree-nuts",
  "hazelnuts": "tree-nuts",
  "walnuts": "tree-nuts",
  "cashews": "tree-nuts",
  "pecans": "tree-nuts",
  "brazil-nuts": "tree-nuts",
  "pistachios": "tree-nuts",
  "macadamia-nuts": "tree-nuts",
  "orzechy": "tree-nuts",
  "migdaly": "tree-nuts",
  "orzechy-laskowe": "tree-nuts",
  "orzechy-wloskie": "tree-nuts",
  "orzechy-brazylijskie": "tree-nuts",
  "nerkowce": "tree-nuts",
  "pistacje": "tree-nuts",
  "fish": "fish",
  "ryby": "fish",
  "ryba": "fish",
  "crustaceans": "shellfish",
  "molluscs": "shellfish",
  "shellfish": "shellfish",
  "skorupiaki": "shellfish",
  "mieczaki": "shellfish",
  "krewetki": "shellfish",
  "owoce-morza": "shellfish",
  "sesame-seeds": "sesame",
  "sesame": "sesame",
  "sezam": "sesame",
  "nasiona-sezamu": "sesame",
};

interface KeywordRule<T extends string> {
  tag: T;
  pattern: RegExp;
  excludePattern?: RegExp;
}

const ALLERGEN_KEYWORD_RULES: ReadonlyArray<KeywordRule<AllergenId>> = [
  {
    tag: "gluten",
    pattern:
      /\b(?:gluten\w*|pszenic\w*|pszenn\w*|zytn\w*|zyto\b|jeczmien\w*|orkisz\w*|owies\b|ows\w*|oats?\b|oatmeal\b|slod(?:u|em|ow\w*)?\b|malt(?:ed)?\b|weizen\w*|semolin\w*|durum\b|bulgur\b|kuskus\b|couscous\b|chleb\w*|bulka\b|bulk[aiye]\b|kajzerk\w*|grahamk\w*|bagietk\w*|ciabatt\w*|croissant\w*|rogalik\w*|tortill\w*|makaron\w*|spaghetti\b|penne\b|fusilli\b|tagliatelle\b|lasagn\w*|ravioli\b|gnocchi\b|klusk\w*|pierog\w*|nalesnik\w*|pacz(?:ek|ki|kow|kom|kami|kach)\b|drozdzowk\w*|pizza\b|kebab\w*|panierow\w*|schabow\w*|zurek\b|piwo\b|beer\b|lager\b|stout\b|porter\b|wheat\w*|rye\b|barley\b|spelt\b|bread\w*|noodles?\b|biscuit\w*|cookie\w*|pastry\b|wasa\b|pieczyw\w*|maka pszenna|maka zytnia|zakwas chlebowy)/,
    excludePattern:
      /\b(?:bezglutenow\w*|bez glutenu|gluten free|nie zawiera glutenu|makaron\w*\s+(?:ryzow\w*|kukurydz\w*|gryczan\w*|sojow\w*|szklan\w*|z soczewic\w*|z ciecierzyc\w*)|(?:rice|glass|buckwheat|corn|soba)\s+noodles?\b|chleb\w*\s+bezglutenow\w*)/g,
  },
  {
    tag: "dairy",
    pattern:
      /\b(?:mlek\w*|mleczn\w*|milk\b|serwatk\w*|twarog\w*|serek\w*|skyr\w*|jogurt\w*|yogurt\w*|kefir\w*|masl(?:o|a|e|em|ank\w*)\b|buttermilk\b|smietan\w*|butter\b|gouda\b|mozzarell\w*|feta\b|favita\b|cheddar\b|parmezan\w*|parmesan\b|almette\b|ser zolty|ser bialy|ser typu|cheese\b|whey\b|wpc\b|kazein\w*|casein\w*|laktoz\w*|lactose\b|cream\b|lody\b|ice cream\b|latte\b|cappuccino\b|flat white\b|baileys\b|sernik\w*|cheesecake\b)|milch/,
    excludePattern:
      /\b(?:napoj\w*\s+(?:owsian\w*|sojow\w*|migdal\w*|kokosow\w*|ryzow\w*|konopn\w*|orzechow\w*)|mlek\w*\s+(?:owsian\w*|sojow\w*|migdal\w*|kokosow\w*|ryzow\w*|konopn\w*|orzechow\w*)|(?:oat|soy|almond|coconut|rice|cashew|hemp)\s+(?:milk|cream)\b|(?:smietank\w*|krem\w*)\s+kokosow\w*|masl\w*\s+(?:kakaow\w*|orzechow\w*|migdalow\w*|z nerkowc\w*|shea)|krem\w*\s+orzechow\w*|(?:cocoa|shea|peanut|almond|cashew)\s+butter\b|kwas\w*\s+mlekow\w*|fermentacj\w*\s+mlekow\w*|bakteri\w*\s+mlekow\w*|mlekow\w*|milchsaure\w*)/g,
  },
  {
    tag: "eggs",
    pattern:
      /\b(?:jaj\w*|omlet\w*|omelette\b|majonez\w*|mayonnaise\b|eggs?\b|eier\w*|vollei\b|eigelb\b|albumina jaja|zoltko\b|bialko jaja)/,
  },
  {
    tag: "soy",
    pattern: /\b(?:soi\b|soj\w*|tofu\b|tempeh\b|edamame\b|miso\b|soy\b|soya\b|soybean\w*)/,
  },
  {
    tag: "peanuts",
    pattern:
      /\b(?:orzeszk\w*\s+ziemn\w*|orzech\w*\s+ziemn\w*|arachid\w*|fistaszk\w*|masl\w*\s+orzechow\w*|krem\w*\s+orzechow\w*|peanut\w*)/,
  },
  {
    tag: "tree-nuts",
    pattern:
      /\b(?:orzech(?:y|ow|ami|ach|a|em)?\b|nerkowc\w*|migdal\w*|pistacj\w*|pekan\w*|makadami\w*|walnut\w*|hazelnut\w*|haselnuss\w*|nuss\w*|mandel\w*|almond\w*|cashew\w*|brazil nut\w*|pistachio\w*|pecan\w*|macadamia\w*|tree nuts?\b|nuts?\b)/,
    excludePattern:
      /\b(?:orzeszk\w*\s+ziemn\w*|orzech\w*\s+ziemn\w*|masl\w*\s+orzechow\w*|krem\w*\s+orzechow\w*|orzech\w*\s+kokos\w*|peanut\w*)/g,
  },
  {
    tag: "fish",
    pattern:
      /\b(?:losos\w*|dorsz\w*|tunczyk\w*|makrel\w*|sledz\w*|matjas\w*|sardynk\w*|pstrag\w*|halibut\w*|mintaj\w*|morszczuk\w*|ryba\b|ryby\b|rybn\w*|salmon\b|cod\b|tuna\b|mackerel\b|herring\b|sardine\w*|trout\b|fish\b|anchov\w*)/,
  },
  {
    tag: "shellfish",
    pattern:
      /\b(?:krewetk\w*|kalmar\w*|osmiornic\w*|malz\w*|ostryg\w*|krab\w*|homar\w*|langust\w*|skorupiak\w*|mieczak\w*|owoce morza|shrimp\w*|prawn\w*|crab\w*|lobster\w*|mussel\w*|oyster\w*|squid\b|clam\w*|scallop\w*|shellfish\b)/,
  },
  {
    tag: "sesame",
    pattern: /\b(?:sezam\w*|tahini\b|halw\w*|hummus\b|sesame\b)/,
  },
];

const DIETARY_TAG_RULES: ReadonlyArray<KeywordRule<DietaryTag>> = [
  {
    tag: "fodmap-onion-garlic",
    pattern: /\b(?:cebul\w*|czosnk\w*|czosnek\b|szalotk\w*|por\b|pory\b|onion\w*|garlic\b|shallot\w*|leek\w*|hummus\b)/,
  },
  {
    tag: "fodmap-wheat",
    pattern:
      /\b(?:pszenic\w*|pszenn\w*|zytn\w*|zyto\b|weizen\w*|bulgur\b|kuskus\b|couscous\b|semolin\w*|durum\b|chleb\w*|bulka\b|bulk[aiye]\b|kajzerk\w*|grahamk\w*|bagietk\w*|ciabatt\w*|croissant\w*|tortill\w*|makaron\w*|spaghetti\b|penne\b|fusilli\b|tagliatelle\b|lasagn\w*|ravioli\b|gnocchi\b|klusk\w*|pierog\w*|nalesnik\w*|pizza\b|pacz(?:ek|ki|kow|kom|kami|kach)\b|drozdzowk\w*|wasa\b|wheat\w*|rye\b|bread\w*|noodles?\b)/,
    excludePattern:
      /\b(?:bezglutenow\w*|bez glutenu|gluten free|nie zawiera glutenu|makaron\w*\s+(?:ryzow\w*|kukurydz\w*|gryczan\w*|sojow\w*|szklan\w*|z soczewic\w*|z ciecierzyc\w*)|(?:rice|glass|buckwheat|corn|soba)\s+noodles?\b)/g,
  },
  {
    tag: "fodmap-legumes",
    pattern:
      /\b(?:fasol\w*|soczewic\w*|ciecierzyc\w*|groch\w*|groszek\b|hummus\b|bob\b|bobu\b|lentil\w*|chickpea\w*|kidney bean\w*|black bean\w*|white bean\w*|beans\b|peas\b)/,
    excludePattern: /\b(?:fasolk\w*\s+szparag\w*|green bean\w*)/,
  },
  {
    tag: "fodmap-fructose",
    pattern:
      /\b(?:jablk\w*|gruszk\w*|mango\b|arbuz\w*|miod\w*|syrop glukozowo fruktozowy|syrop fruktozowy|fruktoz\w*|agaw\w*|apple\w*|pear\w*|watermelon\b|honey\b|high fructose|fructose\b|agave\b)/,
  },
  {
    tag: "fodmap-polyols",
    pattern:
      /\b(?:sorbitol\b|mannitol\b|ksylitol\b|xylitol\b|maltitol\b|izomalt\b|isomalt\b|laktitol\b|lactitol\b|pieczark\w*|grzyb\w*|kalafior\w*|sliwk\w*|czeresni\w*|brzoskwini\w*|nektarynk\w*|morel\w*|awokado\b|mushroom\w*|cauliflower\b|plum\w*|cherr\w*|peach\w*|nectarine\w*|apricot\w*|avocado\b)/,
  },
  {
    tag: "thyroid-omega3",
    pattern:
      /\b(?:losos\w*|makrel\w*|sledz\w*|matjas\w*|sardynk\w*|pstrag\w*|siemie lniane|olej lniany|chia\b|orzech\w*\s+wlosk\w*|salmon\b|mackerel\b|herring\b|sardine\w*|trout\b|flaxseed\w*|walnut\w*)/,
  },
  {
    tag: "thyroid-selenium",
    pattern:
      /\b(?:orzech\w*\s+brazylij\w*|brazil nut\w*|losos\w*|tunczyk\w*|sardynk\w*|makrel\w*|dorsz\w*|krewetk\w*|jaj\w*|salmon\b|tuna\b|sardine\w*|mackerel\b|cod\b|shrimp\w*|eggs?\b)/,
  },
  {
    tag: "thyroid-zinc",
    pattern:
      /\b(?:pestk\w*\s+dyni|pumpkin seed\w*|wolowin\w*|beef\b|indyk\w*|turkey\b|kurczak\w*|chicken\b|ostryg\w*|oyster\w*|ciecierzyc\w*|soczewic\w*|nerkowc\w*|cashew\w*)/,
  },
  {
    tag: "heart-whole-food",
    pattern:
      /\b(?:losos\w*|makrel\w*|sledz\w*|dorsz\w*|pstrag\w*|brokul\w*|szpinak\w*|pomidor\w*|ogorek\b|ogork\w*|papryk\w*|marchew\w*|cukini\w*|salat\w*|rukol\w*|awokado\b|borowk\w*|jagod\w*|truskawk\w*|malin\w*|jablk\w*|pomarancz\w*|mandarynk\w*|pomelo\b|banan\w*|platk\w*\s+owsian\w*|owsiank\w*|kasza gryczan\w*|komos\w*|quinoa\b|oliwa z oliwek|orzech\w*\s+wlosk\w*|migdal\w*|pestk\w*\s+dyni|fasol\w*|ciecierzyc\w*|soczewic\w*|salmon\b|broccoli\b|spinach\b|tomato\w*|cucumber\w*|avocado\b|blueberr\w*|strawberr\w*|raspberr\w*|oats\b|buckwheat\b|olive oil\b|walnut\w*|almond\w*|chickpea\w*|lentil\w*)/,
  },
  {
    tag: "refined-grain",
    pattern:
      /\b(?:chleb pszenny|baltonowski|kajzerk\w*|bagietk\w*|baguette\b|white bread\b|ryz bialy|bialy ryz|white rice\b|makaron pszenny|maka pszenna|wafle ryzowe|rice cake\w*|platki kukurydz\w*|corn flakes\b|paczek\b|paczk\w*|donut\w*|drozdzowk\w*|croissant\w*|rogalik\w*|ciabatt\w*|tortilla pszenna)/,
  },
  {
    tag: "processed-meat",
    pattern:
      /\b(?:szynk\w*|kielbas\w*|parowk\w*|boczek\b|boczku\b|kabanos\w*|salami\b|wedlin\w*|bekon\w*|bacon\b|sausage\w*|hot dog\w*|ham\b|pepperoni\b|prosciutto\b)/,
  },
  {
    tag: "fried",
    pattern:
      /\b(?:frytk\w*|french fries\b|chipsy\b|potato chips\b|panierow\w*|schabow\w*|placki ziemniacz\w*|paczek\b|paczk\w*|donut\w*|smazon\w*|fried\b)/,
  },
];

function uniqueOrdered<T extends string>(items: Iterable<T>, order: ReadonlyArray<T>): T[] {
  const set = new Set(items);
  return order.filter((id) => set.has(id));
}

function uniqueStrings(items: Iterable<string>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    if (!item || seen.has(item)) continue;
    seen.add(item);
    out.push(item);
  }
  return out;
}

function parseNovaGroup(value: unknown): NovaGroup | undefined {
  const num =
    typeof value === "number"
      ? value
      : typeof value === "string" && value.trim().length > 0
        ? Number(value.trim())
        : Number.NaN;
  if (num === 1 || num === 2 || num === 3 || num === 4) {
    return num;
  }
  return undefined;
}

function parseOffTagList(raw: unknown): string[] {
  if (typeof raw === "string") {
    return raw
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
  }
  if (Array.isArray(raw)) {
    const out: string[] = [];
    for (const item of raw) {
      if (typeof item === "string" && item.trim().length > 0) {
        out.push(item.trim());
      }
    }
    return out;
  }
  return [];
}

function mapOffTagToAllergen(rawTag: string): AllergenId | null {
  const stripped = rawTag
    .trim()
    .toLowerCase()
    .replace(/^[a-z]{2}:/, "");
  const normalized = normalizePolish(stripped).replace(/\s+/g, "-");
  return OFF_TAG_MAP[stripped] ?? OFF_TAG_MAP[normalized] ?? null;
}

function splitRawIntoClauses(rawText: string): string[] {
  return rawText
    .split(/[,;()[\]\n]|(?<!\d)\.(?!\d)/)
    .map((part) => normalizePolish(part))
    .filter((part) => part.length > 0);
}

function splitIngredientsIntoContainsAndTraces(rawText: string): {
  containsClauses: string[];
  traceClauses: string[];
} {
  const trimmed = rawText.trim();
  if (!trimmed) return { containsClauses: [], traceClauses: [] };

  const traceParts: string[] = [];
  // Extract parenthesized/bracketed trace notes first so trailing ingredients remain in `contains`.
  const withoutParenTraces = trimmed.replace(PAREN_TRACE_RE, (match) => {
    const inner = match.slice(1, -1);
    const traceMatch = TRACE_SECTION_RE.exec(inner);
    if (traceMatch) {
      traceParts.push(inner.slice(traceMatch.index + traceMatch[0].length));
    }
    return ",";
  });

  // Split by sentence/line boundaries so a trace note ends at the sentence/line break
  // and does not swallow subsequent ingredient sentences (e.g. "May contain nuts. Ingredients: wheat, milk").
  const containsParts: string[] = [];
  const sentences = withoutParenTraces.split(/\n|(?<!\d)\.(?!\d)/);
  for (const sentence of sentences) {
    const topLevelTrace = TRACE_SECTION_RE.exec(sentence);
    if (topLevelTrace) {
      const before = sentence.slice(0, topLevelTrace.index);
      const after = sentence.slice(topLevelTrace.index + topLevelTrace[0].length);
      if (before.trim()) containsParts.push(before);
      if (after.trim()) traceParts.push(after);
    } else if (sentence.trim()) {
      containsParts.push(sentence);
    }
  }

  return {
    containsClauses: containsParts.flatMap((part) => splitRawIntoClauses(part)),
    traceClauses: traceParts.flatMap((part) => splitRawIntoClauses(part)),
  };
}

function stripExcludedPhrases(clause: string, excludePattern: RegExp): string {
  const globalRe = excludePattern.global
    ? excludePattern
    : new RegExp(excludePattern.source, `${excludePattern.flags}g`);
  return clause.replace(globalRe, " ");
}

function detectAllergensFromClause(clause: string): AllergenId[] {
  if (!clause) return [];
  const isLactoseFree = LACTOSE_FREE_RE.test(clause);
  const isGlutenFree = GLUTEN_FREE_RE.test(clause);
  const isDairyFree = DAIRY_FREE_RE.test(clause);
  const isEggFree = EGG_FREE_RE.test(clause);
  const isSoyFree = SOY_FREE_RE.test(clause);
  const isVegan = VEGAN_RE.test(clause);

  const found = new Set<AllergenId>();
  for (const rule of ALLERGEN_KEYWORD_RULES) {
    if (rule.tag === "gluten" && isGlutenFree) continue;
    if (rule.tag === "dairy" && isDairyFree) continue;
    if (rule.tag === "eggs" && isEggFree) continue;
    if (rule.tag === "soy" && isSoyFree) continue;
    if (isVegan && (rule.tag === "dairy" || rule.tag === "eggs" || rule.tag === "fish" || rule.tag === "shellfish")) {
      continue;
    }

    let candidate = rule.excludePattern ? stripExcludedPhrases(clause, rule.excludePattern) : clause;
    if (rule.tag === "dairy") {
      candidate = stripExcludedPhrases(
        stripExcludedPhrases(stripExcludedPhrases(candidate, PLANT_MILK_RE), NON_DAIRY_BUTTER_RE),
        LACTIC_ACID_RE,
      );
    }
    if (rule.pattern.test(candidate)) {
      found.add(rule.tag);
    }
  }

  if (found.has("dairy") && !isLactoseFree) {
    found.add("lactose");
  }

  return uniqueOrdered(found, ALLERGEN_IDS);
}

function detectAllergensFromClauses(clauses: readonly string[]): AllergenId[] {
  const found = new Set<AllergenId>();
  for (const clause of clauses) {
    for (const allergen of detectAllergensFromClause(clause)) {
      found.add(allergen);
    }
  }
  return uniqueOrdered(found, ALLERGEN_IDS);
}

function inferCategorySignals(
  category: string | undefined,
  normalizedName: string,
): { allergens: AllergenId[]; dietaryTags: DietaryTag[] } {
  if (!category) return { allergens: [], dietaryTags: [] };
  const normCategory = normalizePolish(category);
  if (!normCategory) return { allergens: [], dietaryTags: [] };

  const allergens = new Set<AllergenId>();
  const dietaryTags = new Set<DietaryTag>();

  if (/^(?:nabial|dairy)$/.test(normCategory)) {
    const skipDairy = VEGAN_RE.test(normalizedName) || PLANT_MILK_RE.test(normalizedName);
    if (!skipDairy) {
      allergens.add("dairy");
      if (!LACTOSE_FREE_RE.test(normalizedName)) {
        allergens.add("lactose");
      }
    }
  } else if (/^(?:pieczywo|bread|bakery)$/.test(normCategory)) {
    if (!GLUTEN_FREE_RE.test(normalizedName)) {
      allergens.add("gluten");
    }
  } else if (/^(?:ryby|fish)$/.test(normCategory)) {
    if (!VEGAN_RE.test(normalizedName)) {
      allergens.add("fish");
    }
  } else if (/^(?:owoce|warzywa|fruits?|vegetables?|produce)(?:\s+i\s+(?:owoce|warzywa))?$/.test(normCategory)) {
    dietaryTags.add("heart-whole-food");
  }

  return {
    allergens: uniqueOrdered(allergens, ALLERGEN_IDS),
    dietaryTags: uniqueOrdered(dietaryTags, DIETARY_TAG_ORDER),
  };
}

const DIETARY_TAG_ORDER: ReadonlyArray<DietaryTag> = [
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
];

function detectDietaryTagsFromClauses(clauses: readonly string[], allergens: readonly AllergenId[]): DietaryTag[] {
  const found = new Set<DietaryTag>();

  for (const clause of clauses) {
    for (const rule of DIETARY_TAG_RULES) {
      const candidate = rule.excludePattern ? stripExcludedPhrases(clause, rule.excludePattern) : clause;
      if (rule.pattern.test(candidate)) {
        found.add(rule.tag);
      }
    }
  }

  if (allergens.includes("lactose")) {
    const combined = clauses.join(" ");
    const isLowLactoseOnly =
      combined.length > 0 && LOW_LACTOSE_DAIRY_RE.test(combined) && !HIGH_LACTOSE_DAIRY_RE.test(combined);
    if (!isLowLactoseOnly) {
      found.add("fodmap-lactose");
    }
  }

  return uniqueOrdered(found, DIETARY_TAG_ORDER);
}

/**
 * Classifies Open Food Facts product metadata (`nova_group`, `allergens_tags`,
 * `traces_tags`, `ingredients_text_pl` / `ingredients_text`) into compact,
 * normalized `FoodHealthMetadata` suitable for storage on `FoodItem` / `FoodEntry`.
 */
export function classifyOffHealthMetadata(input: ClassifyOffHealthMetadataInput): FoodHealthMetadata {
  const novaGroup = parseNovaGroup(input.novaGroup);
  const rawAllergenTags = parseOffTagList(input.allergensTags);
  const rawTraceTags = parseOffTagList(input.tracesTags);
  const rawIngredients = typeof input.ingredientsText === "string" ? input.ingredientsText.trim() : "";

  const nameClauses = input.name ? splitRawIntoClauses(input.name) : [];
  const normalizedName = nameClauses.join(" ");
  const isNameLactoseFree = LACTOSE_FREE_RE.test(normalizedName);
  const { containsClauses: ingredientContainsClauses, traceClauses: ingredientTraceClauses } =
    splitIngredientsIntoContainsAndTraces(rawIngredients);

  const allergenSet = new Set<AllergenId>();

  for (const tag of rawAllergenTags) {
    const mapped = mapOffTagToAllergen(tag);
    if (mapped) {
      allergenSet.add(mapped);
      if (mapped === "lactose") {
        allergenSet.add("dairy");
      } else if (mapped === "dairy" && !isNameLactoseFree) {
        allergenSet.add("lactose");
      }
    }
  }

  for (const allergen of detectAllergensFromClauses(ingredientContainsClauses)) {
    allergenSet.add(allergen);
  }

  for (const allergen of detectAllergensFromClauses(nameClauses)) {
    allergenSet.add(allergen);
  }

  const categorySignals = inferCategorySignals(input.category, normalizedName);
  for (const allergen of categorySignals.allergens) {
    allergenSet.add(allergen);
  }

  const traceSet = new Set<AllergenId>();
  for (const tag of rawTraceTags) {
    const mapped = mapOffTagToAllergen(tag);
    if (mapped) {
      if (!allergenSet.has(mapped)) {
        traceSet.add(mapped);
      }
      if (mapped === "dairy" && !isNameLactoseFree && !allergenSet.has("lactose")) {
        traceSet.add("lactose");
      }
    }
  }

  for (const allergen of detectAllergensFromClauses(ingredientTraceClauses)) {
    if (!allergenSet.has(allergen)) {
      traceSet.add(allergen);
    }
  }

  const allergens = uniqueOrdered(allergenSet, ALLERGEN_IDS);
  const traces = uniqueOrdered(traceSet, ALLERGEN_IDS);

  const dietaryClauses = [...ingredientContainsClauses, ...nameClauses];
  const rawDietaryTags = detectDietaryTagsFromClauses(dietaryClauses, allergens);
  const dietaryTags = uniqueOrdered(
    [...rawDietaryTags, ...(novaGroup !== 4 && !rawDietaryTags.includes("fried") ? categorySignals.dietaryTags : [])],
    DIETARY_TAG_ORDER,
  );

  // Only explicit non-empty `allergens_tags` sets `"off-tags"`; `traces_tags` alone never does.
  let ingredientMetadataSource: IngredientMetadataSource | undefined;
  if (rawAllergenTags.length > 0) {
    ingredientMetadataSource = "off-tags";
  } else if (rawIngredients.length > 0) {
    ingredientMetadataSource = "off-ingredients";
  }

  return pickFoodHealthMetadata({
    novaGroup,
    allergens,
    traces,
    dietaryTags,
    ingredientMetadataSource,
  });
}

/**
 * Resolves health metadata for any food item or logged entry.
 * Preserves structured verified sources (`curated`, `off-tags`) and `off-ingredients` without downgrading them,
 * merges name/category signals for OFF and inferred items, and falls back to `name-inferred` otherwise.
 */
export function inferFoodHealthMetadata(food: InferFoodHealthMetadataInput): FoodHealthMetadata {
  const nameClauses = splitRawIntoClauses(food.name);
  const normalizedName = nameClauses.join(" ");
  const categorySignals = inferCategorySignals(food.category, normalizedName);

  if (food.ingredientMetadataSource === "curated") {
    const allergens = food.allergens ? uniqueOrdered(food.allergens, ALLERGEN_IDS) : [];
    const traces = food.traces
      ? uniqueOrdered(
          food.traces.filter((t) => !allergens.includes(t)),
          ALLERGEN_IDS,
        )
      : [];
    const inferredTags = detectDietaryTagsFromClauses(nameClauses, allergens);
    const mergedTags = uniqueOrdered(
      [
        ...(food.dietaryTags ?? []),
        ...inferredTags,
        ...(food.novaGroup !== 4 && !inferredTags.includes("fried") ? categorySignals.dietaryTags : []),
      ],
      DIETARY_TAG_ORDER,
    );
    return pickFoodHealthMetadata({
      novaGroup: food.novaGroup,
      allergens,
      traces,
      dietaryTags: mergedTags,
      ingredientMetadataSource: "curated",
    });
  }

  const nameAllergens = detectAllergensFromClauses(nameClauses);
  const mergedAllergens = uniqueOrdered(
    [...(food.allergens ?? []), ...nameAllergens, ...categorySignals.allergens],
    ALLERGEN_IDS,
  );
  const traces = food.traces
    ? uniqueOrdered(
        food.traces.filter((t) => !mergedAllergens.includes(t)),
        ALLERGEN_IDS,
      )
    : [];
  const nameDietaryTags = detectDietaryTagsFromClauses(nameClauses, mergedAllergens);
  const mergedTags = uniqueOrdered(
    [
      ...(food.dietaryTags ?? []),
      ...nameDietaryTags,
      ...(food.novaGroup !== 4 && !nameDietaryTags.includes("fried") ? categorySignals.dietaryTags : []),
    ],
    DIETARY_TAG_ORDER,
  );

  const resolvedSource: IngredientMetadataSource =
    food.ingredientMetadataSource === "off-tags" || food.ingredientMetadataSource === "off-ingredients"
      ? food.ingredientMetadataSource
      : "name-inferred";

  return pickFoodHealthMetadata({
    novaGroup: food.novaGroup,
    allergens: mergedAllergens,
    traces,
    dietaryTags: mergedTags,
    ingredientMetadataSource: resolvedSource,
  });
}

interface ResolvedMealItem {
  entry: MealHealthEntryInput;
  meta: FoodHealthMetadata;
}

function formatItemList(names: readonly string[], max = 2): string {
  const unique = uniqueStrings(names);
  if (unique.length === 0) return "";
  if (unique.length <= max) return unique.join(", ");
  return `${unique.slice(0, max).join(", ")} +${unique.length - max} more`;
}

function getItemsWithTag(items: readonly ResolvedMealItem[], tag: DietaryTag): string[] {
  return uniqueStrings(items.filter((i) => i.meta.dietaryTags?.includes(tag)).map((i) => i.entry.name));
}

function getProfileStatusLabel(status: HealthProfileStatus): string {
  switch (status) {
    case "supportive":
      return "Supportive";
    case "moderate":
      return "Moderate / Watch";
    case "limit":
      return "Limit";
    case "safe":
      return "Safe";
    case "check-label":
      return "Check label";
    case "avoid":
      return "Avoid";
  }
}

interface MealTotals {
  kcal: number;
  protein: number;
  fat: number;
  carbs: number;
  fiber: number;
  sugars: number;
  saturatedFat: number;
  salt: number;
  alcohol: number;
  hasFiberData: boolean;
  hasSugarsData: boolean;
  allHaveSugarsData: boolean;
  hasSatFatData: boolean;
  allHaveSatFatData: boolean;
  hasSaltData: boolean;
  allHaveSaltData: boolean;
  nova4Items: string[];
  allWholeOrMinimallyProcessed: boolean;
  hasWholeFood: boolean;
}

function computeMealTotals(items: readonly ResolvedMealItem[]): MealTotals {
  let kcal = 0;
  let protein = 0;
  let fat = 0;
  let carbs = 0;
  let fiber = 0;
  let sugars = 0;
  let saturatedFat = 0;
  let salt = 0;
  let alcohol = 0;
  let hasFiberData = false;
  let hasSugarsData = false;
  let allHaveSugarsData = items.length > 0;
  let hasSatFatData = false;
  let allHaveSatFatData = items.length > 0;
  let hasSaltData = false;
  let allHaveSaltData = items.length > 0;
  const nova4Items: string[] = [];
  let hasNova1Or2Only = true;
  let hasAnyNova = false;
  let hasWholeFood = false;

  for (const { entry, meta } of items) {
    kcal += Math.max(0, entry.kcal);
    protein += Math.max(0, entry.protein);
    fat += Math.max(0, entry.fat);
    carbs += Math.max(0, entry.carbs);
    if (entry.fiber !== undefined && Number.isFinite(entry.fiber)) {
      fiber += Math.max(0, entry.fiber);
      hasFiberData = true;
    }
    if (entry.sugars !== undefined && Number.isFinite(entry.sugars)) {
      sugars += Math.max(0, entry.sugars);
      hasSugarsData = true;
    } else {
      allHaveSugarsData = false;
    }
    if (entry.saturatedFat !== undefined && Number.isFinite(entry.saturatedFat)) {
      saturatedFat += Math.max(0, entry.saturatedFat);
      hasSatFatData = true;
    } else {
      allHaveSatFatData = false;
    }
    if (entry.salt !== undefined && Number.isFinite(entry.salt)) {
      salt += Math.max(0, entry.salt);
      hasSaltData = true;
    } else {
      allHaveSaltData = false;
    }
    if (entry.alcohol !== undefined && Number.isFinite(entry.alcohol)) {
      alcohol += Math.max(0, entry.alcohol);
    }

    if (meta.novaGroup !== undefined) {
      hasAnyNova = true;
      if (meta.novaGroup === 4) {
        nova4Items.push(entry.name);
        hasNova1Or2Only = false;
      } else if (meta.novaGroup === 3) {
        hasNova1Or2Only = false;
      }
      if (meta.novaGroup === 1) {
        hasWholeFood = true;
      }
    }

    if (meta.dietaryTags?.includes("heart-whole-food")) {
      hasWholeFood = true;
    }
  }

  return {
    kcal,
    protein,
    fat,
    carbs,
    fiber,
    sugars,
    saturatedFat,
    salt,
    alcohol,
    hasFiberData,
    hasSugarsData,
    allHaveSugarsData,
    hasSatFatData,
    allHaveSatFatData,
    hasSaltData,
    allHaveSaltData,
    nova4Items: uniqueStrings(nova4Items),
    allWholeOrMinimallyProcessed: hasAnyNova && hasNova1Or2Only,
    hasWholeFood,
  };
}

function evaluateHashimoto(
  items: readonly ResolvedMealItem[],
  totals: MealTotals,
  mealGlycemic: MealGlycemicSummary | null,
): MealHealthProfileRating {
  let penalty = 0;
  const negativeDrivers: string[] = [];
  const positiveDrivers: string[] = [];
  const recommendations: string[] = [];

  const omega3Items = getItemsWithTag(items, "thyroid-omega3");
  const seleniumItems = getItemsWithTag(items, "thyroid-selenium");
  const zincItems = getItemsWithTag(items, "thyroid-zinc");
  const processedMeatItems = getItemsWithTag(items, "processed-meat");
  const friedItems = getItemsWithTag(items, "fried");
  const refinedGrainItems = getItemsWithTag(items, "refined-grain");

  if (totals.alcohol >= 5) {
    penalty += 3;
    negativeDrivers.push(`Contains alcohol (${formatGrams(totals.alcohol)}g) — can worsen thyroid inflammation`);
    recommendations.push("Skip or limit alcohol with meals to support thyroid recovery and sleep quality.");
  } else if (totals.alcohol >= 1) {
    penalty += 2;
    negativeDrivers.push(`Contains alcohol (${formatGrams(totals.alcohol)}g)`);
    recommendations.push("Swap alcoholic drinks for sparkling water or herbal tea.");
  }

  if (totals.nova4Items.length > 0) {
    penalty += 2;
    negativeDrivers.push(`Ultra-processed (NOVA 4): ${formatItemList(totals.nova4Items)}`);
    recommendations.push("Swap ultra-processed packaged items for simple whole-food ingredients and olive oil.");
  }

  if (processedMeatItems.length > 0) {
    penalty += 1.5;
    negativeDrivers.push(`Processed meat: ${formatItemList(processedMeatItems)}`);
    recommendations.push("Replace processed meats with fresh poultry, eggs, or fatty fish.");
  }

  if (friedItems.length > 0) {
    penalty += 1;
    negativeDrivers.push(`Fried / breaded item: ${formatItemList(friedItems)}`);
    recommendations.push("Choose baked, steamed, or grilled preparation over fried or breaded items.");
  }

  if (totals.hasSugarsData && totals.sugars >= 20) {
    penalty += 2;
    negativeDrivers.push(`High sugars (${formatGrams(totals.sugars)}g)`);
    recommendations.push("Cut added sugars and pair carbs with protein and fiber-rich vegetables.");
  } else if (totals.hasSugarsData && totals.sugars >= 12) {
    penalty += 1;
    negativeDrivers.push(`Elevated sugars (${formatGrams(totals.sugars)}g)`);
    recommendations.push("Choose unsweetened sauces or toppings to keep added sugars low.");
  }

  if (mealGlycemic && mealGlycemic.mealGL >= 20) {
    penalty += 1;
    negativeDrivers.push(`High meal GL (${mealGlycemic.mealGL})`);
  } else if (mealGlycemic && mealGlycemic.mealGL >= 15) {
    penalty += 0.5;
  }

  if (refinedGrainItems.length > 0 && totals.carbs >= 25) {
    penalty += 0.5;
  }

  const thyroidNutrientItems = uniqueStrings([...omega3Items, ...seleniumItems]);
  if (thyroidNutrientItems.length > 0) {
    penalty -= 1.5;
    const labels: string[] = [];
    if (omega3Items.length > 0) labels.push("omega-3");
    if (seleniumItems.length > 0) labels.push("selenium");
    positiveDrivers.push(`Rich in ${labels.join(" & ")} (${formatItemList(thyroidNutrientItems)})`);
  } else if (zincItems.length > 0) {
    penalty -= 0.5;
    positiveDrivers.push(`Provides zinc (${formatItemList(zincItems)})`);
  }

  if (totals.protein >= 25 && (totals.hasWholeFood || zincItems.length > 0 || thyroidNutrientItems.length > 0)) {
    penalty -= 1;
    positiveDrivers.push(`Solid whole-food protein (${formatGrams(totals.protein)}g)`);
  }

  if (totals.allWholeOrMinimallyProcessed) {
    positiveDrivers.push("Unprocessed whole foods (NOVA 1–2)");
  }

  if (totals.allHaveSugarsData && totals.sugars <= 8 && (!mealGlycemic || mealGlycemic.mealGL <= 10)) {
    positiveDrivers.push(
      mealGlycemic
        ? `Low sugar (${formatGrams(totals.sugars)}g) and low GL (${mealGlycemic.mealGL})`
        : `Low sugar (${formatGrams(totals.sugars)}g)`,
    );
  } else if (!totals.allHaveSugarsData && mealGlycemic && mealGlycemic.mealGL <= 10) {
    positiveDrivers.push(`Low meal GL (${mealGlycemic.mealGL})`);
  }

  const status: HealthProfileStatus = penalty >= 4 ? "limit" : penalty >= 1.5 ? "moderate" : "supportive";
  const drivers =
    status === "supportive"
      ? [...positiveDrivers, ...negativeDrivers].slice(0, 3)
      : [...negativeDrivers, ...positiveDrivers].slice(0, 3);

  if (drivers.length === 0) {
    if (!totals.hasSugarsData) {
      drivers.push("Sugar data missing on logged items — check label");
    } else {
      drivers.push("Balanced whole-food meal with no major inflammatory triggers");
    }
  }

  const uniqueRecs = uniqueStrings(recommendations).slice(0, 2);
  if (uniqueRecs.length === 0 && status !== "supportive") {
    uniqueRecs.push("Add fatty fish, eggs, berries, or leafy greens for anti-inflammatory thyroid support.");
  }

  const meta = HEALTH_PROFILE_META.hashimoto;
  return {
    profileId: meta.id,
    label: meta.label,
    shortLabel: meta.shortLabel,
    status,
    statusLabel: getProfileStatusLabel(status),
    drivers,
    recommendations: uniqueRecs,
  };
}

function evaluateInsulinResistance(
  items: readonly ResolvedMealItem[],
  totals: MealTotals,
  mealGlycemic: MealGlycemicSummary | null,
): MealHealthProfileRating {
  let penalty = 0;
  const negativeDrivers: string[] = [];
  const positiveDrivers: string[] = [];
  const recommendations: string[] = [];
  const refinedGrainItems = getItemsWithTag(items, "refined-grain");

  if (mealGlycemic) {
    if (mealGlycemic.mealGL >= 20) {
      penalty += 3;
      negativeDrivers.push(`High meal GL (${mealGlycemic.mealGL} ≥ 20)`);
      recommendations.push(
        "Reduce the refined carb portion or swap to whole-grain / legume carbs and add leafy greens.",
      );
    } else if (mealGlycemic.mealGL >= 11) {
      penalty += 1.5;
      negativeDrivers.push(`Moderate meal GL (${mealGlycemic.mealGL})`);
      recommendations.push("Pair carbs with 20g+ protein or 5g+ fiber to blunt the post-meal glucose rise.");
    } else {
      positiveDrivers.push(`Low meal GL (${mealGlycemic.mealGL})`);
    }
  } else if (totals.carbs >= 60) {
    penalty += 2;
    negativeDrivers.push(`High carb load (${formatGrams(totals.carbs)}g)`);
    recommendations.push("Moderate the carb portion and pair with protein, healthy fat, and fibrous vegetables.");
  }

  if (totals.hasSugarsData && totals.sugars >= 20) {
    penalty += 2;
    negativeDrivers.push(`High sugars (${formatGrams(totals.sugars)}g)`);
    recommendations.push("Swap sweetened sauces, drinks, or desserts for unsweetened alternatives.");
  } else if (totals.hasSugarsData && totals.sugars >= 12) {
    penalty += 1;
    negativeDrivers.push(`Elevated sugars (${formatGrams(totals.sugars)}g)`);
  }

  if (totals.carbs >= 30 && totals.hasFiberData && totals.fiber < 5) {
    penalty += 1;
    negativeDrivers.push(`Low fiber (${formatGrams(totals.fiber)}g) for ${formatGrams(totals.carbs)}g carbs`);
    recommendations.push("Add non-starchy vegetables, berries, or chia/flax seeds to reach 5g+ fiber.");
  } else if (totals.fiber >= 5) {
    penalty -= 0.5;
    positiveDrivers.push(`Good fiber (${formatGrams(totals.fiber)}g) slows glucose absorption`);
  }

  if (totals.carbs >= 35 && totals.protein < 15 && totals.fat < 10) {
    penalty += 1.5;
    negativeDrivers.push(`Limited protein (${formatGrams(totals.protein)}g) and fat to buffer carbs`);
    recommendations.push("Pair carbs with 20g+ lean protein or healthy fat to steady blood sugar.");
  } else if (totals.protein >= 25) {
    penalty -= 0.5;
    positiveDrivers.push(`Strong protein (${formatGrams(totals.protein)}g) helps buffer glucose`);
  }

  if (refinedGrainItems.length > 0 && totals.carbs >= 25) {
    penalty += 0.5;
  }

  const status: HealthProfileStatus = penalty >= 4 ? "limit" : penalty >= 1.5 ? "moderate" : "supportive";
  const drivers =
    status === "supportive"
      ? [...positiveDrivers, ...negativeDrivers].slice(0, 3)
      : [...negativeDrivers, ...positiveDrivers].slice(0, 3);

  if (drivers.length === 0) {
    drivers.push(
      `Balanced macro profile (${formatGrams(totals.carbs)}g carbs, ${formatGrams(totals.protein)}g protein)`,
    );
  }

  const uniqueRecs = uniqueStrings(recommendations).slice(0, 2);
  const meta = HEALTH_PROFILE_META["insulin-resistance"];
  return {
    profileId: meta.id,
    label: meta.label,
    shortLabel: meta.shortLabel,
    status,
    statusLabel: getProfileStatusLabel(status),
    drivers,
    recommendations: uniqueRecs,
  };
}

interface FodmapGroupConfig {
  tag: DietaryTag;
  label: string;
  tip: string;
}

const FODMAP_GROUPS: ReadonlyArray<FodmapGroupConfig> = [
  {
    tag: "fodmap-onion-garlic",
    label: "Onion / garlic",
    tip: "Use garlic-infused oil or fresh herbs instead of onion/garlic or jarred sauces.",
  },
  {
    tag: "fodmap-wheat",
    label: "Wheat / rye",
    tip: "Swap wheat or rye for rice, buckwheat, quinoa, or gluten-free noodles.",
  },
  {
    tag: "fodmap-legumes",
    label: "Legumes",
    tip: "Keep legume portions small (rinsed canned) or swap for firm tofu, poultry, or fish.",
  },
  {
    tag: "fodmap-lactose",
    label: "Lactose",
    tip: "Switch to lactose-free dairy, hard aged cheese, or plant-based alternatives.",
  },
  {
    tag: "fodmap-fructose",
    label: "High-fructose",
    tip: "Swap high-fructose fruits or honey for berries, citrus, or firm banana.",
  },
  {
    tag: "fodmap-polyols",
    label: "Polyols",
    tip: "Swap mushrooms, cauliflower, stone fruit, or polyol sweeteners for zucchini, carrots, or berries.",
  },
];

function evaluateIbs(items: readonly ResolvedMealItem[], hasUnverifiedItems: boolean): MealHealthProfileRating {
  const drivers: string[] = [];
  const recommendations: string[] = [];
  let triggerCategoryCount = 0;

  for (const group of FODMAP_GROUPS) {
    const matchedItems = getItemsWithTag(items, group.tag);
    if (matchedItems.length > 0) {
      triggerCategoryCount += 1;
      drivers.push(`${group.label}: ${formatItemList(matchedItems)}`);
      recommendations.push(group.tip);
    }
  }

  let status: HealthProfileStatus;
  if (triggerCategoryCount >= 2) {
    status = "limit";
  } else if (triggerCategoryCount === 1) {
    status = "moderate";
  } else {
    status = "supportive";
    if (hasUnverifiedItems) {
      drivers.push("No high-FODMAP triggers detected by name — check sauces/seasonings for onion or garlic");
    } else {
      drivers.push("No high-FODMAP triggers detected in this meal");
    }
  }

  const meta = HEALTH_PROFILE_META.ibs;
  return {
    profileId: meta.id,
    label: meta.label,
    shortLabel: meta.shortLabel,
    status,
    statusLabel: getProfileStatusLabel(status),
    drivers: drivers.slice(0, 3),
    recommendations: uniqueStrings(recommendations).slice(0, 2),
  };
}

function evaluateHypertension(items: readonly ResolvedMealItem[], totals: MealTotals): MealHealthProfileRating {
  let penalty = 0;
  const negativeDrivers: string[] = [];
  const positiveDrivers: string[] = [];
  const recommendations: string[] = [];

  const omega3Items = getItemsWithTag(items, "thyroid-omega3");
  const processedMeatItems = getItemsWithTag(items, "processed-meat");

  if (totals.hasSaltData) {
    if (totals.salt >= 2.0) {
      penalty += 3;
      negativeDrivers.push(`High meal salt (${totals.salt.toFixed(1)}g ≥ 2.0g meal threshold)`);
      recommendations.push(
        "Replace jarred sauces or cured foods with plain passata, fresh herbs, and lemon to cut salt.",
      );
    } else if (totals.salt >= 1.2) {
      penalty += 1.5;
      negativeDrivers.push(`Moderate meal salt (${totals.salt.toFixed(1)}g)`);
      recommendations.push("Season with herbs, pepper, or citrus instead of extra salt or salty condiments.");
    } else if (totals.allHaveSaltData && totals.salt <= 0.8) {
      positiveDrivers.push(`Low meal salt (${totals.salt.toFixed(1)}g)`);
    } else if (!totals.allHaveSaltData) {
      negativeDrivers.push("Salt data missing on some logged items — check label");
      recommendations.push("Check nutrition labels for sodium/salt on items without salt data.");
    }
  } else {
    penalty += 1.5;
    negativeDrivers.push("Salt data missing on logged items — check label");
    recommendations.push("Check nutrition labels for sodium/salt on packaged or custom items.");
  }

  if (totals.hasSatFatData) {
    if (totals.saturatedFat >= 12) {
      penalty += 2;
      negativeDrivers.push(`High saturated fat (${formatGrams(totals.saturatedFat)}g)`);
      recommendations.push("Swap butter or fatty cheeses for olive oil, avocado, nuts, or fatty fish.");
    } else if (totals.saturatedFat >= 7) {
      penalty += 1;
      negativeDrivers.push(`Elevated saturated fat (${formatGrams(totals.saturatedFat)}g)`);
    }
  }

  if (totals.nova4Items.length > 0) {
    penalty += 1.5;
    negativeDrivers.push(`Ultra-processed (NOVA 4): ${formatItemList(totals.nova4Items)}`);
    recommendations.push("Choose minimally processed whole foods over packaged NOVA 4 items.");
  }

  if (processedMeatItems.length > 0) {
    penalty += 1.5;
    negativeDrivers.push(`Processed meat: ${formatItemList(processedMeatItems)}`);
    recommendations.push("Swap cured/processed meats for fresh fish, poultry, or legumes.");
  }

  if (totals.alcohol >= 10) {
    penalty += 2;
    negativeDrivers.push(`Alcohol (${formatGrams(totals.alcohol)}g) raises blood pressure`);
    recommendations.push("Limit alcohol intake to support healthy blood pressure.");
  } else if (totals.alcohol >= 1) {
    penalty += 1;
    negativeDrivers.push(`Contains alcohol (${formatGrams(totals.alcohol)}g)`);
  }

  if (omega3Items.length > 0) {
    penalty -= 0.5;
    positiveDrivers.push(`Heart-healthy omega-3 source (${formatItemList(omega3Items)})`);
  }

  if (totals.allWholeOrMinimallyProcessed || totals.hasWholeFood) {
    positiveDrivers.push("Unprocessed whole-food staples");
  }

  if (totals.fiber >= 5) {
    penalty -= 0.5;
    positiveDrivers.push(`Good fiber (${formatGrams(totals.fiber)}g) supports cardiovascular health`);
  }

  const status: HealthProfileStatus = penalty >= 3.5 ? "limit" : penalty >= 1.5 ? "moderate" : "supportive";
  const drivers =
    status === "supportive"
      ? [...positiveDrivers, ...negativeDrivers].slice(0, 3)
      : [...negativeDrivers, ...positiveDrivers].slice(0, 3);

  if (drivers.length === 0) {
    if (totals.allHaveSaltData && totals.allHaveSatFatData) {
      drivers.push("Balanced meal with low sodium and saturated fat load");
    } else {
      drivers.push("Some sodium or saturated fat data is missing — check labels");
    }
  }

  const meta = HEALTH_PROFILE_META.hypertension;
  return {
    profileId: meta.id,
    label: meta.label,
    shortLabel: meta.shortLabel,
    status,
    statusLabel: getProfileStatusLabel(status),
    drivers,
    recommendations: uniqueStrings(recommendations).slice(0, 2),
  };
}

function evaluateCeliac(glutenAlert: MealAllergenAlert | undefined): MealHealthProfileRating {
  const meta = HEALTH_PROFILE_META.celiac;
  const alertStatus = glutenAlert?.status ?? "unverified";

  switch (alertStatus) {
    case "contains":
      return {
        profileId: meta.id,
        label: meta.label,
        shortLabel: meta.shortLabel,
        status: "avoid",
        statusLabel: getProfileStatusLabel("avoid"),
        drivers: [`Contains gluten: ${formatItemList(glutenAlert?.triggerItems ?? [])}`],
        recommendations: [
          "Replace gluten-containing items with naturally gluten-free staples (rice, buckwheat, potatoes) or certified gluten-free products.",
        ],
      };
    case "traces":
      return {
        profileId: meta.id,
        label: meta.label,
        shortLabel: meta.shortLabel,
        status: "check-label",
        statusLabel: getProfileStatusLabel("check-label"),
        drivers: [`May contain traces of gluten: ${formatItemList(glutenAlert?.triggerItems ?? [])}`],
        recommendations: ["Verify certified gluten-free labeling and cross-contact warnings on the package."],
      };
    case "unverified":
      return {
        profileId: meta.id,
        label: meta.label,
        shortLabel: meta.shortLabel,
        status: "check-label",
        statusLabel: getProfileStatusLabel("check-label"),
        drivers: [
          `Unverified ingredients on ${formatItemList(glutenAlert?.unverifiedItems ?? [])} — cannot confirm gluten-free`,
        ],
        recommendations: [
          "Always inspect the physical product label for wheat, barley, rye, or cross-contact warnings.",
        ],
      };
    case "clear":
      return {
        profileId: meta.id,
        label: meta.label,
        shortLabel: meta.shortLabel,
        status: "safe",
        statusLabel: getProfileStatusLabel("safe"),
        drivers: ["No gluten detected across verified meal items"],
        recommendations: [],
      };
  }
}

function buildBadgeSummary(
  allergenAlerts: readonly MealAllergenAlert[],
  profileRatings: readonly MealHealthProfileRating[],
): MealHealthBadgeSummary {
  // Priority 1: Confirmed allergen/celiac contains alert
  const containsAlerts = allergenAlerts.filter((a) => a.status === "contains");
  if (containsAlerts.length > 0) {
    const first = containsAlerts[0];
    const label =
      containsAlerts.length === 1 && first
        ? `! ${ALLERGEN_META[first.allergenId].shortLabel}`
        : `! ${containsAlerts.length} alerts`;
    return { tone: "danger", label };
  }

  // Priority 2: Traces or unverified warning on active allergens/celiac
  const warningAlerts = allergenAlerts.filter((a) => a.status === "traces" || a.status === "unverified");
  if (warningAlerts.length > 0) {
    const first = warningAlerts[0];
    const label = warningAlerts.length === 1 && first ? `? ${ALLERGEN_META[first.allergenId].shortLabel}` : "? Check";
    return { tone: "warning", label };
  }

  // Priority 3: Profile ratings with limit / avoid
  const limitRatings = profileRatings.filter((r) => r.status === "limit" || r.status === "avoid");
  if (limitRatings.length > 0) {
    const first = limitRatings[0];
    if (profileRatings.length === 1 && first) {
      return {
        tone: "danger",
        label: `${first.shortLabel} · ${first.status === "avoid" ? "Avoid" : "Limit"}`,
      };
    }
    return { tone: "danger", label: `${limitRatings.length} Limit` };
  }

  // Priority 4: Profile ratings with moderate / check-label
  const watchRatings = profileRatings.filter((r) => r.status === "moderate" || r.status === "check-label");
  if (watchRatings.length > 0) {
    const first = watchRatings[0];
    if (profileRatings.length === 1 && first) {
      return {
        tone: "warning",
        label: `${first.shortLabel} · ${first.status === "check-label" ? "Check" : "Watch"}`,
      };
    }
    return { tone: "warning", label: `${watchRatings.length} Watch` };
  }

  // Priority 5: All supportive/safe and clear
  return { tone: "success", label: "✓ Fit" };
}

function buildMetadataSummary(items: readonly ResolvedMealItem[]): { summary: string; hasUnverifiedItems: boolean } {
  let hasCurated = false;
  let hasOffIngredients = false;
  let hasOffTags = false;
  let hasNameInferred = false;

  for (const { meta } of items) {
    switch (meta.ingredientMetadataSource) {
      case "curated":
        hasCurated = true;
        break;
      case "off-ingredients":
        hasOffIngredients = true;
        break;
      case "off-tags":
        hasOffTags = true;
        break;
      case "name-inferred":
      case undefined:
        hasNameInferred = true;
        break;
    }
  }

  const parts: string[] = [];
  if (hasCurated) parts.push("Curated staples");
  if (hasOffIngredients) parts.push("OFF ingredients");
  if (hasOffTags) parts.push("OFF tags");
  if (hasNameInferred) parts.push("Includes items without ingredient labels");

  return {
    summary: parts.join(" · "),
    hasUnverifiedItems: hasNameInferred,
  };
}

/**
 * Pure, synchronous, offline-first meal evaluation engine for active Health Profiles
 * and Allergies & Sensitivities. Returns `null` when no profiles/allergens are enabled
 * or the meal has no entries.
 */
export function evaluateMealHealth(input: EvaluateMealHealthInput): MealHealthSummary | null {
  const enabledProfiles = uniqueOrdered(input.preferences.enabledProfiles, HEALTH_PROFILE_IDS);
  const enabledAllergens = uniqueOrdered(input.preferences.enabledAllergens, ALLERGEN_IDS);

  if (input.entries.length === 0 || (enabledProfiles.length === 0 && enabledAllergens.length === 0)) {
    return null;
  }

  const resolvedItems: ResolvedMealItem[] = input.entries.map((entry) => ({
    entry,
    meta: inferFoodHealthMetadata(entry),
  }));

  const mealGlycemic =
    input.mealGlycemic !== undefined ? input.mealGlycemic : computeMealGlycemicSummary(input.entries);
  const totals = computeMealTotals(resolvedItems);
  const { summary: metadataSummary, hasUnverifiedItems } = buildMetadataSummary(resolvedItems);

  // Celiac automatically includes gluten allergen evaluation
  const activeAllergens = uniqueOrdered(resolveActiveAllergenSet(input.preferences), ALLERGEN_IDS);

  const allergenAlerts: MealAllergenAlert[] = activeAllergens.map((allergenId) => {
    const triggerItems: string[] = [];
    const traceItems: string[] = [];
    const unverifiedItems: string[] = [];

    for (const { entry, meta } of resolvedItems) {
      if (meta.allergens?.includes(allergenId)) {
        triggerItems.push(entry.name);
      } else if (meta.traces?.includes(allergenId)) {
        traceItems.push(entry.name);
      } else if (meta.ingredientMetadataSource !== "curated" && meta.ingredientMetadataSource !== "off-tags") {
        unverifiedItems.push(entry.name);
      }
    }

    const uniqueTriggers = uniqueStrings(triggerItems);
    const uniqueTraces = uniqueStrings(traceItems);
    const uniqueUnverified = uniqueStrings(unverifiedItems);

    let status: AllergenMatchStatus;
    let reportedTriggers: string[] = [];
    if (uniqueTriggers.length > 0) {
      status = "contains";
      reportedTriggers = uniqueTriggers;
    } else if (uniqueTraces.length > 0) {
      status = "traces";
      reportedTriggers = uniqueTraces;
    } else if (uniqueUnverified.length > 0) {
      status = "unverified";
    } else {
      status = "clear";
    }

    return {
      allergenId,
      label: ALLERGEN_META[allergenId].label,
      status,
      triggerItems: reportedTriggers,
      unverifiedItems: uniqueUnverified,
    };
  });

  const glutenAlert = allergenAlerts.find((a) => a.allergenId === "gluten");

  const profileRatings: MealHealthProfileRating[] = enabledProfiles.map((profileId) => {
    switch (profileId) {
      case "hashimoto":
        return evaluateHashimoto(resolvedItems, totals, mealGlycemic);
      case "insulin-resistance":
        return evaluateInsulinResistance(resolvedItems, totals, mealGlycemic);
      case "ibs":
        return evaluateIbs(resolvedItems, hasUnverifiedItems);
      case "hypertension":
        return evaluateHypertension(resolvedItems, totals);
      case "celiac":
        return evaluateCeliac(glutenAlert);
    }
  });

  const badge = buildBadgeSummary(allergenAlerts, profileRatings);

  return {
    allergenAlerts,
    profileRatings,
    badge,
    metadataSummary,
    hasUnverifiedItems,
  };
}
