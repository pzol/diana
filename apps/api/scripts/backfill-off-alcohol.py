#!/usr/bin/env python3
"""
Populate missing `alcohol_100g` (grams of pure ethanol per 100 g) in
`apps/api/data/openfoodfacts-pl.sqlite` for alcoholic beverages.

Rules:
  1. Ensures `alcohol_100g REAL` column exists on `foods`.
  2. Never overwrites existing non-NULL `alcohol_100g` values.
  3. Explicitly marks non-alcoholic beer/wine/radler (`0%`, `bezalkoholowe`, `non-alcoholic`, `free!`) as `0.0`.
  4. For confirmed alcoholic beverages (excluding condiments, sweets, snacks, tea/coffee, berries):
     - Uses explicit ABV percentage in the product name when present (`round(abv * 0.789, 1)`).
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
    r"\b(ocet|vinegar|sos|sauce|marynat|ciast|czekolad|chocolate|pralin|cukierk|candy|sweets|"
    r"lody|herbata|tea|kawa|coffee|syrop|syrup|crunch|barbecue|bbq|energy|energetyk|kisiel|"
    r"olej|oil|winogron|johannisbeeren|beeren|smoothie|mus|dzem|konfitur|baton|chips|chrupk)\w*"
)

ZERO_ALCOHOL_RE = re.compile(
    r"(bezalkohol|bazalkohol|non[\s-]?alcoholic|alcohol[\s-]?free|\b0(?:[.,]0)?\s*%|\bzero\b|\bfree!)"
)

EXPLICIT_ABV_RE = re.compile(r"\b(\d{1,2}(?:[.,]\d)?)\s*%")

SPIRITS_RE = re.compile(r"\b(wodka|vodka|whisky|whiskey|bourbon|tequila|mezcal|gin|rum|brandy|koniak|cognac)\b")
LIQUEUR_RE = re.compile(r"\b(likier|liqueur|nalewka|jagermeister|baileys|amaro|campari|aperol|vermouth|wermut)\b")
WINE_RE = re.compile(r"\b(wino|wine|prosecco|szampan|champagne|cava)\b")
RADLER_RE = re.compile(r"\b(radler|shandy)\b")
STRONG_BEER_RE = re.compile(r"\b(strong|ipa|apa|porter|stout|bock|kozlak|imperial|double)\b")
BEER_CIDER_RE = re.compile(r"\b(piwo|piw|beer|lager|pils|pilzner|pilsner|ale|weizen|pszeniczn|cydr|cider|seltzer)\b")
ALCOHOL_CAT_RE = re.compile(r"(alcohol|beer|wine|spirit|piwo|wino|alkohol)")


def classify_drink(name_norm: str, brand_norm: str, category: str) -> tuple[str, float] | None:
    """Returns (drink_class, max_alcohol_per_100g) or None if not an alcoholic beverage."""
    text = f"{name_norm} {brand_norm}".strip()
    cat = category.lower()

    if EXCLUDE_FOOD_RE.search(text) or EXCLUDE_FOOD_RE.search(cat):
        return None
    if "non-alcoholic" in cat or "bezalkohol" in cat:
        return None

    if SPIRITS_RE.search(text):
        # Ready-to-drink spirit+mixer cans (e.g. "Whiskey & cola", "Gin & tonic")
        if re.search(r"\b(cola|tonic|tonik|soda|lime|lemon|ginger)\b", text):
            return ("rtd", 8.0)
        return ("spirits", 36.0)
    if LIQUEUR_RE.search(text):
        return ("liqueur", 30.0)
    if WINE_RE.search(text):
        return ("wine", 12.5)
    if RADLER_RE.search(text):
        return ("radler", 2.8)
    if BEER_CIDER_RE.search(text) or (STRONG_BEER_RE.search(text) and ALCOHOL_CAT_RE.search(cat)):
        if STRONG_BEER_RE.search(text):
            return ("strong-beer", 6.5)
        return ("beer", 4.5)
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
    raw_text = f"{name} {name_norm} {brand_norm}".lower()
    drink = classify_drink(name_norm, brand_norm, category)
    if drink is None:
        return None

    if ZERO_ALCOHOL_RE.search(raw_text):
        return 0.0

    drink_class, max_alc = drink
    macro_kcal = 4.0 * max(0.0, protein) + 9.0 * max(0.0, fat) + 4.0 * max(0.0, carbs)
    residual_kcal = max(0.0, kcal) - macro_kcal

    # Explicit ABV in product name (e.g., "Warka Radler 2%")
    abv_match = EXPLICIT_ABV_RE.search(name)
    if abv_match:
        abv = float(abv_match.group(1).replace(",", "."))
        if 0.0 < abv <= 80.0:
            est = round(abv * 0.789, 1)
            return min(est, max_alc) if drink_class != "spirits" else min(est, 65.0)

    # Require genuine unexplained ethanol calories (>= 10 kcal/100g) to avoid
    # mislabeling 0% radlers or corrupted 0-kcal rows.
    if residual_kcal < 10.0:
        return None

    # For beers/radlers where OFF omitted carbs (P=0, F=0, C=0), roughly 30% of
    # beer calories come from residual carbs (~3.5g/100g ≈ 14 kcal).
    if drink_class in ("beer", "strong-beer", "radler") and carbs == 0.0 and protein == 0.0 and fat == 0.0:
        adjusted_residual = max(0.0, residual_kcal - 14.0)
        est = round(adjusted_residual / 7.0, 1)
    else:
        est = round(residual_kcal / 7.0, 1)

    if est <= 0.0:
        return None
    return round(min(est, max_alc), 1)


def backfill(db_path: Path, dry_run: bool) -> int:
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
        samples: list[tuple[str, float, float]] = []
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
                if len(samples) < 25:
                    samples.append((name, float(kcal or 0.0), est))

        if not dry_run and updates:
            with conn:
                conn.executemany("UPDATE foods SET alcohol_100g = ? WHERE code = ?", updates)

        print(f"{'[dry-run] ' if dry_run else ''}Backfilled {len(updates)} rows ({pos_count} alcoholic, {zero_count} explicit 0%).")
        for sample_name, sample_kcal, sample_alc in samples:
            print(f"  - {sample_name} ({sample_kcal:.0f} kcal/100g) -> {sample_alc:.1f} g alcohol/100g")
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
    args = parser.parse_args()
    if not args.db.exists():
        print(f"Database not found: {args.db}", file=sys.stderr)
        return 1
    return backfill(args.db, args.dry_run)


if __name__ == "__main__":
    raise SystemExit(main())
