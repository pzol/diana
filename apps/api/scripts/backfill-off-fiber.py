#!/usr/bin/env python3
"""
Populate missing `fiber_100g` values in `apps/api/data/openfoodfacts-pl.sqlite` using:
  1. Exact zero-fiber nutritional rules (near-zero carbs, pure oils/fats, plain meat/fish/eggs/dairy,
     water/soft drinks/alcohol, pure sugar/candy).
  2. Curated Polish & EU food-category rules (USDA / IŻŻ Kunachowicz reference values).
  3. Nearest-token median from the ~20k real labeled Polish OFF rows in the same DB,
     with a conservative non-sugar-carb fallback so 100% of rows have realistic fiber_100g.

Only updates rows where `fiber_100g IS NULL` (never overwrites real Open Food Facts values).
"""

from __future__ import annotations

import argparse
import math
import re
import sqlite3
import statistics
import sys
from collections import defaultdict
from pathlib import Path

# ---------------------------------------------------------------------------
# Tier 1: Zero-fiber categories (unless overridden by a fiber-rich keyword)
# ---------------------------------------------------------------------------
FIBER_OVERRIDE_RE = re.compile(
    r"\b(blonnik|fiber|fibre|otreby|bran|psyllium|plesznik|inulin|konjac|glukomannan|"
    r"siemie|lnian|chia|owsian|musli|granola|pelnoziarn|razow|zytni|graham|wieloziarn|"
    r"orzech|migdal|pistacj|kokos|kakao|czekolad|owoc|warzyw|pomidor|fasol|soczewic|"
    r"ciecierzyc|groch|soj|tofu|hummus|panier|chleb|bulk|makaron|kasza|ryz|ziemniak|"
    r"platk|ciast|herbatnik|wafel|baton|chips|chrupk|krakers|pizza|pierog|nalesnik|"
    r"zupa|salatk|wrap|burger|kebab|kanapk|pasztet|sos|ketchup|musztard|pesto|dzem)\w*"
)

ZERO_FIBER_NAME_RE = re.compile(
    r"\b(woda|water|mineralna|zrodlana|gazowana|niegazowana|cola|pepsi|sprite|fanta|mirinda|"
    r"7up|schweppes|tonik|tonic|red\s*bull|monster|tiger|black\s*energy|oshee|powerade|"
    r"isostar|gatorade|izotonik|energetyk|energy\s*drink|piwo|beer|wino|wine|wodka|vodka|"
    r"whisky|whiskey|rum|gin|likier|cydr|prosecco|szampan|kawa|coffee|espresso|herbata|tea|"
    r"oliwa|olive\s*oil|olej|rzepakow|slonecznikow|kokosow.*olej|maslo|butter|margaryn|"
    r"smalec|tallow|ghee|majonez|mayonnaise|mayo|ocet|vinegar|sol|salt|pieprz|"
    r"jajk|jaja|egg|kurczak|chicken|indyk|turkey|wolow|beef|wieprz|pork|schab|karkowk|"
    r"poledwic|szynk|ham|boczek|bacon|kielbas|sausage|kabanos|parowk|salami|frankfurter|"
    r"mielon|tatar|kaczka|ges|ciel|jagniec|losos|salmon|tunczyk|tuna|dorsz|cod|makrel|"
    r"sledz|herring|pstrag|trout|mintaj|morszczuk|halibut|sardynk|szprot|krewetk|shrimp|"
    r"kalmar|osmiornic|malze|krab|ryba|fish|filet|paluszki\s*rybn|"
    r"mleko|milk|kefir|maslank|buttermilk|smietan|cream|jogurt|yogurt|yoghurt|skyr|"
    r"twarog|twarozek|serek\s*wiejski|cottage|ricotta|mascarpone|philadelphia|almette|"
    r"mozzarella|gouda|edam|cheddar|parmezan|parmigiano|grana|feta|halloumi|camembert|"
    r"brie|roquefort|gorgonzola|oscypek|bryndza|ser\s*zolty|ser\s*bialy|ser\s*plesniow|"
    r"ser\s*topiony|cheese|serwatk|whey|wpc|wpi|izolat|bcaa|kreatyn|kolagen|"
    r"cukier|sugar|miod|honey|syrop\s*klonow|glukoz|fruktoz|erytrytol|ksylitol|stewia|"
    r"tic\s*tac|tictac|zelki|gummies|haribo|landrynk|karmelk|lizak|pianki|marshmallow|"
    r"guma\s*do\s*zucia|orbit|mentos|skittles|mamba|krowk|galaretk)\w*"
)

