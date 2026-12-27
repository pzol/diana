import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AiGatewayError, computeGeminiCostUsd, recognizeFoodWithGemini } from "./aiGateway";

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
                    properties: Record<string, { type: string }>;
                  };
                };
              };
            };
          };
        };
      };
    };
    const promptText = requestBody.contents[0]?.parts[0]?.text ?? "";
    expect(promptText).toContain("fiber");
    expect(
      requestBody.generationConfig.responseSchema.properties.items.items.properties.per100g.properties.fiber,
    ).toEqual({
      type: "NUMBER",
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
});
