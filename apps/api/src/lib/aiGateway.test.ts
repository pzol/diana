import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AiGatewayError,
  computeGeminiCostUsd,
  recognizeFoodWithGemini,
  recognizeNutritionLabelWithGemini,
} from "./aiGateway";

const SAMPLE_IMAGE_BASE64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk";

describe("aiGateway", () => {
  const originalApiKey = process.env.GEMINI_API_KEY;
  const originalModel = process.env.DIANA_GEMINI_MODEL;
  const originalInputPrice = process.env.DIANA_GEMINI_INPUT_USD_PER_1M;
  const originalOutputPrice = process.env.DIANA_GEMINI_OUTPUT_USD_PER_1M;
  const originalCachedPrice = process.env.DIANA_GEMINI_CACHED_USD_PER_1M;

  beforeEach(() => {
    process.env.GEMINI_API_KEY = "test-gemini-secret-key";
    delete process.env.DIANA_GEMINI_MODEL;
    delete process.env.DIANA_GEMINI_INPUT_USD_PER_1M;
    delete process.env.DIANA_GEMINI_OUTPUT_USD_PER_1M;
    delete process.env.DIANA_GEMINI_CACHED_USD_PER_1M;
  });

  afterEach(() => {
    if (originalApiKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = originalApiKey;

    if (originalModel === undefined) delete process.env.DIANA_GEMINI_MODEL;
    else process.env.DIANA_GEMINI_MODEL = originalModel;

    if (originalInputPrice === undefined) delete process.env.DIANA_GEMINI_INPUT_USD_PER_1M;
    else process.env.DIANA_GEMINI_INPUT_USD_PER_1M = originalInputPrice;

    if (originalOutputPrice === undefined) delete process.env.DIANA_GEMINI_OUTPUT_USD_PER_1M;
    else process.env.DIANA_GEMINI_OUTPUT_USD_PER_1M = originalOutputPrice;

    if (originalCachedPrice === undefined) delete process.env.DIANA_GEMINI_CACHED_USD_PER_1M;
    else process.env.DIANA_GEMINI_CACHED_USD_PER_1M = originalCachedPrice;
  });

  it("throws 503 AI_NOT_CONFIGURED when GEMINI_API_KEY is missing", async () => {
    delete process.env.GEMINI_API_KEY;

    await expect(
      recognizeFoodWithGemini({
        imageBase64: SAMPLE_IMAGE_BASE64,
        mimeType: "image/jpeg",
      }),
    ).rejects.toMatchObject({
      name: "AiGatewayError",
      status: 503,
      code: "AI_NOT_CONFIGURED",
    });
  });

  it("sends x-goog-api-key header (never in URL), parses structured response, attaches Atwater warnings, and computes cost", async () => {
    let capturedUrl = "";
    let capturedInit: RequestInit | undefined;

    const mockFetch: typeof fetch = vi.fn(async (input, init) => {
      capturedUrl = String(input);
      capturedInit = init;
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      mealTitle: "Kurczak z ryżem",
                      confidence: "high",
                      warnings: ["Estimate assumes ~1 tsp cooking oil."],
                      items: [
                        {
                          name: "Grilled chicken breast",
                          estimatedGrams: 180,
                          per100g: { kcal: 165, protein: 31, fat: 3.6, carbs: 0 },
                          confidence: "high",
                          notes: "skinless",
                        },
                        {
                          name: "Mystery sauce",
                          estimatedGrams: 30,
                          // Atwater: 4*2 + 9*2 + 4*5 = 46 kcal vs 300 kcal -> triggers warning
                          per100g: { kcal: 300, protein: 2, fat: 2, carbs: 5 },
                          confidence: "low",
                        },
                        {
                          // Physically impossible > 900 kcal/100g -> filtered out
                          name: "Invalid item",
                          estimatedGrams: 50,
                          per100g: { kcal: 1200, protein: 10, fat: 90, carbs: 10 },
                          confidence: "low",
                        },
                      ],
                    }),
                  },
                ],
              },
            },
          ],
          usageMetadata: {
            promptTokenCount: 1200,
            candidatesTokenCount: 400,
            cachedContentTokenCount: 200,
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    const result = await recognizeFoodWithGemini(
      {
        imageBase64: SAMPLE_IMAGE_BASE64,
        mimeType: "image/jpeg",
        note: "cooked in olive oil",
        locale: "pl",
      },
      { fetchImpl: mockFetch },
    );

    expect(capturedUrl).toBe(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-4-hydrogen:generateContent",
    );
    expect(capturedUrl).not.toContain("test-gemini-secret-key");
    expect(capturedUrl).not.toContain("key=");

    const headers = capturedInit?.headers as Record<string, string>;
    expect(headers["x-goog-api-key"]).toBe("test-gemini-secret-key");
    expect(headers["Content-Type"]).toBe("application/json");

    const requestBody = JSON.parse(String(capturedInit?.body)) as {
      contents: Array<{ parts: Array<{ text?: string }> }>;
      generationConfig: {
        responseSchema: {
          properties: {
            items: {
              items: {
                properties: {
                  per100g: {
                    required: string[];
                    properties: Record<string, { type: string }>;
                  };
                  glycemicIndex?: { type: string };
                };
              };
            };
          };
        };
      };
    };
    const promptText = requestBody.contents[0]?.parts[0]?.text ?? "";
    expect(promptText).toContain("fiber");
    expect(promptText).toContain("glycemicIndex");
    expect(promptText).toContain("alcohol");
    expect(promptText).toContain("sangria");
    expect(promptText).toContain("7*A");
    expect(promptText).toContain("total weight of food actually visible");
    expect(requestBody.generationConfig.responseSchema.properties.items.items.properties.per100g.required).toEqual([
      "kcal",
      "protein",
      "fat",
      "carbs",
      "fiber",
      "alcohol",
    ]);
    expect(
      requestBody.generationConfig.responseSchema.properties.items.items.properties.per100g.properties.fiber,
    ).toEqual({
      type: "NUMBER",
    });
    expect(
      requestBody.generationConfig.responseSchema.properties.items.items.properties.per100g.properties.alcohol,
    ).toEqual({
      type: "NUMBER",
    });
    expect(requestBody.generationConfig.responseSchema.properties.items.items.properties.glycemicIndex).toEqual({
      type: "INTEGER",
    });

    expect(result.model).toBe("gemini-4-hydrogen");
    expect(result.mealTitle).toBe("Kurczak z ryżem");
    expect(result.confidence).toBe("high");
    expect(result.warnings).toEqual(["Estimate assumes ~1 tsp cooking oil."]);
    expect(result.items).toHaveLength(2);
    expect(result.items[0]).toMatchObject({
      name: "Grilled chicken breast",
      estimatedGrams: 180,
      confidence: "high",
      notes: "skinless",
    });
    expect(result.items[0]?.per100g.fiber).toBeUndefined();
    expect(result.items[0]?.atwaterWarning).toBeUndefined();
    expect(result.items[1]?.atwaterWarning).toContain("300 kcal");

    // Cost: uncached 1000 * 0.30 + cached 200 * 0.075 + output 400 * 2.50 = (300 + 15 + 1000) / 1_000_000 = 0.001315
    expect(result.usage).toEqual({
      inputTokens: 1200,
      outputTokens: 400,
      cachedTokens: 200,
      estimatedCostUsd: 0.001315,
    });
  });

  it("supports env overrides for token pricing", () => {
    process.env.DIANA_GEMINI_INPUT_USD_PER_1M = "1.0";
    process.env.DIANA_GEMINI_OUTPUT_USD_PER_1M = "4.0";
    process.env.DIANA_GEMINI_CACHED_USD_PER_1M = "0.25";

    expect(computeGeminiCostUsd("gemini-4-hydrogen", 1000, 500, 0)).toBe(0.003);
  });

  it("scales an implausibly heavy meal down to the cap and warns first", async () => {
    const geminiItems = [
      { name: "Pasta", estimatedGrams: 2000, per100g: { kcal: 150, protein: 5, fat: 3, carbs: 26 }, confidence: "low" },
      { name: "Salad", estimatedGrams: 1000, per100g: { kcal: 20, protein: 1, fat: 0, carbs: 4 }, confidence: "low" },
    ];
    const mockFetch: typeof fetch = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        mealTitle: "Pasta",
                        confidence: "low",
                        warnings: ["Hidden oil likely."],
                        items: geminiItems,
                      }),
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
    );

    const result = await recognizeFoodWithGemini(
      { imageBase64: SAMPLE_IMAGE_BASE64, mimeType: "image/jpeg", locale: "en" },
      { fetchImpl: mockFetch },
    );

    expect(result.items.map((item) => item.estimatedGrams)).toEqual([1000, 500]);
    expect(result.warnings).toEqual([
      "Portions scaled down from 3000 g to 1500 g in total – check the weights.",
      "Hidden oil likely.",
    ]);
  });
  it("maps HTTP 429 to 429 AI_RATE_LIMITED", async () => {
    const mockFetch: typeof fetch = vi.fn(async () => new Response("rate limited", { status: 429 }));

    await expect(
      recognizeFoodWithGemini({ imageBase64: SAMPLE_IMAGE_BASE64, mimeType: "image/png" }, { fetchImpl: mockFetch }),
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof AiGatewayError && err.status === 429 && err.code === "AI_RATE_LIMITED",
    );
  });

  it("maps HTTP 500 and invalid JSON to 502 AI_UPSTREAM_ERROR", async () => {
    const fetch500: typeof fetch = vi.fn(async () => new Response("server error", { status: 500 }));
    await expect(
      recognizeFoodWithGemini({ imageBase64: SAMPLE_IMAGE_BASE64, mimeType: "image/webp" }, { fetchImpl: fetch500 }),
    ).rejects.toMatchObject({ status: 502, code: "AI_UPSTREAM_ERROR" });

    const fetchBadJson: typeof fetch = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: "{not-valid-json" }] } }],
          }),
          { status: 200 },
        ),
    );
    await expect(
      recognizeFoodWithGemini(
        { imageBase64: SAMPLE_IMAGE_BASE64, mimeType: "image/jpeg" },
        { fetchImpl: fetchBadJson },
      ),
    ).rejects.toMatchObject({ status: 502, code: "AI_UPSTREAM_ERROR" });
  });

  it("maps TimeoutError / AbortError to 504 AI_TIMEOUT", async () => {
    const fetchTimeout: typeof fetch = vi.fn(async () => {
      const err = new Error("The operation timed out");
      err.name = "TimeoutError";
      throw err;
    });

    await expect(
      recognizeFoodWithGemini(
        { imageBase64: SAMPLE_IMAGE_BASE64, mimeType: "image/jpeg" },
        { fetchImpl: fetchTimeout },
      ),
    ).rejects.toMatchObject({ status: 504, code: "AI_TIMEOUT" });
  });

  it("includes thoughtsTokenCount in outputTokens and cost accounting", async () => {
    const mockFetch: typeof fetch = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        mealTitle: "Oatmeal",
                        confidence: "high",
                        warnings: [],
                        items: [
                          {
                            name: "Oats",
                            estimatedGrams: 80,
                            per100g: { kcal: 389, protein: 17, fat: 7, carbs: 66 },
                            confidence: "high",
                          },
                        ],
                      }),
                    },
                  ],
                },
              },
            ],
            usageMetadata: {
              promptTokenCount: 1000,
              candidatesTokenCount: 200,
              thoughtsTokenCount: 300,
              cachedContentTokenCount: 0,
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
    );

    const result = await recognizeFoodWithGemini(
      { imageBase64: SAMPLE_IMAGE_BASE64, mimeType: "image/jpeg" },
      { fetchImpl: mockFetch },
    );

    // outputTokens = 200 + 300 = 500; cost = (1000*0.30 + 500*2.50)/1_000_000 = 0.00155
    expect(result.usage).toEqual({
      inputTokens: 1000,
      outputTokens: 500,
      cachedTokens: 0,
      estimatedCostUsd: 0.00155,
    });
  });

  it("throws 502 AI_UPSTREAM_ERROR with attached usage when items is not an array", async () => {
    const mockFetch: typeof fetch = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        mealTitle: "Broken",
                        confidence: "low",
                        warnings: [],
                        items: "not-an-array",
                      }),
                    },
                  ],
                },
              },
            ],
            usageMetadata: {
              promptTokenCount: 800,
              candidatesTokenCount: 100,
              thoughtsTokenCount: 100,
              cachedContentTokenCount: 0,
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
    );

    let caught: unknown;
    try {
      await recognizeFoodWithGemini(
        { imageBase64: SAMPLE_IMAGE_BASE64, mimeType: "image/jpeg" },
        { fetchImpl: mockFetch },
      );
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(AiGatewayError);
    const gatewayErr = caught as AiGatewayError;
    expect(gatewayErr.status).toBe(502);
    expect(gatewayErr.code).toBe("AI_UPSTREAM_ERROR");
    expect(gatewayErr.usage).toEqual({
      inputTokens: 800,
      outputTokens: 200,
      cachedTokens: 0,
      estimatedCostUsd: 0.00074,
    });
  });

  it("preserves per100g.fiber when returned by Gemini and omits it safely when absent", async () => {
    const mockFetch: typeof fetch = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        mealTitle: "Owsianka z kurczakiem",
                        confidence: "high",
                        warnings: [],
                        items: [
                          {
                            name: "Rolled oats",
                            estimatedGrams: 80,
                            per100g: { kcal: 389, protein: 16.9, fat: 6.9, carbs: 66.3, fiber: 10.64 },
                            confidence: "high",
                          },
                          {
                            name: "Chicken breast",
                            estimatedGrams: 150,
                            per100g: { kcal: 165, protein: 31, fat: 3.6, carbs: 0, fiber: 0 },
                            confidence: "high",
                          },
                          {
                            name: "Olive oil",
                            estimatedGrams: 10,
                            per100g: { kcal: 884, protein: 0, fat: 100, carbs: 0 },
                            confidence: "medium",
                          },
                        ],
                      }),
                    },
                  ],
                },
              },
            ],
            usageMetadata: {
              promptTokenCount: 500,
              candidatesTokenCount: 150,
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
    );

    const result = await recognizeFoodWithGemini(
      { imageBase64: SAMPLE_IMAGE_BASE64, mimeType: "image/jpeg", locale: "pl" },
      { fetchImpl: mockFetch },
    );

    expect(result.items).toHaveLength(3);
    expect(result.items[0]?.per100g.fiber).toBe(10.6);
    expect(result.items[1]?.per100g.fiber).toBe(0);
    expect(result.items[2]?.per100g.fiber).toBeUndefined();
    expect("fiber" in (result.items[2]?.per100g ?? {})).toBe(false);
  });

  it("normalizes optional glycemicIndex per recognized item (clamping, rounding, zero, and omission)", async () => {
    const mockFetch: typeof fetch = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        mealTitle: "Kurczak z owsianką",
                        confidence: "high",
                        warnings: [],
                        items: [
                          {
                            name: "Rolled oats",
                            estimatedGrams: 50,
                            per100g: { kcal: 389, protein: 16.9, fat: 6.9, carbs: 66.3, fiber: 10.6 },
                            glycemicIndex: 55.4,
                            confidence: "high",
                          },
                          {
                            name: "Chicken breast",
                            estimatedGrams: 150,
                            per100g: { kcal: 165, protein: 31, fat: 3.6, carbs: 0, fiber: 0 },
                            glycemicIndex: 0,
                            confidence: "high",
                          },
                          {
                            name: "Glucose gel",
                            estimatedGrams: 30,
                            per100g: { kcal: 320, protein: 0, fat: 0, carbs: 80 },
                            glycemicIndex: 115,
                            confidence: "medium",
                          },
                          {
                            name: "Unknown dressing",
                            estimatedGrams: 20,
                            per100g: { kcal: 350, protein: 1, fat: 35, carbs: 8 },
                            confidence: "low",
                          },
                        ],
                      }),
                    },
                  ],
                },
              },
            ],
            usageMetadata: {
              promptTokenCount: 500,
              candidatesTokenCount: 150,
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
    );

    const result = await recognizeFoodWithGemini(
      { imageBase64: SAMPLE_IMAGE_BASE64, mimeType: "image/jpeg", locale: "pl" },
      { fetchImpl: mockFetch },
    );

    expect(result.items).toHaveLength(4);
    expect(result.items[0]?.glycemicIndex).toBe(55);
    expect(result.items[1]?.glycemicIndex).toBe(0);
    expect(result.items[2]?.glycemicIndex).toBe(100);
    expect(result.items[3]?.glycemicIndex).toBeUndefined();
    expect("glycemicIndex" in (result.items[3] ?? {})).toBe(false);
  });

  it("preserves per100g.alcohol for alcoholic drinks without false Atwater warnings", async () => {
    const mockFetch: typeof fetch = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        mealTitle: "Hazy Pale Ale",
                        confidence: "high",
                        warnings: [],
                        items: [
                          {
                            name: "Greene King Hazy Day Pale Ale",
                            estimatedGrams: 420,
                            per100g: { kcal: 42, protein: 0.4, fat: 0, carbs: 3.5, alcohol: 3.39 },
                            confidence: "high",
                          },
                          {
                            name: "Sparkling water",
                            estimatedGrams: 250,
                            per100g: { kcal: 0, protein: 0, fat: 0, carbs: 0 },
                            confidence: "high",
                          },
                        ],
                      }),
                    },
                  ],
                },
              },
            ],
            usageMetadata: {
              promptTokenCount: 500,
              candidatesTokenCount: 150,
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
    );

    const result = await recognizeFoodWithGemini(
      { imageBase64: SAMPLE_IMAGE_BASE64, mimeType: "image/jpeg", locale: "en" },
      { fetchImpl: mockFetch },
    );

    expect(result.items).toHaveLength(2);
    expect(result.items[0]?.per100g.alcohol).toBe(3.4);
    expect(result.items[0]?.atwaterWarning).toBeUndefined();
    expect(result.items[1]?.per100g.alcohol).toBeUndefined();
    expect("alcohol" in (result.items[1]?.per100g ?? {})).toBe(false);
  });

  it("backfills missing per100g.alcohol from explicit % ABV notes for sangria without Atwater warning", async () => {
    const mockFetch: typeof fetch = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        mealTitle: "Red sangria",
                        confidence: "medium",
                        warnings: [],
                        items: [
                          {
                            name: "Red sangria",
                            estimatedGrams: 350,
                            per100g: { kcal: 75, protein: 0.1, fat: 0, carbs: 9, fiber: 0.1 },
                            confidence: "medium",
                            notes:
                              "Assumes red wine mixed with citrus juice/sweetener and ice melt (~7% ABV). Ice is excluded from weight.",
                          },
                        ],
                      }),
                    },
                  ],
                },
              },
            ],
            usageMetadata: {
              promptTokenCount: 500,
              candidatesTokenCount: 150,
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
    );

    const result = await recognizeFoodWithGemini(
      { imageBase64: SAMPLE_IMAGE_BASE64, mimeType: "image/jpeg", locale: "en" },
      { fetchImpl: mockFetch },
    );

    expect(result.items).toHaveLength(1);
    expect(result.items[0]?.per100g.alcohol).toBe(5.5);
    expect(result.items[0]?.atwaterWarning).toBeUndefined();
  });

  it("maps mid-body timeout during response.json() to 504 AI_TIMEOUT", async () => {
    const mockFetch: typeof fetch = vi.fn(async () => {
      const fakeResponse = {
        ok: true,
        status: 200,
        json: async () => {
          const err = new Error("Body read timed out");
          err.name = "TimeoutError";
          throw err;
        },
      };
      return fakeResponse as unknown as Response;
    });

    await expect(
      recognizeFoodWithGemini({ imageBase64: SAMPLE_IMAGE_BASE64, mimeType: "image/jpeg" }, { fetchImpl: mockFetch }),
    ).rejects.toMatchObject({ status: 504, code: "AI_TIMEOUT" });
  });

  describe("recognizeNutritionLabelWithGemini", () => {
    it("throws 503 AI_NOT_CONFIGURED when GEMINI_API_KEY is missing", async () => {
      delete process.env.GEMINI_API_KEY;

      await expect(
        recognizeNutritionLabelWithGemini({
          imageBase64: SAMPLE_IMAGE_BASE64,
          mimeType: "image/jpeg",
        }),
      ).rejects.toMatchObject({
        name: "AiGatewayError",
        status: 503,
        code: "AI_NOT_CONFIGURED",
      });
    });

    it("parses a Polish/EU nutrition label with extended nutrients, serving info, and computes cost", async () => {
      let capturedUrl = "";
      let capturedInit: RequestInit | undefined;

      const mockFetch: typeof fetch = vi.fn(async (input, init) => {
        capturedUrl = String(input);
        capturedInit = init;
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        per100g: {
                          kcal: 382.4,
                          protein: 12.64,
                          fat: 6.82,
                          carbs: 65.14,
                          fiber: 8.46,
                          sugars: 1.24,
                          saturatedFat: 1.15,
                          salt: 0.024,
                        },
                        servingGrams: 50,
                        servingLabel: "1 porcja (50 g)",
                        confidence: "high",
                        warnings: [],
                      }),
                    },
                  ],
                },
              },
            ],
            usageMetadata: {
              promptTokenCount: 1000,
              candidatesTokenCount: 150,
              thoughtsTokenCount: 50,
              cachedContentTokenCount: 0,
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      });

      const result = await recognizeNutritionLabelWithGemini(
        {
          imageBase64: SAMPLE_IMAGE_BASE64,
          mimeType: "image/jpeg",
          locale: "pl",
        },
        { fetchImpl: mockFetch },
      );

      expect(capturedUrl).toBe(
        "https://generativelanguage.googleapis.com/v1beta/models/gemini-4-hydrogen:generateContent",
      );
      expect(capturedUrl).not.toContain("test-gemini-secret-key");
      const headers = capturedInit?.headers as Record<string, string>;
      expect(headers["x-goog-api-key"]).toBe("test-gemini-secret-key");

      const sentBody = JSON.parse(String(capturedInit?.body)) as {
        contents: Array<{ parts: Array<{ text?: string }> }>;
      };
      expect(sentBody.contents[0]?.parts[0]?.text).toContain("Wartość odżywcza");
      expect(sentBody.contents[0]?.parts[0]?.text).toContain("4.184");

      expect(result.model).toBe("gemini-4-hydrogen");
      expect(result.per100g).toEqual({
        kcal: 382,
        protein: 12.6,
        fat: 6.8,
        carbs: 65.1,
        fiber: 8.5,
        sugars: 1.2,
        saturatedFat: 1.2,
        salt: 0.02,
      });
      expect(result.servingGrams).toBe(50);
      expect(result.servingLabel).toBe("1 porcja (50 g)");
      expect(result.atwaterWarning).toBeUndefined();
      expect(result.confidence).toBe("high");
      expect(result.warnings).toEqual([]);
      // outputTokens = 150 + 50 = 200; cost = (1000*0.30 + 200*2.50)/1_000_000 = 0.0008
      expect(result.usage).toEqual({
        inputTokens: 1000,
        outputTokens: 200,
        cachedTokens: 0,
        estimatedCostUsd: 0.0008,
      });
    });

    it("handles partial or unreadable labels with null fields and low confidence", async () => {
      const mockFetch: typeof fetch = vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              candidates: [
                {
                  content: {
                    parts: [
                      {
                        text: JSON.stringify({
                          per100g: {
                            kcal: null,
                            protein: 8.5,
                            fat: null,
                            carbs: null,
                          },
                          servingGrams: null,
                          servingLabel: null,
                          confidence: "low",
                          warnings: ["Nutrition table is partially obscured by glare."],
                        }),
                      },
                    ],
                  },
                },
              ],
              usageMetadata: {
                promptTokenCount: 700,
                candidatesTokenCount: 80,
              },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          ),
      );

      const result = await recognizeNutritionLabelWithGemini(
        { imageBase64: SAMPLE_IMAGE_BASE64, mimeType: "image/png", locale: "en" },
        { fetchImpl: mockFetch },
      );

      expect(result.per100g).toEqual({ protein: 8.5 });
      expect(result.servingGrams).toBeUndefined();
      expect(result.servingLabel).toBeUndefined();
      expect(result.confidence).toBe("low");
      expect(result.warnings).toEqual(["Nutrition table is partially obscured by glare."]);
    });

    it("propagates Atwater consistency warning and downgrades confidence when kcal mismatches macros", async () => {
      const mockFetch: typeof fetch = vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              candidates: [
                {
                  content: {
                    parts: [
                      {
                        text: JSON.stringify({
                          per100g: {
                            // 4*5 + 9*2 + 4*10 = 78 kcal vs 320 kcal -> Atwater warning
                            kcal: 320,
                            protein: 5,
                            fat: 2,
                            carbs: 10,
                          },
                          confidence: "high",
                          warnings: [],
                        }),
                      },
                    ],
                  },
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          ),
      );

      const result = await recognizeNutritionLabelWithGemini(
        { imageBase64: SAMPLE_IMAGE_BASE64, mimeType: "image/jpeg" },
        { fetchImpl: mockFetch },
      );

      expect(result.atwaterWarning).toContain("320 kcal");
      expect(result.atwaterWarning).toContain("~78 kcal");
      expect(result.confidence).toBe("medium");
    });

    it("maps HTTP 429 to 429 AI_RATE_LIMITED", async () => {
      const mockFetch: typeof fetch = vi.fn(async () => new Response("rate limited", { status: 429 }));

      await expect(
        recognizeNutritionLabelWithGemini(
          { imageBase64: SAMPLE_IMAGE_BASE64, mimeType: "image/webp" },
          { fetchImpl: mockFetch },
        ),
      ).rejects.toSatisfy(
        (err: unknown) => err instanceof AiGatewayError && err.status === 429 && err.code === "AI_RATE_LIMITED",
      );
    });

    it("maps TimeoutError to 504 AI_TIMEOUT", async () => {
      const fetchTimeout: typeof fetch = vi.fn(async () => {
        const err = new Error("The operation timed out");
        err.name = "TimeoutError";
        throw err;
      });

      await expect(
        recognizeNutritionLabelWithGemini(
          { imageBase64: SAMPLE_IMAGE_BASE64, mimeType: "image/jpeg" },
          { fetchImpl: fetchTimeout },
        ),
      ).rejects.toMatchObject({ status: 504, code: "AI_TIMEOUT" });
    });

    it("maps malformed JSON to 502 AI_UPSTREAM_ERROR with attached usage", async () => {
      const fetchBadJson: typeof fetch = vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              candidates: [{ content: { parts: [{ text: "{broken-label-json" }] } }],
              usageMetadata: {
                promptTokenCount: 600,
                candidatesTokenCount: 100,
              },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          ),
      );

      let caught: unknown;
      try {
        await recognizeNutritionLabelWithGemini(
          { imageBase64: SAMPLE_IMAGE_BASE64, mimeType: "image/jpeg" },
          { fetchImpl: fetchBadJson },
        );
      } catch (err) {
        caught = err;
      }

      expect(caught).toBeInstanceOf(AiGatewayError);
      const gatewayErr = caught as AiGatewayError;
      expect(gatewayErr.status).toBe(502);
      expect(gatewayErr.code).toBe("AI_UPSTREAM_ERROR");
      expect(gatewayErr.usage).toEqual({
        inputTokens: 600,
        outputTokens: 100,
        cachedTokens: 0,
        estimatedCostUsd: 0.00043,
      });
    });
  });
});
