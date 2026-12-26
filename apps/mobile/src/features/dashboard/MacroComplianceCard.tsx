import { useMemo, useState } from "react";
import { View } from "react-native";
import {
  computeMacroCompliance,
  formatGrams,
  formatKcal,
  parseDateKey,
  type ComplianceStatus,
  type DailyTargets,
  type DateKey,
  type DayLogFlag,
  type FoodEntry,
  type MacroMetricCompliance,
} from "@diana/contracts";
import { Badge, Card, Heading, Tappable, Text, themedStyles, useColors, radius, space, type ColorToken } from "@/ui";

type ComplianceWindow = 7 | 30;

const useSt = themedStyles((c) => ({
  card: {
    gap: space.md,
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: space.sm,
  },
  toggleRow: {
    flexDirection: "row",
    backgroundColor: c.surfaceMuted,
    borderRadius: radius.sm,
    padding: 2,
    gap: 2,
  },
  toggleBtn: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radius.xs,
  },
  toggleBtnActive: {
    backgroundColor: c.surface,
  },
  summaryRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
  },
  rows: {
    gap: space.sm,
  },
  metricBlock: {
    gap: 6,
    paddingVertical: space.xs,
    borderTopWidth: 1,
    borderTopColor: c.border,
  },
  metricTop: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
  },
  metricLabelWrap: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    flex: 1,
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: radius.pill,
  },
  track: {
    height: 6,
    borderRadius: radius.pill,
    backgroundColor: c.surfaceMuted,
    overflow: "hidden",
  },
  fill: {
    height: "100%",
    borderRadius: radius.pill,
  },
  strip7: {
    flexDirection: "row",
    gap: 4,
    marginTop: 2,
  },
  pill7: {
    flex: 1,
    height: 24,
    borderRadius: radius.xs,
    borderWidth: 1.5,
    alignItems: "center",
    justifyContent: "center",
  },
  strip30: {
    flexDirection: "row",
    alignItems: "flex-end",
    height: 12,
    gap: 2,
    marginTop: 2,
  },
  tick30: {
    flex: 1,
    borderRadius: 2,
  },
  legendRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.md,
    paddingTop: 2,
  },
  legendItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
  },
}));

function complianceTone(pct: number, loggedDays: number): "success" | "warning" | "danger" | "neutral" {
  if (loggedDays === 0) return "neutral";
  if (pct >= 75) return "success";
  if (pct >= 50) return "warning";
  return "danger";
}

function complianceBarColor(pct: number, loggedDays: number, c: ReturnType<typeof useColors>): string {
  if (loggedDays === 0) return c.border;
  if (pct >= 75) return c.success;
  if (pct >= 50) return c.warning;
  return c.danger;
}

function dayPillStyle(
  status: ComplianceStatus,
  accentHex: string,
  c: ReturnType<typeof useColors>,
): { bg: string; border: string; textColor: string; glyph: string } {
  switch (status) {
    case "hit":
      return { bg: accentHex, border: accentHex, textColor: c.onPrimary, glyph: "" };
    case "under":
      return { bg: c.warningBg, border: c.warning, textColor: c.warning, glyph: "↓" };
    case "over":
      return { bg: c.dangerBg, border: c.danger, textColor: c.danger, glyph: "↑" };
    case "empty":
      return { bg: c.surfaceMuted, border: c.border, textColor: c.textSubtle, glyph: "" };
  }
}

function dayTick30Style(
  status: ComplianceStatus,
  accentHex: string,
  c: ReturnType<typeof useColors>,
): { bg: string; height: number } {
  switch (status) {
    case "hit":
      return { bg: accentHex, height: 12 };
    case "under":
      return { bg: c.warning, height: 7 };
    case "over":
      return { bg: c.danger, height: 12 };
    case "empty":
      return { bg: c.surfaceMuted, height: 4 };
  }
}

function MetricRow({
  label,
  unit,
  colorToken,
  metric,
  loggedDays,
  windowDays,
  onSelectDate,
}: {
  label: string;
  unit: "kcal" | "g";
  colorToken: ColorToken;
  metric: MacroMetricCompliance;
  loggedDays: number;
  windowDays: ComplianceWindow;
  onSelectDate?: (date: DateKey) => void;
}) {
  const st = useSt();
  const c = useColors();
  const accent = c[colorToken];
  const barHex = complianceBarColor(metric.compliancePct, loggedDays, c);
  const avgLabel = unit === "kcal" ? formatKcal(metric.avg) : formatGrams(metric.avg);
  const targetLabel = unit === "kcal" ? formatKcal(metric.target) : formatGrams(metric.target);

  return (
    <View style={st.metricBlock}>
      <View style={st.metricTop}>
        <View style={st.metricLabelWrap}>
          <View style={[st.dot, { backgroundColor: accent }]} />
          <Text variant="smallStrong">{label}</Text>
          <Text variant="caption" color="textMuted" numberOfLines={1} style={{ flexShrink: 1 }} tabular>
            {loggedDays > 0 ? `Avg ${avgLabel} / ${targetLabel} ${unit}` : `Target ${targetLabel} ${unit}`}
          </Text>
        </View>
        <Text
          variant="smallStrong"
          color={
            loggedDays === 0
              ? "textSubtle"
              : metric.compliancePct >= 75
                ? "success"
                : metric.compliancePct >= 50
                  ? "warning"
                  : "danger"
          }
          tabular
        >
          {loggedDays > 0 ? `${metric.compliantDays}/${loggedDays}d · ${metric.compliancePct}%` : "—"}
        </Text>
      </View>

      <View style={st.track}>
        <View style={[st.fill, { width: `${metric.compliancePct}%`, backgroundColor: barHex }]} />
      </View>

      {windowDays === 7 ? (
        <View style={st.strip7}>
          {metric.days.map((d) => {
            const letter = parseDateKey(d.dateKey).toLocaleDateString("en-GB", { weekday: "short" }).slice(0, 1);
            const pill = dayPillStyle(d.status, accent, c);
            return (
              <Tappable
                key={d.dateKey}
                label={`${label} ${d.dateKey}: ${d.status}`}
                onPress={onSelectDate ? () => onSelectDate(d.dateKey) : undefined}
                style={[st.pill7, { backgroundColor: pill.bg, borderColor: pill.border }]}
              >
                <Text
                  variant="caption"
                  style={{
                    fontSize: 10,
                    fontWeight: d.status === "empty" ? "500" : "700",
                    color: pill.textColor,
                  }}
                >
                  {letter}
                  {pill.glyph}
                </Text>
              </Tappable>
            );
          })}
        </View>
      ) : (
        <View style={st.strip30}>
          {metric.days.map((d) => {
            const tick = dayTick30Style(d.status, accent, c);
            return <View key={d.dateKey} style={[st.tick30, { backgroundColor: tick.bg, height: tick.height }]} />;
          })}
        </View>
      )}
    </View>
  );
}

