import { ALCOHOL_KCAL_PER_GRAM, abvToAlcoholGramsPer100ml, roundMacro } from "./nutrition";
import { normalizePolish } from "./polishText";

export interface AlcoholEstimationInput {
  name: string;
  brand?: string | null;
  category?: string | null;
  kcal: number;
  protein: number;
  fat: number;
  carbs: number;
}

type DrinkClass =
  "rtd" | "cocktail" | "spirits" | "liqueur" | "wine" | "radler" | "strong-beer" | "beer" | "other-alcohol";

// Unconditional food exclusions — items that are never alcoholic beverages.
// Note: flavor-ambiguous words like chocolate, coffee, tea, and cranberry are NOT excluded here
// because real drinks (Chocolate Stout, Espresso Martini, Kahlua Coffee Liqueur, Long Island Iced Tea,
// Cranberry Vodka) use them; solid foods with those words are rejected by the macro sanity guard below.
const EXCLUDE_FOOD_RE =
  /\b(ocet|octu|vinegar|vinaigre|aceto|essig|ogork\w*|carte d or|sos\w*|sauce\w*|marynat\w*|mariniert\w*|marinad\w*|musztard\w*|mustard|ketchup|majonez\w*|mayonnaise|dressing|glazur\w*|przypraw\w*|spice\w*|seasoning|condiment\w*|barbecue|bbq|dips?|oliven|tomaten|ciast\w*|cake\w*|cookie\w*|biscuit\w*|herbatnik\w*|biszkopt\w*|wafel\w*|wafer\w*|pralin\w*|cukierk\w*|candy|candies|sweets|slodycz\w*|lody|lodow\w*|helado|ice cream|sorbet|zelk\w*|gumm\w*|karmel\w*|caramel\w*|fudge|toffee|trufel\w*|trufl\w*|bonbon\w*|marcepan\w*|marzipan|leche|croissant\w*|babeczk\w*|brownie|muffin|paczek|paczki|donut|tiramisu|deser\w*|dessert\w*|sernik\w*|cheesecake|piernik\w*|makowiec|chalw\w*|halw\w*|krowk\w*|lizak\w*|lollipop|budyn\w*|pudding|cappuccino|latte|macchiato|mokate|syrop\w*|syrup\w*|siroop|energy|energetyk\w*|energetyczn\w*|izotonik\w*|isotonic|zdroj|kompot\w*|koncentrat\w*|kisiel\w*|galaretk\w*|olej\w*|oliw\w*|oil|winogron\w*|grapes?|rodzynk\w*|raisins?|daktyl\w*|dates|johannisbeeren|beeren|smoothie\w*|mus|dzem\w*|konfitur\w*|jam|jams|marmolad\w*|powidl\w*|fruzelin\w*|baton\w*|bars|chips\w*|chrupk\w*|crisp\w*|crunch\w*|krakers\w*|cracker\w*|paluszk\w*|precel\w*|pretzel\w*|popcorn|platk\w*|flakes|cereal\w*|granola|muesli|musli|owsiank\w*|galletas|winerk\w*|parowk\w*|kielbas\w*|sausag\w*|szynk\w*|kabanos\w*|salami|bekon\w*|boczek|bacon|mies\w*|meat|kurczak\w*|chicken|indyk\w*|turkey|wieprzow\w*|pork|wolow\w*|beef|pasztet\w*|wedlin\w*|sledz\w*|losos\w*|tunczyk\w*|makrel\w*|serek|cheese|twarog\w*|jogurt\w*|yogurt|kefir|maslank\w*|smietan\w*|mleko|milk|maslo|butter|margaryn\w*|zupa|zupy|soup|zurek|barszcz|bigos|pierog\w*|salatk\w*|salad\w*|surowk\w*|risotto|hummus|pizza|burger\w*|potato\w*|ziemniak\w*|keto|almond\w*|almound|whiskas|pedigree|karma|pet food|cat food|dog food|creatin\w*|kreatyn\w*|suplement\w*|supplement\w*|witamin\w*|vitamin\w*|whey|bcaa|odzywk\w*|kolagen\w*|collagen|ipad|iphone|macbook|laptop|tablet|pipas|chipa|multipack|chleb\w*|pieczyw\w*|brot|bread|bulk\w*|maka|maki|flour|makaron\w*|pasta|kasza|kaszy|kaszk\w*|kaszank\w*|otreb\w*|bran)\b/;

