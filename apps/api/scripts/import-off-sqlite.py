#!/usr/bin/env python3
"""
Download & index Polish food products from Open Food Facts (`https://world.openfoodfacts.org/data`
or Hugging Face Parquet `openfoodfacts/product-database`) into a fast FTS5-indexed local SQLite DB.

Usage:
  uv run --with duckdb python3 apps/api/scripts/import-off-sqlite.py
  uv run --with duckdb python3 apps/api/scripts/import-off-sqlite.py --format csv
  uv run --with duckdb python3 apps/api/scripts/import-off-sqlite.py --format parquet --source /path/to/food.parquet
  uv run --with duckdb python3 apps/api/scripts/import-off-sqlite.py --country all --limit 250000
"""

from __future__ import annotations

import argparse
import csv
import datetime as dt
import math
import os
import re
import sqlite3
import subprocess
import sys
import tempfile
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Iterable

HF_PARQUET_URL = "https://huggingface.co/datasets/openfoodfacts/product-database/resolve/main/food.parquet"
OFF_CSV_GZ_URL = "https://static.openfoodfacts.org/data/en.openfoodfacts.org.products.csv.gz"

csv.field_size_limit(10 * 1024 * 1024)

POLISH_TRANS = str.maketrans(
    {
        "ą": "a",
        "ć": "c",
        "ę": "e",
        "ł": "l",
        "ń": "n",
        "ó": "o",
        "ś": "s",
        "ź": "z",
        "ż": "z",
        "Ą": "a",
        "Ć": "c",
        "Ę": "e",
        "Ł": "l",
        "Ń": "n",
        "Ó": "o",
        "Ś": "s",
        "Ź": "z",
        "Ż": "z",
    }
)


def normalize_polish(text: str) -> str:
    if not text:
        return ""
    mapped = text.translate(POLISH_TRANS)
    stripped = "".join(ch for ch in unicodedata.normalize("NFD", mapped) if unicodedata.category(ch) != "Mn")
    lowered = stripped.lower()
    cleaned = re.sub(r"[^a-z0-9\s%]", " ", lowered)
    return re.sub(r"\s+", " ", cleaned).strip()


def parse_float(value: object) -> float | None:
    if value is None:
        return None
    if isinstance(value, (int, float)):
        parsed = float(value)
        return parsed if math.isfinite(parsed) else None
    text = str(value).strip().replace(",", ".")
    if not text:
        return None
    try:
        parsed = float(text)
        return parsed if math.isfinite(parsed) else None
    except ValueError:
        return None


def parse_optional_nutrient(value: object, max_value: float, decimals: int = 1) -> float | None:
    parsed = parse_float(value)
    if parsed is None or parsed < 0.0 or parsed > max_value:
        return None
    return round(parsed, decimals)


def parse_alcohol_from_abv(value: object) -> float | None:
    parsed = parse_float(value)
    if parsed is None or parsed < 0.0 or parsed > 100.0:
        return None
    return round(parsed * 0.789, 1)


def parse_serving_grams(serving_quantity: str | None, serving_size: str | None) -> float | None:
    val = parse_float(serving_quantity)
    if val is not None and 5.0 <= val <= 1500.0:
        return round(val, 1)
    if serving_size:
        m = re.search(r"(\d+(?:[.,]\d+)?)\s*(?:g|ml)\b", serving_size, re.IGNORECASE)
        if m:
            val2 = parse_float(m.group(1))
            if val2 is not None and 5.0 <= val2 <= 1500.0:
                return round(val2, 1)
    return None


def resolve_redirect_once(url: str) -> str:
    """Resolve Hugging Face 302 redirect once so DuckDB range requests hit CDN directly without rate limits."""
    headers = {"User-Agent": "DianaCalorieTracker/1.0"}
    token = os.environ.get("HF_TOKEN") or os.environ.get("HUGGING_FACE_HUB_TOKEN")
    if token:
        headers["Authorization"] = f"Bearer {token.strip()}"

    class NoRedirect(urllib.request.HTTPRedirectHandler):
        def redirect_request(self, req, fp, code, msg, headers, newurl):
            return None

    opener = urllib.request.build_opener(NoRedirect)
    req = urllib.request.Request(url, method="HEAD", headers=headers)
    try:
        with opener.open(req, timeout=15) as resp:
            return resp.geturl()
    except urllib.error.HTTPError as exc:
        if exc.code in (301, 302, 303, 307, 308):
            location = exc.headers.get("Location")
            if location:
                return location
        raise