export function MacroComplianceCard({
  entries,
  targets,
  endDateKey,
  dayFlags,
  onSelectDate,
}: {
  entries: readonly FoodEntry[];
  targets: DailyTargets;
  endDateKey: DateKey;
  dayFlags?: Readonly<Record<string, DayLogFlag>>;
  onSelectDate?: (date: DateKey) => void;
}) {
  const st = useSt();
  const c = useColors();
  const [windowDays, setWindowDays] = useState<ComplianceWindow>(7);

  const compliance = useMemo(
    () => computeMacroCompliance(entries, targets, endDateKey, windowDays, dayFlags),
    [entries, targets, endDateKey, windowDays, dayFlags],
  );

  return (
    <Card style={st.card}>
      <View style={st.headerRow}>
        <View style={{ flex: 1 }}>
          <Heading level={3}>Macro Compliance</Heading>
          <Text variant="caption" color="textMuted" tabular>
            Last {windowDays}d · {compliance.loggedDays}/{windowDays} days logged
          </Text>
        </View>

        <View style={st.toggleRow}>
          {([7, 30] as const).map((days) => {
            const active = windowDays === days;
            return (
              <Tappable
                key={days}
                label={`Show ${days}-day macro compliance`}
                selected={active}
                onPress={() => setWindowDays(days)}
                style={[st.toggleBtn, active ? st.toggleBtnActive : null]}
              >
                <Text variant="caption" color={active ? "primary" : "textMuted"}>
                  {days}d
                </Text>
              </Tappable>
            );
          })}
        </View>
      </View>

      <View style={st.summaryRow}>
        <Text variant="small" color="textMuted">
          Kcal ±10% · P ≥90% · F 75–115% · C ±15%
        </Text>
        <Badge
          label={compliance.loggedDays > 0 ? `${compliance.overallCompliancePct}% on target` : "No logs yet"}
          tone={complianceTone(compliance.overallCompliancePct, compliance.loggedDays)}
        />
      </View>

      <View style={st.rows}>
        <MetricRow
          label="Calories"
          unit="kcal"
          colorToken="primary"
          metric={compliance.kcal}
          loggedDays={compliance.loggedDays}
          windowDays={windowDays}
          onSelectDate={onSelectDate}
        />
        <MetricRow
          label="Protein"
          unit="g"
          colorToken="protein"
          metric={compliance.protein}
          loggedDays={compliance.loggedDays}
          windowDays={windowDays}
          onSelectDate={onSelectDate}
        />
        <MetricRow
          label="Fat"
          unit="g"
          colorToken="fat"
          metric={compliance.fat}
          loggedDays={compliance.loggedDays}
          windowDays={windowDays}
          onSelectDate={onSelectDate}
        />
        <MetricRow
          label="Carbs"
          unit="g"
          colorToken="carbs"
          metric={compliance.carbs}
          loggedDays={compliance.loggedDays}
          windowDays={windowDays}
          onSelectDate={onSelectDate}
        />
      </View>

      <View style={st.legendRow}>
        <View style={st.legendItem}>
          <View style={[st.dot, { backgroundColor: c.primary }]} />
          <Text variant="caption" color="textMuted">
            On target
          </Text>
        </View>
        <View style={st.legendItem}>
          <Text variant="caption" color="warning" style={{ fontWeight: "700" }}>
            ↓
          </Text>
          <Text variant="caption" color="textMuted">
            Under
          </Text>
        </View>
        <View style={st.legendItem}>
          <Text variant="caption" color="danger" style={{ fontWeight: "700" }}>
            ↑
          </Text>
          <Text variant="caption" color="textMuted">
            Over
          </Text>
        </View>
        <View style={st.legendItem}>
          <View style={[st.dot, { backgroundColor: c.surfaceMuted, borderWidth: 1, borderColor: c.border }]} />
          <Text variant="caption" color="textMuted">
            No log
          </Text>
        </View>
      </View>
    </Card>
  );
}
