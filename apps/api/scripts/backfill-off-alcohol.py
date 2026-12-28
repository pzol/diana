#!/usr/bin/env python3
"""
Populate missing `alcohol_100g` (grams of pure ethanol per 100 g) in
`apps/api/data/openfoodfacts-pl.sqlite` for alcoholic beverages.

Rules:
  1. Ensures `alcohol_100g REAL` column exists on `foods`.
  2. Never overwrites existing non-NULL `alcohol_100g` values.
  3. Explicitly marks non-alcoholic beer/wine/radler (`0%`, `bezalkoholowe`, `non-alcoholic`, `free!`) as `0.0`.
  4. For confirmed alcoholic beverages (excluding condiments, vinegars, sweets, snacks, tea/coffee,
     berries, dairy, meat, pet food, supplements):
     - Uses explicit ABV percentage in the product name or category when present (`round(abv * 0.789, 1)`).
     - Otherwise derives ethanol grams from the Atwater residual `(kcal - (4*P + 9*F + 4*C)) / 7`,
       bounded by beverage-class ceilings so malformed per-bottle OFF rows cannot produce absurd values.
"""

from __future__ import annotations

import argparse
import re
import sqlite3
import sys
from pathlib import Path

EXCLUDE_FOOD_RE = re.compile(
    r"\b("
    # Condiments, vinegars, sauces, spices, antipasti
    r"ocet|octu|vinegar|vinaigre|aceto|essig|ogork\w*|carte\s+d\s*or|sos|sauce|marynat\w*|mariniert\w*|marinad\w*|musztard\w*|mustard|"
    r"ketchup|dressing|glazur\w*|przypraw\w*|spice\w*|barbecue|bbq|dips?|oliven|tomaten|"
    # Sweets, chocolate, bakery, ice cream, desserts
    r"ciast\w*|czekolad\w*|chocolat\w*|schokolad\w*|choco\w*|pralin\w*|cukierk\w*|"
    r"цукерк\w*|конфет\w*|likwor\w*|candy|candies|sweets|gummis?|"
    r"lody|lodow\w*|helado|ice\s+cream|galletas|caramelos|baton\w*|wafel\w*|wafer\w*|"
    r"herbatnik\w*|biszkopt\w*|tort\w*|paczek|paczki|budyn\w*|kisiel\w*|galaretk\w*|"
    r"zelki|gummies|marcepan\w*|marzipan|trufl\w*|bonbon\w*|leche|croissant\w*|"
    r"babeczk\w*|muffin\w*|brownie|tiramisu|deser\w*|dessert\w*|sernik\w*|cheesecake|"
    r"piernik\w*|makowiec|chalw\w*|halw\w*|krowk\w*|fudge|toffee|lizak\w*|lollipop|"
    # Tea, coffee, syrups, energy/sport drinks, bottled water
    r"herbat\w*|tea|kawa|kawy|kawow\w*|coffee|cappuccino|latte|espresso|macchiato|mokate|"
    r"syrop\w*|syrup\w*|siroop|energy|energetyk\w*|energetyczn\w*|izotonik\w*|isotonic|zdroj|"
    r"ginger\s+ale|kompot\w*|smoothie|koncentrat\w*|"
    # Berries, dried fruits, jams, spreads
    r"winogron\w*|johannisbeeren|beeren|zurawin\w*|cranberr\w*|rodzynk\w*|raisin\w*|"
    r"daktyl\w*|dates|mus|dzem\w*|konfitur\w*|marmolad\w*|powidl\w*|fruzelin\w*|"
    # Snacks, cereals, grains, bread, meals
    r"crunch\w*|chips\w*|chrupk\w*|krakers\w*|cracker\w*|paluszk\w*|precel\w*|pretzel\w*|"
    r"popcorn|platki|flakes|cereal\w*|granola|muesli|musli|owsiank\w*|kasza|kaszy|kaszk\w*|kaszank\w*|makaron\w*|pasta|"
    r"chleb\w*|pieczyw\w*|brot|bread|pizza|burger\w*|hummus|zupa|soup|zurek|barszcz|bigos|"
    r"pierog\w*|salatk\w*|salad\w*|surowk\w*|potato\w*|ziemniak\w*|keto|almound|almond\w*|"
    # Meat, fish, dairy, oils
    r"kielbas\w*|parowk\w*|winerk\w*|kabanos\w*|szynk\w*|boczek|salami|pasztet\w*|"
    r"kurczak\w*|indyk\w*|wieprzow\w*|wolowin\w*|sledz\w*|losos\w*|tunczyk\w*|makrel\w*|"
    r"serek|cheese|twarog\w*|jogurt\w*|yogurt|kefir|maslank\w*|smietan\w*|mleko|milk|"
    r"maslo|butter|margaryn\w*|olej\w*|oil|oliw\w*|"
    # Supplements, pet food, electronics / known false positives
    r"kreatyn\w*|creatine|whey|suplement\w*|witamin\w*|vitamin\w*|"
    r"whiskas|karma|pet\s+food|cat\s+food|dog\s+food|"
    r"ipad|pipas|chipa|multipack"
    r")\b"
)

