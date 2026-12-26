import { Redirect } from "expo-router";
import * as WebBrowser from "expo-web-browser";

WebBrowser.maybeCompleteAuthSession();

export default function OAuthRedirectRoute() {
  return <Redirect href="/(tabs)/more" />;
}