const EXCLUDE_BAR_RE =
  /\b(?:(?:protein|cereal|granola|energy|oat|nut|fruit|snack|chocolate|muesli)\s+bar|ginger ale|root beer)\b/;

const EXCLUDE_CATEGORY_RE =
  /\b(meats?|mies\w*|wedlin\w*|sausages?|poultry|seafood|fish|sweets|slodycz\w*|confection\w*|chocolat\w*|czekolad\w*|cand(?:y|ies)|biscuits?|cookies?|cakes?|pastr\w*|ice cream|desserts?|condiments?|sauces?|vinegars?|dressings?|spices?|seasonings?|cereals?|breakfast|sniadani\w*|granola|muesli|oats?|supplements?|suplement\w*|vitamins?|salty snacks?|sweet snacks?|chips|crisps|crackers|nuts|seeds|pet food|cat food|dog food|dairies|dairy|nabial|cheeses?|yogurts?|jogurt\w*|milks?|mleko|breads?|pieczyw\w*|pastas?|makaron\w*|flours?|maka|oils?|olej\w*|fats?|butters?|margarines?|teas?|herbat\w*|coffees?|kawa|jams?|spreads?|honeys?|syrups?|plant based|na bazie roslin|infant|baby|water|woda|fruit nectar|juice|soki)\b/;

// Non-alcoholic markers checked on normalized text (no percentage patterns, since normalization
// turns "5,0%" into "5 0%").
const ZERO_ALCOHOL_TEXT_RE =
  /(bez\s*alkohol\w*|bazalkohol\w*|non[\s-]?alcoholic|alcohol[\s-]?free|alkohol[\s-]?frei|\bvirgin\b|\bfree!|\blech\s+free\b|\bokocim\s+0\b)/i;

// Raw-text-only percentage check with negative lookbehind so "5,0%", "12.0%", "40.0%" never match,
// and negative lookahead so "0% cukru" / "0% sugar" / "0% fat" never mark real alcohol as 0%.
const ZERO_PERCENT_RAW_RE =
  /(?<![\d.,])0(?:[.,]0{1,2})?\s*%(?!\s*(?:cukru|sugar|tluszcz|fat|soku|sok|juice|owoc|fruit|kalor|kcal|calor))|(?<![\d.,])0[.,]0{1,2}\b(?!\s*(?:cukru|sugar|tluszcz|fat|soku|sok|juice|owoc|fruit|kalor|kcal|calor))/i;

// "zero" marker that ignores "Zero Sugar" / "Coke Zero" / "Cola Zero" / "Zero kcal".
const ZERO_WORD_RAW_RE = /(?<!coke\s)(?<!cola\s)\bzero\b(?!\s*(?:sugar|cukru|kcal|kalor|calor))/i;

// Explicit ABV% (raw text only), ignoring juice/sugar/discount percentages like "10% soku" or "30% mniej cukru".
const EXPLICIT_ABV_RE =
  /(?<![\d.,])(\d{1,2}(?:[.,]\d)?)\s*%(?!\s*(?:soku|sok|juice|mniej|less|cukru|sugar|owoc|fruit|miazsz|pulpy|pulp|natural|gratis|free|wody|water|tluszcz|fat|bialk|protein))/i;

const SPIRITS_RE =
  /\b(wodka|wodki|vodka|whisky|whiskey|bourbon|scotch|single malt|tequila|mezcal|gin|rum|brandy|koniak|cognac|armagnac|calvados|pisco|cachaca|sliwowica|slivovitz|grappa|ouzo|absinth|absynt|bimber|soju|sake|spirytus|schnapps|schnaps|jack daniel\w*|jim beam|zubrowk\w*|wyborow\w*|luksusowa|pan tadeusz|finlandia|absolut|bacardi|havana club|captain morgan|jameson|ballantine\w*|johnnie walker|chivas|tullamore|glenfiddich|glenlivet|grant s whisky|grants|smirnoff|gordon|gordons|bombay sapphire|beefeater|tanqueray|hendrick|hennessy|martell|metaxa|soplica|zoladkow\w*|stock prestige|vikoroff)\b/;

const RTD_MIXER_RE = /\b(cola|coke|tonic|tonik|soda|lime|lemon|ginger|sprite|lemonade|lemoniad\w*|grapefruit|orange)\b/;
const RTD_DIRECT_RE = /\b(mojito|spritz|hugo)\b/;
const RTD_GARAGE_RE = /\bgarage\b/;
const RTD_GARAGE_CONTEXT_RE =
  /\b(margarita|hard|lemon|lime|berry|strawberry|drink|beer|piwo|radler|cocktail|kamikaze|carlsberg)\b/;