EXCLUDE_CAT_RE = re.compile(
    r"(non-alcoholic|bezalkohol|confectioner|chocolat|ice-cream|dairy|meat|mi[eę]s|"
    r"condiment|przypraw|snack|breakfast|[sś]niadani|plant-based|na bazie ro[sś]lin|"
    r"infant|baby|pet-food|vinegar|ocet|tea|coffee|water|woda|fruit-nectar|juice|soki)"
)

ZERO_ALCOHOL_TEXT_RE = re.compile(
    r"(bezalkohol|bazalkohol|non[\s-]?alcoholic|alcohol[\s-]?free|alkohol[\s-]?frei|"
    r"\bvirgin\b|\bfree!|\blech\s+free\b|\bokocim\s+0\b)",
    re.IGNORECASE,
)

ZERO_PERCENT_RAW_RE = re.compile(
    r"(?<![\d.,])0(?:[.,]0{1,2})?\s*%(?!\s*(?:cukru|sugar|tluszcz|fat|soku|sok|juice|owoc|fruit|kalor|kcal|calor))|"
    r"(?<![\d.,])0[.,]0{1,2}\b(?!\s*(?:cukru|sugar|tluszcz|fat|soku|sok|juice|owoc|fruit|kalor|kcal|calor))",
    re.IGNORECASE,
)

ZERO_WORD_RAW_RE = re.compile(
    r"(?<!coke\s)(?<!cola\s)\bzero\b(?!\s*(?:sugar|cukru|kcal|kalor|calor))",
    re.IGNORECASE,
)

EXPLICIT_ABV_RE = re.compile(
    r"(?<![\d.,])(\d{1,2}(?:[.,]\d)?)\s*%(?!\s*(?:soku|sok|juice|mniej|less|cukru|sugar|owoc|fruit|miazsz|pulpy|pulp|natural|gratis|free|wody|water|tluszcz|fat|bialk|protein))",
    re.IGNORECASE,
)

SPIRITS_RE = re.compile(
    r"\b("
    r"wodka|wodki|vodka|whisky|whiskey|bourbon|scotch|tequila|mezcal|gin|rum|"
    r"brandy|koniak|cognac|bimber|spirytus|absynt|absinthe|grappa|calvados|"
    r"armagnac|pisco|cachaca|sliwowica|schnapps|schnaps|ouzo|"
    r"zubrowk\w*|jack\s+daniel\w*|jim\s+beam|johnnie\s+walker|jameson|"
    r"ballantine\w*|chivas|absolut|finlandia|smirnoff|wyborowa|luksusowa|"
    r"pan\s+tadeusz|bacardi|havana\s+club|captain\s+morgan|beefeater|"
    r"bombay\s+sapphire|tanqueray|hennessy|martell|metaxa|tullamore|"
    r"glenfiddich|glenlivet|grant\s*s\s+whisky|soplica"
    r")\b"
)

