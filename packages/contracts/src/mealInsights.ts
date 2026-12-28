import type { DailyGlycemicSummary, MealGlycemicItemBreakdown, MealGlycemicSummary } from "./glycemicIndex";
import { formatGrams } from "./nutrition";
import type { MealNutriScoreResult, NutriScorePillar } from "./nutriScore";
import type { GlycemicBand, NutriScoreGrade } from "./schemas";

export interface MealInsightsDriver {
  key: string;
  title: string;
  detail: string;
}

export interface MealInsightsExplanation {
  headline: string;
  positives: MealInsightsDriver[];
  negatives: MealInsightsDriver[];
  glImpactNote: string | null;
  giGlPrimer: string | null;
  glScaleLabel: string | null;
}

export interface MealInsightsExplanationInput {
  mode: "meal" | "daily";
  nutriScore?: MealNutriScoreResult | null;
  mealGlycemic?: MealGlycemicSummary | null;
  dailyGlycemic?: DailyGlycemicSummary | null;
}

interface ScoredDriver extends MealInsightsDriver {
  impact: number;
}

const MAX_DRIVERS_PER_GROUP = 3;
const NUTRISCORE_PROTEIN_FIRST_THRESHOLD_G = 2.4;
const GI_GL_PRIMER = "GI is how fast carbs raise blood sugar; GL factors in portion size to show the real impact.";
const MEAL_GL_SCALE_LABEL = "Meal GL: Low ≤ 10 · Med 11–19 · High ≥ 20";
const DAILY_GL_SCALE_LABEL = "Daily GL: Low < 80 · Med 80–119 · High ≥ 120";

function formatGramsUnit(grams: number): string {
  return `${formatGrams(grams)}g`;
}

function formatElevatedBandLabel(band: "medium" | "high"): string {
  return band === "high" ? "High" : "Moderate";
}

function parseLeadingNumber(valueLabel: string): number | null {
  const match = /-?\d+(?:\.\d+)?/.exec(valueLabel);
  if (!match) return null;
  const parsed = Number.parseFloat(match[0]);
  return Number.isFinite(parsed) ? parsed : null;
}

function joinNaturalList(items: readonly string[]): string {
  const first = items[0];
  if (first === undefined) return "";
  if (items.length === 1) return first;
  const second = items[1];
  if (items.length === 2 && second !== undefined) {
    return `${first} and ${second}`;
  }
  const head = items.slice(0, -1).join(", ");
  const last = items[items.length - 1] ?? "";
  return `${head}, and ${last}`;
}

function sortAndTrimDrivers(drivers: readonly ScoredDriver[]): MealInsightsDriver[] {
  return [...drivers]
    .sort((a, b) => b.impact - a.impact)
    .slice(0, MAX_DRIVERS_PER_GROUP)
    .map(({ key, title, detail }) => ({ key, title, detail }));
}

function findTopCarbItem(items: readonly MealGlycemicItemBreakdown[]): MealGlycemicItemBreakdown | null {
  let top: MealGlycemicItemBreakdown | null = null;
  for (const item of items) {
    if (
      top === null ||
      item.carbSharePct > top.carbSharePct ||
      (item.carbSharePct === top.carbSharePct && item.availableCarbs > top.availableCarbs)
    ) {
      top = item;
    }
  }
  return top;
}

export function getGlycemicLoadImpactNote(band: GlycemicBand, mode: "meal" | "daily"): string {
  switch (band) {
    case "low":
      return mode === "meal"
        ? "Gentle, steady blood-sugar rise — supports stable energy and helps prevent post-meal crashes or rebound cravings."
        : "Low daily glycemic load — supports steady blood sugar, stable energy, and fewer cravings across the day.";
    case "medium":
      return mode === "meal"
        ? "Moderate blood-sugar rise — steady for most people, especially around activity or with protein and fiber, though larger portions can bring hunger back sooner."
        : "Moderate daily glycemic load — steady for most active days, especially when carbs are paired with protein and fiber.";
    case "high":
      return mode === "meal"
        ? "Sharper blood-sugar spike and insulin response — useful for quick energy around hard workouts, but at rest can cause an energy dip and earlier hunger; pairing with protein, fiber, or fat slows absorption."
        : "High daily glycemic load — useful for fueling heavy training, but on rest days can drive bigger energy swings and hunger; spreading carbs out and pairing with protein, fiber, or fat smooths the curve.";
  }
}

