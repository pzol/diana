import { IconButton, Text, themedStyles } from "@/ui";

const useSt = themedStyles((c) => ({
  listeningBtn: {
    backgroundColor: c.danger,
  },
}));

export type DictationButtonProps = {
  isListening: boolean;
  idleLabel: string;
  onPress: () => void;
  disabled?: boolean;
};

export function DictationButton({ isListening, idleLabel, onPress, disabled }: DictationButtonProps) {
  const st = useSt();

  return (
    <IconButton
      icon={isListening ? "stop" : "microphone"}
      label={isListening ? "Stop dictation" : idleLabel}
      variant="surface"
      size={20}
      color={isListening ? "onPrimary" : "primary"}
      disabled={disabled}
      style={isListening ? st.listeningBtn : undefined}
      onPress={onPress}
    />
  );
}

export type DictationStatusLineProps = {
  isListening: boolean;
  listeningLabel?: string;
  error: string | null;
};

export function DictationStatusLine({ isListening, listeningLabel, error }: DictationStatusLineProps) {
  if (!isListening && !error) {
    return null;
  }

  return (
    <Text variant="caption" color="danger">
      {isListening ? (listeningLabel ?? "Listening…") : error}
    </Text>
  );
}
