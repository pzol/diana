import { headers } from "next/headers";
import {
  DiagnosticsSummaryWindowSchema,
  type DiagnosticsDailyActiveRow,
  type DiagnosticsSummaryWindow,
} from "@diana/contracts";
import { listAiCreditRequests } from "@/lib/aiCreditsDb";
import { getDiagnosticsSummary } from "@/lib/diagnosticsDb";
import { isInternalHeaders } from "@/lib/internalAccess";
import { getDefaultSyncDb } from "@/lib/syncDb";
import { AiCreditRequestsPanel } from "./AiCreditRequestsPanel";

export const dynamic = "force-dynamic";

const WINDOWS: readonly DiagnosticsSummaryWindow[] = ["24h", "30d", "90d"];

function parseWindowParam(raw: string | string[] | undefined): DiagnosticsSummaryWindow {
  const first = Array.isArray(raw) ? raw[0] : raw;
  const parsed = DiagnosticsSummaryWindowSchema.safeParse(first?.trim() || "30d");
  return parsed.success ? parsed.data : "30d";
}

function DailyActiveChart({ series }: { series: readonly DiagnosticsDailyActiveRow[] }) {
  const width = 760;
  const height = 160;
  const padTop = 14;
  const padBottom = 26;
  const padX = 10;
  const plotHeight = height - padTop - padBottom;
  const maxVal = Math.max(1, ...series.map((d) => d.activeInstalls));
  const barGap = 4;
  const barWidth = Math.max(8, (width - padX * 2 - barGap * (series.length - 1)) / Math.max(1, series.length));

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label="30-day Daily Active Installs chart"
      style={{ width: "100%", height: "auto", display: "block" }}
    >
      <line
        x1={padX}
        y1={padTop + plotHeight}
        x2={width - padX}
        y2={padTop + plotHeight}
        stroke="currentColor"
        strokeOpacity={0.18}
        strokeWidth={1}
      />
      {series.map((point, idx) => {
        const x = padX + idx * (barWidth + barGap);
        const barH = point.activeInstalls > 0 ? Math.max(4, (point.activeInstalls / maxVal) * plotHeight) : 2;
        const y = padTop + plotHeight - barH;
        const showLabel = idx === 0 || idx === series.length - 1 || idx % 5 === 0;
        return (
          <g key={point.date}>
            <rect
              x={x}
              y={y}
              width={barWidth}
              height={barH}
              rx={3}
              fill={point.activeInstalls > 0 ? "#2563eb" : "currentColor"}
              fillOpacity={point.activeInstalls > 0 ? 0.85 : 0.12}
            >
              <title>{`${point.date}: ${point.activeInstalls} active installs, ${point.events} events`}</title>
            </rect>
            {showLabel && (
              <text
                x={x + barWidth / 2}
                y={height - 6}
                textAnchor="middle"
                fontSize={10}
                fill="currentColor"
                fillOpacity={0.6}
              >
                {point.date.slice(5)}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
}

export default async function DiagnosticsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const reqHeaders = await headers();
  if (!isInternalHeaders(reqHeaders)) {
    return (
      <main
        style={{
          fontFamily: "system-ui, -apple-system, sans-serif",
          minHeight: "100vh",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          padding: 24,
          colorScheme: "light dark",
        }}
      >
        <div
          style={{
            maxWidth: 440,
            width: "100%",
            padding: 28,
            borderRadius: 12,
            border: "1px solid rgba(128,128,128,0.28)",
          }}
        >
          <div style={{ fontSize: 12, fontWeight: 700, letterSpacing: "0.08em", color: "#dc2626" }}>403 FORBIDDEN</div>
          <h1 style={{ margin: "8px 0 8px", fontSize: 22 }}>Access Denied</h1>
          <p style={{ margin: 0, opacity: 0.75, lineHeight: 1.5, fontSize: 14 }}>
            The Diana diagnostics dashboard is restricted to internal network clients (loopback, LAN, or Tailscale) or
            authorized requests.
          </p>
        </div>
      </main>
    );
  }

  const sp = await searchParams;
  const window = parseWindowParam(sp.window);
  const { client } = getDefaultSyncDb();
  const [summary, creditRequests] = await Promise.all([
    getDiagnosticsSummary(client, window),
    listAiCreditRequests(client),
  ]);

  const maxFeatureEvents = Math.max(1, ...summary.mostUsedFeatures.map((f) => f.events));

  const unusedByCategory = new Map<string, Array<{ key: string; label: string }>>();
  for (const item of summary.unusedFeatures) {
    const list = unusedByCategory.get(item.category) ?? [];
    list.push({ key: item.key, label: item.label });
    unusedByCategory.set(item.category, list);
  }

  const cardStyle: React.CSSProperties = {
    border: "1px solid rgba(128,128,128,0.25)",
    borderRadius: 12,
    padding: 16,
  };

  const formatUsd = (value: number, decimals = 4): string => {
    const sign = value < 0 ? "-" : "";
    return `${sign}$${Math.abs(value).toFixed(decimals)}`;
  };

  const formatSignedUsd = (value: number, decimals = 4): string => {
    const sign = value > 0 ? "+" : value < 0 ? "-" : "";
    return `${sign}$${Math.abs(value).toFixed(decimals)}`;
  };

  const formatDurationMs = (ms: number | null): string => {
    if (ms === null) return "—";
    if (ms <= 0) return "0s";
    if (ms < 1000) return "<1s";
    const totalSec = Math.round(ms / 1000);
    if (totalSec < 60) return `${totalSec}s`;
    const mins = Math.floor(totalSec / 60);
    const secs = totalSec % 60;
    return secs === 0 ? `${mins}m` : `${mins}m ${String(secs).padStart(2, "0")}s`;
  };

  const topSessionPatterns = summary.topSessionPatterns ?? [];
  const maxPatternPct = Math.max(1, ...topSessionPatterns.map((p) => p.pctOfSessions));

  const aiUsage = summary.aiUsage;
  const imagesPerUsd =
    aiUsage && aiUsage.avgCostPerRequestUsd > 0 ? Math.floor(1 / aiUsage.avgCostPerRequestUsd) : null;
  const formatActiveUsersSubLabel = (key: "last24h" | "last30d" | "last90d") =>
    summary.anonymousUsers !== undefined
      ? `${summary.anonymousUsers[key]} not logged in · ${summary.activeInstalls[key]} installs`
      : `${summary.activeInstalls[key]} installs`;

  return (
    <main
      style={{
        fontFamily: "system-ui, -apple-system, BlinkMacSystemFont, sans-serif",
        maxWidth: 1120,
        margin: "0 auto",
        padding: "24px 20px 56px",
        colorScheme: "light dark",
      }}
    >
      <header
        style={{
          display: "flex",
          flexWrap: "wrap",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 12,
          marginBottom: 24,
          paddingBottom: 16,
          borderBottom: "1px solid rgba(128,128,128,0.22)",
        }}
      >
        <div>
          <h1 style={{ margin: 0, fontSize: 24, fontWeight: 700 }}>Diana Usage &amp; Diagnostics</h1>
          <div style={{ marginTop: 4, fontSize: 12, opacity: 0.65 }}>
            Internal server dashboard · Generated {summary.generatedAt}
          </div>
        </div>
        <nav aria-label="Time window" style={{ display: "flex", gap: 8 }}>
          {WINDOWS.map((w) => {
            const active = w === window;
            return (
              <a
                key={w}
                href={`/diagnostics?window=${w}`}
                style={{
                  padding: "6px 14px",
                  borderRadius: 8,
                  textDecoration: "none",
                  fontSize: 13,
                  fontWeight: 600,
                  border: active ? "1px solid #2563eb" : "1px solid rgba(128,128,128,0.3)",
                  backgroundColor: active ? "#2563eb" : "transparent",
                  color: active ? "#ffffff" : "inherit",
                }}
              >
                {w}
              </a>
            );
          })}
        </nav>
      </header>

      {/* KPI Cards */}
      <section
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
          gap: 12,
          marginBottom: 24,
        }}
      >
        <div style={cardStyle}>
          <div style={{ fontSize: 12, opacity: 0.65 }}>Active Users (24h)</div>
          <div style={{ fontSize: 30, fontWeight: 700, marginTop: 6 }}>{summary.activeUsers.last24h}</div>
          <div style={{ fontSize: 11, opacity: 0.6, marginTop: 4 }}>{formatActiveUsersSubLabel("last24h")}</div>
        </div>
        <div style={cardStyle}>
          <div style={{ fontSize: 12, opacity: 0.65 }}>Active Users (30d)</div>
          <div style={{ fontSize: 30, fontWeight: 700, marginTop: 6 }}>{summary.activeUsers.last30d}</div>
          <div style={{ fontSize: 11, opacity: 0.6, marginTop: 4 }}>{formatActiveUsersSubLabel("last30d")}</div>
        </div>
        <div style={cardStyle}>
          <div style={{ fontSize: 12, opacity: 0.65 }}>Active Users (90d)</div>
          <div style={{ fontSize: 30, fontWeight: 700, marginTop: 6 }}>{summary.activeUsers.last90d}</div>
          <div style={{ fontSize: 11, opacity: 0.6, marginTop: 4 }}>{formatActiveUsersSubLabel("last90d")}</div>
        </div>
        <div style={cardStyle}>
          <div style={{ fontSize: 12, opacity: 0.65 }}>Events ({window})</div>
          <div style={{ fontSize: 30, fontWeight: 700, marginTop: 6 }}>{summary.totals.eventsInWindow}</div>
          <div style={{ fontSize: 11, opacity: 0.6, marginTop: 4 }}>{summary.totals.sessionsInWindow} sessions</div>
        </div>
        <div style={cardStyle}>
          <div style={{ fontSize: 12, opacity: 0.65 }}>Errors (24h)</div>
          <div
            style={{
              fontSize: 30,
              fontWeight: 700,
              marginTop: 6,
              color: summary.totals.errorsLast24h > 0 ? "#dc2626" : "inherit",
            }}
          >
            {summary.totals.errorsLast24h}
          </div>
          <div style={{ fontSize: 11, opacity: 0.6, marginTop: 4 }}>{summary.totals.spansLast24h} spans (24h)</div>
        </div>
        <div style={cardStyle}>
          <div style={{ fontSize: 12, opacity: 0.65 }}>Unrecognised Barcodes</div>
          <div style={{ fontSize: 30, fontWeight: 700, marginTop: 6, fontVariantNumeric: "tabular-nums" }}>
            {summary.unrecognisedBarcodes.uniqueCount}
          </div>
          <div style={{ fontSize: 11, opacity: 0.6, marginTop: 4 }}>
            {summary.unrecognisedBarcodes.totalMisses} misses · {summary.unrecognisedBarcodes.seenInWindowCount} in{" "}
            {window}
          </div>
        </div>
        {aiUsage && (
          <>
            <div style={cardStyle}>
              <div style={{ fontSize: 12, opacity: 0.65 }}>AI Cost ({window})</div>
              <div style={{ fontSize: 30, fontWeight: 700, marginTop: 6, fontVariantNumeric: "tabular-nums" }}>
                {formatUsd(aiUsage.estimatedCostUsd, 4)}
              </div>
              <div style={{ fontSize: 11, opacity: 0.6, marginTop: 4 }}>
                {aiUsage.requests} req ({aiUsage.successCount} ok · {aiUsage.errorCount} err) ·{" "}
                {formatUsd(aiUsage.avgCostPerRequestUsd, 5)}/snap
              </div>
            </div>
            <div style={cardStyle}>
              <div style={{ fontSize: 12, opacity: 0.65 }}>AI Net Profit ({window})</div>
              <div
                style={{
                  fontSize: 30,
                  fontWeight: 700,
                  marginTop: 6,
                  fontVariantNumeric: "tabular-nums",
                  color: aiUsage.netProfitUsd >= 0 ? "#16a34a" : "#dc2626",
                }}
              >
                {formatSignedUsd(aiUsage.netProfitUsd, 4)}
              </div>
              <div style={{ fontSize: 11, opacity: 0.6, marginTop: 4 }}>
                Unit: {formatSignedUsd(aiUsage.unitProfitUsd, 4)}/snap ({aiUsage.unitMarginPct.toFixed(1)}%)
              </div>
            </div>
          </>
        )}
      </section>

      {/* Pending AI Credit Requests */}
      <AiCreditRequestsPanel
        initialPending={creditRequests.pending}
        initialRecentResolved={creditRequests.recentResolved}
      />

      {/* AI Gateway Cost & Profit */}
      {aiUsage && (
        <section style={{ ...cardStyle, marginBottom: 24 }}>
          <h2 style={{ margin: "0 0 12px", fontSize: 16, fontWeight: 600 }}>AI Gateway Cost &amp; Profit ({window})</h2>
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(165px, 1fr))",
              gap: 12,
              marginBottom: 16,
              fontSize: 13,
            }}
          >
            <div>
              <div style={{ fontSize: 11, opacity: 0.65 }}>Requests / Credits Spent</div>
              <div style={{ fontWeight: 600, marginTop: 2, fontVariantNumeric: "tabular-nums" }}>
                {aiUsage.requests} req · {aiUsage.creditsSpent} credits
              </div>
              {aiUsage.insufficientCreditsCount > 0 && (
                <div style={{ fontSize: 11, opacity: 0.6 }}>
                  {aiUsage.insufficientCreditsCount} out-of-credits (402)
                </div>
              )}
            </div>
            <div>
              <div style={{ fontSize: 11, opacity: 0.65 }}>Tokens (In / Out / Cached)</div>
              <div style={{ fontWeight: 600, marginTop: 2, fontVariantNumeric: "tabular-nums" }}>
                {aiUsage.inputTokens.toLocaleString()} / {aiUsage.outputTokens.toLocaleString()} /{" "}
                {aiUsage.cachedTokens.toLocaleString()}
              </div>
            </div>
            <div>
              <div style={{ fontSize: 11, opacity: 0.65 }}>Avg Cost / Snap</div>
              <div style={{ fontWeight: 600, marginTop: 2, fontVariantNumeric: "tabular-nums" }}>
                {formatUsd(aiUsage.avgCostPerRequestUsd, 5)}
              </div>
              <div style={{ fontSize: 11, opacity: 0.6 }}>Total {formatUsd(aiUsage.estimatedCostUsd, 4)}</div>
            </div>
            <div>
              <div style={{ fontSize: 11, opacity: 0.65 }}>Images / $1 USD</div>
              <div style={{ fontWeight: 600, marginTop: 2, fontVariantNumeric: "tabular-nums" }}>
                {imagesPerUsd !== null ? imagesPerUsd.toLocaleString() : "—"}
              </div>
              <div style={{ fontSize: 11, opacity: 0.6 }}>
                {imagesPerUsd !== null
                  ? `At ${formatUsd(aiUsage.avgCostPerRequestUsd, 5)}/snap`
                  : `No snaps in ${window}`}
              </div>
            </div>
            <div>
              <div style={{ fontSize: 11, opacity: 0.65 }}>Gross / Net Revenue</div>
              <div style={{ fontWeight: 600, marginTop: 2, fontVariantNumeric: "tabular-nums" }}>
                {formatUsd(aiUsage.grossRevenueUsd, 2)} / {formatUsd(aiUsage.netRevenueUsd, 2)}
              </div>
            </div>
            <div>
              <div style={{ fontSize: 11, opacity: 0.65 }}>Actual Net Profit</div>
              <div
                style={{
                  fontWeight: 700,
                  marginTop: 2,
                  fontVariantNumeric: "tabular-nums",
                  color: aiUsage.netProfitUsd >= 0 ? "#16a34a" : "#dc2626",
                }}
              >
                {formatSignedUsd(aiUsage.netProfitUsd, 4)}
              </div>
            </div>
            <div>
              <div style={{ fontSize: 11, opacity: 0.65 }}>Unit Economics / Paid Snap</div>
              <div style={{ fontWeight: 600, marginTop: 2, fontVariantNumeric: "tabular-nums" }}>
                {formatSignedUsd(aiUsage.unitProfitUsd, 4)} ({aiUsage.unitMarginPct.toFixed(1)}%)
              </div>
              <div style={{ fontSize: 11, opacity: 0.6 }}>
                Price {formatUsd(aiUsage.creditPriceUsd, 2)} · Fee {(aiUsage.paymentFeeRate * 100).toFixed(0)}%
              </div>
            </div>
          </div>

          {aiUsage.byModel.length === 0 ? (
            <p style={{ margin: 0, fontSize: 13, opacity: 0.65 }}>No AI gateway requests recorded in this window.</p>
          ) : (
            <div style={{ overflowX: "auto" }}>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
                <thead>
                  <tr style={{ textAlign: "left", borderBottom: "1px solid rgba(128,128,128,0.22)", opacity: 0.7 }}>
                    <th style={{ padding: "6px 6px" }}>Model</th>
                    <th style={{ padding: "6px 6px", textAlign: "right" }}>Requests</th>
                    <th style={{ padding: "6px 6px", textAlign: "right" }}>Success / Err</th>
                    <th style={{ padding: "6px 6px", textAlign: "right" }}>Input Tok</th>
                    <th style={{ padding: "6px 6px", textAlign: "right" }}>Output Tok</th>
                    <th style={{ padding: "6px 6px", textAlign: "right" }}>Cached Tok</th>
                    <th style={{ padding: "6px 6px", textAlign: "right" }}>Est. Cost</th>
                  </tr>
                </thead>
                <tbody>
                  {aiUsage.byModel.map((row) => (
                    <tr key={row.model} style={{ borderBottom: "1px solid rgba(128,128,128,0.12)" }}>
                      <td style={{ padding: "7px 6px", fontFamily: "ui-monospace, SFMono-Regular, monospace" }}>
                        {row.model}
                      </td>
                      <td style={{ padding: "7px 6px", textAlign: "right", fontVariantNumeric: "tabular-nums" }}>
                        {row.requests}
                      </td>
                      <td style={{ padding: "7px 6px", textAlign: "right", fontVariantNumeric: "tabular-nums" }}>
                        {row.successCount} / {row.errorCount}
                      </td>
                      <td style={{ padding: "7px 6px", textAlign: "right", fontVariantNumeric: "tabular-nums" }}>
                        {row.inputTokens.toLocaleString()}
                      </td>
                      <td style={{ padding: "7px 6px", textAlign: "right", fontVariantNumeric: "tabular-nums" }}>
                        {row.outputTokens.toLocaleString()}
                      </td>
                      <td style={{ padding: "7px 6px", textAlign: "right", fontVariantNumeric: "tabular-nums" }}>
                        {row.cachedTokens.toLocaleString()}
                      </td>
                      <td
                        style={{
                          padding: "7px 6px",
                          textAlign: "right",
                          fontWeight: 600,
                          fontVariantNumeric: "tabular-nums",
                        }}
                      >
                        {formatUsd(row.estimatedCostUsd, 5)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {aiUsage.byFeature && aiUsage.byFeature.length > 0 && (
                <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13, marginTop: 14 }}>
                  <thead>
                    <tr style={{ textAlign: "left", borderBottom: "1px solid rgba(128,128,128,0.22)", opacity: 0.7 }}>
                      <th style={{ padding: "6px 6px" }}>Feature</th>
                      <th style={{ padding: "6px 6px", textAlign: "right" }}>Requests</th>
                      <th style={{ padding: "6px 6px", textAlign: "right" }}>Success / Err</th>
                      <th style={{ padding: "6px 6px", textAlign: "right" }}>Input Tok</th>
                      <th style={{ padding: "6px 6px", textAlign: "right" }}>Output Tok</th>
                      <th style={{ padding: "6px 6px", textAlign: "right" }}>Est. Cost</th>
                    </tr>
                  </thead>
                  <tbody>
                    {aiUsage.byFeature.map((row) => (
                      <tr key={row.feature} style={{ borderBottom: "1px solid rgba(128,128,128,0.12)" }}>
                        <td style={{ padding: "7px 6px", fontFamily: "ui-monospace, SFMono-Regular, monospace" }}>
                          {row.feature}
                        </td>
                        <td style={{ padding: "7px 6px", textAlign: "right", fontVariantNumeric: "tabular-nums" }}>
                          {row.requests}
                        </td>
                        <td style={{ padding: "7px 6px", textAlign: "right", fontVariantNumeric: "tabular-nums" }}>
                          {row.successCount} / {row.errorCount}
                        </td>
                        <td style={{ padding: "7px 6px", textAlign: "right", fontVariantNumeric: "tabular-nums" }}>
                          {row.inputTokens.toLocaleString()}
                        </td>
                        <td style={{ padding: "7px 6px", textAlign: "right", fontVariantNumeric: "tabular-nums" }}>
                          {row.outputTokens.toLocaleString()}
                        </td>
                        <td
                          style={{
                            padding: "7px 6px",
                            textAlign: "right",
                            fontWeight: 600,
                            fontVariantNumeric: "tabular-nums",
                          }}
                        >
                          {formatUsd(row.estimatedCostUsd, 5)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}
        </section>
      )}

      {/* 30-day DAU chart */}
      <section style={{ ...cardStyle, marginBottom: 24 }}>
        <h2 style={{ margin: "0 0 12px", fontSize: 16, fontWeight: 600 }}>Daily Active Installs (Last 30 Days)</h2>
        <DailyActiveChart series={summary.dailyActive30d} />
      </section>

      {/* Recent Active Users */}
      <section style={{ ...cardStyle, marginBottom: 24 }}>
        <h2 style={{ margin: "0 0 12px", fontSize: 16, fontWeight: 600 }}>Recent Active Users (Last 10)</h2>
        {summary.recentActiveUsers.length === 0 ? (
          <p style={{ margin: 0, fontSize: 13, opacity: 0.65 }}>No active users recorded yet.</p>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
              <thead>
                <tr style={{ textAlign: "left", borderBottom: "1px solid rgba(128,128,128,0.22)", opacity: 0.7 }}>
                  <th style={{ padding: "6px 6px" }}>User / ID</th>
                  <th style={{ padding: "6px 6px" }}>Provider</th>
                  <th style={{ padding: "6px 6px" }}>Last Active (UTC)</th>
                </tr>
              </thead>
              <tbody>
                {summary.recentActiveUsers.map((user) => (
                  <tr
                    key={`${user.provider}:${user.userId ?? user.email ?? ""}:${user.lastActiveAt}`}
                    style={{ borderBottom: "1px solid rgba(128,128,128,0.12)" }}
                  >
                    <td
                      title={user.email !== null && user.userId ? user.userId : undefined}
                      style={{
                        padding: "7px 6px",
                        fontWeight: 500,
                        wordBreak: "break-word",
                        ...(user.email === null
                          ? { fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", fontSize: 12 }
                          : {}),
                      }}
                    >
                      {user.email ?? user.userId}
                    </td>
                    <td style={{ padding: "7px 6px", whiteSpace: "nowrap", fontSize: 12, opacity: 0.8 }}>
                      {user.provider === "anonymous" ? "not logged in" : user.provider}
                    </td>
                    <td
                      style={{
                        padding: "7px 6px",
                        whiteSpace: "nowrap",
                        fontSize: 12,
                        opacity: 0.75,
                        fontVariantNumeric: "tabular-nums",
                      }}
                    >
                      {user.lastActiveAt.replace("T", " ").slice(0, 19)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Unrecognised Barcodes */}
      <section style={{ ...cardStyle, marginBottom: 24 }}>
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            alignItems: "baseline",
            justifyContent: "space-between",
            gap: 8,
            marginBottom: 12,
          }}
        >
          <h2 style={{ margin: 0, fontSize: 16, fontWeight: 600 }}>
            Unrecognised Barcodes ({summary.unrecognisedBarcodes.uniqueCount} unique ·{" "}
            {summary.unrecognisedBarcodes.totalMisses} misses)
          </h2>
          {summary.unrecognisedBarcodes.uniqueCount > summary.unrecognisedBarcodes.items.length && (
            <span style={{ fontSize: 12, opacity: 0.65 }}>Showing top {summary.unrecognisedBarcodes.items.length}</span>
          )}
        </div>
        {summary.unrecognisedBarcodes.items.length === 0 ? (
          <p style={{ margin: 0, fontSize: 13, opacity: 0.65 }}>No unrecognised barcodes recorded yet.</p>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
              <thead>
                <tr style={{ textAlign: "left", borderBottom: "1px solid rgba(128,128,128,0.22)", opacity: 0.7 }}>
                  <th style={{ padding: "6px 6px" }}>Barcode</th>
                  <th style={{ padding: "6px 6px", textAlign: "right" }}>Misses</th>
                  <th style={{ padding: "6px 6px" }}>First Seen (UTC)</th>
                  <th style={{ padding: "6px 6px" }}>Last Seen (UTC)</th>
                </tr>
              </thead>
              <tbody>
                {summary.unrecognisedBarcodes.items.map((row) => (
                  <tr key={row.barcode} style={{ borderBottom: "1px solid rgba(128,128,128,0.12)" }}>
                    <td
                      style={{
                        padding: "7px 6px",
                        fontFamily: "ui-monospace, SFMono-Regular, monospace",
                        whiteSpace: "nowrap",
                        userSelect: "all",
                      }}
                    >
                      {row.barcode}
                    </td>
                    <td
                      style={{
                        padding: "7px 6px",
                        textAlign: "right",
                        fontWeight: 600,
                        fontVariantNumeric: "tabular-nums",
                      }}
                    >
                      {row.missCount}
                    </td>
                    <td
                      style={{
                        padding: "7px 6px",
                        whiteSpace: "nowrap",
                        fontSize: 12,
                        opacity: 0.75,
                        fontVariantNumeric: "tabular-nums",
                      }}
                    >
                      {row.firstSeenAt.replace("T", " ").slice(0, 19)}
                    </td>
                    <td
                      style={{
                        padding: "7px 6px",
                        whiteSpace: "nowrap",
                        fontSize: 12,
                        opacity: 0.75,
                        fontVariantNumeric: "tabular-nums",
                      }}
                    >
                      {row.lastSeenAt.replace("T", " ").slice(0, 19)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Top 10 User Session Patterns */}
      <section style={{ ...cardStyle, marginBottom: 24 }}>
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            alignItems: "baseline",
            justifyContent: "space-between",
            gap: 8,
            marginBottom: 8,
          }}
        >
          <h2 style={{ margin: 0, fontSize: 16, fontWeight: 600 }}>Top 10 User Session Patterns ({window})</h2>
          <span style={{ fontSize: 12, opacity: 0.65 }}>Ranked by distinct users · median time per step</span>
        </div>
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            gap: 14,
            fontSize: 11,
            opacity: 0.7,
            marginBottom: 14,
          }}
        >
          <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
            <span
              style={{
                width: 7,
                height: 7,
                borderRadius: "50%",
                backgroundColor: "#2563eb",
                display: "inline-block",
              }}
            />
            Screen
          </span>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
            <span
              style={{
                width: 7,
                height: 7,
                borderRadius: "50%",
                backgroundColor: "#16a34a",
                display: "inline-block",
              }}
            />
            Action
          </span>
          <span>Bar = share of journey time</span>
          <span>— = single terminal event</span>
        </div>
        {topSessionPatterns.length === 0 ? (
          <p style={{ margin: 0, fontSize: 13, opacity: 0.65 }}>No user session patterns recorded in this window.</p>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            {topSessionPatterns.map((pattern, idx) => {
              const shareBarPct = Math.max(4, Math.round((pattern.pctOfSessions / maxPatternPct) * 100));
              const measurableSum = pattern.steps.reduce(
                (sum, step) => sum + (step.medianDurationMs !== null ? step.medianDurationMs : 0),
                0,
              );
              let slowestStepIdx = -1;
              let slowestStepDuration = 0;
              if (pattern.steps.length > 1) {
                pattern.steps.forEach((step, stepIdx) => {
                  if (step.medianDurationMs !== null && step.medianDurationMs > slowestStepDuration) {
                    slowestStepDuration = step.medianDurationMs;
                    slowestStepIdx = stepIdx;
                  }
                });
              }

              return (
                <div
                  key={pattern.patternKey}
                  style={{
                    padding: "10px 12px",
                    borderRadius: 10,
                    border: "1px solid rgba(128,128,128,0.18)",
                    backgroundColor: "rgba(128,128,128,0.04)",
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      flexWrap: "wrap",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 10,
                      marginBottom: 8,
                      fontSize: 12,
                    }}
                  >
                    <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10 }}>
                      <span
                        style={{
                          fontWeight: 700,
                          fontVariantNumeric: "tabular-nums",
                          opacity: 0.75,
                          minWidth: 24,
                        }}
                      >
                        #{idx + 1}
                      </span>
                      <span style={{ fontWeight: 600, fontVariantNumeric: "tabular-nums" }}>
                        {pattern.uniqueUsers} {pattern.uniqueUsers === 1 ? "user" : "users"}
                      </span>
                      <span style={{ opacity: 0.75, fontVariantNumeric: "tabular-nums" }}>
                        {pattern.sessionCount} {pattern.sessionCount === 1 ? "session" : "sessions"}
                      </span>
                      <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                        <span
                          style={{
                            width: 64,
                            height: 6,
                            borderRadius: 3,
                            backgroundColor: "rgba(128,128,128,0.18)",
                            overflow: "hidden",
                            display: "inline-block",
                          }}
                        >
                          <span
                            style={{
                              width: `${shareBarPct}%`,
                              height: "100%",
                              backgroundColor: "#2563eb",
                              borderRadius: 3,
                              display: "block",
                            }}
                          />
                        </span>
                        <span style={{ opacity: 0.75, fontVariantNumeric: "tabular-nums" }}>
                          {pattern.pctOfSessions.toFixed(1)}%
                        </span>
                      </span>
                    </div>
                    <div style={{ fontWeight: 600, fontVariantNumeric: "tabular-nums", opacity: 0.85 }}>
                      Median total: {formatDurationMs(pattern.medianTotalDurationMs)}
                    </div>
                  </div>
                  <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
                    {pattern.steps.map((step, stepIdx) => {
                      const isSlowest = stepIdx === slowestStepIdx;
                      const dotColor = step.kind === "screen" ? "#2563eb" : "#16a34a";
                      const barColor = isSlowest ? "#d97706" : dotColor;
                      const stepBarPct =
                        step.medianDurationMs !== null && measurableSum > 0
                          ? step.medianDurationMs > 0
                            ? Math.max(6, Math.round((step.medianDurationMs / measurableSum) * 100))
                            : 0
                          : 0;
                      const tooltip = `${step.label} (${step.kind}) · median ${formatDurationMs(step.medianDurationMs)}, avg ${formatDurationMs(step.avgDurationMs)}`;

                      return (
                        <div
                          key={`${step.key}:${stepIdx}`}
                          style={{ display: "inline-flex", alignItems: "center", gap: 6 }}
                        >
                          <div
                            title={tooltip}
                            style={{
                              position: "relative",
                              padding: "5px 9px 7px",
                              borderRadius: 8,
                              border: isSlowest ? "1px solid #d97706" : "1px solid rgba(128,128,128,0.28)",
                              backgroundColor: isSlowest ? "rgba(217,119,6,0.08)" : "rgba(128,128,128,0.06)",
                              fontSize: 12,
                              display: "inline-flex",
                              alignItems: "center",
                              gap: 6,
                              maxWidth: "100%",
                              overflow: "hidden",
                            }}
                          >
                            <span
                              style={{
                                width: 6,
                                height: 6,
                                borderRadius: "50%",
                                backgroundColor: dotColor,
                                flexShrink: 0,
                              }}
                            />
                            <span style={{ fontWeight: 500, overflowWrap: "anywhere" }}>{step.label}</span>
                            <span
                              style={{
                                fontVariantNumeric: "tabular-nums",
                                fontWeight: isSlowest ? 700 : 500,
                                color: isSlowest ? "#d97706" : "inherit",
                                opacity: isSlowest ? 1 : 0.72,
                              }}
                            >
                              {formatDurationMs(step.medianDurationMs)}
                            </span>
                            <span
                              style={{
                                position: "absolute",
                                left: 0,
                                right: 0,
                                bottom: 0,
                                height: 3,
                                backgroundColor: "rgba(128,128,128,0.14)",
                              }}
                            >
                              {stepBarPct > 0 && (
                                <span
                                  style={{
                                    width: `${stepBarPct}%`,
                                    height: "100%",
                                    backgroundColor: barColor,
                                    display: "block",
                                  }}
                                />
                              )}
                            </span>
                          </div>
                          {stepIdx < pattern.steps.length - 1 && (
                            <span style={{ opacity: 0.45, fontSize: 12, userSelect: "none" }}>→</span>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Most Used vs Unused Features */}
      <section
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(340px, 1fr))",
          gap: 16,
          marginBottom: 24,
        }}
      >
        <div style={cardStyle}>
          <h2 style={{ margin: "0 0 12px", fontSize: 16, fontWeight: 600 }}>Most Used Features ({window})</h2>
          {summary.mostUsedFeatures.length === 0 ? (
            <p style={{ margin: 0, fontSize: 13, opacity: 0.65 }}>No feature events recorded in this window.</p>
          ) : (
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
              <thead>
                <tr style={{ textAlign: "left", borderBottom: "1px solid rgba(128,128,128,0.22)", opacity: 0.7 }}>
                  <th style={{ padding: "6px 4px" }}>Feature</th>
                  <th style={{ padding: "6px 4px", textAlign: "right" }}>Events</th>
                  <th style={{ padding: "6px 4px", textAlign: "right" }}>Installs</th>
                  <th style={{ padding: "6px 4px", textAlign: "right" }}>% Active</th>
                </tr>
              </thead>
              <tbody>
                {summary.mostUsedFeatures.map((feat) => {
                  const barPct = Math.max(4, Math.round((feat.events / maxFeatureEvents) * 100));
                  return (
                    <tr key={feat.key} style={{ borderBottom: "1px solid rgba(128,128,128,0.12)" }}>
                      <td style={{ padding: "8px 4px" }}>
                        <div style={{ fontWeight: 500 }}>{feat.label}</div>
                        <div
                          style={{
                            marginTop: 4,
                            height: 6,
                            borderRadius: 3,
                            backgroundColor: "rgba(128,128,128,0.16)",
                            overflow: "hidden",
                          }}
                        >
                          <div
                            style={{
                              width: `${barPct}%`,
                              height: "100%",
                              backgroundColor: "#2563eb",
                              borderRadius: 3,
                            }}
                          />
                        </div>
                      </td>
                      <td style={{ padding: "8px 4px", textAlign: "right", fontVariantNumeric: "tabular-nums" }}>
                        {feat.events}
                      </td>
                      <td style={{ padding: "8px 4px", textAlign: "right", fontVariantNumeric: "tabular-nums" }}>
                        {feat.uniqueInstalls}
                      </td>
                      <td style={{ padding: "8px 4px", textAlign: "right", fontVariantNumeric: "tabular-nums" }}>
                        {feat.pctOfActiveInstalls.toFixed(1)}%
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        <div style={cardStyle}>
          <h2 style={{ margin: "0 0 12px", fontSize: 16, fontWeight: 600 }}>
            Unused Features (0 events in {window}) · {summary.unusedFeatures.length}
          </h2>
          {summary.unusedFeatures.length === 0 ? (
            <p style={{ margin: 0, fontSize: 13, opacity: 0.65 }}>
              Every catalogued feature was used in the {window} window.
            </p>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
              {Array.from(unusedByCategory.entries()).map(([category, items]) => (
                <div key={category}>
                  <div
                    style={{
                      fontSize: 11,
                      fontWeight: 700,
                      textTransform: "uppercase",
                      letterSpacing: "0.06em",
                      opacity: 0.6,
                      marginBottom: 6,
                    }}
                  >
                    {category}
                  </div>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                    {items.map((item) => (
                      <span
                        key={item.key}
                        title={item.key}
                        style={{
                          fontSize: 12,
                          padding: "4px 10px",
                          borderRadius: 999,
                          border: "1px solid rgba(128,128,128,0.28)",
                          backgroundColor: "rgba(128,128,128,0.08)",
                        }}
                      >
                        {item.label}
                      </span>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* Slowest Spans */}
      <section style={{ ...cardStyle, marginBottom: 24 }}>
        <h2 style={{ margin: "0 0 12px", fontSize: 16, fontWeight: 600 }}>Slowest Spans (Last 7 Days)</h2>
        {summary.slowSpans.length === 0 ? (
          <p style={{ margin: 0, fontSize: 13, opacity: 0.65 }}>No diagnostic spans recorded in the last 7 days.</p>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
              <thead>
                <tr style={{ textAlign: "left", borderBottom: "1px solid rgba(128,128,128,0.22)", opacity: 0.7 }}>
                  <th style={{ padding: "6px 6px" }}>Span Name</th>
                  <th style={{ padding: "6px 6px", textAlign: "right" }}>Count</th>
                  <th style={{ padding: "6px 6px", textAlign: "right" }}>Errors</th>
                  <th style={{ padding: "6px 6px", textAlign: "right" }}>p50 (ms)</th>
                  <th style={{ padding: "6px 6px", textAlign: "right" }}>p95 (ms)</th>
                  <th style={{ padding: "6px 6px", textAlign: "right" }}>Max (ms)</th>
                </tr>
              </thead>
              <tbody>
                {summary.slowSpans.map((span) => (
                  <tr key={span.name} style={{ borderBottom: "1px solid rgba(128,128,128,0.12)" }}>
                    <td style={{ padding: "7px 6px", fontFamily: "ui-monospace, SFMono-Regular, monospace" }}>
                      {span.name}
                    </td>
                    <td style={{ padding: "7px 6px", textAlign: "right", fontVariantNumeric: "tabular-nums" }}>
                      {span.count}
                    </td>
                    <td
                      style={{
                        padding: "7px 6px",
                        textAlign: "right",
                        fontVariantNumeric: "tabular-nums",
                        color: span.errorCount > 0 ? "#dc2626" : "inherit",
                      }}
                    >
                      {span.errorCount}
                    </td>
                    <td style={{ padding: "7px 6px", textAlign: "right", fontVariantNumeric: "tabular-nums" }}>
                      {span.p50Ms.toFixed(1)}
                    </td>
                    <td
                      style={{
                        padding: "7px 6px",
                        textAlign: "right",
                        fontWeight: 600,
                        fontVariantNumeric: "tabular-nums",
                      }}
                    >
                      {span.p95Ms.toFixed(1)}
                    </td>
                    <td style={{ padding: "7px 6px", textAlign: "right", fontVariantNumeric: "tabular-nums" }}>
                      {span.maxMs.toFixed(1)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Recent Errors */}
      <section style={cardStyle}>
        <h2 style={{ margin: "0 0 12px", fontSize: 16, fontWeight: 600 }}>Recent Errors (Latest 25)</h2>
        {summary.recentErrors.length === 0 ? (
          <p style={{ margin: 0, fontSize: 13, opacity: 0.65 }}>No error logs recorded.</p>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
              <thead>
                <tr style={{ textAlign: "left", borderBottom: "1px solid rgba(128,128,128,0.22)", opacity: 0.7 }}>
                  <th style={{ padding: "6px 6px" }}>Received</th>
                  <th style={{ padding: "6px 6px" }}>Severity</th>
                  <th style={{ padding: "6px 6px" }}>Type / Screen</th>
                  <th style={{ padding: "6px 6px" }}>Platform</th>
                  <th style={{ padding: "6px 6px" }}>Message</th>
                </tr>
              </thead>
              <tbody>
                {summary.recentErrors.map((err) => (
                  <tr key={err.id} style={{ borderBottom: "1px solid rgba(128,128,128,0.12)" }}>
                    <td style={{ padding: "7px 6px", whiteSpace: "nowrap", fontSize: 12, opacity: 0.75 }}>
                      {err.receivedAt.replace("T", " ").slice(0, 19)}
                    </td>
                    <td style={{ padding: "7px 6px", fontWeight: 600, color: "#dc2626", whiteSpace: "nowrap" }}>
                      {err.severity}
                      {(err.count ?? 1) > 1 && (
                        <span
                          style={{
                            marginLeft: 6,
                            padding: "1px 6px",
                            borderRadius: 999,
                            fontSize: 11,
                            fontWeight: 700,
                            backgroundColor: "rgba(220,38,38,0.14)",
                            color: "#dc2626",
                          }}
                        >
                          ×{err.count}
                        </span>
                      )}
                    </td>
                    <td style={{ padding: "7px 6px", whiteSpace: "nowrap" }}>
                      <div>{err.errorType ?? "—"}</div>
                      {err.screenId && <div style={{ fontSize: 11, opacity: 0.65 }}>{err.screenId}</div>}
                    </td>
                    <td style={{ padding: "7px 6px", whiteSpace: "nowrap", fontSize: 12 }}>
                      {[err.platform, err.appVersion].filter(Boolean).join(" · ") || "—"}
                    </td>
                    <td
                      style={{
                        padding: "7px 6px",
                        fontFamily: "ui-monospace, SFMono-Regular, monospace",
                        fontSize: 12,
                        wordBreak: "break-word",
                      }}
                    >
                      {err.body}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </main>
  );
}