export function getNutriScorePillarHint(pillar: NutriScorePillar, system: MealNutriScoreResult["system"]): string {
  switch (system) {
    case "satiety": {
      switch (pillar.key) {
        case "protein":
          return "Target ≥ 8 g/100 kcal";
        case "fiber":
          return "Target ≥ 2.5 g/100 kcal";
        case "density":
          return "Lower kcal/100 g scores higher";
        case "balance":
          return "Ideal 15–35% fat";
        default:
          return pillar.polarity === "negative" ? "Lower is better" : "Higher is better";
      }
    }
    case "nutriscore-2023": {
      if (pillar.key === "protein" && pillar.valueLabel.includes("(capped)")) {
        return "Capped when negative points ≥ 11";
      }
      if (pillar.polarity === "negative") {
        return "Lower is better (adds penalty)";
      }
      if (pillar.polarity === "positive") {
        return "Higher is better (subtracts penalty)";
      }
      return "Contributes to total score";
    }
  }
}

interface NutriScoreAnalysis {
  positives: ScoredDriver[];
  negatives: ScoredDriver[];
  positiveSummaryPhrases: string[];
  negativeSummaryPhrases: string[];
}

function analyzeSatietyPillars(pillars: readonly NutriScorePillar[]): NutriScoreAnalysis {
  const positives: ScoredDriver[] = [];
  const negatives: ScoredDriver[] = [];
  const positiveSummary: Array<{ phrase: string; impact: number }> = [];
  const negativeSummary: Array<{ phrase: string; impact: number }> = [];

  for (const pillar of pillars) {
    switch (pillar.key) {
      case "protein": {
        if (pillar.points >= 28) {
          const impact = 70 + pillar.points;
          positives.push({
            key: "satiety-protein-high",
            title: "Strong protein density",
            detail: `${pillar.valueLabel} (${pillar.points}/${pillar.maxPoints} pts) — supports fullness and muscle retention.`,
            impact,
          });
          positiveSummary.push({ phrase: "strong protein", impact });
        } else if (pillar.points < 16) {
          const impact = 80 + (16 - pillar.points);
          negatives.push({
            key: "satiety-protein-low",
            title: "Low protein density",
            detail: `${pillar.valueLabel} (${pillar.points}/${pillar.maxPoints} pts) — adding lean protein lifts this score quickly.`,
            impact,
          });
          negativeSummary.push({ phrase: "little protein", impact });
        }
        break;
      }
      case "fiber": {
        if (pillar.valueLabel === "Unknown") {
          const impact = 72;
          negatives.push({
            key: "satiety-fiber-missing",
            title: "Fiber is missing",
            detail: "Fiber is missing on logged items, capping the grade at B.",
            impact,
          });
          negativeSummary.push({ phrase: "unknown fiber", impact });
        } else if (pillar.points >= 18) {
          const impact = 65 + pillar.points;
          positives.push({
            key: "satiety-fiber-high",
            title: "High fiber density",
            detail: `${pillar.valueLabel} (${pillar.points}/${pillar.maxPoints} pts) — slows digestion and boosts satiety.`,
            impact,
          });
          positiveSummary.push({ phrase: "high fiber", impact });
        } else if (pillar.points < 9) {
          const impact = 70 + (9 - pillar.points);
          negatives.push({
            key: "satiety-fiber-low",
            title: "Low fiber density",
            detail: `${pillar.valueLabel} (${pillar.points}/${pillar.maxPoints} pts) — adding vegetables, legumes, or whole grains helps.`,
            impact,
          });
          negativeSummary.push({ phrase: "low fiber", impact });
        }
        break;
      }
      case "density": {
        if (pillar.points >= 14) {
          const impact = 60 + pillar.points;
          positives.push({
            key: "satiety-density-low",
            title: "Low energy density",
            detail: `${pillar.valueLabel} (${pillar.points}/${pillar.maxPoints} pts) — generous food volume per calorie.`,
            impact,
          });
          positiveSummary.push({ phrase: "low energy density", impact });
        } else if (pillar.points <= 4) {
          const impact = 88 + (4 - pillar.points);
          negatives.push({
            key: "satiety-density-high",
            title: "Very calorie-dense",
            detail: `${pillar.valueLabel} (${pillar.points}/${pillar.maxPoints} pts) — small portions pack lots of energy.`,
            impact,
          });
          negativeSummary.push({ phrase: "high calorie density", impact });
        }
        break;
      }
      case "balance": {
        const fatPct = parseLeadingNumber(pillar.valueLabel);
        if (pillar.points >= 8) {
          const isLowFat = fatPct !== null && fatPct < 15;
          const impact = 55 + pillar.points;
          positives.push({
            key: "satiety-balance-good",
            title: isLowFat ? "Low-fat macro profile" : "Balanced macros",
            detail: isLowFat
              ? `${pillar.valueLabel} (${pillar.points}/${pillar.maxPoints} pts) — low fat share keeps macro balance points high.`
              : `${pillar.valueLabel} (${pillar.points}/${pillar.maxPoints} pts) — within the ideal 15–35% fat window.`,
            impact,
          });
          positiveSummary.push({ phrase: isLowFat ? "low fat share" : "balanced macros", impact });
        } else if (pillar.points < 4) {
          const isHighFat = fatPct !== null && fatPct > 55;
          const isRefinedCarbPenalty = fatPct !== null && fatPct <= 35;
          if (isRefinedCarbPenalty) {
            const impact = 82 + Math.abs(pillar.points);
            negatives.push({
              key: "satiety-balance-penalty",
              title: "Refined carbs & sugars penalty",
              detail: `${pillar.valueLabel} (${pillar.points}/${pillar.maxPoints} pts) — refined carbs or high sugars with little fiber triggered a balance penalty.`,
              impact,
            });
            negativeSummary.push({ phrase: "refined carbs or sugars", impact });
          } else if (pillar.points < 0) {
            const impact = 82 + Math.abs(pillar.points);
            negatives.push({
              key: "satiety-balance-penalty",
              title: isHighFat ? "High fat share penalty" : "Refined carbs & sugars penalty",
              detail: isHighFat
                ? `${pillar.valueLabel} (${pillar.points}/${pillar.maxPoints} pts) — very high fat share triggered a balance penalty.`
                : `${pillar.valueLabel} (${pillar.points}/${pillar.maxPoints} pts) — refined carbs or high sugars with little fiber triggered a balance penalty.`,
              impact,
            });
            negativeSummary.push({
              phrase: isHighFat ? "high fat share" : "refined carbs or sugars",
              impact,
            });
          } else {
            const impact = 62 + (4 - pillar.points);
            negatives.push({
              key: "satiety-balance-skewed",
              title: "High fat share",
              detail: `${pillar.valueLabel} (${pillar.points}/${pillar.maxPoints} pts) — fat share is above the ideal 15–35% window.`,
              impact,
            });
            negativeSummary.push({ phrase: "high fat share", impact });
          }
        }
        break;
      }
      default:
        break;
    }
  }

  positiveSummary.sort((a, b) => b.impact - a.impact);
  negativeSummary.sort((a, b) => b.impact - a.impact);

  return {
    positives,
    negatives,
    positiveSummaryPhrases: positiveSummary.map((item) => item.phrase),
    negativeSummaryPhrases: negativeSummary.map((item) => item.phrase),
  };
}

