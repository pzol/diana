"use client";

import { useState } from "react";
import type { AiCreditRequestAdminRow } from "@/lib/aiCreditsDb";

interface AiCreditRequestsPanelProps {
  initialPending: AiCreditRequestAdminRow[];
  initialRecentResolved: AiCreditRequestAdminRow[];
}

type ResolveApiResponse =
  | {
      ok: true;
      requestId: string;
      ownerId: string;
      status: "approved";
      grantedAmount: number;
      balance: number;
      resolvedAt: string;
    }
  | {
      ok: true;
      requestId: string;
      ownerId: string;
      status: "declined";
      resolvedAt: string;
    }
  | {
      ok: false;
      error?: string;
    };

function truncateOwnerId(ownerId: string): string {
  return ownerId.length > 14 ? `${ownerId.slice(0, 12)}…` : ownerId;
}

function formatUtcTimestamp(iso: string | null): string {
  if (!iso) return "—";
  return iso.replace("T", " ").slice(0, 19);
}

function UserCell({ row }: { row: AiCreditRequestAdminRow }) {
  const primaryLabel = row.email ?? row.displayName ?? truncateOwnerId(row.ownerId);
  const secondaryLabel =
    row.email && row.displayName ? row.displayName : row.email || row.displayName ? truncateOwnerId(row.ownerId) : null;

  return (
    <td style={{ padding: "8px 6px", wordBreak: "break-word" }} title={row.ownerId}>
      <div style={{ fontWeight: 500 }}>{primaryLabel}</div>
      {secondaryLabel && (
        <div
          style={{
            fontSize: 11,
            opacity: 0.65,
            fontFamily: row.email && row.displayName ? undefined : "ui-monospace, SFMono-Regular, monospace",
          }}
        >
          {secondaryLabel}
        </div>
      )}
    </td>
  );
}

