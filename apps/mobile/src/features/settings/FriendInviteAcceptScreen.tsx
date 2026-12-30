import { useCallback, useRef, useState } from "react";
import { ActivityIndicator, ScrollView, View } from "react-native";
import { router, useFocusEffect } from "expo-router";
import type { GetFriendInviteLinkResponse } from "@diana/contracts";
import { useAuthSession } from "@/lib/auth/authStore";
import { FriendsApiError, getFriendInviteLink } from "@/lib/friendsClient";
import { getSyncApiUrl } from "@/lib/runtimeInfo";
import { friendsActions } from "@/store/friendsStore";
import {
  Badge,
  Button,
  Card,
  Heading,
  Icon,
  IconButton,
  Screen,
  Text,
  radius,
  space,
  themedStyles,
  useColors,
} from "@/ui";

const useSt = themedStyles((c) => ({
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: space.lg,
    paddingTop: space.sm,
    paddingBottom: space.xs,
    gap: space.sm,
  },
  content: {
    paddingHorizontal: space.lg,
    paddingTop: space.sm,
    paddingBottom: space.xxxl,
    gap: space.md,
  },
  centerCard: {
    alignItems: "center",
    gap: space.md,
    paddingVertical: space.xl,
  },
  card: {
    gap: space.md,
  },
  inviterHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
  },
  inviterIconWrap: {
    width: 44,
    height: 44,
    borderRadius: radius.pill,
    backgroundColor: c.primarySoft,
    alignItems: "center",
    justifyContent: "center",
  },
  inviterText: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  detailRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.md,
    backgroundColor: c.surfaceMuted,
  },
  detailText: {
    flex: 1,
    minWidth: 0,
  },
  noticeBox: {
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    gap: space.xs,
  },
  noticeDanger: {
    backgroundColor: c.dangerBg,
    borderColor: c.danger,
  },
  noticeSuccess: {
    backgroundColor: c.successBg,
    borderColor: c.success,
  },
  actions: {
    gap: space.sm,
    width: "100%",
  },
}));

function formatAcceptError(err: unknown): string {
  if (err instanceof FriendsApiError) {
    if (err.status === 400) {
      return err.detail ?? "You cannot accept your own friend invite link.";
    }
    if (err.status === 410) {
      return err.detail ?? "This invite link has expired or has already been used.";
    }
    if (err.status === 429) {
      return err.detail ?? "Too many requests right now. Please try again shortly.";
    }
    return err.detail ?? err.message;
  }
  if (err instanceof Error && err.message.trim()) {
    return err.message.trim();
  }
  return "Could not accept invite right now. Check your connection and try again.";
}