function analyzeNutriScore2023Pillars(pillars: readonly NutriScorePillar[]): NutriScoreAnalysis {
  const positives: ScoredDriver[] = [];
  const negatives: ScoredDriver[] = [];
  const positiveSummary: Array<{ phrase: string; impact: number }> = [];
  const negativeSummary: Array<{ phrase: string; impact: number }> = [];

  for (const pillar of pillars) {
    if (pillar.polarity === "negative") {
      if (pillar.points >= 3) {
        const lowerLabel = pillar.label.toLowerCase();
        const impact = 70 + pillar.points;
        negatives.push({
          key: `ns2023-${pillar.key}-high`,
          title: `High ${lowerLabel}`,
          detail: `${pillar.valueLabel} (+${pillar.points}/${pillar.maxPoints} penalty pts) — adds to the Nutri-Score penalty.`,
          impact,
        });
        negativeSummary.push({ phrase: `high ${lowerLabel}`, impact });
      }
      continue;
    }

    if (pillar.polarity === "positive") {
      if (pillar.key === "protein" && pillar.valueLabel.includes("(capped)")) {
        const protein100g = parseLeadingNumber(pillar.valueLabel);
        if (protein100g !== null && protein100g > NUTRISCORE_PROTEIN_FIRST_THRESHOLD_G) {
          const impact = Math.min(60, 35 + Math.round(protein100g));
          negatives.push({
            key: "ns2023-protein-capped",
            title: "Protein credit capped",
            detail: `${pillar.valueLabel} — protein credit was capped at 0 because negative points reached 11+.`,
            impact,
          });
          negativeSummary.push({ phrase: "capped protein credit", impact });
        }
      } else if (pillar.points >= 2) {
        const lowerLabel = pillar.label.toLowerCase();
        const impact = 65 + pillar.points;
        positives.push({
          key: `ns2023-${pillar.key}-good`,
          title: `Good ${lowerLabel}`,
          detail: `${pillar.valueLabel} (-${pillar.points}/${pillar.maxPoints} pts) — offsets negative points.`,
          impact,
        });
        positiveSummary.push({ phrase: `good ${lowerLabel}`, impact });
      }
    }
  }

  positiveSummary.sort((a, b) => b.impact - a.impact);
  negativeSummary.sort((a, b) => b.impact - a.impact);

  return {
    positives,
    negatives,
    positiveSummaryPhrases: positiveSummary.map((item) => item.phrase),
    negativeSummaryPhrases: negativeSummary.map((item) => item.phrase),
  };
}