const COCKTAIL_RE =
  /\b(negroni|margarita|daiquiri|manhattan|old fashioned|martini|cosmopolitan|cocktail|pina colada|caipirinha|bloody mary|long island|whiskey sour|amaretto sour|paloma|bellini|mimosa|mai tai|tequila sunrise|cuba libre|moscow mule|sex on the beach)\b/;

const LIQUEUR_RE =
  /\b(likier\w*|liqueur\w*|nalewk\w*|sambuca|jagermeister|baileys|amaro|campari|aperol|vermouth|wermut|malibu|kahlua|cointreau|amaretto|triple sec|curacao|limoncello|chartreuse|drambuie|frangelico|grand marnier|midori|sheridan\w*|advocaat|ajerkoniak|choya|becherovka|krupnik\s+(?:0\s*[57]\s*l|premium|vodka|wodka|likier|miodow\w*|cytryn\w*|wisni\w*|slony)|cytrynowk\w*|wisniowk\w*|pigwowk\w*|orzechowk\w*|miodowk\w*|lubelska)\b/;

const WINE_RE =
  /\b(wino|wina|wine|wines|vino|prosecco|szampan\w*|champagne|cava|frizzante|spumante|cabernet|merlot|chardonnay|sauvignon|riesling|pinot|rioja|chianti|lambrusco|shiraz|syrah|malbec|sangria|grzaniec|grzane|mulled wine|cuvee|vin rouge|vin blanc|vin rose|sherry|madeira|marsala|porto\s+(?:wino|wine|ruby|tawny|vintage))\b/;

const RADLER_RE = /\b(radler\w*|shandy)\b/;

const STRONG_BEER_STYLE_RE =
  /\b(ipa|apa|neipa|dipa|porter|stout|bock|kozlak|double ipa|tripel|dubbel|quadrupel|barleywine)\b/;
const STRONG_BEER_CONTEXT_RE = /\b(strong|imperial|double|triple)\b/;

const BEER_STYLE_RE =
  /\b(piw[oa]?|piwn\w*|beer|beers|bier|cerveza|lager|pils|pilzner|pilsner|ale|weizen|weissbier|witbier|hefeweizen|pszeniczn\w*|dunkel\s+(?:bier|beer|weizen)|marzen|kolsch|gose|saison|lambic|kriek|gueuze|jasne pelne|cydr\w*|cider|cidre|seltzer|hard seltzer|miod pitny|mead)\b/;

const BREWERY_BRAND_RE =
  /\b(heineken|tyskie|lech|zywiec|warka|okocim|lomza|zubr|harnas|carlsberg|desperados|somersby|guinness|kozel|namyslow|perla\s+(?:chmielow\w*|export|miodow\w*|kozl\w*|porter|jasn\w*|piwo|winter|summer|bezalkohol\w*)|browar\w*\s+lubelski\w*|redd s|redds|kasztelan|tatra|zatecky|ksiazece|specjal|bosman|miloslaw|komes|pinta|browar\w*|brewery|brewing|kompania piwowarska|van pur|paulaner|franziskaner|erdinger|pilsner urquell|staropramen|budweiser|stella artois|corona extra|kronenbourg|leffe|hoegaarden|grimbergen|becks|bitburger|warsteiner|krombacher|tuborg|efes|asahi|sapporo|kirin|tsingtao|estrella|mahou|san miguel|moretti|peroni|brewdog|brooklyn brewery|lagunitas|strongbow|kopparberg)\b/;

const ALCOHOL_CAT_RE = /(alcohol|beer|wine|spirit|piwo|piwa|wino|wina|alkohol|likier|liqueur|cider|cydr)/;

// Explicit ABV% in AI notes/names: supports both value-first ("7% ABV", "7% alk.", "7% alkoholu",
// "7% obj.", "4,5% vol") and label-first ("ABV ~7%", "alc. 7%", "Zawartość alkoholu ok. 7%").
// Uses Unicode letter class (\p{L}) instead of ASCII-only \b so Polish letters work safely.
const LABELED_ABV_VALUE_FIRST_RE =
  /(?<![\d.,])(\d{1,2}(?:[.,]\d{1,2})?)\s*%\s*(?:abv|alc\.?|alcohol|alk\.?|alkoholu|alkohol|vol\.?|obj\.?)(?![\p{L}\d])/iu;
