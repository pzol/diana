import { useEffect, useRef, useState } from "react";
import { View } from "react-native";
import { toDateKey } from "@diana/contracts";
import { track } from "@/features/analytics";
import { logManualWeightAndSync } from "@/lib/healthConnectSync";
import { parseManualWeightKg } from "@/lib/weightSync";
import { Button, Sheet, Text, TextField, space, themedStyles } from "@/ui";

const useSt = themedStyles(() => ({
  body: {
    paddingHorizontal: space.lg,
    paddingTop: space.md,
    paddingBottom: space.md,
    gap: space.sm,
  },
}));

export function LogWeightSheet({
  visible,
  latestScaleKg,
  onClose,
}: {
  visible: boolean;
  latestScaleKg: number | null;
  onClose: () => void;
}) {
  if (!visible) return null;
  return <LogWeightSheetContent latestScaleKg={latestScaleKg} onClose={onClose} />;
}

function LogWeightSheetContent({ latestScaleKg, onClose }: { latestScaleKg: number | null; onClose: () => void }) {
  const st = useSt();
  const [todayKey] = useState(() => toDateKey(new Date()));
  const [weightText, setWeightText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const handleSave = () => {
    if (busy) return;
    const parsed = parseManualWeightKg(weightText);
    if (!parsed.ok) {
      setError(parsed.error);
      return;
    }
    setBusy(true);
    setError(null);
    void logManualWeightAndSync(parsed.weightKg)
      .then(() => {
        if (!mountedRef.current) return;
        track("weight_log", { source: "manual" });
        setBusy(false);
        onClose();
      })
      .catch((err: unknown) => {
        if (!mountedRef.current) return;
        setError(err instanceof Error ? err.message : "Could not log weight.");
        setBusy(false);
      });
  };

  return (
    <Sheet
      visible
      variant="bottom"
      title="Log weight"
      subtitle={`Today · ${todayKey}`}
      dismissible={!busy}
      onClose={onClose}
      footer={<Button title="Save weight" icon="check" fullWidth loading={busy} onPress={handleSave} />}
    >
      <View style={st.body}>
        <TextField
          label="Scale weight"
          value={weightText}
          onChangeText={(text) => {
            setWeightText(text);
            if (error) setError(null);
          }}
          keyboardType="decimal-pad"
          suffix="kg"
          placeholder={latestScaleKg !== null ? latestScaleKg.toFixed(1) : "78.5"}
          autoFocus
          returnKeyType="done"
          onSubmitEditing={handleSave}
        />
        {error ? (
          <Text variant="caption" color="danger">
            {error}
          </Text>
        ) : null}
      </View>
    </Sheet>
  );
}
