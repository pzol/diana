import type { Client } from "@libsql/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BUNDLED_FOOD_GRAPH_SNAPSHOT } from "@diana/contracts";
import {
  ensureFoodGraphSchema,
  getFoodGraphSnapshot,
  resetFoodGraphCacheForTests,
  upsertFoodConcept,
  upsertFoodGraphEdge,
} from "./foodGraphDb";
import { createSyncDbClient } from "./syncDb";

describe("foodGraphDb", () => {
  let client: Client;

  beforeEach(() => {
    resetFoodGraphCacheForTests();
    client = createSyncDbClient(":memory:");
  });

  afterEach(() => {
    client.close();
  });

  it("initializes schema idempotently and returns bundled snapshot with deterministic ETag when tables are empty", async () => {
    await ensureFoodGraphSchema(client);
    await ensureFoodGraphSchema(client);

    const first = await getFoodGraphSnapshot(client);
    resetFoodGraphCacheForTests();
    const second = await getFoodGraphSnapshot(client);

    expect(first.snapshot.version).toBe(BUNDLED_FOOD_GRAPH_SNAPSHOT.version);
    expect(first.snapshot.updatedAt).toBeNull();
    expect(first.snapshot.concepts).toHaveLength(BUNDLED_FOOD_GRAPH_SNAPSHOT.concepts.length);
    expect(first.snapshot.edges).toHaveLength(BUNDLED_FOOD_GRAPH_SNAPSHOT.edges.length);
    expect(first.etag).toMatch(/^W\/"[a-f0-9]{16}"$/);
    expect(first.etag).toBe(second.etag);
  });

  it("upserts a new concept, overrides a bundled concept, and upserts/overrides edges while invalidating cache", async () => {
    const baseline = await getFoodGraphSnapshot(client);

    const addedConcept = await upsertFoodConcept(
      client,
      {
        id: "veg.asparagus",
        label: "Asparagus",
        mealRole: "vegetable",
        flavorProfile: "savory",
        representativeFoodId: "pl-brokuly",
        typicalPortionGrams: 140,
        imageKey: "broccoli",
        categoryFallback: "Owoce i warzywa",
      },
      "2026-12-29T10:00:00.000Z",
    );
    expect(addedConcept.archived).toBe(false);
    expect(addedConcept.updatedAt).toBe("2026-12-29T10:00:00.000Z");

    const afterAddConcept = await getFoodGraphSnapshot(client);
    expect(afterAddConcept.etag).not.toBe(baseline.etag);
    expect(afterAddConcept.snapshot.updatedAt).toBe("2026-12-29T10:00:00.000Z");
    expect(afterAddConcept.snapshot.concepts).toHaveLength(BUNDLED_FOOD_GRAPH_SNAPSHOT.concepts.length + 1);
    expect(afterAddConcept.snapshot.concepts.find((c) => c.id === "veg.asparagus")?.label).toBe("Asparagus");

    // Override an existing bundled concept
    await upsertFoodConcept(
      client,
      {
        id: "poultry.lean",
        label: "Lean poultry (updated)",
        mealRole: "protein",
        flavorProfile: "savory",
        representativeFoodId: "pl-piers-z-indyka",
        typicalPortionGrams: 160,
        imageKey: "poultry",
        categoryFallback: "Mięso i ryby",
      },
      "2026-12-29T10:05:00.000Z",
    );

    const afterOverride = await getFoodGraphSnapshot(client);
    expect(afterOverride.etag).not.toBe(afterAddConcept.etag);
    expect(afterOverride.snapshot.updatedAt).toBe("2026-12-29T10:05:00.000Z");
    const overridden = afterOverride.snapshot.concepts.find((c) => c.id === "poultry.lean");
    expect(overridden?.label).toBe("Lean poultry (updated)");
    expect(overridden?.typicalPortionGrams).toBe(160);

    // Upsert a new edge and then update its weight
    const addedEdge = await upsertFoodGraphEdge(
      client,
      {
        sourceConceptId: "poultry.lean",
        targetConceptId: "veg.asparagus",
        relation: "PAIRS_WITH",
        weight: 0.75,
      },
      "2026-12-29T10:10:00.000Z",
    );
    expect(addedEdge.archived).toBe(false);

    const afterEdge = await getFoodGraphSnapshot(client);
    expect(afterEdge.etag).not.toBe(afterOverride.etag);
    expect(
      afterEdge.snapshot.edges.find(
        (e) =>
          e.sourceConceptId === "poultry.lean" && e.targetConceptId === "veg.asparagus" && e.relation === "PAIRS_WITH",
      )?.weight,
    ).toBe(0.75);

    await upsertFoodGraphEdge(
      client,
      {
        sourceConceptId: "poultry.lean",
        targetConceptId: "veg.asparagus",
        relation: "PAIRS_WITH",
        weight: 0.92,
      },
      "2026-12-29T10:15:00.000Z",
    );

    const afterEdgeUpdate = await getFoodGraphSnapshot(client);
    expect(afterEdgeUpdate.etag).not.toBe(afterEdge.etag);
    expect(
      afterEdgeUpdate.snapshot.edges.find(
        (e) =>
          e.sourceConceptId === "poultry.lean" && e.targetConceptId === "veg.asparagus" && e.relation === "PAIRS_WITH",
      )?.weight,
    ).toBe(0.92);
  });

  it("archives a bundled edge and a bundled concept (pruning dependent edges)", async () => {
    const sampleEdge = BUNDLED_FOOD_GRAPH_SNAPSHOT.edges[0];
    expect(sampleEdge).toBeDefined();

    const baseline = await getFoodGraphSnapshot(client);
    await upsertFoodGraphEdge(
      client,
      {
        sourceConceptId: sampleEdge!.sourceConceptId,
        targetConceptId: sampleEdge!.targetConceptId,
        relation: sampleEdge!.relation,
        weight: sampleEdge!.weight,
        archived: true,
      },
      "2026-12-29T11:00:00.000Z",
    );

    const afterEdgeArchive = await getFoodGraphSnapshot(client);
    expect(afterEdgeArchive.etag).not.toBe(baseline.etag);
    expect(
      afterEdgeArchive.snapshot.edges.some(
        (e) =>
          e.sourceConceptId === sampleEdge!.sourceConceptId &&
          e.targetConceptId === sampleEdge!.targetConceptId &&
          e.relation === sampleEdge!.relation,
      ),
    ).toBe(false);

    const bundledConcept = BUNDLED_FOOD_GRAPH_SNAPSHOT.concepts.find((c) => c.id === "veg.cruciferous");
    expect(bundledConcept).toBeDefined();

    await upsertFoodConcept(
      client,
      {
        ...bundledConcept!,
        archived: true,
      },
      "2026-12-29T11:05:00.000Z",
    );

    const afterConceptArchive = await getFoodGraphSnapshot(client);
    expect(afterConceptArchive.etag).not.toBe(afterEdgeArchive.etag);
    expect(afterConceptArchive.snapshot.concepts.some((c) => c.id === "veg.cruciferous")).toBe(false);
    expect(
      afterConceptArchive.snapshot.edges.some(
        (e) => e.sourceConceptId === "veg.cruciferous" || e.targetConceptId === "veg.cruciferous",
      ),
    ).toBe(false);
  });

  it("validates inputs with Zod and skips corrupt database rows with a warning", async () => {
    await expect(
      upsertFoodConcept(client, {
        id: "INVALID ID",
        label: "Bad",
        mealRole: "protein",
        flavorProfile: "savory",
        representativeFoodId: "pl-piers-z-kurczaka",
        typicalPortionGrams: 100,
        imageKey: "poultry",
      }),
    ).rejects.toThrow();

    await expect(
      upsertFoodGraphEdge(client, {
        sourceConceptId: "poultry.lean",
        targetConceptId: "veg.cruciferous",
        relation: "PAIRS_WITH",
        weight: 1.5,
      }),
    ).rejects.toThrow();

    await ensureFoodGraphSchema(client);
    await client.execute({
      sql: `INSERT INTO food_concepts (
              id, label, meal_role, flavor_profile, representative_food_id,
              typical_portion_grams, image_key, category_fallback, archived, updated_at
            ) VALUES ('corrupt-concept', 'Bad', 'invalid_role', 'savory', 'pl-1', -5, 'poultry', NULL, 0, '2026-12-29T12:00:00.000Z')`,
      args: [],
    });
    await client.execute({
      sql: `INSERT INTO food_graph_edges (
              source_concept_id, target_concept_id, relation, weight, archived, updated_at
            ) VALUES ('poultry.lean', 'veg.cruciferous', 'PAIRS_WITH', 9.9, 0, '2026-12-29T12:00:00.000Z')`,
      args: [],
    });

    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      const result = await getFoodGraphSnapshot(client);
      expect(result.snapshot.concepts.some((c) => c.id === "corrupt-concept")).toBe(false);
      expect(warnSpy).toHaveBeenCalledTimes(2);
    } finally {
      warnSpy.mockRestore();
    }
  });
});