RTD_MIXER_RE = re.compile(r"\b(cola|tonic|tonik|soda|lime|lemon|ginger|mojito|cranberry|orange)\b")

LIQUEUR_RE = re.compile(
    r"\b("
    r"likier|liqueur|nalewka|nalewki|jagermeister|baileys|amaro|campari|aperol|"
    r"vermouth|wermut|sambuca|malibu|choya|cointreau|kahlua|amaretto|limoncello|"
    r"chartreuse|drambuie|frangelico|grand\s+marnier|midori|triple\s+sec|curacao|"
    r"sheridan\w*|advocaat|ajerkoniak|krupnik\s+(?:premium|vodka|wodka|likier|miodow\w*|0[\s,.][57]\s*l)|"
    r"cytrynowka|wisniowka|pigwowka|orzechowka|miodowka|lubelska|soju|sake"
    r")\b"
)

COCKTAIL_RE = re.compile(
    r"\b("
    r"negroni|margarita|mojito|spritz|daiquiri|cosmopolitan|manhattan|martini|"
    r"pina\s+colada|caipirinha|bellini|mimosa|paloma|old\s+fashioned|"
    r"whiskey\s+sour|bloody\s+mary|long\s+island|cuba\s+libre|hugo\s+spritz|"
    r"sex\s+on\s+the\s+beach"
    r")\b"
)

WINE_RE = re.compile(
    r"\b("
    r"wino|wina|wine|vino|prosecco|szampan|champagne|cava|frizzante|spumante|"
    r"cabernet|merlot|chardonnay|sauvignon|riesling|shiraz|syrah|malbec|"
    r"pinot|rioja|chianti|lambrusco|sangria|grzaniec|grzane|mulled\s+wine|"
    r"cuvee|vin\s+rouge|vin\s+blanc|vin\s+rose"
    r")\b"
)

RADLER_RE = re.compile(r"\b(radler|shandy)\b")

STRONG_BEER_RE = re.compile(
    r"\b(strong|ipa|apa|neipa|dipa|porter|stout|bock|kozlak|imperial|double|tripel|dubbel|quadrupel|barleywine)\b"
)

BEER_STYLE_RE = re.compile(
    r"\b("
    r"piwo|piwa|piw|beer|bier|cerveza|lager|pils|pilzner|pilsner|ale|weizen|"
    r"weissbier|witbier|hefeweizen|pszeniczn\w*|dunkel\s+(?:bier|beer|weizen)|marzen|kolsch|gose|"
    r"saison|lambic|kriek|gueuze|jasne\s+pelne|cydr|cider|seltzer|hard\s+seltzer"
    r")\b"
)

BREWERY_BRAND_RE = re.compile(
    r"\b("
    r"heineken|tyskie|lech|zywiec|warka|okocim|lomza|zubr|harnas|carlsberg|"
    r"desperados|somersby|guinness|kozel|namyslow|perla\s+(?:chmielow\w*|export|miodow\w*|kozl\w*|porter|jasn\w*|piwo|winter|summer|bezalkohol\w*)|"
    r"browar\w*\s+lubelski\w*|redd\s*s|kasztelan|"
    r"tatra|zatecky|ksiazece|specjal|bosman|miloslaw|komes|pinta|"
    r"browar|brewery|brewing|kompania\s+piwowarska|van\s+pur|"
    r"paulaner|franziskaner|erdinger|pilsner\s+urquell|staropramen|budweiser|"
    r"stella\s+artois|corona\s+extra|kronenbourg|leffe|hoegaarden|grimbergen|"
    r"becks|bitburger|warsteiner|krombacher|tuborg|efes|asahi|sapporo|kirin|"
    r"tsingtao|estrella|mahou|san\s+miguel|moretti|peroni|brewdog|brooklyn\s+brewery|"
    r"lagunitas|strongbow|kopparberg"
    r")\b"
)

ALCOHOL_CAT_RE = re.compile(r"(alcohol|beer|wine|spirit|piwo|piwa|wino|wina|alkohol|cider|cydr|liqueur|likier)")


