import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Client } from "@libsql/client";
import { bindGoogleAccountAndCreateSession } from "./authDb";
import { handleMcpRpc, MCP_TOOLS } from "./mcpServer";
import { createSyncDbClient } from "./syncDb";

describe("Diana MCP server", () => {
  let client: Client;
  const fixedNow = new Date("2026-12-25T10:30:00.000Z");

  beforeEach(() => {
    client = createSyncDbClient(":memory:");
  });

  afterEach(() => {
    client.close();
  });

  it("handles initialize, ping, and tools/list", async () => {
    const init = await handleMcpRpc(client, "sqlite", { jsonrpc: "2.0", id: 1, method: "initialize" }, fixedNow);
    expect(init?.error).toBeUndefined();
    expect((init?.result as { serverInfo: { name: string } }).serverInfo.name).toBe("diana-mcp");

    const list = await handleMcpRpc(client, "sqlite", { jsonrpc: "2.0", id: 2, method: "tools/list" }, fixedNow);
    const tools = (list?.result as { tools: typeof MCP_TOOLS }).tools;
    expect(tools.length).toBe(MCP_TOOLS.length);
    expect(tools.some((t) => t.name === "get_day_summary")).toBe(true);
    expect(tools.some((t) => t.name === "quick_add_calories")).toBe(true);

    const notif = await handleMcpRpc(
      client,
      "sqlite",
      { jsonrpc: "2.0", method: "notifications/initialized" },
      fixedNow,
    );
    expect(notif).toBeNull();
  });

  it("supports quick_add_calories, get_day_summary, log_weight, list_owners, and delete_food_entry", async () => {
    const addRes = await handleMcpRpc(
      client,
      "sqlite",
      {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: {
          name: "quick_add_calories",
          arguments: {
            ownerId: "owner-1",
            date: "2026-12-25",
            hour: 9,
            kcal: 520,
            protein: 42,
            fat: 14,
            carbs: 55,
            name: "Oatmeal & whey",
          },
        },
      },
      fixedNow,
      { mode: "admin" },
    );
    const added = (addRes?.result as { structuredContent: { entry: { id: string }; serverSeq: number } })
      .structuredContent;
    expect(added.serverSeq).toBe(1);

    // Single owner auto-resolves without passing ownerId!
    const summaryRes = await handleMcpRpc(
      client,
      "sqlite",
      {
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: { name: "get_day_summary", arguments: { date: "2026-12-25" } },
      },
      fixedNow,
      { mode: "admin" },
    );
    const summary = (
      summaryRes?.result as {
        structuredContent: { ownerId: string; eaten: { kcal: number; protein: number }; entryCount: number };
      }
    ).structuredContent;
    expect(summary.ownerId).toBe("owner-1");
    expect(summary.eaten.kcal).toBe(520);
    expect(summary.eaten.protein).toBe(42);
    expect(summary.entryCount).toBe(1);

    const weightRes = await handleMcpRpc(
      client,
      "sqlite",
      {
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: { name: "log_weight", arguments: { weightKg: 84.6, date: "2026-12-25" } },
      },
      fixedNow,
      { mode: "admin" },
    );
    expect((weightRes?.result as { isError: boolean }).isError).toBe(false);

    const compRes = await handleMcpRpc(
      client,
      "sqlite",
      {
        jsonrpc: "2.0",
        id: 4,
        method: "tools/call",
        params: { name: "get_weight_and_body_composition", arguments: { days: 30 } },
      },
      fixedNow,
      { mode: "admin" },
    );
    const comp = (compRes?.result as { structuredContent: { latestWeight: { weightKg: number } } }).structuredContent;
    expect(comp.latestWeight.weightKg).toBe(84.6);

    const delRes = await handleMcpRpc(
      client,
      "sqlite",
      {
        jsonrpc: "2.0",
        id: 5,
        method: "tools/call",
        params: { name: "delete_food_entry", arguments: { entryId: added.entry.id } },
      },
      fixedNow,
      { mode: "admin" },
    );
    expect((delRes?.result as { isError: boolean }).isError).toBe(false);

    const afterDel = await handleMcpRpc(
      client,
      "sqlite",
      {
        jsonrpc: "2.0",
        id: 6,
        method: "tools/call",
        params: { name: "get_day_summary", arguments: { date: "2026-12-25" } },
      },
      fixedNow,
      { mode: "admin" },
    );
    expect((afterDel?.result as { structuredContent: { entryCount: number } }).structuredContent.entryCount).toBe(0);
  });

  it("searches curated Polish staples via search_foods", async () => {
    const res = await handleMcpRpc(
      client,
      "sqlite",
      {
        jsonrpc: "2.0",
        id: 7,
        method: "tools/call",
        params: { name: "search_foods", arguments: { query: "twarog", limit: 5 } },
      },
      fixedNow,
    );
    const content = (res?.result as { structuredContent: { count: number; items: Array<{ name: string }> } })
      .structuredContent;
    expect(content.count).toBeGreaterThan(0);
  });

  it("blocks anonymous MCP access to Google-bound owners and pins session callers to their own ownerId", async () => {
    await bindGoogleAccountAndCreateSession(
      client,
      { sub: "sub-bound", email: "bound@example.com" },
      { currentOwnerId: "bound-owner-1" },
    );

    // Anonymous caller cannot access bound owner
    const anonRes = await handleMcpRpc(
      client,
      "sqlite",
      {
        jsonrpc: "2.0",
        id: 10,
        method: "tools/call",
        params: { name: "get_day_summary", arguments: { ownerId: "bound-owner-1", date: "2026-12-25" } },
      },
      fixedNow,
      { mode: "anonymous" },
    );
    expect((anonRes?.result as { isError: boolean }).isError).toBe(true);

    // Session caller can access its own bound owner, and cannot target another owner
    const ownSessionRes = await handleMcpRpc(
      client,
      "sqlite",
      {
        jsonrpc: "2.0",
        id: 11,
        method: "tools/call",
        params: { name: "get_day_summary", arguments: { date: "2026-12-25" } },
      },
      fixedNow,
      { mode: "session", ownerId: "bound-owner-1" },
    );
    expect((ownSessionRes?.result as { isError: boolean }).isError).toBe(false);

    const crossSessionRes = await handleMcpRpc(
      client,
      "sqlite",
      {
        jsonrpc: "2.0",
        id: 12,
        method: "tools/call",
        params: { name: "get_day_summary", arguments: { ownerId: "other-owner", date: "2026-12-25" } },
      },
      fixedNow,
      { mode: "session", ownerId: "bound-owner-1" },
    );
    expect((crossSessionRes?.result as { isError: boolean }).isError).toBe(true);
  });
});