# ---------------------------------------------------------------------------
# Tier 2: Curated Polish & EU food rules (pattern -> base fiber g/100g, max_cap)
# Ordered from most specific to most general.
# ---------------------------------------------------------------------------
CATEGORY_RULES: list[tuple[re.Pattern[str], float]] = [
    # High-fiber supplements, seeds, bran
    (re.compile(r"\b(babk[ai]\s*plesznik|psyllium|luska\s*babki)\w*"), 75.0),
    (re.compile(r"\b(otreby|bran)\w*"), 35.0),
    (re.compile(r"\b(chia|szalwia\s*hiszpansk)\w*"), 34.0),
    (re.compile(r"\b(siemie\s*lnian|len\s*mielon|flax)\w*"), 27.0),
    (re.compile(r"\b(kakao|cocoa)\b"), 32.0),
    (re.compile(r"\b(wiorki\s*kokosow|desiccated\s*coconut)\w*"), 16.0),
    # Nuts, seeds, nut butters
    (re.compile(r"\b(migdal|almond)\w*"), 11.5),
    (re.compile(r"\b(pistacj|pistachio|orzech\w*\s*laskow|hazelnut)\w*"), 9.5),
    (re.compile(r"\b(maslo\s*orzechow|pasta\s*orzechow|peanut\s*(butter|spread)|tahini)\w*"), 7.0),
    (re.compile(r"\b(orzech|walnut|peanut|fistaszk|nerkowc|cashew|pekan|makadamia|pestk|slonecznik|dyni|sezam)\w*"), 7.5),
    # Legumes (dry vs cooked/hummus/tofu)
    (re.compile(r"\b(hummus|humus)\w*"), 5.5),
    (re.compile(r"\b(tofu|tempeh)\w*"), 1.5),
    (re.compile(r"\b(soczewic|lentil|ciecierzyc|chickpea|fasol|bean|groch|pea|bob|soj|edamame)\w*"), 7.0),
    # Wholegrain / oats / cereals / breads
    (re.compile(r"\b(platki\s*owsian|oats|oatmeal|owsiank)\w*"), 9.5),
    (re.compile(r"\b(musli|muesli|granola|crunchy|platki\s*zytni|platki\s*orkisz)\w*"), 7.5),
    (re.compile(r"\b(pieczywo\s*chrupkie|wasa|knackebrot|crispbread)\w*"), 12.0),
    (re.compile(r"\b(kasza\s*gryczan|buckwheat|kasza\s*jeczmien|bulgur|komosa|quinoa|amarantus|pęczak|peczak)\w*"), 7.0),
    (re.compile(r"\b(kasza\s*jaglana|millet|kasza\s*manna|kuskus|couscous)\w*"), 3.0),
    (re.compile(r"\b(ryz\s*brazow|brown\s*rice|ryz\s*dziki|ryz\s*czarny)\w*"), 3.5),
    (re.compile(r"\b(ryz|rice)\w*"), 1.2),
    (re.compile(r"\b(chleb|bulk|pieczyw|pain|bread|tortilla|makaron|pasta|maka|flour)\w*.*\b(razow|pelnoziarn|zytni|graham|wieloziarn|orkisz|cereale|wholegrain|whole\s*wheat|integral)\w*"), 6.5),
    (re.compile(r"\b(razow|pelnoziarn|zytni|graham|wieloziarn|orkisz|cereale|wholegrain|whole\s*wheat|integral)\w*.*\b(chleb|bulk|pieczyw|pain|bread|tortilla|makaron|pasta|maka|flour)\w*"), 6.5),
    (re.compile(r"\b(chleb|bulk|bagietk|ciabatta|tost|tortilla|pita|pain|bread|kajzerk|rogal|croissant)\w*"), 2.8),
    (re.compile(r"\b(makaron|pasta|spaghetti|penne|fusilli|tagliatelle|lasagne|noodle|ramen|udon|maka|flour)\w*"), 3.0),
    (re.compile(r"\b(platki\s*kukurydzian|corn\s*flakes|platki\s*sniadaniow|cereal|chocapic|nesquik|cheerios)\w*"), 4.5),
    # Chocolate, confectionery, biscuits, snacks
    (re.compile(r"\b(czekolad\w*\s*gorzk|dark\s*choc|70%|72%|75%|80%|85%|90%|99%)\w*"), 8.5),
    (re.compile(r"\b(czekolad|chocolate|pralin|trufle|milka|wedel|lindt|wawel|schogetten|ferrero|raffaello|rafaello|bounty|snickers|mars|twix|kitkat|lion|knoppers|prince\s*polo|grzeski|princessa|kinder|nutella|krem\s*czekoladow)\w*"), 2.5),
    (re.compile(r"\b(popcorn|prazona\s*kukurydz)\w*"), 10.0),
    (re.compile(r"\b(chips|frytk|nachos|tortilla\s*chips|chrupki|prazynki)\w*"), 4.0),
    (re.compile(r"\b(krakers|paluszki|precle|pretzel|wafle\s*ryzow|wafle\s*kukurydzian|suchark|grissini)\w*"), 3.0),
    (re.compile(r"\b(ciastk|herbatnik|biszkopt|wafel|wafelek|baton|bar|brownie|muffin|paczek|drozdzowk|babk|sernik|szarlotk|piernik|makowiec|ciasto|cake|cookie|biscuit|gofry)\w*"), 2.2),
    # Dried fruits
    (re.compile(r"\b(rodzynk|raisin|daktyl|date|sliwki\s*suszon|morele\s*suszon|figi|zurawin|cranberr|suszon\w*\s*owoc)\w*"), 6.5),
    # Fresh / frozen fruits & berries
    (re.compile(r"\b(awokado|avocado)\w*"), 6.5),
    (re.compile(r"\b(malin|raspberr|jezyn|blackberr|porzeczk|currant|agrest|granat)\w*"), 5.5),
    (re.compile(r"\b(borowk|jagod|blueberr|truskawk|strawberr|jablk|apple|gruszk|pear|banan|pomarancz|orange|mandarynk|grejpfrut|kiwi|mango|brzoskwini|nektarynk|morel|sliwk|wisni|czeresni|ananas|winogron|arbuz|melon|owoc|fruit)\w*"), 2.2),
    # Vegetables & mushrooms
    (re.compile(r"\b(brokul|broccoli|brukselk|kalafior|kapust|cabbage|jarmuz|kale|szpinak|spinach|marchew|carrot|burak|beet|seler|pietruszk|por|batat|sweet\s*potato|kukurydz|corn|karczoch|szparag)\w*"), 3.0),
    (re.compile(r"\b(pomidor|tomato|ogorek|cucumber|papryk|pepper|cukini|zucchini|baklazan|salat|lettuce|rukol|rzodkiewk|cebul|onion|czosnek|ziemniak|potato|pieczark|grzyb|mushroom|warzyw|vegetable)\w*"), 1.8),
    # Condiments, sauces, jams, drinks
    (re.compile(r"\b(pesto|tapenad|guacamole|ajvar|musztard|mustard|chrzan)\w*"), 2.5),
    (re.compile(r"\b(ketchup|passata|przecier|koncentrat|sos\s*pomidorow|salsa|sos|sauce|dzem|konfitur|powidl|marmolad|jam)\w*"), 1.4),
    (re.compile(r"\b(smoothie|mus\s*owocow|przecier\s*owocow)\w*"), 1.5),
    (re.compile(r"\b(napoj\s*owsian|napoj\s*sojow|napoj\s*migdal|napoj\s*kokos|napoj\s*ryzow|oat\s*drink|soy\s*drink|almond\s*drink|alpro)\w*"), 0.6),
    (re.compile(r"\b(sok|juice|nektar|nectar|napoj|drink|lemoniad|ice\s*tea|kompot)\w*"), 0.2),
    # Ready meals, soups, dairy desserts
    (re.compile(r"\b(pizza|pierog|nalesnik|kopytk|klusk|pyzy|placki|krokiety|golabk|bigos|leczo|fasolk|gulasz|zapiekank|kanapk|sandwich|wrap|burger|kebab|sushi|pasztet|salatk|salad|danie|posilek|meal)\w*"), 2.0),
    (re.compile(r"\b(zupa|soup|barszcz|zurek|rosol|pomidorowa|ogorkowa|krem\s*z|bulion)\w*"), 0.8),
    (re.compile(r"\b(lody|ice\s*cream|sorbet|budyn|kisiel|deser|dessert|monte|danio|danonki|actimel|kaszk|pudding)\w*"), 0.5),
]