def classify_drink(name_norm: str, brand_norm: str, category: str) -> tuple[str, float] | None:
    """Returns (drink_class, max_alcohol_per_100g) or None if not an alcoholic beverage."""
    text = f"{name_norm} {brand_norm}".strip()
    cat = category.lower()

    if EXCLUDE_FOOD_RE.search(text) or EXCLUDE_FOOD_RE.search(cat):
        return None
    if EXCLUDE_CAT_RE.search(cat):
        return None

    # Beer / radler / cider checked before cocktail so "Piwo z lemoniadą o smaku Mojito" stays beer/radler.
    if RADLER_RE.search(text):
        return ("radler", 2.8)
    if STRONG_BEER_RE.search(text):
        # Avoid bare "strong" or "double" on non-beer items unless paired with beer/brewery/alcohol context.
        if re.search(r"\b(ipa|apa|neipa|dipa|porter|stout|bock|kozlak|tripel|dubbel|quadrupel|barleywine)\b", text):
            return ("strong-beer", 8.0)
        if BEER_STYLE_RE.search(text) or BREWERY_BRAND_RE.search(text) or ALCOHOL_CAT_RE.search(cat):
            return ("strong-beer", 6.5)
    if BEER_STYLE_RE.search(text) or BREWERY_BRAND_RE.search(text):
        return ("beer", 5.5)
    if SPIRITS_RE.search(text):
        if RTD_MIXER_RE.search(text):
            return ("rtd", 8.0)
        return ("spirits", 36.0)
    if LIQUEUR_RE.search(text):
        return ("liqueur", 32.0)
    if WINE_RE.search(text) or re.search(r"\b(wino|wina|wine)\b", cat):
        return ("wine", 15.0)
    if COCKTAIL_RE.search(text):
        return ("cocktail", 28.0)
    if ALCOHOL_CAT_RE.search(cat):
        return ("other-alcohol", 12.0)
    return None


def estimate_alcohol_100g(
    name: str,
    name_norm: str,
    brand_norm: str,
    category: str,
    kcal: float,
    protein: float,
    fat: float,
    carbs: float,
) -> float | None:
    raw_text = f"{name} {category}"
    norm_text = f"{name_norm} {brand_norm} {category}".lower()
    drink = classify_drink(name_norm, brand_norm, category)
    if drink is None:
        return None

    drink_class, max_alc = drink

    # Macro sanity guard: solid foods (candies, chocolates, bars, powdered drinks)
    # misclassified by flavor words have high fat/protein/carbs that liquid drinks never reach.
    if drink_class in ("liqueur", "cocktail"):
        if fat > 18.0 or protein > 10.0 or carbs > 55.0:
            return None
    else:
        if fat > 5.0 or protein > 6.0 or carbs > 45.0:
            return None

    if (
        ZERO_ALCOHOL_TEXT_RE.search(raw_text)
        or ZERO_ALCOHOL_TEXT_RE.search(norm_text)
        or ZERO_PERCENT_RAW_RE.search(raw_text)
        or (drink_class != "rtd" and ZERO_WORD_RAW_RE.search(raw_text))
    ):
        return 0.0
    macro_kcal = 4.0 * max(0.0, protein) + 9.0 * max(0.0, fat) + 4.0 * max(0.0, carbs)
    residual_kcal = max(0.0, kcal) - macro_kcal

    # Explicit ABV in product name or category (e.g., "Warka Radler 2%", "13% czerwone wino")
    abv_match = EXPLICIT_ABV_RE.search(name) or EXPLICIT_ABV_RE.search(category)
    if abv_match:
        abv = float(abv_match.group(1).replace(",", "."))
        if 0.0 < abv <= 80.0:
            est = round(abv * 0.789, 1)
            return min(est, max_alc) if drink_class != "spirits" else min(est, 65.0)

    # Require genuine unexplained ethanol calories (>= 10 kcal/100g) to avoid
    # mislabeling 0% radlers or corrupted 0-kcal rows.
    if residual_kcal < 10.0:
        return None

    # For beers/radlers where OFF omitted carbs (C=0 and negligible P/F), roughly 30% of
    # beer calories come from residual carbs (~3.5g/100g ≈ 14 kcal).
    if drink_class in ("beer", "strong-beer", "radler") and carbs == 0.0 and protein <= 0.5 and fat <= 0.5:
        adjusted_residual = max(0.0, residual_kcal - 14.0)
        est = round(adjusted_residual / 7.0, 1)
    else:
        est = round(residual_kcal / 7.0, 1)

    if est <= 0.0:
        return None
    return round(min(est, max_alc), 1)