def iter_parquet_rows(
    source: str,
    country: str,
    limit: int,
    memory_limit: str = "2GB",
    threads: int = 4,
) -> Iterable[tuple[object, ...]]:
    import duckdb

    duck = duckdb.connect()
    if memory_limit:
        safe_mem = memory_limit.replace("'", "''")
        duck.execute(f"SET memory_limit = '{safe_mem}';")
    if threads > 0:
        duck.execute(f"SET threads = {int(threads)};")
    resolved = source
    if source.startswith("http://") or source.startswith("https://"):
        if "huggingface.co/" in source:
            resolved = resolve_redirect_once(source)
            print("[off-import] Resolved Hugging Face Parquet CDN URL (single redirect)", flush=True)
        duck.execute("INSTALL httpfs; LOAD httpfs;")
        duck.execute("SET allow_asterisks_in_http_paths = true;")
        duck.execute("SET enable_http_metadata_cache = true;")
        duck.execute("SET http_retries = 5;")

    where_clauses = ["(obsolete IS NULL OR obsolete = false)", "code IS NOT NULL", "length(trim(code)) >= 4"]
    if country.lower() != "all":
        country_sql = country.replace("'", "''")
        if country == "en:poland":
            where_clauses.append(
                f"(list_contains(countries_tags, '{country_sql}') OR lang = 'pl' OR starts_with(code, '590'))"
            )
        else:
            where_clauses.append(f"list_contains(countries_tags, '{country_sql}')")

    limit_clause = f"LIMIT {limit}" if limit > 0 else ""

    resolved_sql = resolved.replace("'", "''")
    query = f"""
    WITH raw AS (
      SELECT
        trim(code) AS code,
        COALESCE(
          list_extract(list_filter(product_name, lambda x: x.lang = 'pl' AND length(trim(coalesce(x.text, ''))) > 0), 1).text,
          list_extract(list_filter(product_name, lambda x: x.lang = 'main' AND length(trim(coalesce(x.text, ''))) > 0), 1).text,
          list_extract(list_filter(product_name, lambda x: x.lang = 'en' AND length(trim(coalesce(x.text, ''))) > 0), 1).text,
          list_extract(list_filter(product_name, lambda x: length(trim(coalesce(x.text, ''))) > 0), 1).text
        ) AS name,
        brands,
        categories,
        serving_quantity,
        serving_size,
        COALESCE(unique_scans_n, scans_n, 0) AS scans_n,
        COALESCE(completeness, 0.0) AS completeness,
        COALESCE(
          list_extract(list_filter(nutriments, lambda x: x.name = 'energy-kcal'), 1)."100g",
          list_extract(list_filter(nutriments, lambda x: x.name = 'energy-kj'), 1)."100g" / 4.184,
          list_extract(list_filter(nutriments, lambda x: x.name = 'energy'), 1)."100g" / 4.184
        ) AS kcal_100g,
        COALESCE(list_extract(list_filter(nutriments, lambda x: x.name = 'proteins'), 1)."100g", 0.0) AS protein_100g,
        COALESCE(list_extract(list_filter(nutriments, lambda x: x.name = 'fat'), 1)."100g", 0.0) AS fat_100g,
        COALESCE(list_extract(list_filter(nutriments, lambda x: x.name = 'carbohydrates'), 1)."100g", 0.0) AS carbs_100g,
        list_extract(list_filter(nutriments, lambda x: x.name = 'fiber'), 1)."100g" AS fiber_100g,
        list_extract(list_filter(nutriments, lambda x: x.name = 'sugars'), 1)."100g" AS sugars_100g,
        list_extract(list_filter(nutriments, lambda x: x.name = 'saturated-fat'), 1)."100g" AS saturated_fat_100g,
        COALESCE(
          list_extract(list_filter(nutriments, lambda x: x.name = 'salt'), 1)."100g",
          list_extract(list_filter(nutriments, lambda x: x.name = 'sodium'), 1)."100g" * 2.5
        ) AS salt_100g,
        list_extract(list_filter(nutriments, lambda x: x.name = 'alcohol'), 1)."100g" AS alcohol_100g
      FROM read_parquet('{resolved_sql}')
      WHERE {' AND '.join(where_clauses)}
    )
    SELECT
      code, trim(name) AS name, brands, categories,
      serving_quantity, serving_size, scans_n, completeness,
      kcal_100g, protein_100g, fat_100g, carbs_100g,
      fiber_100g, sugars_100g, saturated_fat_100g, salt_100g, alcohol_100g
    FROM raw
    WHERE name IS NOT NULL
      AND length(trim(name)) > 0
      AND kcal_100g IS NOT NULL
      AND kcal_100g >= 0 AND kcal_100g <= 1000
      AND protein_100g >= 0 AND protein_100g <= 105
      AND fat_100g >= 0 AND fat_100g <= 105
      AND carbs_100g >= 0 AND carbs_100g <= 105
    ORDER BY scans_n DESC, completeness DESC
    {limit_clause}
    """

    cursor = duck.execute(query)
    while True:
        chunk = cursor.fetchmany(5000)
        if not chunk:
            break
        yield from chunk


