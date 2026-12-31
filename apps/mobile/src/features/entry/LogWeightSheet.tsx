import { useEffect, useRef, useState, type ComponentRef } from "react";
import { View, type TextInput } from "react-native";
import { toDateKey } from "@diana/contracts";
import { track } from "@/features/analytics";
import { parseOptionalManualBodyFatPct } from "@/lib/bodyCompositionSync";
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
  latestBodyFatPct,
  onClose,
}: {
  visible: boolean;
  latestScaleKg: number | null;
  latestBodyFatPct: number | null;
  onClose: () => void;
}) {
  if (!visible) return null;
  return <LogWeightSheetContent latestScaleKg={latestScaleKg} latestBodyFatPct={latestBodyFatPct} onClose={onClose} />;
}

function LogWeightSheetContent({
  latestScaleKg,
  latestBodyFatPct,
  onClose,
}: {
  latestScaleKg: number | null;
  latestBodyFatPct: number | null;
  onClose: () => void;
}) {
  const st = useSt();
  const [todayKey] = useState(() => toDateKey(new Date()));
  const [weightText, setWeightText] = useState("");
  const [bodyFatText, setBodyFatText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mountedRef = useRef(true);
  const bodyFatInputRef = useRef<ComponentRef<typeof TextInput>>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const handleSave = () => {
    if (busy) return;
    const parsedWeight = parseManualWeightKg(weightText);
    if (!parsedWeight.ok) {
      setError(parsedWeight.error);
      return;
    }
    const parsedBodyFat = parseOptionalManualBodyFatPct(bodyFatText);
    if (!parsedBodyFat.ok) {
      setError(parsedBodyFat.error);
      return;
    }
    setBusy(true);
    setError(null);
    void logManualWeightAndSync(parsedWeight.weightKg, { bodyFatPct: parsedBodyFat.bodyFatPct })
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
          returnKeyType="next"
          submitBehavior="submit"
          onSubmitEditing={() => bodyFatInputRef.current?.focus()}
        />
        <TextField
          label="Body fat (optional)"
          value={bodyFatText}
          onChangeText={(text) => {
            setBodyFatText(text);
            if (error) setError(null);
          }}
          keyboardType="decimal-pad"
          suffix="%"
          placeholder={latestBodyFatPct !== null ? latestBodyFatPct.toFixed(1) : "18.0"}
          inputRef={bodyFatInputRef}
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
