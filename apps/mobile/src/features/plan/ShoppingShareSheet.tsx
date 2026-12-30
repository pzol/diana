import { useMemo, useState } from "react";
import { ScrollView, View } from "react-native";
import {
  maskEmailForDisplay,
  type FriendMember,
  type InviteShoppingMemberResponse,
  type SharedShoppingMember,
} from "@diana/contracts";
import { confirmDestructiveAction } from "@/features/shared/confirmDestructiveAction";
import { formatFriendDisplayName } from "@/features/timeline/friendCopyHelpers";
import { SharedShoppingApiError } from "@/lib/sharedShoppingClient";
import { deliverShareText } from "@/lib/shareText";
import { Badge, Button, Card, Sheet, Text, TextField, themedStyles, layout, radius, space } from "@/ui";
import { filterSuggestedFriendsForShoppingShare } from "./ShoppingShareSheetHelpers";

export type ShoppingShareSheetProps = {
  visible: boolean;
  onClose: () => void;
  isSignedIn: boolean;
  rangeLabel: string;
  remainingCount: number;
  totalCount: number;
  members: readonly SharedShoppingMember[];
  friends: readonly FriendMember[];
  onInviteByEmail: (email: string) => Promise<InviteShoppingMemberResponse>;
  onInviteFriend: (friendOwnerId: string) => Promise<InviteShoppingMemberResponse>;
  onRevokeMember: (shareId: string) => Promise<void>;
  onExportText: (includeChecked: boolean) => Promise<void> | void;
  onRequestSignIn?: () => void;
};

type PendingInviteTarget = { kind: "email"; email: string } | { kind: "friend"; friend: FriendMember };

const SIMPLE_EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

async function shareAppInviteMessage(email: string) {
  const title = "Share shopping list on Diana";
  const message = `Join me on Diana so we can share our live shopping list together! Sign in with ${email} in Diana to accept my invite.`;
  return deliverShareText(message, title);
}

const useSt = themedStyles((c) => ({
  content: {
    padding: space.lg,
    gap: space.lg,
  },
  section: {
    gap: space.sm,
  },
  subsection: {
    gap: space.xs,
  },
  inviteRow: {
    flexDirection: "row",
    alignItems: "flex-end",
    gap: space.sm,
  },
  inviteInputWrap: {
    flex: 1,
    minWidth: 0,
  },
  confirmCard: {
    gap: space.sm,
    borderColor: c.primary,
  },
  noticeBox: {
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    gap: space.xs,
  },
  noticeWarning: {
    backgroundColor: c.warningBg,
    borderColor: c.warning,
  },
  noticeSuccess: {
    backgroundColor: c.successBg,
    borderColor: c.success,
  },
  noticeDanger: {
    backgroundColor: c.dangerBg,
    borderColor: c.danger,
  },
  inlineButtons: {
    flexDirection: "row",
    gap: space.sm,
  },
  memberCard: {
    padding: 0,
    overflow: "hidden",
  },
  memberRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    minHeight: layout.touch + 10,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    gap: space.sm,
  },
  memberRowBorder: {
    borderTopWidth: 1,
    borderTopColor: c.border,
  },
  memberInfo: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  memberNameRow: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: space.xs,
  },
  divider: {
    height: 1,
    backgroundColor: c.border,
  },
  exportButtons: {
    gap: space.sm,
  },
}));

export function ShoppingShareSheet(props: ShoppingShareSheetProps) {
  if (!props.visible) return null;
  return <ShoppingShareSheetContent {...props} />;
}