STOPWORDS = {
    "z", "w", "i", "do", "na", "bez", "o", "od", "po", "ze", "za", "dla", "a", "u",
    "bio", "eko", "eco", "fit", "light", "zero", "free", "bezglutenowy", "bezglutenowa",
    "naturalny", "naturalna", "naturalne", "klasyczny", "klasyczna", "classic", "original",
    "extra", "premium", "smak", "smaku", "mini", "max", "xxl", "pro", "high", "protein",
    "wysokobialkowy", "wysokobialkowa", "polski", "polska", "fresh", "swiezy", "swieza",
    "the", "and", "with", "of", "in", "la", "le", "les", "de", "du", "des", "au", "aux",
}


def build_token_fiber_index(conn: sqlite3.Connection) -> dict[str, float]:
    """Build median fiber_100g per informative token from the ~20k real labeled OFF rows."""
    buckets: dict[str, list[float]] = defaultdict(list)
    cur = conn.execute("SELECT name_norm, fiber_100g FROM foods WHERE fiber_100g IS NOT NULL")
    for name_norm, fiber in cur:
        if not name_norm:
            continue
        seen: set[str] = set()
        for tok in name_norm.split():
            if len(tok) < 3 or tok in STOPWORDS or tok.isdigit() or tok in seen:
                continue
            seen.add(tok)
            buckets[tok].append(float(fiber))
    return {
        tok: round(statistics.median(vals), 1)
        for tok, vals in buckets.items()
        if len(vals) >= 8
    }