def backfill(db_path: Path, dry_run: bool, verbose: bool = False) -> int:
    conn = sqlite3.connect(str(db_path))
    try:
        cols = {row[1] for row in conn.execute("PRAGMA table_info(foods)").fetchall()}
        if "alcohol_100g" not in cols:
            if dry_run:
                print("[dry-run] Would add column alcohol_100g REAL to foods")
                rows = conn.execute(
                    "SELECT code, name, name_norm, brand_norm, COALESCE(category, ''), kcal_100g, protein_100g, fat_100g, carbs_100g FROM foods"
                ).fetchall()
            else:
                conn.execute("ALTER TABLE foods ADD COLUMN alcohol_100g REAL")
                rows = conn.execute(
                    "SELECT code, name, name_norm, brand_norm, COALESCE(category, ''), kcal_100g, protein_100g, fat_100g, carbs_100g FROM foods WHERE alcohol_100g IS NULL"
                ).fetchall()
        else:
            rows = conn.execute(
                "SELECT code, name, name_norm, brand_norm, COALESCE(category, ''), kcal_100g, protein_100g, fat_100g, carbs_100g FROM foods WHERE alcohol_100g IS NULL"
            ).fetchall()

        updates: list[tuple[float, str]] = []
        samples: list[tuple[str, str, str, float, float]] = []
        zero_count = 0
        pos_count = 0

        for code, name, name_norm, brand_norm, category, kcal, protein, fat, carbs in rows:
            est = estimate_alcohol_100g(
                name or "",
                name_norm or "",
                brand_norm or "",
                category or "",
                float(kcal or 0.0),
                float(protein or 0.0),
                float(fat or 0.0),
                float(carbs or 0.0),
            )
            if est is None:
                continue
            updates.append((est, code))
            if est == 0.0:
                zero_count += 1
            else:
                pos_count += 1
                if verbose or len(samples) < 40:
                    samples.append((name, brand_norm or "", category or "", float(kcal or 0.0), est))

        if not dry_run and updates:
            with conn:
                conn.executemany("UPDATE foods SET alcohol_100g = ? WHERE code = ?", updates)

        print(f"{'[dry-run] ' if dry_run else ''}Backfilled {len(updates)} rows ({pos_count} alcoholic, {zero_count} explicit 0%).")
        for sample_name, sample_brand, sample_cat, sample_kcal, sample_alc in samples:
            print(f"  - {sample_name} [{sample_brand}] ({sample_kcal:.0f} kcal/100g) -> {sample_alc:.1f} g alcohol/100g")
        return 0
    finally:
        conn.close()


def main() -> int:
    parser = argparse.ArgumentParser(description="Backfill alcohol_100g in openfoodfacts-pl.sqlite")
    parser.add_argument(
        "--db",
        type=Path,
        default=Path(__file__).resolve().parent.parent / "data" / "openfoodfacts-pl.sqlite",
        help="Path to openfoodfacts-pl.sqlite",
    )
    parser.add_argument("--dry-run", action="store_true", help="Print changes without modifying DB")
    parser.add_argument("--verbose", action="store_true", help="Print all alcoholic matches")
    args = parser.parse_args()
    if not args.db.exists():
        print(f"Database not found: {args.db}", file=sys.stderr)
        return 1
    return backfill(args.db, args.dry_run, args.verbose)


if __name__ == "__main__":
    raise SystemExit(main())