function ShoppingShareSheetContent({
  visible,
  onClose,
  isSignedIn,
  rangeLabel,
  remainingCount,
  totalCount,
  members,
  friends,
  onInviteByEmail,
  onInviteFriend,
  onRevokeMember,
  onExportText,
  onRequestSignIn,
}: ShoppingShareSheetProps) {
  const st = useSt();

  const [emailInput, setEmailInput] = useState("");
  const [pendingInvite, setPendingInvite] = useState<PendingInviteTarget | null>(null);
  const [inviting, setInviting] = useState(false);
  const [notRegisteredEmail, setNotRegisteredEmail] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ tone: "success" | "danger"; text: string } | null>(null);
  const [revokingShareId, setRevokingShareId] = useState<string | null>(null);

  const suggestedFriends = useMemo(() => filterSuggestedFriendsForShoppingShare(friends, members), [friends, members]);
  const showSuggestedFriends = suggestedFriends.length > 0;

  const handleStartInvite = () => {
    const trimmed = emailInput.trim().toLowerCase();
    setFeedback(null);
    setNotRegisteredEmail(null);
    if (!SIMPLE_EMAIL_PATTERN.test(trimmed)) {
      setFeedback({ tone: "danger", text: "Enter a valid email address." });
      return;
    }
    setPendingInvite({ kind: "email", email: trimmed });
  };

  const handleStartFriendInvite = (friend: FriendMember) => {
    setFeedback(null);
    setNotRegisteredEmail(null);
    setPendingInvite({ kind: "friend", friend });
  };

  const handleConfirmInvite = async () => {
    if (!pendingInvite || inviting) return;
    const target = pendingInvite;
    setInviting(true);
    setFeedback(null);
    setNotRegisteredEmail(null);
    try {
      if (target.kind === "friend") {
        const displayLabel = formatFriendDisplayName(target.friend);
        const res = await onInviteFriend(target.friend.friendOwnerId);
        setPendingInvite(null);
        const resolvedLabel = res.member?.memberName ?? displayLabel;
        if (res.status === "already-shared") {
          setFeedback({
            tone: "success",
            text: `Already shared with ${resolvedLabel}.`,
          });
        } else {
          setFeedback({
            tone: "success",
            text: `Invite sent to ${resolvedLabel}. Waiting for them to accept.`,
          });
        }
        return;
      }

      const emailToInvite = target.email;
      const res = await onInviteByEmail(emailToInvite);
      setPendingInvite(null);
      if (res.status === "not-registered") {
        // Keep typed email in the field so the user can fix a typo or send an OS invite.
        setNotRegisteredEmail(emailToInvite);
      } else if (res.status === "already-shared") {
        setFeedback({
          tone: "success",
          text: `Already shared with ${res.emailMasked ?? maskEmailForDisplay(emailToInvite)}.`,
        });
        setEmailInput("");
      } else {
        setFeedback({
          tone: "success",
          text: `Invite sent to ${res.emailMasked ?? maskEmailForDisplay(emailToInvite)}. Waiting for them to accept.`,
        });
        setEmailInput("");
      }
    } catch (err) {
      setPendingInvite(null);
      const displayLabel =
        target.kind === "friend" ? formatFriendDisplayName(target.friend) : maskEmailForDisplay(target.email);
      if (err instanceof SharedShoppingApiError) {
        if (err.status === 403 && target.kind === "friend") {
          setFeedback({
            tone: "danger",
            text: `You are no longer friends with ${displayLabel}.`,
          });
          return;
        }
        if (err.status === 404 && target.kind === "friend") {
          setFeedback({
            tone: "danger",
            text: `Could not invite ${displayLabel}. Their account is no longer available.`,
          });
          return;
        }
        if (err.status === 429) {
          setFeedback({
            tone: "danger",
            text: err.detail ?? `${displayLabel} recently declined an invite. Please try again later.`,
          });
          return;
        }
      }
      setFeedback({ tone: "danger", text: "Could not send invite right now. Try again." });
    } finally {
      setInviting(false);
    }
  };

  const pendingConfirmLabel = pendingInvite
    ? pendingInvite.kind === "friend"
      ? formatFriendDisplayName(pendingInvite.friend)
      : maskEmailForDisplay(pendingInvite.email)
    : null;

  const handleSendOsInvite = async () => {
    if (!notRegisteredEmail) return;
    try {
      const outcome = await shareAppInviteMessage(notRegisteredEmail);
      if (outcome === "copied") {
        setFeedback({ tone: "success", text: "Invite message copied to clipboard." });
      }
    } catch {
      setFeedback({ tone: "danger", text: "Could not open share sheet." });
    }
  };

  const handleRevoke = (member: SharedShoppingMember) => {
    const isPending = member.status === "pending";
    const displayLabel = member.memberName ?? member.memberEmailMasked;
    confirmDestructiveAction({
      title: isPending ? "Cancel invite?" : "Remove member?",
      message: isPending
        ? `Cancel the pending shopping list invite for ${displayLabel}?`
        : `${displayLabel} will immediately lose access to your live shopping list.`,
      confirmLabel: isPending ? "Cancel invite" : "Remove",
      onConfirm: () => {
        setFeedback(null);
        setRevokingShareId(member.shareId);
        void onRevokeMember(member.shareId)
          .catch(() => {
            setFeedback({
              tone: "danger",
              text: isPending
                ? "Could not cancel invite right now. Try again."
                : "Could not remove member right now. Try again.",
            });
          })
          .finally(() => {
            setRevokingShareId(null);
          });
      },
    });
  };

  return (
    <Sheet visible={visible} onClose={onClose} title="Share shopping list" variant="bottom">
      <ScrollView contentContainerStyle={st.content} keyboardShouldPersistTaps="handled">
        <View style={st.section}>
          <Text variant="smallStrong" color="textMuted">
            PERMANENT LIVE SHARING (ALL WEEKS)
          </Text>

          {!isSignedIn ? (
            <Card tone="muted" style={st.section}>
              <Text variant="small" color="text">
                Permanent live sharing requires signing in with Google or Apple. You can still export this week&apos;s
                list as text below.
              </Text>
              {onRequestSignIn ? (
                <Button title="Sign in" variant="secondary" size="sm" onPress={onRequestSignIn} />
              ) : null}
            </Card>
          ) : (
            <>
              {showSuggestedFriends ? (
                <View style={st.subsection}>
                  <Text variant="caption" color="textMuted">
                    SUGGESTED FRIENDS
                  </Text>
                  <Card style={st.memberCard}>
                    {suggestedFriends.map((friend, idx) => {
                      const displayName = formatFriendDisplayName(friend);
                      const hasName = Boolean(friend.friendName?.trim());
                      const isSelected =
                        pendingInvite?.kind === "friend" && pendingInvite.friend.friendOwnerId === friend.friendOwnerId;
                      return (
                        <View key={friend.friendshipId} style={[st.memberRow, idx > 0 ? st.memberRowBorder : null]}>
                          <View style={st.memberInfo}>
                            <Text variant="bodyStrong" numberOfLines={1}>
                              {displayName}
                            </Text>
                            {hasName ? (
                              <Text variant="caption" color="textMuted" numberOfLines={1}>
                                {friend.friendEmailMasked}
                              </Text>
                            ) : null}
                          </View>
                          <Button
                            title="Invite"
                            variant={isSelected ? "primary" : "secondary"}
                            size="sm"
                            disabled={inviting}
                            onPress={() => handleStartFriendInvite(friend)}
                          />
                        </View>
                      );
                    })}
                  </Card>
                </View>
              ) : null}

              <View style={st.subsection}>
                {showSuggestedFriends ? (
                  <Text variant="caption" color="textMuted">
                    Or invite by email
                  </Text>
                ) : null}
                <View style={st.inviteRow}>
                  <View style={st.inviteInputWrap}>
                    <TextField
                      value={emailInput}
                      onChangeText={(text) => {
                        setEmailInput(text);
                        if (pendingInvite) setPendingInvite(null);
                        if (notRegisteredEmail) setNotRegisteredEmail(null);
                        if (feedback) setFeedback(null);
                      }}
                      placeholder="partner@email.com"
                      keyboardType="email-address"
                      returnKeyType="done"
                      onSubmitEditing={handleStartInvite}
                      clearable
                    />
                  </View>
                  <Button
                    title="Invite"
                    onPress={handleStartInvite}
                    disabled={emailInput.trim().length === 0 || inviting}
                  />
                </View>
              </View>

              {pendingConfirmLabel ? (
                <Card tone="brand" style={st.confirmCard}>
                  <Text variant="smallStrong" color="text">
                    Share every week&apos;s list permanently with {pendingConfirmLabel}? They must accept before seeing
                    your list.
                  </Text>
                  <View style={st.inlineButtons}>
                    <Button
                      title="Cancel"
                      variant="outline"
                      size="sm"
                      disabled={inviting}
                      onPress={() => setPendingInvite(null)}
                      style={{ flex: 1 }}
                    />
                    <Button
                      title="Confirm invite"
                      size="sm"
                      loading={inviting}
                      onPress={() => {
                        void handleConfirmInvite();
                      }}
                      style={{ flex: 1 }}
                    />
                  </View>
                </Card>
              ) : null}

              {notRegisteredEmail ? (
                <View style={[st.noticeBox, st.noticeWarning]}>
                  <Text variant="smallStrong" color="warning">
                    No registered Diana account was found for {maskEmailForDisplay(notRegisteredEmail)}.
                  </Text>
                  <Text variant="caption" color="textMuted">
                    Check the email address above or send them an invite to join Diana.
                  </Text>
                  <Button
                    title="Send invite ↗"
                    variant="secondary"
                    size="sm"
                    onPress={() => {
                      void handleSendOsInvite();
                    }}
                  />
                </View>
              ) : null}

              {feedback ? (
                <View style={[st.noticeBox, feedback.tone === "success" ? st.noticeSuccess : st.noticeDanger]}>
                  <Text variant="smallStrong" color={feedback.tone === "success" ? "success" : "danger"}>
                    {feedback.text}
                  </Text>
                </View>
              ) : null}

              {members.length > 0 ? (
                <Card style={st.memberCard}>
                  {members.map((member, idx) => {
                    const isPending = member.status === "pending";
                    return (
                      <View key={member.shareId} style={[st.memberRow, idx > 0 ? st.memberRowBorder : null]}>
                        <View style={st.memberInfo}>
                          <View style={st.memberNameRow}>
                            <Text variant="bodyStrong" numberOfLines={1}>
                              {member.memberName ?? member.memberEmailMasked}
                            </Text>
                            <Badge label={isPending ? "Pending" : "Active"} tone={isPending ? "warning" : "success"} />
                          </View>
                          {member.memberName ? (
                            <Text variant="caption" color="textMuted" numberOfLines={1}>
                              {member.memberEmailMasked}
                            </Text>
                          ) : null}
                        </View>
                        <Button
                          title={isPending ? "Cancel" : "Remove"}
                          variant="ghost"
                          size="sm"
                          loading={revokingShareId === member.shareId}
                          onPress={() => handleRevoke(member)}
                        />
                      </View>
                    );
                  })}
                </Card>
              ) : null}
            </>
          )}
        </View>

        <View style={st.divider} />

        <View style={st.section}>
          <Text variant="smallStrong" color="textMuted">
            EXPORT AS TEXT ({rangeLabel})
          </Text>
          <View style={st.exportButtons}>
            <Button
              title={`Share remaining items (${remainingCount})`}
              icon="share"
              variant="secondary"
              fullWidth
              disabled={remainingCount === 0}
              onPress={() => {
                void onExportText(false);
              }}
            />
            <Button
              title={`Share full list (${totalCount})`}
              icon="share"
              variant="outline"
              fullWidth
              disabled={totalCount === 0}
              onPress={() => {
                void onExportText(true);
              }}
            />
          </View>
        </View>
      </ScrollView>
    </Sheet>
  );
}
