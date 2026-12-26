import { jsonWithCors, optionsCors } from "@/lib/cors";
import { getSqliteStats } from "@/lib/sqliteFoods";

export function OPTIONS(request?: Request) {
  return optionsCors(request);
}

export function GET(request?: Request) {
  const sqlite = getSqliteStats();
  return jsonWithCors(
    {
      ok: true,
      service: "diana-api",
      database: sqlite.available ? "polish-staples+openfoodfacts-pl-sqlite" : "polish-staples+openfoodfacts-pl-http",
      sqlite,
    },
    200,
    request,
  );
}