const LABELED_ABV_LABEL_FIRST_RE =
  /(?:^|[^\p{L}\d])(?:abv|alc\.?|alcohol|alk\.?|alkoholu|alkohol)\s*(?::|=|ok\.?|około|okolo|approx\.?|about|ca\.?)?\s*~?\s*(\d{1,2}(?:[.,]\d{1,2})?)\s*%/iu;
const MIN_INFERRED_ABV = 0.5;
const MAX_INFERRED_ABV = 80;

function extractLabeledAbv(text: string): number | undefined {
  const match = LABELED_ABV_VALUE_FIRST_RE.exec(text) ?? LABELED_ABV_LABEL_FIRST_RE.exec(text);
  if (!match?.[1]) return undefined;
  const abv = Number(match[1].replace(",", "."));
  if (!Number.isFinite(abv) || abv < MIN_INFERRED_ABV || abv > MAX_INFERRED_ABV) {
    return undefined;
  }
  return abv;
}

/**
 * Deterministic fallback for AI-recognized items when `per100g.alcohol` is omitted or 0 despite
 * citing an explicit `% ABV` / `% alk.` / `% alkoholu` / `% obj.` / `% vol` in notes or name
 * and baking ethanol calories into `kcal`.
 */
export function inferMissingAlcoholFromAbv(params: {
  name: string;
  notes?: string;
  kcal: number;
  protein: number;
  fat: number;
  carbs: number;
  alcohol?: number;
}): number | undefined {
  const { name, notes = "", kcal, protein, fat, carbs, alcohol } = params;
  if (alcohol !== undefined && alcohol > 0) {
    return undefined;
  }

  const rawCombined = `${notes} ${name}`;
  const normCombined = normalizePolish(rawCombined);
  if (
    ZERO_ALCOHOL_TEXT_RE.test(rawCombined) ||
    ZERO_ALCOHOL_TEXT_RE.test(normCombined) ||
    ZERO_PERCENT_RAW_RE.test(rawCombined)
  ) {
    return undefined;
  }

  const abv = extractLabeledAbv(notes) ?? extractLabeledAbv(name);
  if (abv === undefined) {
    return undefined;
  }

  const impliedAlcohol = abvToAlcoholGramsPer100ml(abv);
  const macroKcal = 4 * protein + 9 * fat + 4 * carbs;
  const surplusKcal = kcal - macroKcal;
  if (surplusKcal < 0.5 * (ALCOHOL_KCAL_PER_GRAM * impliedAlcohol)) {
    return undefined;
  }

  const maxAlcoholFromSurplus = roundMacro(surplusKcal / ALCOHOL_KCAL_PER_GRAM);
  return roundMacro(Math.min(impliedAlcohol, maxAlcoholFromSurplus));
}

function classifyDrink(
  nameNorm: string,
  brandNorm: string,
  catNorm: string,
): { drinkClass: DrinkClass; maxAlcohol: number } | null {
  const text = `${nameNorm} ${brandNorm}`.trim();
  if (!text && !catNorm) return null;

  if (
    EXCLUDE_FOOD_RE.test(text) ||
    EXCLUDE_BAR_RE.test(text) ||
    (catNorm && (EXCLUDE_FOOD_RE.test(catNorm) || EXCLUDE_CATEGORY_RE.test(catNorm)))
  ) {
    return null;
  }

  // Beer / radler / cider checked before spirits & cocktails so "Piwo z lemoniadą o smaku Mojito"
  // and "Desperados Original Tequila" stay classified as beer/radler rather than spirits/RTD.
  if (RADLER_RE.test(text)) {
    return { drinkClass: "radler", maxAlcohol: 2.8 };
  }
  if (STRONG_BEER_STYLE_RE.test(text)) {
    return { drinkClass: "strong-beer", maxAlcohol: 8.0 };
  }
  if (
    STRONG_BEER_CONTEXT_RE.test(text) &&
    (BEER_STYLE_RE.test(text) || BREWERY_BRAND_RE.test(text) || ALCOHOL_CAT_RE.test(catNorm))
  ) {
    return { drinkClass: "strong-beer", maxAlcohol: 6.5 };
  }
  if (BEER_STYLE_RE.test(text) || BREWERY_BRAND_RE.test(text)) {
    return { drinkClass: "beer", maxAlcohol: 5.5 };
  }
  if (
    (SPIRITS_RE.test(text) && RTD_MIXER_RE.test(text)) ||
    RTD_DIRECT_RE.test(text) ||
    (RTD_GARAGE_RE.test(text) && RTD_GARAGE_CONTEXT_RE.test(text))
  ) {
    return { drinkClass: "rtd", maxAlcohol: 8.0 };
  }
  if (COCKTAIL_RE.test(text)) {
    return { drinkClass: "cocktail", maxAlcohol: 28.0 };
  }
  if (SPIRITS_RE.test(text)) {
    return { drinkClass: "spirits", maxAlcohol: 36.0 };
  }
  if (LIQUEUR_RE.test(text)) {
    return { drinkClass: "liqueur", maxAlcohol: 32.0 };
  }
  if (WINE_RE.test(text) || /\b(wino|wina|wine)\b/.test(catNorm)) {
    return { drinkClass: "wine", maxAlcohol: 15.0 };
  }
  if (catNorm && ALCOHOL_CAT_RE.test(catNorm)) {
    return { drinkClass: "other-alcohol", maxAlcohol: 12.0 };
  }

  return null;
}

