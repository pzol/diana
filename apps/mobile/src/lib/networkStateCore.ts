export type NetworkBannerPhase = "hidden" | "offline" | "back-online";

export type RawNetworkState = {
  isConnected?: boolean | null;
  isInternetReachable?: boolean | null;
};

export type NetworkStateSnapshot = {
  isOnline: boolean;
  initialized: boolean;
  bannerPhase: NetworkBannerPhase;
  lastChangedAtMs: number | null;
};

export const BACK_ONLINE_BANNER_DURATION_MS = 3000;

export function resolveIsOnline(raw: RawNetworkState): boolean {
  if (raw.isConnected === false || raw.isInternetReachable === false) {
    return false;
  }
  return true;
}

export function nextBannerPhase(
  prevPhase: NetworkBannerPhase,
  wasOnline: boolean,
  nextIsOnline: boolean,
): NetworkBannerPhase {
  if (!nextIsOnline) {
    return "offline";
  }
  if (!wasOnline || prevPhase === "offline") {
    return "back-online";
  }
  return prevPhase === "back-online" ? "back-online" : "hidden";
}