function analyzeNutriScore(nutriScore: MealNutriScoreResult): NutriScoreAnalysis {
  switch (nutriScore.system) {
    case "satiety":
      return analyzeSatietyPillars(nutriScore.pillars);
    case "nutriscore-2023":
      return analyzeNutriScore2023Pillars(nutriScore.pillars);
  }
}

function addMealGlycemicDrivers(
  summary: MealGlycemicSummary,
  positives: ScoredDriver[],
  negatives: ScoredDriver[],
): void {
  const carbsLabel = formatGramsUnit(summary.totalAvailableCarbs);
  const giLabel = `${summary.isEstimated ? "~" : ""}${summary.mealGI}`;
  const isPartialCoverage = summary.carbCoveragePct < 100;
  const topItem = summary.items.length >= 2 ? findTopCarbItem(summary.items) : null;
  const hasDominantCarbItem = topItem !== null && topItem.carbSharePct >= 50;

  if (summary.totalAvailableCarbs < 1) {
    positives.push({
      key: "glycemic-minimal-carbs",
      title: "Negligible glycemic load",
      detail: "Less than 1g available carbs — virtually no blood-sugar impact.",
      impact: 85,
    });
    return;
  }

  const dominantNote = hasDominantCarbItem ? ` ${topItem.name} supplies ${topItem.carbSharePct}% of carbs.` : "";
  const coverageNote = isPartialCoverage ? ` (${summary.carbCoveragePct}% of carbs had GI data)` : "";

  if (summary.glBand === "low") {
    if (isPartialCoverage) {
      return;
    }
    if (summary.giBand === "low") {
      positives.push({
        key: "glycemic-low-gi-low-gl",
        title: `Low glycemic impact (GL ${summary.mealGL})`,
        detail: `Low GI (${giLabel}) and a modest carb portion (${carbsLabel}) keep blood-sugar response steady.${dominantNote}`,
        impact: 85,
      });
    } else {
      positives.push({
        key: "glycemic-small-portion-low-gl",
        title: `Low glycemic load (${summary.mealGL})`,
        detail: `Small carb portion (${carbsLabel}) keeps blood-sugar impact mild despite ${summary.giBand} GI (${giLabel}).${dominantNote}`,
        impact: 82,
      });
    }
  } else if (summary.giBand === "low") {
    const bandLabel = formatElevatedBandLabel(summary.glBand);
    negatives.push({
      key: "glycemic-large-portion-gl",
      title: `${bandLabel} glycemic load (${summary.mealGL})`,
      detail: `Large carb portion (${carbsLabel}) pushes glycemic load ${summary.glBand === "high" ? "high" : "up"} despite low GI (${giLabel})${coverageNote}.`,
      impact: summary.glBand === "high" ? 86 : 68,
    });
  } else {
    const bandLabel = formatElevatedBandLabel(summary.glBand);
    negatives.push({
      key: "glycemic-fast-carbs-gl",
      title: `${bandLabel} glycemic load (${summary.mealGL})`,
      detail: `Fast-digesting carbs (${summary.giBand} GI ${giLabel}) and a larger portion (${carbsLabel}) produce a sharper blood-sugar rise${coverageNote}.`,
      impact: summary.glBand === "high" ? 90 : 74,
    });
  }

  if (hasDominantCarbItem && (summary.glBand === "medium" || summary.glBand === "high")) {
    const glSuffix = topItem.gl !== null ? ` and GL ${topItem.gl}` : "";
    negatives.push({
      key: "glycemic-top-carb-driver",
      title: `Main carb driver: ${topItem.name}`,
      detail: `Accounts for ${topItem.carbSharePct}% of available carbs (${formatGramsUnit(topItem.availableCarbs)})${glSuffix}.`,
      impact: summary.glBand === "high" ? 78 : 64,
    });
  }
}