function safeNonNegative(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 0;
}

function isZeroAlcohol(rawCombined: string, normCombined: string, drinkClass: DrinkClass): boolean {
  if (ZERO_ALCOHOL_TEXT_RE.test(rawCombined) || ZERO_ALCOHOL_TEXT_RE.test(normCombined)) {
    return true;
  }
  if (ZERO_PERCENT_RAW_RE.test(rawCombined)) {
    return true;
  }
  if (drinkClass !== "rtd" && ZERO_WORD_RAW_RE.test(rawCombined)) {
    return true;
  }
  return false;
}

function passesLiquidMacroGuard(drinkClass: DrinkClass, protein: number, fat: number, carbs: number): boolean {
  if (drinkClass === "liqueur" || drinkClass === "cocktail") {
    return fat <= 18 && protein <= 10 && carbs <= 55;
  }
  return fat <= 5 && protein <= 6 && carbs <= 45;
}

/**
 * Deterministically estimates pure ethanol grams per 100 g for recognized alcoholic beverages
 * when an upstream food database omits alcohol. Returns `0` for explicit non-alcoholic drinks
 * (0%, bezalkoholowe, alcohol-free) and `null` for non-alcoholic foods or ambiguous rows.
 */
export function estimateAlcoholPer100g(input: AlcoholEstimationInput): number | null {
  const rawName = input.name;
  const rawBrand = input.brand ?? "";
  const rawCategory = input.category ?? "";

  const nameNorm = normalizePolish(rawName);
  const brandNorm = normalizePolish(rawBrand);
  const catNorm = normalizePolish(rawCategory);

  const classified = classifyDrink(nameNorm, brandNorm, catNorm);
  if (!classified) return null;

  const { drinkClass, maxAlcohol } = classified;

  const kcal = safeNonNegative(input.kcal);
  const protein = safeNonNegative(input.protein);
  const fat = safeNonNegative(input.fat);
  const carbs = safeNonNegative(input.carbs);

  if (!passesLiquidMacroGuard(drinkClass, protein, fat, carbs)) {
    return null;
  }

  const rawCombined = `${rawName} ${rawBrand} ${rawCategory}`;
  const normCombined = `${nameNorm} ${brandNorm} ${catNorm}`;
  if (isZeroAlcohol(rawCombined, normCombined, drinkClass)) {
    return 0;
  }

  const abvMatch = EXPLICIT_ABV_RE.exec(rawName) ?? EXPLICIT_ABV_RE.exec(rawCategory);
  if (abvMatch?.[1]) {
    const abv = Number(abvMatch[1].replace(",", "."));
    if (Number.isFinite(abv) && abv > 0 && abv <= 80) {
      const ceiling = drinkClass === "spirits" && abv > 45 ? 65.0 : maxAlcohol;
      return roundMacro(Math.min(abvToAlcoholGramsPer100ml(abv), ceiling));
    }
  }

  const macroKcal = 4 * protein + 9 * fat + 4 * carbs;
  const residualKcal = kcal - macroKcal;
  if (residualKcal < 10) {
    return null;
  }

  const adjustedResidual =
    (drinkClass === "beer" || drinkClass === "strong-beer" || drinkClass === "radler") &&
    carbs === 0 &&
    protein <= 0.5 &&
    fat <= 0.5
      ? Math.max(0, residualKcal - 14)
      : residualKcal;

  const est = adjustedResidual / ALCOHOL_KCAL_PER_GRAM;
  const rounded = roundMacro(Math.min(est, maxAlcohol));
  return rounded > 0 ? rounded : null;
}
