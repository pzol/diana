import { useLocalSearchParams } from "expo-router";
import { FriendInviteAcceptScreen } from "@/features/settings/FriendInviteAcceptScreen";

export default function FriendInviteRoute() {
  const params = useLocalSearchParams<{ token?: string | string[] }>();
  const raw = Array.isArray(params.token) ? params.token[0] : params.token;
  return <FriendInviteAcceptScreen token={raw ?? ""} />;
}