def estimate_fiber_100g(
    name_norm: str,
    category: str | None,
    kcal: float,
    protein: float,
    fat: float,
    carbs: float,
    sugars: float | None,
    token_medians: dict[str, float],
) -> tuple[float, str]:
    text = f"{name_norm} {(category or '').lower()}".strip()

    # Tier 1a: Essentially zero carbs and not a pure fiber supplement -> 0.0g
    if carbs <= 0.5 and not re.search(r"\b(blonnik|fiber|fibre|psyllium|plesznik|inulin|konjac|otreby|bran)\w*", text):
        return 0.0, "zero-carbs"

    # Tier 1b: Pure zero-fiber food (water, meat, fish, eggs, plain dairy, oil, pure sugar/candy)
    if ZERO_FIBER_NAME_RE.search(text) and not FIBER_OVERRIDE_RE.search(text):
        return 0.0, "zero-category"

    # Tier 2: Curated Polish & EU category rules
    for pattern, base_fiber in CATEGORY_RULES:
        if pattern.search(text):
            val = base_fiber
            # Scale down high-fiber dry grain/legume estimates when product is cooked/hydrated (low kcal & low carbs)
            if base_fiber >= 6.0 and kcal < 180 and carbs < 25:
                val = round(base_fiber * 0.45, 1)
            # Never exceed plausible ceiling for very low-carb non-supplement items
            if carbs < 2.0 and val > 3.0 and base_fiber < 20.0:
                val = round(min(val, max(0.5, carbs * 0.8)), 1)
            return round(max(0.0, min(80.0, val)), 1), "category-rule"

    # Tier 3a: Nearest-token median from real labeled Polish OFF rows
    matched_medians: list[float] = []
    for tok in name_norm.split():
        if len(tok) < 3 or tok in STOPWORDS or tok.isdigit():
            continue
        med = token_medians.get(tok)
        if med is not None:
            matched_medians.append(med)
    if matched_medians:
        est = round(statistics.median(matched_medians), 1)
        if carbs <= 1.0 and est > 1.5:
            est = 0.0
        return round(max(0.0, min(60.0, est)), 1), "token-median"

    # Tier 3b: Pure-sugar / lactose fallback when sugars ~ carbs
    if sugars is not None and carbs - sugars <= 1.0:
        return 0.0, "pure-sugar-fallback"

    # Tier 3c: Conservative non-sugar-carb fallback
    starch = max(0.0, carbs - (sugars if sugars is not None else carbs * 0.35))
    est = round(min(4.0, starch * 0.08), 1)
    return est, "starch-fallback"