function addDailyGlycemicDrivers(
  summary: DailyGlycemicSummary,
  positives: ScoredDriver[],
  negatives: ScoredDriver[],
): void {
  const carbsLabel = formatGramsUnit(summary.totalAvailableCarbs);
  const isPartialCoverage = summary.carbCoveragePct < 100;
  const coverageSuffix = isPartialCoverage ? ` (${summary.carbCoveragePct}% of carbs covered)` : "";

  switch (summary.glBand) {
    case "low":
      if (isPartialCoverage) {
        return;
      }
      positives.push({
        key: "glycemic-daily-low-gl",
        title: `Low daily glycemic load (${summary.dailyGL})`,
        detail: `Daily total GL stays under 80 across ${carbsLabel} available carbs for steady blood sugar.`,
        impact: 85,
      });
      break;
    case "medium":
      negatives.push({
        key: "glycemic-daily-med-gl",
        title: `Moderate daily glycemic load (${summary.dailyGL})`,
        detail: `Daily total GL sits in the 80–119 moderate range across ${carbsLabel} available carbs${coverageSuffix}.`,
        impact: 70,
      });
      break;
    case "high":
      negatives.push({
        key: "glycemic-daily-high-gl",
        title: `High daily glycemic load (${summary.dailyGL})`,
        detail: `Daily total GL reached 120+ across ${carbsLabel} available carbs${coverageSuffix} — spreading carbs or pairing with protein and fiber helps.`,
        impact: 88,
      });
      break;
  }
}

function getGradeLead(grade: NutriScoreGrade, system: MealNutriScoreResult["system"]): string {
  if (system === "satiety") {
    switch (grade) {
      case "A":
        return "Strong satiety score";
      case "B":
        return "Solid satiety score";
      case "C":
        return "Moderate satiety score";
      case "D":
        return "Low satiety score";
      case "E":
        return "Very low satiety score";
    }
  }
  switch (grade) {
    case "A":
      return "Strong Nutri-Score (A)";
    case "B":
      return "Good Nutri-Score (B)";
    case "C":
      return "Moderate Nutri-Score (C)";
    case "D":
      return "Low Nutri-Score (D)";
    case "E":
      return "Very low Nutri-Score (E)";
  }
}

