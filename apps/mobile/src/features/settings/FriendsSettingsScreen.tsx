import { useCallback, useState } from "react";
import { Switch, View } from "react-native";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import {
  maskEmailForDisplay,
  type FriendInvite,
  type FriendMember,
  type RespondFriendInviteAction,
} from "@diana/contracts";
import { confirmDestructiveAction } from "@/features/shared/confirmDestructiveAction";
import { useAuthSession } from "@/lib/auth/authStore";
import { FriendsApiError } from "@/lib/friendsClient";
import { getSyncApiUrl } from "@/lib/runtimeInfo";
import { deliverShareText } from "@/lib/shareText";
import { friendsActions, useFriendsStore } from "@/store/friendsStore";
import { notificationsActions } from "@/store/notificationsStore";
import { Badge, Button, Card, Heading, Text, TextField, layout, radius, space, themedStyles, useColors } from "@/ui";

const SIMPLE_EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function formatRetryAfter(retryAfterSec: number): string {
  if (retryAfterSec < 60) {
    return `${retryAfterSec} ${retryAfterSec === 1 ? "second" : "seconds"}`;
  }
  const minutes = Math.ceil(retryAfterSec / 60);
  if (minutes < 60) {
    return `${minutes} ${minutes === 1 ? "minute" : "minutes"}`;
  }
  const hours = Math.ceil(minutes / 60);
  return `${hours} ${hours === 1 ? "hour" : "hours"}`;
}

function formatInviteError(err: unknown): string {
  if (err instanceof FriendsApiError) {
    if (err.status === 429) {
      if (err.retryAfterSec) {
        return `Too many invites right now. Try again in ${formatRetryAfter(err.retryAfterSec)}.`;
      }
      return err.detail ?? "Too many invites right now. Please try again later.";
    }
    return err.detail ?? "Could not send invite right now. Try again.";
  }
  if (err instanceof Error && err.message.trim()) {
    return err.message.trim();
  }
  return "Could not send invite right now. Check your connection and try again.";
}

async function shareAppInviteMessage(email: string) {
  const title = "Add me as a friend on Diana";
  const message = `Join me on Diana so we can share our food logs and copy meals! Sign in with ${email} in Diana to accept my friend invite.`;
  return deliverShareText(message, title);
}

function isLoopbackUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase();
    return host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]";
  } catch {
    return true;
  }
}

function resolvePublicInviteShareUrl(shareUrl: string, token: string): string {
  const trimmed = shareUrl.trim();
  if (trimmed && !isLoopbackUrl(trimmed)) {
    return trimmed;
  }
  return `${getSyncApiUrl()}/friends/invite/${encodeURIComponent(token)}`;
}

const useSt = themedStyles((c) => ({
  section: {
    gap: space.sm,
  },
  sectionLabel: {
    paddingHorizontal: space.xs,
  },
  card: {
    gap: space.md,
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
  toggleRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.md,
  },
  toggleText: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  shareLinkSection: {
    borderTopWidth: 1,
    borderTopColor: c.border,
    paddingTop: space.md,
    gap: space.xs,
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
  actionWrapRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.sm,
  },
  listCard: {
    padding: 0,
    overflow: "hidden",
  },
  listItem: {
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    gap: space.sm,
  },
  listItemBorder: {
    borderTopWidth: 1,
    borderTopColor: c.border,
  },
  outgoingRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    minHeight: layout.touch + 10,
    paddingHorizontal: space.lg,
    paddingVertical: space.sm,
    gap: space.sm,
  },
  itemInfo: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  nameRow: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: space.xs,
  },
  friendFooter: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
  },
  friendStatusText: {
    flex: 1,
    minWidth: 0,
  },
  emptyCard: {
    gap: space.xs,
  },
}));