def iter_csv_gz_rows(source: str, country: str, limit: int) -> Iterable[tuple[object, ...]]:
    """Stream official Open Food Facts tab-separated CSV.gz dump directly into Python without extra disk space."""
    is_url = source.startswith("http://") or source.startswith("https://")
    curl_stderr = tempfile.TemporaryFile() if is_url else None
    gzip_stderr = tempfile.TemporaryFile()

    def read_stderr(fh: tempfile._TemporaryFileWrapper[bytes] | object | None) -> str:
        if fh is None:
            return ""
        fh.seek(0)  # type: ignore[attr-defined]
        return fh.read().decode("utf-8", errors="replace").strip()  # type: ignore[attr-defined]

    if is_url:
        curl_proc = subprocess.Popen(
            ["curl", "-sSL", "--fail", "--retry", "3", source],
            stdout=subprocess.PIPE,
            stderr=curl_stderr,
        )
        gzip_proc = subprocess.Popen(
            ["gzip", "-dc"],
            stdin=curl_proc.stdout,
            stdout=subprocess.PIPE,
            stderr=gzip_stderr,
            text=True,
            encoding="utf-8",
            errors="replace",
        )
        assert curl_proc.stdout is not None
        curl_proc.stdout.close()
    else:
        curl_proc = None
        gzip_proc = subprocess.Popen(
            ["gzip", "-dc", source],
            stdout=subprocess.PIPE,
            stderr=gzip_stderr,
            text=True,
            encoding="utf-8",
            errors="replace",
        )

    stopped_early = False
    completed_stream = False
    gzip_rc = 0
    curl_rc = 0
    gzip_err = ""
    curl_err = ""

    try:
        assert gzip_proc.stdout is not None
        reader = csv.reader(gzip_proc.stdout, delimiter="\t")
        header = next(reader, None)
        if not header:
            gzip_proc.stdout.close()
            gzip_rc = gzip_proc.wait()
            curl_rc = curl_proc.wait() if curl_proc is not None else 0
            details = "; ".join(
                part
                for part in (
                    f"curl exit {curl_rc}: {read_stderr(curl_stderr) or 'no stderr'}"
                    if curl_proc is not None and curl_rc != 0
                    else "",
                    f"gzip exit {gzip_rc}: {read_stderr(gzip_stderr) or 'no stderr'}" if gzip_rc != 0 else "",
                )
                if part
            )
            raise RuntimeError(f"Empty Open Food Facts CSV stream{f' ({details})' if details else ''}")

        col = {name: idx for idx, name in enumerate(header)}
        idx_code = col["code"]
        idx_name = col["product_name"]
        idx_brands = col["brands"]
        idx_cats = col["categories"]
        idx_countries = col["countries_tags"]
        idx_serving_size = col["serving_size"]
        idx_serving_qty = col["serving_quantity"]
        idx_scans = col["unique_scans_n"]
        idx_complete = col["completeness"]
        idx_kcal = col["energy-kcal_100g"]
        idx_kj = col["energy_100g"]
        idx_protein = col["proteins_100g"]
        idx_fat = col["fat_100g"]
        idx_carbs = col["carbohydrates_100g"]
        idx_fiber = col.get("fiber_100g")
        idx_sugars = col.get("sugars_100g")
        idx_sat_fat = col.get("saturated-fat_100g")
        idx_salt = col.get("salt_100g")
        idx_sodium = col.get("sodium_100g")
        idx_alcohol = col.get("alcohol_100g")
        max_col_idx = max(
            idx_code,
            idx_name,
            idx_brands,
            idx_cats,
            idx_countries,
            idx_serving_size,
            idx_serving_qty,
            idx_scans,
            idx_complete,
            idx_kcal,
            idx_kj,
            idx_protein,
            idx_fat,
            idx_carbs,
        )

        country_lower = country.lower()
        is_poland = country_lower == "en:poland"
        is_all = country_lower == "all"

        yielded = 0
        scanned = 0
        t0 = time.time()

        for row in reader:
            scanned += 1
            if scanned % 500_000 == 0:
                print(
                    f"[off-import] Scanned {scanned:,} global rows -> matched {yielded:,} Polish products ({time.time() - t0:.1f}s)",
                    flush=True,
                )
            if len(row) <= max_col_idx:
                continue

            code = row[idx_code].strip()
            if len(code) < 4:
                continue

            if not is_all:
                countries = row[idx_countries]
                if is_poland:
                    if "en:poland" not in countries and not code.startswith("590"):
                        continue
                elif country_lower not in countries:
                    continue

            name = row[idx_name].strip()
            if not name:
                continue

            kcal = parse_float(row[idx_kcal])
            if kcal is None:
                kj = parse_float(row[idx_kj])
                if kj is not None:
                    kcal = kj / 4.184
            if kcal is None or not (0 <= kcal <= 1000):
                continue

            protein = parse_float(row[idx_protein]) or 0.0
            fat = parse_float(row[idx_fat]) or 0.0
            carbs = parse_float(row[idx_carbs]) or 0.0
            if not (0 <= protein <= 105 and 0 <= fat <= 105 and 0 <= carbs <= 105):
                continue

            scans = int(parse_float(row[idx_scans]) or 0)
            completeness = parse_float(row[idx_complete]) or 0.0

            fiber = parse_float(row[idx_fiber]) if idx_fiber is not None and idx_fiber < len(row) else None
            sugars = parse_float(row[idx_sugars]) if idx_sugars is not None and idx_sugars < len(row) else None
            sat_fat = parse_float(row[idx_sat_fat]) if idx_sat_fat is not None and idx_sat_fat < len(row) else None
            salt = parse_float(row[idx_salt]) if idx_salt is not None and idx_salt < len(row) else None
            if salt is None and idx_sodium is not None and idx_sodium < len(row):
                sodium = parse_float(row[idx_sodium])
                if sodium is not None:
                    salt = sodium * 2.5
            alcohol = parse_float(row[idx_alcohol]) if idx_alcohol is not None and idx_alcohol < len(row) else None

            yield (
                code,
                name,
                row[idx_brands],
                row[idx_cats],
                row[idx_serving_qty],
                row[idx_serving_size],
                scans,
                completeness,
                kcal,
                protein,
                fat,
                carbs,
                fiber,
                sugars,
                sat_fat,
                salt,
                alcohol,
            )
            yielded += 1
            if limit > 0 and yielded >= limit:
                stopped_early = True
                break
        completed_stream = not stopped_early
    finally:
        if gzip_proc.stdout is not None and not gzip_proc.stdout.closed:
            gzip_proc.stdout.close()
        if completed_stream:
            gzip_rc = gzip_proc.wait()
            curl_rc = curl_proc.wait() if curl_proc is not None else 0
            gzip_err = read_stderr(gzip_stderr)
            curl_err = read_stderr(curl_stderr)
        else:
            if gzip_proc.poll() is None:
                gzip_proc.terminate()
            if curl_proc is not None and curl_proc.poll() is None:
                curl_proc.terminate()
            gzip_proc.wait()
            if curl_proc is not None:
                curl_proc.wait()
        gzip_stderr.close()
        if curl_stderr is not None:
            curl_stderr.close()

    if completed_stream:
        if curl_proc is not None and curl_rc != 0:
            raise RuntimeError(f"curl failed with exit code {curl_rc}: {curl_err or 'no stderr'}")
        if gzip_rc != 0:
            raise RuntimeError(f"gzip failed with exit code {gzip_rc}: {gzip_err or 'no stderr'}")