function buildNegativeReasonPhrase(phrases: readonly string[]): string {
  if (phrases.length === 0) return "limited satiety drivers";
  return joinNaturalList(phrases.slice(0, 3));
}

function buildNutriScoreReason(grade: NutriScoreGrade, analysis: NutriScoreAnalysis): string {
  const topPos = analysis.positiveSummaryPhrases.slice(0, 2);
  const topNeg = analysis.negativeSummaryPhrases.slice(0, 3);

  if (grade === "A" || grade === "B") {
    if (topPos.length > 0) {
      return `driven by ${joinNaturalList(topPos)}`;
    }
    return "balanced overall nutrition profile";
  }

  if (grade === "C") {
    const posFirst = topPos[0];
    const negFirst = topNeg[0];
    if (posFirst !== undefined && negFirst !== undefined) {
      return `helped by ${posFirst}, held back by ${negFirst}`;
    }
    if (negFirst !== undefined) {
      return buildNegativeReasonPhrase(topNeg);
    }
    if (posFirst !== undefined) {
      return `supported by ${joinNaturalList(topPos)}`;
    }
    return "mixed nutrition profile";
  }

  return buildNegativeReasonPhrase(topNeg);
}

function buildGlycemicClauseForNutriScore(
  grade: NutriScoreGrade,
  mode: "meal" | "daily",
  mealGlycemic: MealGlycemicSummary | null,
  dailyGlycemic: DailyGlycemicSummary | null,
): string {
  const isLowGrade = grade === "D" || grade === "E";
  const isHighGrade = grade === "A" || grade === "B";

  if (mode === "meal" && mealGlycemic) {
    switch (mealGlycemic.glBand) {
      case "low":
        if (mealGlycemic.carbCoveragePct < 100) {
          return "";
        }
        if (isLowGrade) {
          return mealGlycemic.giBand !== "low" && mealGlycemic.totalAvailableCarbs >= 1
            ? ", though the small portion keeps glycemic load low"
            : ", though glycemic load stays low";
        }
        return ", with low glycemic load";
      case "medium":
        return isHighGrade ? ", with a moderate glycemic load" : " and a moderate glycemic load";
      case "high":
        return isHighGrade ? ", though glycemic load is high" : " with a high glycemic load";
    }
  }

  if (mode === "daily" && dailyGlycemic) {
    switch (dailyGlycemic.glBand) {
      case "low":
        if (dailyGlycemic.carbCoveragePct < 100) {
          return "";
        }
        return isLowGrade ? ", though daily glycemic load stays low" : ", with low daily glycemic load";
      case "medium":
        return isHighGrade ? ", with a moderate daily glycemic load" : " and a moderate daily glycemic load";
      case "high":
        return isHighGrade ? ", though daily glycemic load is high" : " with a high daily glycemic load";
    }
  }

  return "";
}

