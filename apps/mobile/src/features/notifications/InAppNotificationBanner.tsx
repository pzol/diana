import { useState } from "react";
import { Platform, View } from "react-native";
import { router, usePathname } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { formatKcal, type InAppNotification } from "@diana/contracts";
import { useAuthSession } from "@/lib/auth/authStore";
import { useNetworkState } from "@/lib/networkState";
import { getSyncApiUrl } from "@/lib/runtimeInfo";
import { SharedShoppingApiError } from "@/lib/sharedShoppingClient";
import { friendsActions } from "@/store/friendsStore";
import {
  getVisibleBannerNotifications,
  notificationsActions,
  useNotificationsStore,
  useShoppingTabActive,
} from "@/store/notificationsStore";
import { sharedShoppingActions, type SharedShoppingAuthContext } from "@/store/sharedShoppingStore";
import { Button, Icon, Tappable, Text, fontScaleCap, layout, radius, space, themedStyles } from "@/ui";

const useSt = themedStyles((c) => ({
  outer: {
    width: "100%",
    paddingHorizontal: space.md,
    paddingBottom: space.xs,
    backgroundColor: c.page,
  },
  card: {
    width: "100%",
    ...(Platform.OS === "web" ? { maxWidth: layout.maxContent } : {}),
    alignSelf: "center",
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.primaryTint,
    borderRadius: radius.md,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    gap: space.sm,
  },
  topRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: space.sm,
  },
  bodyTap: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "flex-start",
    gap: space.sm,
  },
  iconCircle: {
    width: 30,
    height: 30,
    borderRadius: radius.pill,
    backgroundColor: c.primarySoft,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 1,
  },
  textCol: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  rightMeta: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
  },
  counterPill: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: radius.pill,
    backgroundColor: c.surfaceMuted,
  },
  dismissBtn: {
    width: 28,
    height: 28,
    borderRadius: radius.pill,
    alignItems: "center",
    justifyContent: "center",
  },
  actionsRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-end",
    gap: space.xs,
  },
  actionBtn: {
    minHeight: 32,
    paddingHorizontal: space.md,
    paddingVertical: 4,
  },
}));

function senderLabel(notification: InAppNotification): string {
  return notification.senderName?.trim() || notification.senderEmailMasked;
}