def validate_on_labeled(conn: sqlite3.Connection, token_medians: dict[str, float]) -> None:
    rows = conn.execute(
        "SELECT name_norm, category, kcal_100g, protein_100g, fat_100g, carbs_100g, sugars_100g, fiber_100g "
        "FROM foods WHERE fiber_100g IS NOT NULL"
    ).fetchall()
    abs_errs: list[float] = []
    within_2g = 0
    for name_norm, cat, kcal, p, f, c, s, actual in rows:
        est, _ = estimate_fiber_100g(name_norm or "", cat, kcal, p, f, c, s, token_medians)
        err = abs(est - float(actual))
        abs_errs.append(err)
        if err <= 2.0:
            within_2g += 1
    mae = sum(abs_errs) / len(abs_errs) if abs_errs else 0.0
    med_ae = statistics.median(abs_errs) if abs_errs else 0.0
    pct_2g = (within_2g / len(abs_errs) * 100.0) if abs_errs else 0.0
    print(
        f"[fiber-backfill] Validation on {len(abs_errs):,} labeled rows: "
        f"MAE={mae:.2f}g | MedianAE={med_ae:.2f}g | Within ±2g={pct_2g:.1f}%",
        flush=True,
    )


def main() -> int:
    parser = argparse.ArgumentParser(description="Backfill missing fiber_100g in openfoodfacts-pl.sqlite.")
    parser.add_argument(
        "--db",
        default=str(Path(__file__).resolve().parent.parent / "data" / "openfoodfacts-pl.sqlite"),
        help="Path to openfoodfacts-pl.sqlite",
    )
    parser.add_argument("--validate", action="store_true", help="Report accuracy against existing labeled rows")
    parser.add_argument("--dry-run", action="store_true", help="Estimate without writing updates")
    args = parser.parse_args()

    db_path = Path(args.db).resolve()
    if not db_path.exists():
        print(f"DB not found: {db_path}", file=sys.stderr)
        return 1

    conn = sqlite3.connect(str(db_path))
    token_medians = build_token_fiber_index(conn)
    print(f"[fiber-backfill] Built token median index ({len(token_medians):,} tokens)", flush=True)

    if args.validate:
        validate_on_labeled(conn, token_medians)

    missing_rows = conn.execute(
        "SELECT rowid, name_norm, category, kcal_100g, protein_100g, fat_100g, carbs_100g, sugars_100g "
        "FROM foods WHERE fiber_100g IS NULL"
    ).fetchall()
    print(f"[fiber-backfill] Estimating fiber_100g for {len(missing_rows):,} missing rows...", flush=True)

    tier_counts: dict[str, int] = defaultdict(int)
    updates: list[tuple[float, int]] = []
    for rowid, name_norm, cat, kcal, p, f, c, s in missing_rows:
        est, tier = estimate_fiber_100g(name_norm or "", cat, kcal, p, f, c, s, token_medians)
        tier_counts[tier] += 1
        updates.append((est, rowid))

    for tier, cnt in sorted(tier_counts.items(), key=lambda kv: -kv[1]):
        print(f"  {tier}: {cnt:,}", flush=True)

    if not args.dry_run and updates:
        conn.executemany("UPDATE foods SET fiber_100g = ? WHERE rowid = ?", updates)
        conn.commit()
        print(f"[fiber-backfill] Updated {len(updates):,} rows in {db_path}", flush=True)

    conn.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
