import { useMemo, useState } from "react";
import { ScrollView, View } from "react-native";
import type { FriendMember } from "@diana/contracts";
import { formatFriendDisplayName } from "@/features/timeline/friendCopyHelpers";
import { MealShareApiError, sendMealToFriend, shareMealBundle } from "@/lib/mealShare";
import type { FrequentMealBundle } from "@/store/foodLogEngine";
import { friendsActions } from "@/store/friendsStore";
import { Button, Card, Sheet, Text, layout, radius, space, themedStyles } from "@/ui";
import { formatShareMealSummary, sortFriendsForMealShare } from "./shareMealSheetHelpers";

export type ShareMealSheetProps = {
  visible: boolean;
  bundle: FrequentMealBundle | null;
  friends: readonly FriendMember[];
  onClose: () => void;
};

const useSt = themedStyles((c) => ({
  content: {
    padding: space.lg,
    gap: space.lg,
  },
  section: {
    gap: space.sm,
  },
  friendCard: {
    padding: 0,
    overflow: "hidden",
  },
  friendRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    minHeight: layout.touch + 10,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    gap: space.sm,
  },
  friendRowBorder: {
    borderTopWidth: 1,
    borderTopColor: c.border,
  },
  friendInfo: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  sentIndicator: {
    paddingHorizontal: space.sm,
    paddingVertical: space.xs,
    borderRadius: radius.sm,
    backgroundColor: c.surfaceMuted,
  },
  errorBox: {
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    backgroundColor: c.dangerBg,
    borderColor: c.danger,
  },
}));

export function ShareMealSheet(props: ShareMealSheetProps) {
  if (!props.visible || !props.bundle) return null;
  return <ShareMealSheetContent key={props.bundle.id} {...props} bundle={props.bundle} />;
}

function ShareMealSheetContent({
  visible,
  bundle,
  friends,
  onClose,
}: Omit<ShareMealSheetProps, "bundle"> & { bundle: FrequentMealBundle }) {
  const st = useSt();
  const [sendingFriendId, setSendingFriendId] = useState<string | null>(null);
  const [sentFriendIds, setSentFriendIds] = useState<Set<string>>(() => new Set());
  const [sharingLink, setSharingLink] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const sortedFriends = useMemo(() => sortFriendsForMealShare(friends), [friends]);
  const summaryText = useMemo(() => formatShareMealSummary(bundle), [bundle]);
  const isBusy = sendingFriendId !== null || sharingLink;

  const handleSendToFriend = async (friendOwnerId: string) => {
    if (isBusy || sentFriendIds.has(friendOwnerId)) return;
    setSendingFriendId(friendOwnerId);
    setErrorMessage(null);
    try {
      await sendMealToFriend(bundle, friendOwnerId);
      setSentFriendIds((prev) => {
        const next = new Set(prev);
        next.add(friendOwnerId);
        return next;
      });
    } catch (err) {
      if (err instanceof MealShareApiError && (err.status === 403 || err.status === 404)) {
        void friendsActions.refreshFriends();
      }
      setErrorMessage(err instanceof MealShareApiError ? err.message : "Could not send meal. Please try again.");
    } finally {
      setSendingFriendId(null);
    }
  };

  const handleShareLink = async () => {
    if (isBusy) return;
    setSharingLink(true);
    setErrorMessage(null);
    try {
      await shareMealBundle(bundle);
      onClose();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Could not share meal link right now.");
    } finally {
      setSharingLink(false);
    }
  };

  return (
    <Sheet visible={visible} onClose={onClose} title="Share meal" variant="bottom">
      <ScrollView contentContainerStyle={st.content} keyboardShouldPersistTaps="handled">
        <Text variant="small" color="textMuted">
          {summaryText}
        </Text>

        <View style={st.section}>
          <Text variant="smallStrong" color="textMuted">
            SEND TO A FRIEND
          </Text>

          {sortedFriends.length > 0 ? (
            <Card style={st.friendCard}>
              {sortedFriends.map((friend, idx) => {
                const displayName = formatFriendDisplayName(friend);
                const hasName = Boolean(friend.friendName?.trim());
                const isSent = sentFriendIds.has(friend.friendOwnerId);
                const isSendingThis = sendingFriendId === friend.friendOwnerId;

                return (
                  <View key={friend.friendshipId} style={[st.friendRow, idx > 0 ? st.friendRowBorder : null]}>
                    <View style={st.friendInfo}>
                      <Text variant="bodyStrong" numberOfLines={1}>
                        {displayName}
                      </Text>
                      {hasName ? (
                        <Text variant="caption" color="textMuted" numberOfLines={1}>
                          {friend.friendEmailMasked}
                        </Text>
                      ) : null}
                    </View>
                    {isSent ? (
                      <View style={st.sentIndicator} accessibilityLabel={`Sent to ${displayName}`}>
                        <Text variant="smallStrong" color="textMuted">
                          ✓ Sent
                        </Text>
                      </View>
                    ) : (
                      <Button
                        title="Send"
                        variant="secondary"
                        size="sm"
                        loading={isSendingThis}
                        disabled={isBusy}
                        onPress={() => {
                          void handleSendToFriend(friend.friendOwnerId);
                        }}
                      />
                    )}
                  </View>
                );
              })}
            </Card>
          ) : (
            <Card tone="muted">
              <Text variant="small" color="textMuted">
                No active Diana friends available right now.
              </Text>
            </Card>
          )}
        </View>

        {errorMessage ? (
          <View style={st.errorBox}>
            <Text variant="smallStrong" color="danger">
              {errorMessage}
            </Text>
          </View>
        ) : null}

        <Button
          title="Share link via..."
          icon="share"
          variant="outline"
          fullWidth
          loading={sharingLink}
          disabled={isBusy}
          onPress={() => {
            void handleShareLink();
          }}
        />
      </ScrollView>
    </Sheet>
  );
}