export function InAppNotificationBanner() {
  const st = useSt();
  const insets = useSafeAreaInsets();
  const pathname = usePathname();
  const auth = useAuthSession();
  const { bannerPhase } = useNetworkState();
  const notificationsState = useNotificationsStore();
  const shoppingTabActive = useShoppingTabActive();
  const [respondingAction, setRespondingAction] = useState<"accept" | "decline" | null>(null);
  const [inlineError, setInlineError] = useState<{ notificationId: string; message: string } | null>(null);

  if (!auth.sessionToken?.trim()) {
    return null;
  }

  const visible = getVisibleBannerNotifications(notificationsState, pathname, shoppingTabActive);
  const notification = visible[0];
  if (!notification) {
    return null;
  }

  const sender = senderLabel(notification);
  const topPadding = bannerPhase !== "hidden" ? space.xs : insets.top + space.xs;

  const openPlanShopping = () => {
    setInlineError(null);
    router.navigate({ pathname: "/(tabs)/plan", params: { tab: "shopping", ts: String(Date.now()) } });
  };

  const handleOpenFriendInvite = () => {
    setInlineError(null);
    void friendsActions.refreshFriends();
    router.push("/settings/friends");
  };

  const handleOpenPlan = () => {
    openPlanShopping();
  };

  const handleRespondShoppingInvite = async (shareId: string, notificationId: string, action: "accept" | "decline") => {
    if (respondingAction) return;
    const token = auth.sessionToken?.trim() ?? "";
    const ownerId = auth.user?.ownerId?.trim() ?? "";
    if (!token || !ownerId) return;

    const authContext: SharedShoppingAuthContext = {
      apiUrl: getSyncApiUrl(),
      bearerToken: token,
      currentOwnerId: ownerId,
      ...(auth.user?.name ? { currentUserName: auth.user.name } : {}),
    };

    setInlineError(null);
    setRespondingAction(action);
    try {
      await sharedShoppingActions.respondInvite(authContext, shareId, action);
      notificationsActions.removeNotificationById(notificationId);
      void notificationsActions.refresh({ force: true });
      if (action === "accept") {
        openPlanShopping();
      }
    } catch (err) {
      if (err instanceof SharedShoppingApiError && (err.status === 403 || err.status === 404)) {
        void notificationsActions.refresh({ force: true });
      }
      setInlineError({ notificationId, message: "Could not update invite right now. Try again." });
    } finally {
      setRespondingAction(null);
    }
  };

  const handleOpenMealShare = (shareId: string, notificationId: string) => {
    setInlineError(null);
    void notificationsActions.dismissOnServer(notificationId);
    router.push(`/share/${shareId}`);
  };

  const handleDismiss = () => {
    setInlineError(null);
    if (notification.kind === "meal_share") {
      void notificationsActions.dismissOnServer(notification.id);
    } else {
      notificationsActions.dismissLocally(notification.id);
    }
  };

  let iconName: "users" | "plan" | "share";
  let title: string;
  let subtitle: string;
  let onBodyPress: () => void;

  switch (notification.kind) {
    case "friend_invite":
      iconName = "users";
      title = `${sender} wants to be friends`;
      subtitle = notification.requesterSharesLog ? "Shares their food log" : notification.senderEmailMasked;
      onBodyPress = handleOpenFriendInvite;
      break;
    case "shopping_list_invite":
      iconName = "plan";
      title = `${sender} shared their shopping list`;
      subtitle = notification.senderEmailMasked;
      onBodyPress = handleOpenPlan;
      break;
    case "meal_share":
      iconName = "share";
      title = `${sender} shared a meal`;
      subtitle = `${notification.mealTitle} · ${formatKcal(notification.mealKcal)} kcal`;
      onBodyPress = () => handleOpenMealShare(notification.shareId, notification.id);
      break;
  }

  return (
    <View style={[st.outer, { paddingTop: topPadding }]} accessibilityLiveRegion="polite">
      <View style={st.card}>
        <View style={st.topRow}>
          <Tappable label={title} onPress={onBodyPress} style={st.bodyTap}>
            <View style={st.iconCircle}>
              <Icon name={iconName} size={17} color="primary" />
            </View>
            <View style={st.textCol}>
              <Text variant="smallStrong" color="text" numberOfLines={1} maxFontSizeMultiplier={fontScaleCap.control}>
                {title}
              </Text>
              <Text variant="small" color="textMuted" numberOfLines={1} maxFontSizeMultiplier={fontScaleCap.control}>
                {subtitle}
              </Text>
            </View>
          </Tappable>

          <View style={st.rightMeta}>
            {visible.length > 1 ? (
              <View style={st.counterPill}>
                <Text variant="caption" color="textMuted" maxFontSizeMultiplier={fontScaleCap.control}>
                  1 of {visible.length}
                </Text>
              </View>
            ) : null}
            <Tappable label="Dismiss notification" onPress={handleDismiss} style={st.dismissBtn}>
              <Icon name="close" size={16} color="textMuted" />
            </Tappable>
          </View>
        </View>

        {inlineError?.notificationId === notification.id ? (
          <Text variant="caption" color="danger">
            {inlineError.message}
          </Text>
        ) : null}

        <View style={st.actionsRow}>
          {notification.kind === "friend_invite" ? (
            <Button title="Review" size="sm" variant="primary" onPress={handleOpenFriendInvite} style={st.actionBtn} />
          ) : null}

          {notification.kind === "shopping_list_invite" ? (
            <>
              <Button
                title="Decline"
                size="sm"
                variant="outline"
                disabled={respondingAction !== null}
                loading={respondingAction === "decline"}
                onPress={() => {
                  void handleRespondShoppingInvite(notification.shareId, notification.id, "decline");
                }}
                style={st.actionBtn}
              />
              <Button
                title="Accept"
                size="sm"
                variant="primary"
                disabled={respondingAction !== null}
                loading={respondingAction === "accept"}
                onPress={() => {
                  void handleRespondShoppingInvite(notification.shareId, notification.id, "accept");
                }}
                style={st.actionBtn}
              />
            </>
          ) : null}

          {notification.kind === "meal_share" ? (
            <Button
              title="Open"
              size="sm"
              variant="primary"
              onPress={() => handleOpenMealShare(notification.shareId, notification.id)}
              style={st.actionBtn}
            />
          ) : null}
        </View>
      </View>
    </View>
  );
}