export function AiCreditRequestsPanel({ initialPending, initialRecentResolved }: AiCreditRequestsPanelProps) {
  const [pending, setPending] = useState<AiCreditRequestAdminRow[]>(initialPending);
  const [recentResolved, setRecentResolved] = useState<AiCreditRequestAdminRow[]>(initialRecentResolved);
  const [submittingById, setSubmittingById] = useState<Record<string, boolean>>({});
  const [errorById, setErrorById] = useState<Record<string, string>>({});

  async function handleAction(row: AiCreditRequestAdminRow, action: "approve" | "decline", grantAmount?: number) {
    setSubmittingById((prev) => ({ ...prev, [row.id]: true }));
    setErrorById((prev) => {
      const next = { ...prev };
      delete next[row.id];
      return next;
    });

    try {
      const payload =
        action === "approve"
          ? { action: "approve" as const, requestId: row.id, ...(grantAmount !== undefined ? { grantAmount } : {}) }
          : { action: "decline" as const, requestId: row.id };

      const res = await fetch("/api/diagnostics/ai-credit-requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const body = (await res.json().catch(() => ({ ok: false, error: "Unexpected response" }))) as ResolveApiResponse;

      if (!res.ok || !body.ok) {
        const message = !body.ok && body.error ? body.error : `Request failed (${res.status})`;
        setErrorById((prev) => ({ ...prev, [row.id]: message }));
        return;
      }

      const resolvedRow: AiCreditRequestAdminRow =
        body.status === "approved"
          ? {
              ...row,
              status: "approved",
              grantedAmount: body.grantedAmount,
              balance: body.balance,
              resolvedAt: body.resolvedAt,
            }
          : {
              ...row,
              status: "declined",
              grantedAmount: null,
              resolvedAt: body.resolvedAt,
            };

      setPending((prev) => prev.filter((item) => item.id !== row.id));
      setRecentResolved((prev) => [resolvedRow, ...prev]);
    } catch {
      setErrorById((prev) => ({ ...prev, [row.id]: "Network error while resolving request" }));
    } finally {
      setSubmittingById((prev) => {
        const next = { ...prev };
        delete next[row.id];
        return next;
      });
    }
  }

  return (
    <section
      style={{
        border: "1px solid rgba(128,128,128,0.25)",
        borderRadius: 12,
        padding: 16,
        marginBottom: 24,
      }}
    >
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          marginBottom: 12,
        }}
      >
        <h2 style={{ margin: 0, fontSize: 16, fontWeight: 600 }}>Pending AI Credit Requests ({pending.length})</h2>
        {pending.length > 0 && (
          <span
            style={{
              fontSize: 11,
              fontWeight: 700,
              padding: "3px 8px",
              borderRadius: 999,
              backgroundColor: "rgba(37,99,235,0.14)",
              color: "#2563eb",
            }}
          >
            Action needed
          </span>
        )}
      </div>

      {pending.length === 0 ? (
        <p style={{ margin: 0, fontSize: 13, opacity: 0.65 }}>No pending AI credit requests.</p>
      ) : (
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
            <thead>
              <tr style={{ textAlign: "left", borderBottom: "1px solid rgba(128,128,128,0.22)", opacity: 0.7 }}>
                <th style={{ padding: "6px 6px" }}>User</th>
                <th style={{ padding: "6px 6px", textAlign: "right" }}>Balance / Spent</th>
                <th style={{ padding: "6px 6px", textAlign: "right" }}>Requested</th>
                <th style={{ padding: "6px 6px" }}>Note</th>
                <th style={{ padding: "6px 6px" }}>Created (UTC)</th>
                <th style={{ padding: "6px 6px", textAlign: "right" }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {pending.map((row) => {
                const isSubmitting = Boolean(submittingById[row.id]);
                const rowError = errorById[row.id];
                return (
                  <tr key={row.id} style={{ borderBottom: "1px solid rgba(128,128,128,0.12)" }}>
                    <UserCell row={row} />
                    <td
                      style={{
                        padding: "8px 6px",
                        textAlign: "right",
                        whiteSpace: "nowrap",
                        fontVariantNumeric: "tabular-nums",
                      }}
                    >
                      <span style={{ fontWeight: 600 }}>{row.balance}</span>
                      <span style={{ opacity: 0.65 }}> / {row.totalSpent} spent</span>
                    </td>
                    <td
                      style={{
                        padding: "8px 6px",
                        textAlign: "right",
                        whiteSpace: "nowrap",
                        fontWeight: 700,
                        fontVariantNumeric: "tabular-nums",
                      }}
                    >
                      +{row.requestedAmount}
                    </td>
                    <td
                      style={{
                        padding: "8px 6px",
                        maxWidth: 260,
                        wordBreak: "break-word",
                        opacity: row.note ? 1 : 0.5,
                      }}
                    >
                      {row.note ?? "—"}
                    </td>
                    <td
                      style={{
                        padding: "8px 6px",
                        whiteSpace: "nowrap",
                        fontSize: 12,
                        opacity: 0.75,
                        fontVariantNumeric: "tabular-nums",
                      }}
                    >
                      {formatUtcTimestamp(row.createdAt)}
                    </td>
                    <td style={{ padding: "8px 6px", textAlign: "right", whiteSpace: "nowrap" }}>
                      <div style={{ display: "inline-flex", gap: 6, flexWrap: "wrap", justifyContent: "flex-end" }}>
                        <button
                          type="button"
                          disabled={isSubmitting}
                          onClick={() => void handleAction(row, "approve")}
                          style={{
                            padding: "5px 10px",
                            borderRadius: 6,
                            fontSize: 12,
                            fontWeight: 600,
                            border: "1px solid #2563eb",
                            backgroundColor: "#2563eb",
                            color: "#ffffff",
                            cursor: isSubmitting ? "not-allowed" : "pointer",
                            opacity: isSubmitting ? 0.6 : 1,
                          }}
                        >
                          Approve +{row.requestedAmount}
                        </button>
                        {row.requestedAmount !== 50 && (
                          <button
                            type="button"
                            disabled={isSubmitting}
                            onClick={() => void handleAction(row, "approve", 50)}
                            style={{
                              padding: "5px 10px",
                              borderRadius: 6,
                              fontSize: 12,
                              fontWeight: 600,
                              border: "1px solid rgba(128,128,128,0.35)",
                              backgroundColor: "transparent",
                              color: "inherit",
                              cursor: isSubmitting ? "not-allowed" : "pointer",
                              opacity: isSubmitting ? 0.6 : 1,
                            }}
                          >
                            +50
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={isSubmitting}
                          onClick={() => void handleAction(row, "decline")}
                          style={{
                            padding: "5px 10px",
                            borderRadius: 6,
                            fontSize: 12,
                            fontWeight: 600,
                            border: "1px solid rgba(220,38,38,0.5)",
                            backgroundColor: "transparent",
                            color: "#dc2626",
                            cursor: isSubmitting ? "not-allowed" : "pointer",
                            opacity: isSubmitting ? 0.6 : 1,
                          }}
                        >
                          Decline
                        </button>
                      </div>
                      {rowError && (
                        <div style={{ marginTop: 4, fontSize: 11, color: "#dc2626", textAlign: "right" }}>
                          {rowError}
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {recentResolved.length > 0 && (
        <details style={{ marginTop: 14 }}>
          <summary style={{ cursor: "pointer", fontSize: 13, fontWeight: 600, opacity: 0.8 }}>
            Recent resolved requests ({recentResolved.length})
          </summary>
          <div style={{ overflowX: "auto", marginTop: 10 }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
              <thead>
                <tr style={{ textAlign: "left", borderBottom: "1px solid rgba(128,128,128,0.22)", opacity: 0.7 }}>
                  <th style={{ padding: "6px 6px" }}>User</th>
                  <th style={{ padding: "6px 6px" }}>Status</th>
                  <th style={{ padding: "6px 6px", textAlign: "right" }}>Requested / Granted</th>
                  <th style={{ padding: "6px 6px", textAlign: "right" }}>Balance</th>
                  <th style={{ padding: "6px 6px" }}>Note</th>
                  <th style={{ padding: "6px 6px" }}>Resolved (UTC)</th>
                </tr>
              </thead>
              <tbody>
                {recentResolved.map((row) => {
                  const isApproved = row.status === "approved";
                  return (
                    <tr key={row.id} style={{ borderBottom: "1px solid rgba(128,128,128,0.12)" }}>
                      <UserCell row={row} />
                      <td
                        style={{
                          padding: "7px 6px",
                          fontWeight: 600,
                          color: isApproved ? "#16a34a" : "#dc2626",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {isApproved ? "Approved" : "Declined"}
                      </td>
                      <td
                        style={{
                          padding: "7px 6px",
                          textAlign: "right",
                          whiteSpace: "nowrap",
                          fontVariantNumeric: "tabular-nums",
                        }}
                      >
                        +{row.requestedAmount}
                        {isApproved && row.grantedAmount !== null ? ` → +${row.grantedAmount}` : ""}
                      </td>
                      <td
                        style={{
                          padding: "7px 6px",
                          textAlign: "right",
                          whiteSpace: "nowrap",
                          fontVariantNumeric: "tabular-nums",
                        }}
                      >
                        {row.balance}
                      </td>
                      <td
                        style={{
                          padding: "7px 6px",
                          maxWidth: 240,
                          wordBreak: "break-word",
                          opacity: row.note ? 0.9 : 0.5,
                        }}
                      >
                        {row.note ?? "—"}
                      </td>
                      <td
                        style={{
                          padding: "7px 6px",
                          whiteSpace: "nowrap",
                          opacity: 0.75,
                          fontVariantNumeric: "tabular-nums",
                        }}
                      >
                        {formatUtcTimestamp(row.resolvedAt)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </details>
      )}
    </section>
  );
}
