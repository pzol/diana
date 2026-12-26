export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { emitOtelLog } = await import("./lib/otel");
    const { resolveSyncDbConfig } = await import("./lib/syncDb");
    const cfg = resolveSyncDbConfig();
    emitOtelLog("INFO", "diana-api initialized", {
      "sync.driver": cfg.driver,
      "sync.auth_enabled": Boolean(process.env.DIANA_SYNC_TOKEN?.trim()),
    });
  }
}
