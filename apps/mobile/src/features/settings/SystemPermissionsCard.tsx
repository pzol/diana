import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { AppState, View } from "react-native";
import { Badge, Button, Card, Heading, Text, themedStyles, space, type BadgeTone } from "@/ui";
import { handleSystemPermissionAction, loadAllSystemPermissions } from "./systemPermissions";
import {
  summarizeSystemPermissions,
  type SystemPermissionId,
  type SystemPermissionItem,
  type SystemPermissionStatus,
} from "./systemPermissionsCore";

const useSt = themedStyles((c) => ({
  card: {
    gap: space.md,
  },
  rowBetween: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.md,
  },
  divider: {
    height: 1,
    backgroundColor: c.border,
  },
  itemRow: {
    gap: space.sm,
  },
  itemHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
  },
  itemTitle: {
    flex: 1,
  },
  actionRow: {
    flexDirection: "row",
    justifyContent: "flex-end",
  },
}));

function badgePropsForStatus(status: SystemPermissionStatus): { label: string; tone: BadgeTone } {
  switch (status) {
    case "granted":
      return { label: "Granted", tone: "success" };
    case "missing":
      return { label: "Missing", tone: "warning" };
    case "partial":
      return { label: "Partial", tone: "warning" };
    case "denied":
      return { label: "Denied", tone: "danger" };
    case "unavailable":
      return { label: "Unavailable", tone: "neutral" };
  }
}

export function SystemPermissionsCard() {
  const st = useSt();
  const [items, setItems] = useState<SystemPermissionItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<SystemPermissionId | null>(null);
  const mountedRef = useRef(true);

  const refresh = useCallback(async () => {
    try {
      const next = await loadAllSystemPermissions();
      if (mountedRef.current) {
        setItems(next);
      }
    } finally {
      if (mountedRef.current) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    void refresh();

    const sub = AppState.addEventListener("change", (nextState) => {
      if (nextState === "active") {
        void refresh();
      }
    });

    return () => {
      mountedRef.current = false;
      sub.remove();
    };
  }, [refresh]);

  const handleAction = useCallback(
    async (item: SystemPermissionItem) => {
      if (!item.action || busyId !== null) return;
      setBusyId(item.id);
      try {
        await handleSystemPermissionAction(item);
      } finally {
        await refresh();
        if (mountedRef.current) {
          setBusyId(null);
        }
      }
    },
    [busyId, refresh],
  );

  const summary = summarizeSystemPermissions(items);

  return (
    <Card style={st.card}>
      <View style={st.rowBetween}>
        <Heading level={3}>System Permissions</Heading>
        {loading ? (
          <Badge label="Checking..." tone="neutral" />
        ) : (
          <Badge label={summary.badgeLabel} tone={summary.badgeTone} />
        )}
      </View>

      <Text variant="small" color="textMuted">
        Inspect and re-request OS permissions used by Diana. Changes made in system Settings update automatically when
        you return.
      </Text>

      {items.map((item, index) => {
        const badge = badgePropsForStatus(item.status);
        return (
          <Fragment key={item.id}>
            {index > 0 ? <View style={st.divider} /> : null}
            <View style={st.itemRow}>
              <View style={st.itemHeader}>
                <Text variant="bodyStrong" style={st.itemTitle}>
                  {item.title}
                </Text>
                <Badge label={badge.label} tone={badge.tone} />
              </View>

              <Text variant="small" color="textMuted">
                {item.description}
              </Text>

              {item.detail ? (
                <Text variant="caption" color="warning">
                  {item.detail}
                </Text>
              ) : null}

              {item.action ? (
                <View style={st.actionRow}>
                  <Button
                    title={item.action.label}
                    variant={item.action.kind === "settings" ? "outline" : "secondary"}
                    size="sm"
                    loading={busyId === item.id}
                    disabled={busyId !== null}
                    onPress={() => void handleAction(item)}
                  />
                </View>
              ) : null}
            </View>
          </Fragment>
        );
      })}
    </Card>
  );
}
