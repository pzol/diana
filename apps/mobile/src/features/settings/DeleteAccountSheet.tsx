import { useEffect, useRef, useState } from "react";
import { ScrollView, View } from "react-native";
import type { AuthUser } from "@diana/contracts";
import { deleteAccount, eraseLocalDeviceDataAfterAccountDeletion, getAuthDisplayLabel } from "@/lib/auth/authStore";
import { AccountLocalWipeError, DeleteAccountAmbiguousError } from "@/lib/auth/deleteAccountCore";
import { Button, Sheet, Text, TextField, themedStyles, radius, space } from "@/ui";

const DELETE_CONFIRMATION_WORD = "DELETE";

const DELETED_ITEMS = [
  "Your Diana account & sign-in binding",
  "All cloud-synced food, weight & goal data",
  "All active sessions & MCP OAuth tokens",
  "All local logs & data on this device",
] as const;

const useSt = themedStyles((c) => ({
  body: {
    padding: space.lg,
    gap: space.md,
  },
  identityBox: {
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.md,
    backgroundColor: c.surfaceMuted,
    borderWidth: 1,
    borderColor: c.border,
    gap: 2,
  },
  warningBox: {
    paddingHorizontal: space.md,
    paddingVertical: space.md,
    borderRadius: radius.md,
    backgroundColor: c.dangerBg,
    borderWidth: 1,
    borderColor: c.danger,
    gap: space.xs,
  },
  bulletList: {
    gap: space.xs,
    marginTop: space.xs,
  },
  bulletRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: space.sm,
  },
  bulletText: {
    flex: 1,
  },
  errorBox: {
    borderRadius: radius.sm,
    paddingHorizontal: space.sm,
    paddingVertical: space.xs,
    backgroundColor: c.dangerBg,
    borderWidth: 1,
    borderColor: c.danger,
  },
  footerActions: {
    gap: space.sm,
  },
  ambiguousActions: {
    flexDirection: "row",
    gap: space.sm,
  },
}));

export function DeleteAccountSheet({
  visible,
  user,
  onClose,
  onDeleted,
}: {
  visible: boolean;
  user: AuthUser | null;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const st = useSt();
  const [confirmationText, setConfirmationText] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [canEraseLocal, setCanEraseLocal] = useState(false);
  const mountedRef = useRef(true);
  const deletingRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const [prevVisible, setPrevVisible] = useState(visible);
  if (visible !== prevVisible) {
    setPrevVisible(visible);
    setConfirmationText("");
    setError(null);
    setCanEraseLocal(false);
  }

  const canConfirm = confirmationText.trim() === DELETE_CONFIRMATION_WORD && !deleting;
  const secondaryIdentityLine = user ? (user.email ?? (user.name ? undefined : getAuthDisplayLabel(user))) : undefined;

  const handleClose = () => {
    if (deleting) return;
    onClose();
  };

  const handleDelete = async () => {
    if (deletingRef.current || confirmationText.trim() !== DELETE_CONFIRMATION_WORD) return;
    deletingRef.current = true;
    setDeleting(true);
    setError(null);
    setCanEraseLocal(false);
    try {
      await deleteAccount();
      if (!mountedRef.current) return;
      deletingRef.current = false;
      setDeleting(false);
      onDeleted();
    } catch (err: unknown) {
      if (!mountedRef.current) return;
      deletingRef.current = false;
      setDeleting(false);
      setCanEraseLocal(err instanceof DeleteAccountAmbiguousError || err instanceof AccountLocalWipeError);
      setError(err instanceof Error ? err.message : "Failed to delete account. Please try again.");
    }
  };

  const handleEraseLocal = async () => {
    if (deletingRef.current) return;
    deletingRef.current = true;
    setDeleting(true);
    setError(null);
    try {
      await eraseLocalDeviceDataAfterAccountDeletion();
      if (!mountedRef.current) return;
      deletingRef.current = false;
      setDeleting(false);
      setCanEraseLocal(false);
      onDeleted();
    } catch (err: unknown) {
      if (!mountedRef.current) return;
      deletingRef.current = false;
      setDeleting(false);
      setError(err instanceof Error ? err.message : "Failed to erase local device data. Please try again.");
    }
  };

  return (
    <Sheet
      visible={visible}
      title="Delete Account"
      subtitle="This action is permanent and cannot be undone."
      dismissible={!deleting}
      onClose={handleClose}
      footer={
        <View style={st.footerActions}>
          {canEraseLocal ? (
            <View style={st.ambiguousActions}>
              <Button
                title="Erase This Device"
                variant="danger"
                icon="trash"
                loading={deleting}
                disabled={deleting}
                style={{ flex: 1 }}
                onPress={() => void handleEraseLocal()}
              />
              <Button title="Cancel" variant="ghost" disabled={deleting} style={{ flex: 1 }} onPress={handleClose} />
            </View>
          ) : (
            <>
              <Button
                title="Permanently Delete Account"
                variant="danger"
                icon="trash"
                fullWidth
                loading={deleting}
                disabled={!canConfirm}
                onPress={() => void handleDelete()}
              />
              <Button title="Cancel" variant="ghost" fullWidth disabled={deleting} onPress={handleClose} />
            </>
          )}
        </View>
      }
    >
      <ScrollView contentContainerStyle={st.body} keyboardShouldPersistTaps="handled">
        {user ? (
          <View style={st.identityBox}>
            <Text variant="caption" color="textMuted">
              SIGNED IN AS
            </Text>
            {user.name ? (
              <Text variant="bodyStrong" numberOfLines={1}>
                {user.name}
              </Text>
            ) : null}
            {secondaryIdentityLine ? (
              <Text variant="small" color="textMuted" numberOfLines={1}>
                {secondaryIdentityLine}
              </Text>
            ) : null}
          </View>
        ) : null}

        <View style={st.warningBox}>
          <Text variant="smallStrong" color="danger">
            Permanently deletes:
          </Text>
          <View style={st.bulletList}>
            {DELETED_ITEMS.map((item) => (
              <View key={item} style={st.bulletRow}>
                <Text variant="small" color="danger">
                  •
                </Text>
                <Text variant="small" color="textBody" style={st.bulletText}>
                  {item}
                </Text>
              </View>
            ))}
          </View>
        </View>

        <TextField
          label={`Type ${DELETE_CONFIRMATION_WORD} to confirm`}
          value={confirmationText}
          onChangeText={setConfirmationText}
          placeholder={DELETE_CONFIRMATION_WORD}
          returnKeyType="done"
          onSubmitEditing={() => {
            if (canConfirm) {
              void handleDelete();
            }
          }}
        />

        {error ? (
          <View style={st.errorBox}>
            <Text variant="caption" color="danger">
              {error}
            </Text>
          </View>
        ) : null}
      </ScrollView>
    </Sheet>
  );
}