export function FriendInviteAcceptScreen({ token }: { token: string }) {
  const st = useSt();
  const c = useColors();
  const auth = useAuthSession();

  const trimmedToken = token.trim();
  const isSignedIn = Boolean(auth.sessionToken?.trim());

  const [loading, setLoading] = useState(Boolean(trimmedToken));
  const [invite, setInvite] = useState<GetFriendInviteLinkResponse | null>(null);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(!trimmedToken);
  const loadSeqRef = useRef(0);

  const [acceptingMode, setAcceptingMode] = useState<"share" | "view-only" | null>(null);
  const [acceptError, setAcceptError] = useState<string | null>(null);
  const [alreadyFriendsMessage, setAlreadyFriendsMessage] = useState<string | null>(null);

  const loadInvite = useCallback(() => {
    const seq = ++loadSeqRef.current;
    if (!trimmedToken) {
      setLoading(false);
      setNotFound(true);
      setFetchError(null);
      setInvite(null);
      return;
    }

    setLoading(true);
    setFetchError(null);
    setNotFound(false);

    void getFriendInviteLink({ apiUrl: getSyncApiUrl(), token: trimmedToken })
      .then((res) => {
        if (loadSeqRef.current !== seq) return;
        setInvite(res);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (loadSeqRef.current !== seq) return;
        if (err instanceof FriendsApiError && err.status === 404) {
          setNotFound(true);
          setFetchError(err.detail ?? "Invite link not found.");
        } else if (err instanceof FriendsApiError) {
          setFetchError(err.detail ?? err.message);
        } else if (err instanceof Error && err.message.trim()) {
          setFetchError(err.message.trim());
        } else {
          setFetchError("Could not load friend invite. Check your connection and try again.");
        }
        setInvite(null);
        setLoading(false);
      });
  }, [trimmedToken]);

  useFocusEffect(
    useCallback(() => {
      loadInvite();
      return () => {
        loadSeqRef.current += 1;
      };
    }, [loadInvite]),
  );

  const handleClose = () => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace("/food-log");
    }
  };

  const handleRetry = () => {
    setAcceptError(null);
    loadInvite();
  };

  const handleAccept = async (shareMyLog: boolean) => {
    if (!trimmedToken || acceptingMode !== null) return;
    setAcceptingMode(shareMyLog ? "share" : "view-only");
    setAcceptError(null);
    try {
      const res = await friendsActions.acceptInviteLink(trimmedToken, shareMyLog);
      const friendLabel = res.friend.friendName ?? res.friend.friendEmailMasked;
      if (res.status === "already-friends") {
        setAlreadyFriendsMessage(`You're already friends with ${friendLabel}.`);
        return;
      }
      router.replace({
        pathname: "/settings/friends",
        params: { acceptedFriend: friendLabel },
      });
    } catch (err) {
      setAcceptError(formatAcceptError(err));
    } finally {
      setAcceptingMode(null);
    }
  };

  const inviterLabel = invite?.inviterName ?? invite?.inviterEmailMasked ?? "A Diana user";

  return (
    <Screen>
      <View style={st.header}>
        <View style={{ flex: 1 }}>
          <Heading level={1}>Friend Invite</Heading>
          <Text variant="small" color="textMuted">
            Connect on Diana to share food logs and copy meals
          </Text>
        </View>
        <IconButton icon="close" label="Close friend invite" variant="surface" onPress={handleClose} />
      </View>

      <ScrollView contentContainerStyle={st.content}>
        {loading ? (
          <Card style={st.centerCard}>
            <ActivityIndicator size="large" color={c.primary} />
            <Text variant="body" color="textMuted">
              Loading friend invite...
            </Text>
          </Card>
        ) : notFound ? (
          <Card style={st.centerCard}>
            <Heading level={3}>Invite link not found</Heading>
            <Text variant="body" color="textMuted" style={{ textAlign: "center" }}>
              This friend invite link is invalid or no longer available. Ask your friend to send a new link.
            </Text>
            <View style={st.actions}>
              <Button
                title="Back to Friends"
                variant="primary"
                fullWidth
                onPress={() => router.replace("/settings/friends")}
              />
              <Button title="Go to Food Log" variant="outline" fullWidth onPress={() => router.replace("/food-log")} />
            </View>
          </Card>
        ) : fetchError || !invite ? (
          <Card style={st.centerCard}>
            <Text variant="bodyStrong" color="danger" style={{ textAlign: "center" }}>
              {fetchError ?? "Could not load friend invite."}
            </Text>
            <View style={st.actions}>
              <Button title="Retry" variant="primary" fullWidth onPress={handleRetry} />
              <Button
                title="Back to Friends"
                variant="secondary"
                fullWidth
                onPress={() => router.replace("/settings/friends")}
              />
              <Button title="Go to Food Log" variant="ghost" fullWidth onPress={() => router.replace("/food-log")} />
            </View>
          </Card>
        ) : invite.status === "expired" ? (
          <Card style={st.centerCard}>
            <Badge label="Expired" tone="warning" />
            <Heading level={3}>This invite link has expired</Heading>
            <Text variant="body" color="textMuted" style={{ textAlign: "center" }}>
              Friend invite links expire after 7 days. Ask your friend to share a fresh invite link from Settings →
              Friends.
            </Text>
            <View style={st.actions}>
              <Button
                title="Back to Friends"
                variant="primary"
                fullWidth
                onPress={() => router.replace("/settings/friends")}
              />
              <Button title="Go to Food Log" variant="outline" fullWidth onPress={() => router.replace("/food-log")} />
            </View>
          </Card>
        ) : invite.status === "used" ? (
          <Card style={st.centerCard}>
            <Badge label="Already used" tone="neutral" />
            <Heading level={3}>This invite link has already been used</Heading>
            <Text variant="body" color="textMuted" style={{ textAlign: "center" }}>
              Friend invite links are single-use. Ask your friend to create a new link if you still need to connect.
            </Text>
            <View style={st.actions}>
              <Button
                title="Back to Friends"
                variant="primary"
                fullWidth
                onPress={() => router.replace("/settings/friends")}
              />
              <Button title="Go to Food Log" variant="outline" fullWidth onPress={() => router.replace("/food-log")} />
            </View>
          </Card>
        ) : alreadyFriendsMessage ? (
          <Card style={st.card}>
            <View style={[st.noticeBox, st.noticeSuccess]}>
              <Text variant="bodyStrong" color="success">
                {alreadyFriendsMessage}
              </Text>
            </View>
            <View style={st.actions}>
              <Button
                title="Back to Friends"
                variant="primary"
                fullWidth
                onPress={() => router.replace("/settings/friends")}
              />
              <Button title="Go to Food Log" variant="outline" fullWidth onPress={() => router.replace("/food-log")} />
            </View>
          </Card>
        ) : (
          <Card style={st.card}>
            <View style={st.inviterHeader}>
              <View style={st.inviterIconWrap}>
                <Icon name="users" size={22} color="primary" />
              </View>
              <View style={st.inviterText}>
                <Heading level={3}>{inviterLabel} invited you to be friends on Diana</Heading>
                {invite.inviterName && invite.inviterEmailMasked ? (
                  <Text variant="caption" color="textMuted">
                    {invite.inviterEmailMasked}
                  </Text>
                ) : null}
              </View>
            </View>

            <View style={st.detailRow}>
              <Icon
                name={invite.creatorSharesLog ? "checkCircle" : "eyeOff"}
                size={18}
                color={invite.creatorSharesLog ? "primary" : "textMuted"}
              />
              <Text variant="small" color="text" style={st.detailText}>
                {invite.creatorSharesLog
                  ? `${inviterLabel} is sharing their food log with you (read-only)`
                  : `${inviterLabel} is not sharing their food log yet`}
              </Text>
            </View>

            {acceptError ? (
              <View style={[st.noticeBox, st.noticeDanger]}>
                <Text variant="smallStrong" color="danger">
                  {acceptError}
                </Text>
              </View>
            ) : null}

            {!isSignedIn ? (
              <View style={st.actions}>
                <Text variant="small" color="textMuted">
                  Sign in to your Diana account to accept this friend invite.
                </Text>
                <Button
                  title="Sign in to accept"
                  variant="primary"
                  icon="cloud"
                  fullWidth
                  onPress={() => router.push("/settings/sync")}
                />
                <Button title="Cancel" variant="ghost" fullWidth onPress={handleClose} />
              </View>
            ) : (
              <View style={st.actions}>
                <Button
                  title="Accept & share my food log"
                  variant="primary"
                  fullWidth
                  loading={acceptingMode === "share"}
                  disabled={acceptingMode !== null}
                  onPress={() => {
                    void handleAccept(true);
                  }}
                />
                <Button
                  title="Accept (view only)"
                  variant="secondary"
                  fullWidth
                  loading={acceptingMode === "view-only"}
                  disabled={acceptingMode !== null}
                  onPress={() => {
                    void handleAccept(false);
                  }}
                />
                <Button
                  title="Cancel"
                  variant="ghost"
                  fullWidth
                  disabled={acceptingMode !== null}
                  onPress={handleClose}
                />
              </View>
            )}
          </Card>
        )}
      </ScrollView>
    </Screen>
  );
}