function buildGlycemicOnlyHeadline(
  mode: "meal" | "daily",
  mealGlycemic: MealGlycemicSummary | null,
  dailyGlycemic: DailyGlycemicSummary | null,
): string {
  if (mode === "meal" && mealGlycemic) {
    if (mealGlycemic.totalAvailableCarbs < 1) {
      return "Negligible glycemic impact — less than 1g of available carbs.";
    }
    if (mealGlycemic.glBand === "low" && mealGlycemic.carbCoveragePct < 100) {
      return `Partial GI coverage (${mealGlycemic.carbCoveragePct}%) — measured glycemic load is ${mealGlycemic.mealGL}, but uncovered carbs may raise it.`;
    }
    if (mealGlycemic.giBand === "low" && mealGlycemic.glBand === "low") {
      return "Low glycemic impact — slow-digesting carbs and a modest portion keep blood sugar steady.";
    }
    if (mealGlycemic.glBand === "low") {
      return `Low glycemic load despite ${mealGlycemic.giBand} GI — the small carb portion keeps blood-sugar impact mild.`;
    }
    const bandLabel = formatElevatedBandLabel(mealGlycemic.glBand);
    if (mealGlycemic.giBand === "low") {
      return `${bandLabel} glycemic load despite low GI — the larger carb portion drives the overall load.`;
    }
    return `${bandLabel} glycemic impact — faster-digesting carbs and a larger portion raise blood sugar more sharply.`;
  }

  if (mode === "daily" && dailyGlycemic) {
    if (dailyGlycemic.glBand === "low" && dailyGlycemic.carbCoveragePct < 100) {
      return `Partial GI coverage (${dailyGlycemic.carbCoveragePct}%) — measured daily glycemic load is ${dailyGlycemic.dailyGL}, but uncovered carbs may raise it.`;
    }
    switch (dailyGlycemic.glBand) {
      case "low":
        return `Low daily glycemic load (${dailyGlycemic.dailyGL}) — steady carb load across the day.`;
      case "medium":
        return `Moderate daily glycemic load (${dailyGlycemic.dailyGL}) — balanced for most active days.`;
      case "high":
        return `High daily glycemic load (${dailyGlycemic.dailyGL}) — heavier total carb load across the day.`;
    }
  }

  return mode === "daily"
    ? "Log foods with nutrition or carbohydrate data to see daily insights."
    : "Log foods with nutrition or carbohydrate data to see meal insights.";
}

export function explainMealInsights(input: MealInsightsExplanationInput): MealInsightsExplanation {
  const nutriScore = input.nutriScore ?? null;
  const mealGlycemic = input.mode === "meal" ? (input.mealGlycemic ?? null) : null;
  const dailyGlycemic = input.mode === "daily" ? (input.dailyGlycemic ?? null) : null;
  const activeGlBand: GlycemicBand | null = mealGlycemic?.glBand ?? dailyGlycemic?.glBand ?? null;

  const positives: ScoredDriver[] = [];
  const negatives: ScoredDriver[] = [];

  let nutriAnalysis: NutriScoreAnalysis | null = null;
  if (nutriScore) {
    nutriAnalysis = analyzeNutriScore(nutriScore);
    positives.push(...nutriAnalysis.positives);
    negatives.push(...nutriAnalysis.negatives);
  }

  if (mealGlycemic) {
    addMealGlycemicDrivers(mealGlycemic, positives, negatives);
  } else if (dailyGlycemic) {
    addDailyGlycemicDrivers(dailyGlycemic, positives, negatives);
  }

  let headline: string;
  if (nutriScore && nutriAnalysis) {
    const lead = getGradeLead(nutriScore.grade, nutriScore.system);
    const reason = buildNutriScoreReason(nutriScore.grade, nutriAnalysis);
    const glycemicClause = buildGlycemicClauseForNutriScore(nutriScore.grade, input.mode, mealGlycemic, dailyGlycemic);
    headline = `${lead} — ${reason}${glycemicClause}.`;
  } else {
    headline = buildGlycemicOnlyHeadline(input.mode, mealGlycemic, dailyGlycemic);
  }

  const activeCoveragePct = mealGlycemic?.carbCoveragePct ?? dailyGlycemic?.carbCoveragePct ?? 100;
  const activeGlValue = mealGlycemic?.mealGL ?? dailyGlycemic?.dailyGL ?? 0;
  const glImpactNote =
    activeGlBand === null
      ? null
      : activeGlBand === "low" && activeCoveragePct < 100
        ? `Only ${activeCoveragePct}% of available carbs had GI data, so the true glycemic load may be higher than ${activeGlValue}.`
        : getGlycemicLoadImpactNote(activeGlBand, input.mode);

  return {
    headline,
    positives: sortAndTrimDrivers(positives),
    negatives: sortAndTrimDrivers(negatives),
    glImpactNote,
    giGlPrimer: activeGlBand !== null ? GI_GL_PRIMER : null,
    glScaleLabel: activeGlBand !== null ? (input.mode === "meal" ? MEAL_GL_SCALE_LABEL : DAILY_GL_SCALE_LABEL) : null,
  };
}
