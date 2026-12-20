import { jsonWithCors, optionsCors } from "@/lib/cors";
import { getSqliteStats } from "@/lib/sqliteFoods";

export function OPTIONS() {
  return optionsCors();
}

export function GET() {
  const sqlite = getSqliteStats();
  return jsonWithCors({
    ok: true,
    service: "diana-api",
    database: sqlite.available ? "polish-staples+openfoodfacts-pl-sqlite" : "polish-staples+openfoodfacts-pl-http",
    sqlite,
  });
}
