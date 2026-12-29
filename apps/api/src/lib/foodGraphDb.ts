import crypto from "node:crypto";
import type { Client, Row } from "@libsql/client";
import {
  BUNDLED_FOOD_GRAPH_SNAPSHOT,
  FoodConceptSchema,
  FoodGraphEdgeSchema,
  FoodGraphSnapshotSchema,
  mergeFoodGraphOverlay,
  type FoodConcept,
  type FoodGraphEdge,
  type FoodGraphSnapshot,
} from "@diana/contracts";
import { ensureLocalSqlitePragmas } from "./syncDb";

export interface FoodConceptRecord {
  concept: FoodConcept;
  archived: boolean;
  updatedAt: string;
}

export interface FoodGraphEdgeRecord {
  edge: FoodGraphEdge;
  archived: boolean;
  updatedAt: string;
}

export interface FoodGraphSnapshotResult {
  snapshot: FoodGraphSnapshot;
  etag: string;
}

const DEFAULT_CACHE_TTL_MS = 30_000;

const FOOD_GRAPH_SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS food_concepts (
    id TEXT PRIMARY KEY,
    label TEXT NOT NULL,
    meal_role TEXT NOT NULL,
    flavor_profile TEXT NOT NULL,
    representative_food_id TEXT NOT NULL,
    typical_portion_grams REAL NOT NULL,
    image_key TEXT NOT NULL,
    category_fallback TEXT,
    archived INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_food_concepts_active ON food_concepts (archived, updated_at)`,
  `CREATE TABLE IF NOT EXISTS food_graph_edges (
    source_concept_id TEXT NOT NULL,
    target_concept_id TEXT NOT NULL,
    relation TEXT NOT NULL,
    weight REAL NOT NULL,
    archived INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (source_concept_id, target_concept_id, relation)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_food_graph_edges_active ON food_graph_edges (archived, updated_at)`,
] as const;

const UPSERT_CONCEPT_SQL = `INSERT INTO food_concepts (
    id, label, meal_role, flavor_profile, representative_food_id,
    typical_portion_grams, image_key, category_fallback, archived, updated_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT (id) DO UPDATE SET
    label = excluded.label,
    meal_role = excluded.meal_role,
    flavor_profile = excluded.flavor_profile,
    representative_food_id = excluded.representative_food_id,
    typical_portion_grams = excluded.typical_portion_grams,
    image_key = excluded.image_key,
    category_fallback = excluded.category_fallback,
    archived = excluded.archived,
    updated_at = excluded.updated_at`;

const UPSERT_EDGE_SQL = `INSERT INTO food_graph_edges (
    source_concept_id, target_concept_id, relation, weight, archived, updated_at
  ) VALUES (?, ?, ?, ?, ?, ?)
  ON CONFLICT (source_concept_id, target_concept_id, relation) DO UPDATE SET
    weight = excluded.weight,
    archived = excluded.archived,
    updated_at = excluded.updated_at`;

const SELECT_CONCEPTS_SQL = `SELECT
    id,
    label,
    meal_role,
    flavor_profile,
    representative_food_id,
    typical_portion_grams,
    image_key,
    category_fallback,
    archived,
    updated_at
  FROM food_concepts
  ORDER BY id ASC`;

const SELECT_EDGES_SQL = `SELECT
    source_concept_id,
    target_concept_id,
    relation,
    weight,
    archived,
    updated_at
  FROM food_graph_edges
  ORDER BY source_concept_id ASC, relation ASC, target_concept_id ASC`;

const initializedClients = new WeakMap<Client, Promise<void>>();

type SnapshotCacheEntry = {
  result: FoodGraphSnapshotResult;
  fetchedAt: number;
};

let snapshotCache = new WeakMap<Client, SnapshotCacheEntry>();
let snapshotInflight = new WeakMap<Client, Promise<FoodGraphSnapshotResult>>();

export function resetFoodGraphCacheForTests(): void {
  snapshotCache = new WeakMap<Client, SnapshotCacheEntry>();
  snapshotInflight = new WeakMap<Client, Promise<FoodGraphSnapshotResult>>();
}

function invalidateFoodGraphCache(client: Client): void {
  snapshotCache.delete(client);
  snapshotInflight.delete(client);
}

export async function ensureFoodGraphSchema(client: Client): Promise<void> {
  let initPromise = initializedClients.get(client);
  if (!initPromise) {
    initPromise = (async () => {
      await ensureLocalSqlitePragmas(client);
      await client.batch(
        FOOD_GRAPH_SCHEMA_STATEMENTS.map((sql) => ({ sql, args: [] })),
        "write",
      );
    })();
    initializedClients.set(client, initPromise);
    initPromise.catch(() => {
      initializedClients.delete(client);
    });
  }
  await initPromise;
}

function optionalNonEmptyString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function rowToConceptRecord(row: Row): FoodConceptRecord | null {
  const categoryFallback = optionalNonEmptyString(row.category_fallback);
  const archived = Number(row.archived) !== 0;

  const parsed = FoodConceptSchema.safeParse({
    id: String(row.id),
    label: String(row.label),
    mealRole: String(row.meal_role),
    flavorProfile: String(row.flavor_profile),
    representativeFoodId: String(row.representative_food_id),
    typicalPortionGrams: Number(row.typical_portion_grams),
    imageKey: String(row.image_key),
    ...(categoryFallback ? { categoryFallback } : {}),
    archived,
  });

  if (!parsed.success) {
    console.warn(`[foodGraphDb] Skipping invalid food_concepts row "${String(row.id)}":`, parsed.error.issues);
    return null;
  }

  return {
    concept: parsed.data,
    archived,
    updatedAt: String(row.updated_at),
  };
}

function rowToEdgeRecord(row: Row): FoodGraphEdgeRecord | null {
  const archived = Number(row.archived) !== 0;

  const parsed = FoodGraphEdgeSchema.safeParse({
    sourceConceptId: String(row.source_concept_id),
    targetConceptId: String(row.target_concept_id),
    relation: String(row.relation),
    weight: Number(row.weight),
    archived,
  });

  if (!parsed.success) {
    console.warn(
      `[foodGraphDb] Skipping invalid food_graph_edges row "${String(row.source_concept_id)}->${String(row.target_concept_id)}":`,
      parsed.error.issues,
    );
    return null;
  }

  return {
    edge: parsed.data,
    archived,
    updatedAt: String(row.updated_at),
  };
}

export async function upsertFoodConcept(
  client: Client,
  input: FoodConcept,
  nowIso: string = new Date().toISOString(),
): Promise<FoodConceptRecord> {
  await ensureFoodGraphSchema(client);
  const parsed = FoodConceptSchema.parse(input);
  const archived = parsed.archived === true;

  await client.execute({
    sql: UPSERT_CONCEPT_SQL,
    args: [
      parsed.id,
      parsed.label,
      parsed.mealRole,
      parsed.flavorProfile,
      parsed.representativeFoodId,
      parsed.typicalPortionGrams,
      parsed.imageKey,
      parsed.categoryFallback ?? null,
      archived ? 1 : 0,
      nowIso,
    ],
  });
  invalidateFoodGraphCache(client);

  return {
    concept: parsed,
    archived,
    updatedAt: nowIso,
  };
}

export async function upsertFoodGraphEdge(
  client: Client,
  input: FoodGraphEdge,
  nowIso: string = new Date().toISOString(),
): Promise<FoodGraphEdgeRecord> {
  await ensureFoodGraphSchema(client);
  const parsed = FoodGraphEdgeSchema.parse(input);
  const archived = parsed.archived === true;

  await client.execute({
    sql: UPSERT_EDGE_SQL,
    args: [parsed.sourceConceptId, parsed.targetConceptId, parsed.relation, parsed.weight, archived ? 1 : 0, nowIso],
  });
  invalidateFoodGraphCache(client);

  return {
    edge: parsed,
    archived,
    updatedAt: nowIso,
  };
}

async function loadFoodGraphSnapshotUncached(client: Client): Promise<FoodGraphSnapshotResult> {
  await ensureFoodGraphSchema(client);
  const [conceptsRes, edgesRes] = await client.batch(
    [
      { sql: SELECT_CONCEPTS_SQL, args: [] },
      { sql: SELECT_EDGES_SQL, args: [] },
    ],
    "read",
  );

  const overlayConcepts: FoodConcept[] = [];
  const overlayEdges: FoodGraphEdge[] = [];
  let updatedAt: string | null = null;

  for (const row of conceptsRes?.rows ?? []) {
    const record = rowToConceptRecord(row);
    if (!record) continue;
    overlayConcepts.push(record.concept);
    if (updatedAt === null || record.updatedAt > updatedAt) {
      updatedAt = record.updatedAt;
    }
  }

  for (const row of edgesRes?.rows ?? []) {
    const record = rowToEdgeRecord(row);
    if (!record) continue;
    overlayEdges.push(record.edge);
    if (updatedAt === null || record.updatedAt > updatedAt) {
      updatedAt = record.updatedAt;
    }
  }

  const merged = mergeFoodGraphOverlay(BUNDLED_FOOD_GRAPH_SNAPSHOT, {
    updatedAt,
    concepts: overlayConcepts,
    edges: overlayEdges,
  });
  const snapshot = FoodGraphSnapshotSchema.parse(merged);

  const digest = crypto.createHash("sha256").update(JSON.stringify(snapshot), "utf8").digest("hex").slice(0, 16);
  const etag = `W/"${digest}"`;

  return { snapshot, etag };
}

export async function getFoodGraphSnapshot(
  client: Client,
  options?: { ttlMs?: number },
): Promise<FoodGraphSnapshotResult> {
  const ttlMs = options?.ttlMs ?? DEFAULT_CACHE_TTL_MS;
  const cached = snapshotCache.get(client);
  if (ttlMs > 0 && cached && Date.now() - cached.fetchedAt < ttlMs) {
    return cached.result;
  }

  let loadPromise = snapshotInflight.get(client);
  if (!loadPromise) {
    const startedPromise = loadFoodGraphSnapshotUncached(client)
      .then((result) => {
        if (snapshotInflight.get(client) === startedPromise) {
          snapshotCache.set(client, { result, fetchedAt: Date.now() });
        }
        return result;
      })
      .finally(() => {
        if (snapshotInflight.get(client) === startedPromise) {
          snapshotInflight.delete(client);
        }
      });
    snapshotInflight.set(client, startedPromise);
    loadPromise = startedPromise;
  }

  return loadPromise;
}