export function FriendsSettingsScreen() {
  const st = useSt();
  const c = useColors();
  const auth = useAuthSession();
  const friendsState = useFriendsStore();
  const { acceptedFriend } = useLocalSearchParams<{ acceptedFriend?: string | string[] }>();
  const acceptedFriendName = Array.isArray(acceptedFriend) ? acceptedFriend[0]?.trim() : acceptedFriend?.trim();

  const isSignedIn = Boolean(auth.sessionToken?.trim());

  const [emailInput, setEmailInput] = useState("");
  const [shareMyLogOnInvite, setShareMyLogOnInvite] = useState(true);
  const [pendingConfirmEmail, setPendingConfirmEmail] = useState<string | null>(null);
  const [inviting, setInviting] = useState(false);
  const [creatingInviteLink, setCreatingInviteLink] = useState(false);
  const [notRegisteredEmail, setNotRegisteredEmail] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ tone: "success" | "danger"; text: string } | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [respondingId, setRespondingId] = useState<string | null>(null);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);

  useFocusEffect(
    useCallback(() => {
      if (!isSignedIn) return;
      void friendsActions.refreshFriends();
    }, [isSignedIn]),
  );

  if (!isSignedIn) {
    return (
      <Card style={st.card}>
        <Heading level={3}>Sign in to use Friends</Heading>
        <Text variant="body" color="textMuted">
          Adding friends and sharing read-only food logs requires a signed-in Diana account with cloud sync.
        </Text>
        <Button
          title="Open Account & Server Sync"
          icon="cloud"
          onPress={() => router.push("/settings/sync")}
          fullWidth
        />
      </Card>
    );
  }

  const handleStartInvite = () => {
    const trimmed = emailInput.trim().toLowerCase();
    setFeedback(null);
    setActionError(null);
    setNotRegisteredEmail(null);
    if (!SIMPLE_EMAIL_PATTERN.test(trimmed)) {
      setFeedback({ tone: "danger", text: "Enter a valid email address." });
      return;
    }
    setPendingConfirmEmail(trimmed);
  };

  const handleConfirmInvite = async () => {
    if (!pendingConfirmEmail || inviting) return;
    const emailToInvite = pendingConfirmEmail;
    setInviting(true);
    setFeedback(null);
    setActionError(null);
    setNotRegisteredEmail(null);
    try {
      const res = await friendsActions.inviteFriend(emailToInvite, shareMyLogOnInvite);
      setPendingConfirmEmail(null);
      const masked = res.emailMasked ?? maskEmailForDisplay(emailToInvite);
      switch (res.status) {
        case "invited":
          setFeedback({
            tone: "success",
            text: `Invite sent to ${masked}. Waiting for them to accept.`,
          });
          setEmailInput("");
          break;
        case "accepted":
          setFeedback({
            tone: "success",
            text: `You're now friends with ${res.friend?.friendName ?? masked}!`,
          });
          setEmailInput("");
          break;
        case "already-friends":
          setFeedback({
            tone: "success",
            text: `Already friends with ${res.friend?.friendName ?? masked}.`,
          });
          setEmailInput("");
          break;
        case "already-invited":
          setFeedback({
            tone: "success",
            text: `Invite already pending for ${masked}.`,
          });
          setEmailInput("");
          break;
        case "not-registered":
          // Keep typed email in the field so the user can fix a typo or send an OS invite.
          setNotRegisteredEmail(emailToInvite);
          break;
      }
    } catch (err) {
      setPendingConfirmEmail(null);
      setFeedback({ tone: "danger", text: formatInviteError(err) });
    } finally {
      setInviting(false);
    }
  };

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

  const handleShareInviteLink = async () => {
    if (creatingInviteLink) return;
    setCreatingInviteLink(true);
    setFeedback(null);
    setActionError(null);
    try {
      const res = await friendsActions.createInviteLink(shareMyLogOnInvite);
      const publicShareUrl = resolvePublicInviteShareUrl(res.shareUrl, res.token);
      const message = `Add me as a friend on Diana so we can share food logs and copy meals:\n${publicShareUrl}`;
      try {
        const outcome = await deliverShareText(message, "Join me on Diana");
        if (outcome === "copied") {
          setFeedback({ tone: "success", text: "Invite link copied to clipboard." });
        } else if (outcome === "unavailable") {
          setFeedback({ tone: "danger", text: "Could not open share sheet on this device." });
        }
      } catch {
        setFeedback({ tone: "danger", text: "Could not open share sheet." });
      }
    } catch (err) {
      setFeedback({ tone: "danger", text: formatInviteError(err) });
    } finally {
      setCreatingInviteLink(false);
    }
  };

  const handleRespondToInvite = async (
    invite: FriendInvite,
    action: RespondFriendInviteAction,
    shareMyLog: boolean,
  ) => {
    if (respondingId) return;
    setActionError(null);
    setRespondingId(invite.friendshipId);
    try {
      await friendsActions.respondToInvite(invite.friendshipId, action, shareMyLog);
      void notificationsActions.refresh({ force: true });
    } catch (err) {
      setActionError(
        err instanceof FriendsApiError
          ? (err.detail ?? err.message)
          : "Could not update friend invite right now. Try again.",
      );
    } finally {
      setRespondingId(null);
    }
  };

  const handleCancelOutgoingInvite = (invite: FriendInvite) => {
    confirmDestructiveAction({
      title: "Cancel invite?",
      message: `Cancel the pending friend invite for ${invite.otherEmailMasked}?`,
      confirmLabel: "Cancel invite",
      onConfirm: () => {
        setActionError(null);
        setRemovingId(invite.friendshipId);
        void friendsActions
          .removeFriend(invite.friendshipId)
          .catch((err: unknown) => {
            setActionError(
              err instanceof FriendsApiError
                ? (err.detail ?? err.message)
                : "Could not cancel invite right now. Try again.",
            );
          })
          .finally(() => {
            setRemovingId(null);
          });
      },
    });
  };

  const handleToggleShareMyLog = async (friend: FriendMember, nextValue: boolean) => {
    setActionError(null);
    setTogglingId(friend.friendshipId);
    try {
      await friendsActions.toggleShareMyLog(friend.friendshipId, nextValue);
    } catch (err) {
      setActionError(
        err instanceof FriendsApiError
          ? (err.detail ?? err.message)
          : "Could not update food log sharing right now. Try again.",
      );
    } finally {
      setTogglingId(null);
    }
  };

  const handleRemoveFriend = (friend: FriendMember) => {
    const displayLabel = friend.friendName ?? friend.friendEmailMasked;
    confirmDestructiveAction({
      title: "Remove friend?",
      message: `${displayLabel} will immediately lose access to your food log, and you will no longer see theirs.`,
      confirmLabel: "Remove",
      onConfirm: () => {
        setActionError(null);
        setRemovingId(friend.friendshipId);
        void friendsActions
          .removeFriend(friend.friendshipId)
          .catch((err: unknown) => {
            setActionError(
              err instanceof FriendsApiError
                ? (err.detail ?? err.message)
                : "Could not remove friend right now. Try again.",
            );
          })
          .finally(() => {
            setRemovingId(null);
          });
      },
    });
  };

  const { friends, incomingInvites, outgoingInvites, loading, error } = friendsState;

  return (
    <>
      {acceptedFriendName ? (
        <View style={[st.noticeBox, st.noticeSuccess]}>
          <Text variant="smallStrong" color="success">
            {`You're now friends with ${acceptedFriendName}!`}
          </Text>
        </View>
      ) : null}

      {error ? (
        <View style={[st.noticeBox, st.noticeDanger]}>
          <Text variant="smallStrong" color="danger">
            {error}
          </Text>
          <Button
            title="Retry"
            variant="outline"
            size="sm"
            loading={loading}
            onPress={() => {
              void friendsActions.refreshFriends();
            }}
          />
        </View>
      ) : null}

      {actionError ? (
        <View style={[st.noticeBox, st.noticeDanger]}>
          <Text variant="smallStrong" color="danger">
            {actionError}
          </Text>
        </View>
      ) : null}

      {/* Add a friend */}
      <View style={st.section}>
        <Text variant="caption" color="textMuted" style={st.sectionLabel}>
          ADD A FRIEND
        </Text>
        <Card style={st.card}>
          <View style={st.inviteRow}>
            <View style={st.inviteInputWrap}>
              <TextField
                value={emailInput}
                onChangeText={(text) => {
                  setEmailInput(text);
                  if (pendingConfirmEmail) setPendingConfirmEmail(null);
                  if (notRegisteredEmail) setNotRegisteredEmail(null);
                  if (feedback) setFeedback(null);
                }}
                placeholder="friend@example.com"
                keyboardType="email-address"
                autoCapitalize="none"
                autoCorrect={false}
                returnKeyType="done"
                onSubmitEditing={handleStartInvite}
                clearable
              />
            </View>
            <Button title="Add" onPress={handleStartInvite} disabled={emailInput.trim().length === 0 || inviting} />
          </View>

          <View style={st.toggleRow}>
            <View style={st.toggleText}>
              <Text variant="bodyStrong">Allow this friend to see my food log</Text>
              <Text variant="caption" color="textMuted">
                Read-only access to your daily meals once they accept. You can change this anytime.
              </Text>
            </View>
            <Switch
              value={shareMyLogOnInvite}
              onValueChange={setShareMyLogOnInvite}
              trackColor={{ false: c.borderStrong, true: c.primary }}
              accessibilityLabel="Allow this friend to see my food log"
            />
          </View>

          <View style={st.shareLinkSection}>
            <Button
              title="Share friend invite link"
              variant="secondary"
              icon="share"
              loading={creatingInviteLink}
              disabled={inviting || creatingInviteLink}
              fullWidth
              onPress={() => {
                void handleShareInviteLink();
              }}
            />
            <Text variant="caption" color="textMuted">
              Creates a single-use link (expires in 7 days) to send via WhatsApp, Messages, or any app.
            </Text>
          </View>

          {pendingConfirmEmail ? (
            <Card tone="brand" style={st.confirmCard}>
              <Text variant="smallStrong" color="text">
                Send friend invite to {maskEmailForDisplay(pendingConfirmEmail)}?
              </Text>
              <Text variant="caption" color="textMuted">
                {shareMyLogOnInvite
                  ? "They will be able to view your food log read-only once they accept."
                  : "View-only invite: they won't see your food log unless you turn sharing on later."}
              </Text>
              <View style={st.inlineButtons}>
                <Button
                  title="Cancel"
                  variant="outline"
                  size="sm"
                  disabled={inviting}
                  onPress={() => setPendingConfirmEmail(null)}
                  style={{ flex: 1 }}
                />
                <Button
                  title="Send invite"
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
                No Diana account found for {maskEmailForDisplay(notRegisteredEmail)}.
              </Text>
              <Text variant="caption" color="textMuted">
                Check the email address above or send them an invite to install and sign in to Diana.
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
        </Card>
      </View>

      {/* Incoming pending invites */}
      {incomingInvites.length > 0 ? (
        <View style={st.section}>
          <Text variant="caption" color="textMuted" style={st.sectionLabel}>
            {`PENDING INVITES (${incomingInvites.length})`}
          </Text>
          <Card style={st.listCard}>
            {incomingInvites.map((invite, idx) => {
              const busy = respondingId === invite.friendshipId;
              return (
                <View key={invite.friendshipId} style={[st.listItem, idx > 0 ? st.listItemBorder : null]}>
                  <View style={st.itemInfo}>
                    <View style={st.nameRow}>
                      <Text variant="bodyStrong" numberOfLines={1}>
                        {invite.otherName ?? invite.otherEmailMasked}
                      </Text>
                      <Badge label="Invite" tone="primary" />
                    </View>
                    {invite.otherName ? (
                      <Text variant="caption" color="textMuted" numberOfLines={1}>
                        {invite.otherEmailMasked}
                      </Text>
                    ) : null}
                    <Text variant="small" color="textMuted">
                      {invite.requesterSharesLog
                        ? "Shares their food log with you"
                        : "Doesn't share their food log yet"}
                    </Text>
                  </View>
                  <View style={st.actionWrapRow}>
                    <Button
                      title="Accept & share my log"
                      variant="primary"
                      size="sm"
                      loading={busy}
                      disabled={respondingId !== null && !busy}
                      onPress={() => {
                        void handleRespondToInvite(invite, "accept", true);
                      }}
                    />
                    <Button
                      title="Accept (view only)"
                      variant="secondary"
                      size="sm"
                      disabled={respondingId !== null}
                      onPress={() => {
                        void handleRespondToInvite(invite, "accept", false);
                      }}
                    />
                    <Button
                      title="Decline"
                      variant="danger"
                      size="sm"
                      disabled={respondingId !== null}
                      onPress={() => {
                        void handleRespondToInvite(invite, "decline", false);
                      }}
                    />
                  </View>
                </View>
              );
            })}
          </Card>
        </View>
      ) : null}

      {/* Outgoing pending invites */}
      {outgoingInvites.length > 0 ? (
        <View style={st.section}>
          <Text variant="caption" color="textMuted" style={st.sectionLabel}>
            {`SENT INVITES (${outgoingInvites.length})`}
          </Text>
          <Card style={st.listCard}>
            {outgoingInvites.map((invite, idx) => (
              <View key={invite.friendshipId} style={[st.outgoingRow, idx > 0 ? st.listItemBorder : null]}>
                <View style={st.itemInfo}>
                  <View style={st.nameRow}>
                    <Text variant="bodyStrong" numberOfLines={1}>
                      {invite.otherEmailMasked}
                    </Text>
                    <Badge label="Pending" tone="warning" />
                  </View>
                  <Text variant="caption" color="textMuted">
                    Pending acceptance
                  </Text>
                </View>
                <Button
                  title="Cancel"
                  variant="ghost"
                  size="sm"
                  loading={removingId === invite.friendshipId}
                  onPress={() => handleCancelOutgoingInvite(invite)}
                />
              </View>
            ))}
          </Card>
        </View>
      ) : null}

      {/* Active friends */}
      <View style={st.section}>
        <Text variant="caption" color="textMuted" style={st.sectionLabel}>
          {friends.length > 0 ? `FRIENDS (${friends.length})` : "FRIENDS"}
        </Text>
        {friends.length === 0 ? (
          <Card tone="muted" style={st.emptyCard}>
            <Text variant="bodyStrong">No friends yet</Text>
            <Text variant="small" color="textMuted">
              Invite a partner, family member, or training buddy above to browse each other&apos;s food logs read-only
              and copy meals in one tap.
            </Text>
          </Card>
        ) : (
          <Card style={st.listCard}>
            {friends.map((friend, idx) => (
              <View key={friend.friendshipId} style={[st.listItem, idx > 0 ? st.listItemBorder : null]}>
                <View style={st.itemInfo}>
                  <Text variant="bodyStrong" numberOfLines={1}>
                    {friend.friendName ?? friend.friendEmailMasked}
                  </Text>
                  {friend.friendName ? (
                    <Text variant="caption" color="textMuted" numberOfLines={1}>
                      {friend.friendEmailMasked}
                    </Text>
                  ) : null}
                </View>

                <View style={st.toggleRow}>
                  <Text variant="smallStrong" color="text" style={st.toggleText}>
                    Can see my food log
                  </Text>
                  <Switch
                    value={friend.canViewMyLog}
                    disabled={togglingId === friend.friendshipId}
                    onValueChange={(next) => {
                      void handleToggleShareMyLog(friend, next);
                    }}
                    trackColor={{ false: c.borderStrong, true: c.primary }}
                    accessibilityLabel={`Allow ${friend.friendName ?? friend.friendEmailMasked} to see my food log`}
                  />
                </View>

                <View style={st.friendFooter}>
                  <Text variant="caption" color="textMuted" style={st.friendStatusText}>
                    {friend.canViewTheirLog ? "Shares their food log with you" : "Doesn't share their food log"}
                  </Text>
                  <Button
                    title="Remove"
                    variant="ghost"
                    size="sm"
                    loading={removingId === friend.friendshipId}
                    onPress={() => handleRemoveFriend(friend)}
                  />
                </View>
              </View>
            ))}
          </Card>
        )}
      </View>
    </>
  );
}