def main() -> int:
    parser = argparse.ArgumentParser(description="Build local SQLite FTS5 food DB from Open Food Facts.")
    parser.add_argument(
        "--format",
        choices=["auto", "parquet", "csv"],
        default="auto",
        help="Input format (auto tries Hugging Face Parquet with 1-shot redirect, then falls back to OFF CSV.gz)",
    )
    parser.add_argument("--source", default="", help="Custom Parquet/CSV.gz URL or local file path")
    parser.add_argument(
        "--output",
        default=str(Path(__file__).resolve().parent.parent / "data" / "openfoodfacts-pl.sqlite"),
        help="Destination SQLite file path",
    )
    parser.add_argument(
        "--country",
        default="en:poland",
        help="Open Food Facts country tag filter (default: en:poland; use 'all' for global)",
    )
    parser.add_argument("--limit", type=int, default=0, help="Optional max rows (0 = unlimited)")
    parser.add_argument(
        "--memory-limit",
        default="2GB",
        help="DuckDB memory cap for Parquet imports (default: 2GB)",
    )
    parser.add_argument(
        "--threads",
        type=int,
        default=4,
        help="DuckDB worker thread cap for Parquet imports (default: 4)",
    )
    args = parser.parse_args()

    out_path = Path(args.output).resolve()
    out_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = out_path.with_suffix(".sqlite.tmp")
    if tmp_path.exists():
        tmp_path.unlink()

    t0 = time.time()
    mode = args.format
    source = args.source.strip()

    if mode == "auto":
        if source:
            source_path = urllib.parse.urlparse(source).path.lower() if "://" in source else source.lower()
            if source_path.endswith(".csv.gz") or source_path.endswith(".tsv.gz"):
                mode = "csv"
            elif source_path.endswith(".parquet"):
                mode = "parquet"
            else:
                parser.error(
                    f"Cannot infer --format for custom --source '{source}'; pass --format parquet or --format csv"
                )
        else:
            try:
                resolve_redirect_once(HF_PARQUET_URL)
                mode = "parquet"
                source = HF_PARQUET_URL
            except Exception as exc:
                print(f"[off-import] HF Parquet unavailable ({exc}); falling back to official OFF CSV.gz", flush=True)
                mode = "csv"
                source = OFF_CSV_GZ_URL
    elif not source:
        source = HF_PARQUET_URL if mode == "parquet" else OFF_CSV_GZ_URL

    print(f"[off-import] Mode: {mode} | Source: {source}", flush=True)
    print(f"[off-import] Output: {out_path} | Country: {args.country}", flush=True)

    conn = sqlite3.connect(str(tmp_path))
    conn.execute("PRAGMA journal_mode = OFF;")
    conn.execute("PRAGMA synchronous = OFF;")
    conn.execute("PRAGMA temp_store = MEMORY;")

    conn.executescript(
        """
        CREATE TABLE meta (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL
        );

        CREATE TABLE foods (
          rowid INTEGER PRIMARY KEY,
          code TEXT NOT NULL UNIQUE,
          name TEXT NOT NULL,
          brand TEXT,
          category TEXT,
          name_norm TEXT NOT NULL,
          brand_norm TEXT NOT NULL,
          kcal_100g REAL NOT NULL,
          protein_100g REAL NOT NULL,
          fat_100g REAL NOT NULL,
          carbs_100g REAL NOT NULL,
          fiber_100g REAL,
          sugars_100g REAL,
          saturated_fat_100g REAL,
          salt_100g REAL,
          alcohol_100g REAL,
          serving_grams REAL,
          serving_label TEXT,
          scans_n INTEGER NOT NULL DEFAULT 0,
          completeness REAL NOT NULL DEFAULT 0
        );

        CREATE INDEX idx_foods_scans ON foods(scans_n DESC);

        CREATE VIRTUAL TABLE foods_fts USING fts5(
          name_norm,
          brand_norm,
          code,
          content='foods',
          content_rowid='rowid',
          tokenize='unicode61'
        );
        """
    )

    row_iter = (
        iter_parquet_rows(
            source,
            args.country,
            args.limit,
            memory_limit=args.memory_limit,
            threads=args.threads,
        )
        if mode == "parquet"
        else iter_csv_gz_rows(source, args.country, args.limit)
    )

    inserted = 0
    seen_codes: set[str] = set()
    batch: list[tuple[object, ...]] = []
    batch_size = 5000

    def flush_batch() -> None:
        nonlocal inserted
        if not batch:
            return
        conn.executemany(
            """
            INSERT OR IGNORE INTO foods (
              code, name, brand, category, name_norm, brand_norm,
              kcal_100g, protein_100g, fat_100g, carbs_100g,
              fiber_100g, sugars_100g, saturated_fat_100g, salt_100g, alcohol_100g,
              serving_grams, serving_label, scans_n, completeness
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            batch,
        )
        inserted += len(batch)
        batch.clear()

    for row in row_iter:
        (
            code,
            name,
            brands,
            categories,
            serving_quantity,
            serving_size,
            scans_n,
            completeness,
            kcal_100g,
            protein_100g,
            fat_100g,
            carbs_100g,
            raw_fiber_100g,
            raw_sugars_100g,
            raw_saturated_fat_100g,
            raw_salt_100g,
            raw_alcohol_100g,
        ) = row
        code_str = str(code).strip()
        if not code_str or code_str in seen_codes:
            continue
        seen_codes.add(code_str)

        brand = brands.split(",")[0].strip() if isinstance(brands, str) and brands.strip() else None
        category = categories.split(",")[0].strip() if isinstance(categories, str) and categories.strip() else None
        name_clean = str(name).strip()
        name_norm = normalize_polish(name_clean)
        if not name_norm:
            continue
        brand_norm = normalize_polish(brand) if brand else ""
        serving_grams = parse_serving_grams(
            str(serving_quantity) if serving_quantity is not None else None,
            str(serving_size) if serving_size is not None else None,
        )
        serving_label = f"porcja ({int(round(serving_grams))} g)" if serving_grams else None

        batch.append(
            (
                code_str,
                name_clean,
                brand,
                category,
                name_norm,
                brand_norm,
                round(float(kcal_100g)),
                round(float(protein_100g), 1),
                round(float(fat_100g), 1),
                round(float(carbs_100g), 1),
                parse_optional_nutrient(raw_fiber_100g, 100.0, 1),
                parse_optional_nutrient(raw_sugars_100g, 105.0, 1),
                parse_optional_nutrient(raw_saturated_fat_100g, 105.0, 1),
                parse_optional_nutrient(raw_salt_100g, 100.0, 2),
                parse_alcohol_from_abv(raw_alcohol_100g),
                serving_grams,
                serving_label,
                int(scans_n or 0),
                round(float(completeness or 0.0), 3),
            )
        )

        if len(batch) >= batch_size:
            flush_batch()
            if inserted % 25000 < batch_size:
                print(f"[off-import] Inserted {inserted:,} Polish products ({time.time() - t0:.1f}s)...", flush=True)

    flush_batch()

    print(f"[off-import] Building FTS5 index for {inserted:,} products...", flush=True)
    conn.execute("INSERT INTO foods_fts(foods_fts) VALUES('rebuild');")
    conn.execute("INSERT INTO foods_fts(foods_fts) VALUES('optimize');")

    now_iso = dt.datetime.now(dt.timezone.utc).isoformat()
    conn.executemany(
        "INSERT INTO meta(key, value) VALUES (?, ?)",
        [
            ("source_url", source),
            ("source_format", mode),
            ("country_filter", args.country),
            ("product_count", str(inserted)),
            ("imported_at", now_iso),
        ],
    )
    conn.commit()
    conn.execute("PRAGMA journal_mode = WAL;")
    conn.close()

    os.replace(tmp_path, out_path)
    size_mb = out_path.stat().st_size / (1024 * 1024)
    print(
        f"[off-import] Done! {inserted:,} Polish products saved to {out_path} ({size_mb:.1f} MB) in {time.time() - t0:.1f}s",
        flush=True,
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
