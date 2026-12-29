import { useState } from "react";
import { View } from "react-native";
import {
  AI_CREDIT_REQUEST_MAX_NOTE_LENGTH,
  AI_CREDIT_REQUEST_PRESET_AMOUNTS,
  type AiCreditRequestAmount,
  type AiPendingCreditRequest,
} from "@diana/contracts";
import { AiFoodClientError, requestAiCredits } from "@/lib/aiFoodClient";
import { getSyncApiUrl } from "@/lib/runtimeInfo";
import { Badge, Button, Card, Icon, Tappable, Text, TextField, radius, space, themedStyles } from "@/ui";

export type AiCreditsRequestCardProps = {
  ownerId: string;
  sessionToken: string;
  creditsRemaining: number | null;
  pendingRequest: AiPendingCreditRequest | null;
  compact?: boolean;
};

function formatRequestTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso.slice(0, 16).replace("T", " ");
  }
  try {
    return date.toLocaleString(undefined, {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return iso.slice(0, 16).replace("T", " ");
  }
}

const useSt = themedStyles((c) => ({
  card: {
    gap: space.md,
  },
  cardCompact: {
    padding: space.md,
    gap: space.sm,
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
    flexWrap: "wrap",
  },
  titleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
    flexShrink: 1,
  },
  presetRow: {
    flexDirection: "row",
    gap: space.sm,
  },
  presetPill: {
    flex: 1,
    minHeight: 40,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: c.borderStrong,
    backgroundColor: c.surface,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: space.md,
    paddingVertical: space.xs,
  },
  presetPillActive: {
    borderColor: c.primary,
    backgroundColor: c.primarySoft,
  },
  noteBox: {
    borderRadius: radius.md,
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.border,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
  },
}));

export function AiCreditsRequestCard({
  ownerId,
  sessionToken,
  creditsRemaining,
  pendingRequest,
  compact = false,
}: AiCreditsRequestCardProps) {
  const st = useSt();
  const [selectedAmount, setSelectedAmount] = useState<AiCreditRequestAmount>(100);
  const [note, setNote] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  if (pendingRequest) {
    return (
      <Card tone="brand" style={[st.card, compact ? st.cardCompact : null]}>
        <View style={st.headerRow}>
          <View style={st.titleRow}>
            <Icon name="checkCircle" size={18} color="success" />
            <Text variant={compact ? "bodyStrong" : "h3"} tabular>
              Request sent (+{pendingRequest.requestedAmount} credits)
            </Text>
          </View>
          <Badge label="Pending approval" tone="success" />
        </View>

        <Text variant="caption" color="textMuted" tabular>
          Requested {formatRequestTimestamp(pendingRequest.createdAt)}
        </Text>

        {pendingRequest.note ? (
          <View style={st.noteBox}>
            <Text variant="small" color="textBody">
              Note: {pendingRequest.note}
            </Text>
          </View>
        ) : null}

        <Text variant="small" color="textMuted">
          Your request is in the queue. Refresh or reopen once approved to see your updated balance.
        </Text>
      </Card>
    );
  }

  const resolvedDescription =
    creditsRemaining === 0
      ? "Choose how many credits you need and send a top-up request."
      : "Request additional AI credits anytime. Once approved, they are added to your balance.";

  const handleSubmit = async () => {
    if (submitting) return;
    setSubmitting(true);
    setErrorMessage(null);
    try {
      const trimmedNote = note.trim();
      await requestAiCredits({
        ownerId,
        sessionToken,
        baseUrl: getSyncApiUrl(),
        requestedAmount: selectedAmount,
        ...(trimmedNote ? { note: trimmedNote } : {}),
      });
    } catch (err) {
      setErrorMessage(
        err instanceof AiFoodClientError
          ? err.message
          : "Could not send credit request right now. Please check your connection and try again.",
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Card style={[st.card, compact ? st.cardCompact : null]}>
      <View style={st.headerRow}>
        <View style={st.titleRow}>
          <Icon name="sparkle" size={18} color="primary" />
          <Text variant={compact ? "bodyStrong" : "h3"}>Need more AI credits?</Text>
        </View>
      </View>

      <Text variant="small" color="textMuted">
        {resolvedDescription}
      </Text>

      <View style={st.presetRow}>
        {AI_CREDIT_REQUEST_PRESET_AMOUNTS.map((amount) => {
          const active = selectedAmount === amount;
          return (
            <Tappable
              key={amount}
              label={`Request ${amount} credits`}
              selected={active}
              disabled={submitting}
              onPress={() => setSelectedAmount(amount)}
              style={[st.presetPill, active ? st.presetPillActive : null]}
            >
              <Text variant="smallStrong" color={active ? "primary" : "text"} tabular>
                +{amount}
              </Text>
            </Tappable>
          );
        })}
      </View>

      <TextField
        label={compact ? undefined : "Optional note"}
        accessibilityLabel="Optional note for AI credit request"
        value={note}
        onChangeText={(next) => setNote(next.slice(0, AI_CREDIT_REQUEST_MAX_NOTE_LENGTH))}
        placeholder="Optional note (e.g. logging meals daily)"
        clearable
        returnKeyType="done"
      />

      {errorMessage ? (
        <Text variant="small" color="danger">
          {errorMessage}
        </Text>
      ) : null}

      <Button
        title={submitting ? "Sending request..." : `Request +${selectedAmount} Credits`}
        icon="sparkle"
        variant="primary"
        fullWidth
        disabled={submitting}
        onPress={() => void handleSubmit()}
      />
    </Card>
  );
}
